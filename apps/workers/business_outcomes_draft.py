"""Draft how one job's calls can end ONCE, from the business's details and the job (D-836, D-1226).

Founder, 20 Oct 2026: outcomes must follow the business and the kind of call, not a fixed list.
The system-fact outcomes (missed, hung up early, call back booked, transferred, needs you) stay
universal and are never drafted; this writes what a call can come to FOR THIS BUSINESS, each
with how far it moves the lead.

A job is a campaign or an Inbound line. Queued through the outbox by
`agents/call_outcomes.queue_draft` (when its script is saved, or at the first call of one saved
before D-1226), or by `request_draft` when the owner presses "Write
them for me" after a draft that never ran, failed, was skipped or died running (D-841). A run
killed mid-way leaves `running`, which arq's retry of the same job takes up again; with no retry,
`call_outcomes.DRAFT_STALE_MINUTES` later the screen reports it failed and it may be asked for
again. One run:

1. **Claim** `business_outcomes_draft` from `queued` to `running` (compare-and-swap).
2. **Kept own**: a job whose owner saved a list in the meantime is left alone, unspent.
3. **May it spend?** A trial account's draft is ours (`..._ABSORBED`); every other account's
   counts against its AI allowance, the D-827 rule (`require_ai_assist`). Used up, or the
   platform brake on: `skipped`, and its calls keep reading the starting set.
4. **Ask once** on the dashboard AI ladder (`script_assist.ask_json`) over the business's own
   words, redacted (D-127 G-1/G-2). No caller, lead or transcript is read.
5. **Meter and store together**, writing only where `business_outcomes` is still NULL: a list
   the owner saved while the model was answering wins.

Nothing here is logged but ids, codes and counts (hard rule 6).
"""

from __future__ import annotations

import re
from typing import Any, Final
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import text
from whyb_shared.business_frame import BUSINESS_KIND
from whyb_shared.business_outcomes import (
    CONDITION_MAX,
    LABEL_MAX,
    LEAD_MOVES,
    MAX_BUSINESS_OUTCOMES,
    MEANING_MAX,
    RESERVED_KEYS,
    BusinessOutcome,
    outcome_key,
)
from whyb_shared.call_words import LivePattern, say

from apps.api.agents.assist_leg import google_assist_leg
from apps.api.agents.call_outcomes import dump_outcomes
from apps.api.agents.capability_manifest import manifest_for
from apps.api.agents.draft_checks import (
    carries_personal_data,
    clip_words,
    normalise,
    too_wordy,
)
from apps.api.agents.talk_checks import ending_claims_booked, true_ending
from apps.api.billing.ai_quota import absorbed_run_refused, new_assist_ref, require_ai_assist
from apps.api.billing.models import (
    ASSIST_FEATURE_BUSINESS_OUTCOMES,
    ASSIST_FEATURE_BUSINESS_OUTCOMES_ABSORBED,
)
from apps.api.billing.trials import trial_billing_active
from apps.api.campaigns.job_ref import Job, JobKind, job_table
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import job_try
from apps.api.crm import assist as crm_assist
from apps.api.db.session import tenant_session
from apps.api.tenancy.business_copy import Capabilities, capabilities_for
from apps.workers.agent_jobs import job_brief, script_outline
from apps.workers.lead_fields_draft import business_context
from apps.workers.redaction import redact
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError, ask_json

log = get_logger(__name__)

#: The ARQ name; `agents/call_outcomes.DRAFT_JOB` is the enqueue side's spelling.
JOB_NAME: Final = "draft_business_outcomes"

DRAFT_TIMEOUT_S: Final = 45.0
DRAFT_MAX_TOKENS: Final = 1200
#: The description handed to the model, in characters.
MAX_CONTEXT_CHARS: Final = 7000
#: The prompt asks for at least this many; fewer standing after the checks, with some
#: dropped, and the model is told which and why, once.
MIN_DRAFTED_OUTCOMES: Final = 3

#: An outcome the system already records on its own, whatever the business calls it: a
#: missed or dropped call, an early hang-up, a booked call back, a hand-over to a person,
#: or a caller who needs one. Matched on the label in plain English words, because the
#: model is told to write labels in English for the owner.
_SYSTEM_MEANING: Final = LivePattern(
    lambda: say("business_outcomes_draft._SYSTEM_MEANING"), re.IGNORECASE
)

