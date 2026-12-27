"""What a saved script's callers will ask that the business has not answered (D-1154).

A script can not list every question. What it can have is the few answers its callers are
certain to want: the customers of a free app asked whether there is a fee, on a campaign whose
script and facts never said. Asked of the owner when the script is saved, beside Start and Put
it live, that is one box to fill; found on a call, it is a lost customer.

Queued by every save of a campaign's or a line's script (`teach/questions.queue_likely`). One
run reads what the script's own writer reads (`script_context.holder_context`: what the calls
are for, the owner's words, the facts and files) and asks the model for at most `MAX_LIKELY`
questions, worst first. The list shows them (`teach/questions`), where the grounded draft pass
then looks for each answer once more and takes a question off when the business did say it.

- **It never answers.** The model returns questions only; nothing it writes reaches a caller.
- **It never blocks.** No run, no allowance or an unusable answer leaves Start as it was.
- **Gemini only, tenant-authored content only** (D-127 G-2), and only for an account whose owner
  has turned Pip on. Metered as `kb_teach`, whose list it fills. Nothing is logged but ids and
  counts (hard rule 6).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_script import script_text

from apps.api.agents.assist_leg import google_assist_leg
from apps.api.billing.ai_quota import new_assist_ref, require_ai_assist
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.crm import assist as crm_assist
from apps.api.crm.note_language import asked_in, read_language
from apps.api.db.session import tenant_session
from apps.api.teach import questions
from apps.api.teach.holding import HOLDING_RULE
from apps.api.teach.questions import MAX_LIKELY, Likely
from apps.api.teach.teaching import ASSIST_FEATURE_KB_TEACH
from apps.workers.gap_topics import known_topics, named_topic
from apps.workers.lead_fields_draft import business_context
from apps.workers.model_tiers import FlexAllowance
from apps.workers.redaction import redact
from apps.workers.script_assist import JsonAnswer, ask_json
from apps.workers.script_context import ScriptContext, holder_context

log = get_logger(__name__)

#: `questions.LIKELY_JOB`, spelled here so the job-wiring guard can read the deferred enqueue.
JOB_NAME: Final = "find_likely_questions"
MAX_TOKENS: Final = 500
TIMEOUT_S: Final = 40.0
#: The script and the knowledge each keep this much: enough for a whole script, and for the facts
#: of a small business with the start of its files.
PART_CHARS: Final = 12_000
#: How long a script that was changed must stand unchanged before it is read. The editor saves
#: as its owner works and Pip's repair of the result (`script_heal.DEBOUNCE_S` later) is a save
#: too; each was one request on the client's AI allowance, about a script already replaced.
SETTLE_S: Final = 120

SYSTEM_PROMPT: Final = (
    f"You prepare the phone agent of {BUSINESS_FRAME} for its calls. Think as the people on "
    "these calls: what will they ask, doubt or worry about, given what the business is and "
    "why this call happens? What it costs them, or whether it costs anything, what happens "
    "next, how long it takes, whether they can trust it and how to undo it are common; judge "
    "which matter HERE. Then list only the questions that WHAT IS KNOWN does not answer, the "
    f"one that would hurt the call most first: at most {MAX_LIKELY}, and none when nothing "
    f"important is missing. {HOLDING_RULE} Leave out what the owner has already settled, what "
    "only the caller can know, and anything about the AI, the recording or the caller's own "
    "account. Each question is written to the owner: one short plain English question they can "
    "answer in a sentence, with no name and no number in it. Never suggest an answer. File "
    "each under a known topic's key when one fits, else name a topic in 1 to 4 plain English "
    "words, with no number. "
    'Return ONLY JSON: {"questions": [{"key": a known key or null, "name": the topic name, '
    '"question": the question}]}.'
)

_SCHEMA: Final = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "key": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                    "name": {"type": "string"},
                    "question": {"type": "string"},
                },
                "required": ["key", "name", "question"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["questions"],
    "additionalProperties": False,
}


def parse_likely(raw: dict[str, Any], known: Mapping[str, str]) -> list[Likely] | None:
    """The questions that can be shown, worst first, one per topic; None for an answer with no
    list, or whose every question was unusable, so the ladder's repair gets its chance."""
    items = raw.get("questions")
    if not isinstance(items, list):
        return None
    out: dict[str, Likely] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        asked = questions.plain_question(item.get("question"))
        key = item.get("key")
        topic = (
            (key, known[key])
            if isinstance(key, str) and key in known
            else named_topic(item.get("name"), dict(known))
        )
        if asked is None or topic is None or topic[0] in out:
            continue
        out[topic[0]] = Likely(key=topic[0], topic=topic[1], question=asked)
    if items and not out:
        return None
    return list(out.values())[:MAX_LIKELY]


def prompt_for(
    context: ScriptContext, description: str, known: Mapping[str, str], settled: list[str]
) -> str:
    script = script_text(context.saved) if context.saved is not None else ""
    parts = [
        ("The business", description),
        ("This call", "It answers a caller." if not context.placed else "It calls the person."),
        ("What it is for", "\n".join(p for p in (context.goal, context.main_task) if p.strip())),
        ("The script", script[:PART_CHARS]),
        (
            "What is known",
            "\n".join([*context.brief.facts, context.situation, context.documents])[:PART_CHARS],
        ),
        ("Already settled by the owner", "\n".join(settled)),
        ("Known topics", "\n".join(f"- {key}: {label}" for key, label in known.items())),
    ]
    return redact(
        "\n\n".join(f"{title.upper()}\n{body.strip() or '(nothing)'}" for title, body in parts)
    ).text


async def _changed_at(
    tenant_id: UUID, kind: questions.HolderKind, holder_id: UUID
) -> datetime | None:
    """When the script was last changed, or None for one as it was first saved."""
    column = "campaign_id" if kind == "campaign" else "inbound_line_id"
    async with tenant_session(tenant_id) as session:
        saves = (
            await session.execute(
                text(f"SELECT count(*), max(created_at) FROM script_versions WHERE {column} = :h"),
                {"h": holder_id},
            )
        ).one()
    changed: datetime | None = saves[1] if saves[0] > 1 else None
    return changed


async def find_likely_questions(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Find and store one script's likely questions; returns the outcome it logged."""
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    kind: questions.HolderKind = "campaign" if payload["kind"] == "campaign" else "line"
    holder_id = UUID(str(payload["holder_id"]))
    changed = await _changed_at(tenant_id, kind, holder_id)
    due = None if changed is None else changed + timedelta(seconds=SETTLE_S)
    if due is not None and due > datetime.now(UTC):
        # Keyed by the instant, so every save of one stretch of work ends in the same one job.
        await enqueue(
            JOB_NAME,
            payload,
            job_id=job_id_for(JOB_NAME, str(holder_id), due.isoformat()),
            _defer_until=due,
        )
        return "deferred"
    outcome = await _find(
        tenant_id,
        kind,
        holder_id,
        # The first reading is for an owner who has just seen the script written; a later one
        # follows a change nobody waits on (`model_tiers.MODEL_CALLS`).
        flex=None if changed is None else FlexAllowance("likely_questions_again"),
    )
    log.info(
        "likely_questions_read",
        extra={"tenant_id": str(tenant_id), "holder_id": str(holder_id), "outcome": outcome},
    )
    return outcome


async def _find(
    tenant_id: UUID, kind: questions.HolderKind, holder_id: UUID, *, flex: FlexAllowance | None
) -> str:
    async with tenant_session(tenant_id) as session:
        if not await account_content_may_reach_models(session, tenant_id=tenant_id):
            return "no_consent"
        try:
            await require_ai_assist(session, tenant_id=tenant_id)
        except ProblemError:
            return "no_allowance"
        settled = await questions.settled_questions(session)
        language = await read_language(session, tenant_id)
    leg = google_assist_leg()
    if not leg.serves_dashboard:
        return "no_model"
    try:
        context = await holder_context(tenant_id, kind, holder_id, asked=False)
    except ProblemError:
        return "gone"
    if context.saved is None:
        return "no_script"
    known = await known_topics(tenant_id)
    description, _vertical = await business_context(tenant_id)
    try:
        answer: JsonAnswer[list[Likely]] = await ask_json(
            prompt_for(context, description, known, settled),
            asked_in(SYSTEM_PROMPT, language, "each question"),
            parse=lambda raw: parse_likely(raw, known),
            azure_format={
                "type": "json_schema",
                "json_schema": {"name": "likely_questions", "strict": True, "schema": _SCHEMA},
            },
            tenant_leg=leg,
            max_tokens=MAX_TOKENS,
            task="likely_questions",
            timeout_s=TIMEOUT_S,
            health_leg="teach",
            gemini_only=True,
            flex=flex,
        )
    except ProblemError as refused:
        async with tenant_session(tenant_id) as session:
            await crm_assist.meter_refusal(
                session, tenant_id=tenant_id, refusal=refused, feature=ASSIST_FEATURE_KB_TEACH
            )
        return "refused"
    async with tenant_session(tenant_id) as session:
        await crm_assist.meter_earlier(
            session, tenant_id=tenant_id, earlier=answer.earlier, feature=ASSIST_FEATURE_KB_TEACH
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=answer,
            feature=ASSIST_FEATURE_KB_TEACH,
            model=answer.model,
            service_tier=answer.service_tier,
        )
        await questions.store_likely(
            session, tenant_id=tenant_id, holder_id=holder_id, found=answer.value
        )
    return f"found_{len(answer.value)}"


__all__ = ["JOB_NAME", "SYSTEM_PROMPT", "find_likely_questions", "parse_likely", "prompt_for"]