_SYSTEM_OUTCOMES: Final = (
    f"You name the ways a phone call can end for one {BUSINESS_KIND}, as its owner "
    "would want calls sorted. Another system already records these on its own, so never "
    "propose them: the call was missed, the caller hung up early, a call back was booked, "
    "the call was handed to a person, the caller needs a person from the business. "
)
_FORMAT: Final = (
    "For each give: label (2 to 4 plain English words an owner understands, "
    f"at most {LABEL_MAX} characters), meaning (one sentence, at most {MEANING_MAX} "
    "characters, saying what the caller said or did), counts_when (one short line, at most "
    f"{CONDITION_MAX} characters: what the caller says or does that makes a call this "
    f"outcome), not_when (one short line, at most {CONDITION_MAX} characters: the closest "
    "case that is NOT this outcome, so two outcomes near each other are told apart; a "
    "caller who wants time to think or asks to be called later has not said no), and "
    "lead_status: "
)
_RULES: Final = (
    "Do not invent products or services the description does not mention. "
    "Name no company, brand or technology. "
    'Return ONLY JSON: {"outcomes": [{"label": str, "meaning": str, '
    '"counts_when": str, "not_when": str, "lead_status": str}]}.'
)


def _going_ahead(caps: Capabilities) -> str | None:
    """How a caller goes ahead with this business, from what it was judged to do; None when
    it sells nothing. A capability not yet judged keeps its verb (the unknown rule)."""
    if caps.sells.applies is False:
        return None
    verbs = [
        verb
        for verb, cap in (
            ("buy", caps.sells),
            ("order", caps.takes_orders),
            ("book", caps.takes_bookings),
        )
        if cap.applies is not False
    ]
    if len(verbs) == 1:
        return verbs[0]
    return f"{', '.join(verbs[:-1])} or {verbs[-1]}"


#: Told where the calls have no action that books (`CapabilityManifest.booking_tool`): "Confirmed
#: site visit" was drafted for a campaign on which nothing can book (2 Jan 2027).
_NOTHING_BOOKS: Final = (
    "Nothing on these calls can book, so no label, meaning or line says a visit, appointment, "
    "order or time is booked, confirmed, fixed or scheduled: say what the caller agreed to or "
    "asked for. "
)


def system_prompt(caps: Capabilities, books: bool | None = None) -> str:
    """The instruction for one business. English: the labels are what the owner reads. `books`:
    whether these calls have an action that books; None where that is not known.

    The positive outcome is phrased from what the business does with its callers: a shop's
    is buying, a free app's is what its agent is for. Forcing "wants to buy" on a business
    that sells nothing taught its owner that every helped caller was a lost sale."""
    action = _going_ahead(caps)
    if action is None:
        aim = (
            f"Propose between 3 and {MAX_BUSINESS_OUTCOMES} outcomes for the calls THIS agent "
            "handles, chosen from what the business does for its callers and what the agent "
            "is for. This business sells nothing to its callers: never propose buying, "
            "ordering, booking or paying. Include one for a caller who reached what this "
            "agent is for, named by that goal (for example, got the help they needed), one "
            "for a caller who still needs help, and one for a caller who is not interested. "
        )
        ladder = (
            "hot only for a caller ready to go ahead now with what the agent is for, "
            "interested for a caller who wants it or is considering it, contacted for "
            "everything else. "
        )
    else:
        aim = (
            f"Propose between 3 and {MAX_BUSINESS_OUTCOMES} outcomes for the calls THIS agent "
            "handles, chosen from what the business sells and what the agent is for. Include "
            f"one for a caller who wants to {action} what this business offers, one for a "
            "caller who is interested but did not decide, and one for a caller who is not "
            "interested. "
        )
        ladder = (
            f"hot only for a caller ready to {action} now, interested for a caller who wants "
            "or is considering what the business offers, contacted for everything else. "
        )
    told = _NOTHING_BOOKS if books is False else ""
    return _SYSTEM_OUTCOMES + aim + told + _FORMAT + ladder + _RULES


#: The instruction for a business not judged yet: today's wording.
SYSTEM_PROMPT: Final = system_prompt(Capabilities.unknown())

_DRAFT_SCHEMA: Final = {
    "type": "object",
    "properties": {
        "outcomes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "meaning": {"type": "string"},
                    "counts_when": {"type": "string"},
                    "not_when": {"type": "string"},
                    "lead_status": {"type": "string", "enum": list(LEAD_MOVES)},
                },
                "required": ["label", "meaning", "counts_when", "not_when", "lead_status"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["outcomes"],
    "additionalProperties": False,
}


def outcomes_from_model(raw: dict[str, Any], books: bool | None = None) -> list[BusinessOutcome]:
    """The model's answer as outcomes the extractor accepts, or fewer
    (`draft_outcomes` without the reasons)."""
    return draft_outcomes(raw, books)[0]


def booked_problems(raw: dict[str, Any], books: bool | None) -> list[str]:
    """Each ending whose name or meaning says something is booked, on calls that book nothing."""
    items = raw.get("outcomes")
    if books is not False or not isinstance(items, list):
        return []
    return [
        f"outcomes[{n}]: says something is booked or confirmed, and nothing on these calls books; "
        "say what the caller agreed to or asked for"
        for n, item in enumerate(items)
        if isinstance(item, dict)
        and any(
            ending_claims_booked(str(item.get(part) or ""))
            for part in ("label", "meaning", "counts_when")
        )
    ]


def _true_item(item: dict[str, Any]) -> dict[str, Any]:
    """`item` put right by code where the model was asked again and still says "booked": its name
    says what was agreed, and a line that claims a booking is left out, since the name stands
    alone (`BusinessOutcome.meaning`)."""
    label = str(item.get("label") or "")
    return {
        **item,
        "label": true_ending(label) if ending_claims_booked(label) else label,
        **{
            part: "" if ending_claims_booked(str(item.get(part) or "")) else item.get(part)
            for part in ("meaning", "counts_when")
        },
    }


def draft_outcomes(
    raw: dict[str, Any], books: bool | None = None
) -> tuple[list[BusinessOutcome], list[str]]:
    """The outcomes that can stand, and why each dropped item was dropped, by position and
    rule, never its text.

    Tolerant by design, as `lead_fields_draft.draft_fields` is: a malformed item, a
    repeated name in any spelling, an unknown lead move, a name that is a system outcome
    (by key or by meaning, `_SYSTEM_MEANING`), a name that reads as a sentence, or anything
    holding personal data is dropped rather than failing the draft. Text over its limit is
    cut at a word.
    """
    items = raw.get("outcomes")
    if not isinstance(items, list):
        return [], ["`outcomes` must be a list"]
    taken: set[str] = set()
    labels: set[str] = set()
    out: list[BusinessOutcome] = []
    problems: list[str] = []
    for n, item in enumerate(items):
        if len(out) >= MAX_BUSINESS_OUTCOMES:
            break
        if not isinstance(item, dict):
            problems.append(f"outcomes[{n}]: not an object")
            continue
        if books is False:
            item = _true_item(item)
        label = clip_words(item.get("label", ""), LABEL_MAX)
        meaning = clip_words(item.get("meaning", ""), MEANING_MAX)
        counts_when = clip_words(item.get("counts_when") or "", CONDITION_MAX)
        not_when = clip_words(item.get("not_when") or "", CONDITION_MAX)
        move = str(item.get("lead_status", ""))
        why = _dropped_because(label, move, labels, (meaning, counts_when, not_when))
        key = outcome_key(label, taken) if why is None else None
        if why is None and key is None:
            why = "the label needs letters"
        if why is not None:
            problems.append(f"outcomes[{n}]: {why}")
            continue
        try:
            outcome = BusinessOutcome.model_validate(
                {
                    "key": key,
                    "label": label,
                    "meaning": meaning,
                    "counts_when": counts_when,
                    "not_when": not_when,
                    "lead_status": move,
                }
            )
        except ValidationError:
            problems.append(f"outcomes[{n}]: not a valid outcome")
            continue
        taken.add(outcome.key)
        labels.add(normalise(label))
        out.append(outcome)
    return out, problems


def _dropped_because(label: str, move: str, labels: set[str], lines: tuple[str, ...]) -> str | None:
    if not label:
        return "the label is empty"
    if move not in LEAD_MOVES:
        return f"lead_status must be one of {', '.join(LEAD_MOVES)}"
    if normalise(label) in labels:
        return "the same name as an earlier outcome"
    if re.sub(r"[^a-z0-9]+", "_", label.lower()).strip(
        "_"
    ) in RESERVED_KEYS or _SYSTEM_MEANING.search(label):
        return "an outcome the system records on its own; never propose those"
    if too_wordy(label):
        return "the label is longer than 2 to 4 words"
    if carries_personal_data(label, *lines):
        return "holds a phone number, email or other personal data"
    return None


def _drafted(raw: dict[str, Any], books: bool | None = None) -> list[BusinessOutcome] | None:
    """The outcomes, or None so the ladder's next leg gets its chance. When the checks
    dropped some and fewer than `MIN_DRAFTED_OUTCOMES` stand, the model is told which and
    why, once (`ask_json`'s repair); after that `_salvaged` keeps whatever stood. It is told
    too of each one that says something is booked on calls that book nothing."""
    if claimed := booked_problems(raw, books):
        raise UnusableAnswerError("; ".join(claimed))
    kept, problems = draft_outcomes(raw, books)
    if problems and len(kept) < MIN_DRAFTED_OUTCOMES:
        raise UnusableAnswerError("; ".join(problems))
    return kept or None


def _salvaged(raw: dict[str, Any], books: bool | None = None) -> list[BusinessOutcome] | None:
    return outcomes_from_model(raw, books) or None


async def _books(tenant_id: UUID, job: Job) -> bool | None:
    """Whether this job's calls have an action that books; None for a job that is gone."""
    async with tenant_session(tenant_id) as session:
        agent = await session.scalar(
            text(f"SELECT agent_id FROM {job_table(job.kind)} WHERE id = :jid"), {"jid": job.id}
        )
        if agent is None:
            return None
        found = await manifest_for(session, tenant_id=tenant_id, agent_id=UUID(str(agent)), job=job)
    return found.booking_tool


def _ids(tenant_id: UUID, job: Job) -> dict[str, str]:
    return {"tenant_id": str(tenant_id), "job_kind": job.kind, "job_id": str(job.id)}


async def job_context(tenant_id: UUID, job: Job) -> str:
    """The business's own description plus what this campaign or line is for, redacted. Only
    this job: another one in the same voice may call for something else (D-1226)."""
    description, _vertical = await business_context(tenant_id)
    async with tenant_session(tenant_id) as session:
        found = await job_brief(session, job)
    lines = [
        "These calls are placed by the business."
        if job.kind == "campaign"
        else "These calls are answered for the business."
    ]
    if found is not None:
        if told := found.brief():
            lines.append(told)
        outline = script_outline(found.script)
        if outline.business_line:
            lines.append(f"What the business is, in its script: {outline.business_line}")
        if outline.goal:
            lines.append(f"What the calls are for, in their script: {outline.goal}")
        if outline.steps:
            lines.append("The steps of the calls: " + "; ".join(outline.steps))
    job_part = redact("\n".join(" ".join(line.split()) for line in lines)).text
    return f"{description}\n{job_part}"[:MAX_CONTEXT_CHARS]


async def _set_state(tenant_id: UUID, job: Job, state: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                f"UPDATE {job_table(job.kind)} SET business_outcomes_draft = :state, "
                "business_outcomes_draft_at = now() "
                "WHERE id = :jid AND business_outcomes_draft = 'running'"
            ),
            {"state": state, "jid": job.id},
        )


async def _blocked(tenant_id: UUID, *, absorbed: bool) -> bool:
    """True when this run may not spend: the allowance decides a client's run, and
    `ai_quota.absorbed_run_refused` one that is ours."""
    async with tenant_session(tenant_id) as session:
        if absorbed:
            return await absorbed_run_refused(session, tenant_id=tenant_id)
        try:
            await require_ai_assist(session, tenant_id=tenant_id)
        except ProblemError:
            return True
    return False


async def _store(
    tenant_id: UUID, job: Job, answer: JsonAnswer[list[BusinessOutcome]], *, feature: str
) -> bool:
    """Meter the answer and store the outcomes in ONE transaction. False when the owner's own
    list got there first; the spend is on the ledger either way."""
    async with tenant_session(tenant_id) as session:
        await crm_assist.meter_earlier(
            session, tenant_id=tenant_id, earlier=answer.earlier, feature=feature
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=answer,
            feature=feature,
            model=answer.model,
        )
        stored = (
            await session.execute(
                text(
                    f"UPDATE {job_table(job.kind)} SET "
                    "business_outcomes = CAST(:outcomes AS jsonb), "
                    "business_outcomes_draft = 'done', business_outcomes_draft_at = now() "
                    "WHERE id = :jid AND business_outcomes IS NULL RETURNING id"
                ),
                {"jid": job.id, "outcomes": dump_outcomes(answer.value)},
            )
        ).first()
        if stored is None:
            await session.execute(
                text(
                    f"UPDATE {job_table(job.kind)} SET business_outcomes_draft = 'done', "
                    "business_outcomes_draft_at = now() WHERE id = :jid"
                ),
                {"jid": job.id},
            )
    return stored is not None


async def _run(tenant_id: UUID, job: Job) -> str:
    async with tenant_session(tenant_id) as session:
        absorbed = await trial_billing_active(session, tenant_id=tenant_id)
    if await _blocked(tenant_id, absorbed=absorbed):
        await _set_state(tenant_id, job, "skipped")
        return "skipped"
    feature = (
        ASSIST_FEATURE_BUSINESS_OUTCOMES_ABSORBED if absorbed else ASSIST_FEATURE_BUSINESS_OUTCOMES
    )
    description = await job_context(tenant_id, job)
    async with tenant_session(tenant_id) as session:
        tenant_leg = google_assist_leg()
        caps = await capabilities_for(session, tenant_id)
    books = await _books(tenant_id, job)
    try:
        answer: JsonAnswer[list[BusinessOutcome]] = await ask_json(
            description,
            system_prompt(caps, books),
            parse=lambda raw: _drafted(raw, books),
            salvage=lambda raw: _salvaged(raw, books),
            json_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "business_outcomes_draft",
                    "strict": True,
                    "schema": _DRAFT_SCHEMA,
                },
            },
            tenant_leg=tenant_leg,
            max_tokens=DRAFT_MAX_TOKENS,
            task="business_outcomes_draft",
            timeout_s=DRAFT_TIMEOUT_S,
            health_leg="business_outcomes",
        )
    except ProblemError as refused:
        async with tenant_session(tenant_id) as session:
            await crm_assist.meter_refusal(
                session, tenant_id=tenant_id, refusal=refused, feature=feature
            )
        await _set_state(tenant_id, job, "failed")
        log.warning(
            "business_outcomes_draft_failed",
            extra={**_ids(tenant_id, job), "code": refused.code},
        )
        return "failed"
    stored = await _store(tenant_id, job, answer, feature=feature)
    return "stored" if stored else "kept_own"


async def draft_business_outcomes(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Claim the job's queued draft, ask the model once, store what came back."""
    tenant_id = UUID(str(payload["tenant_id"]))
    if "job_id" not in payload:
        # Queued by the release before D-1226, for an agent, whose jobs queue their own.
        return "not_queued"
    kind: JobKind = "campaign" if payload["kind"] == "campaign" else "line"
    job = Job(kind, UUID(str(payload["job_id"])))
    async with tenant_session(tenant_id) as session:
        claimed = (
            await session.execute(
                text(
                    f"UPDATE {job_table(job.kind)} SET business_outcomes_draft = 'running', "
                    "business_outcomes_draft_at = now() "
                    "WHERE id = :jid AND (business_outcomes_draft = 'queued' "
                    "OR (:retry AND business_outcomes_draft = 'running')) "
                    "AND archived_at IS NULL RETURNING business_outcomes"
                ),
                {"jid": job.id, "retry": job_try(ctx) > 1},
            )
        ).first()
    if claimed is None:
        outcome = "not_queued"
    elif claimed[0] is not None:
        await _set_state(tenant_id, job, "done")
        outcome = "kept_own"
    else:
        try:
            outcome = await _run(tenant_id, job)
        except Exception:
            log.exception(
                "business_outcomes_draft_crashed",
                extra=_ids(tenant_id, job),
            )
            await _set_state(tenant_id, job, "failed")
            outcome = "failed"
    log.info(
        "business_outcomes_draft_run",
        extra={**_ids(tenant_id, job), "outcome": outcome},
    )
    return outcome


__all__ = [
    "JOB_NAME",
    "SYSTEM_PROMPT",
    "draft_business_outcomes",
    "draft_outcomes",
    "job_context",
    "outcomes_from_model",
    "system_prompt",
]
