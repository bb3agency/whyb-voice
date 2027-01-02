"""Suggest one aim for calling a group of a campaign's people again, and how the agent would open
with a few of them, in one request (D-1413, `campaigns/again_aim`).

- **Gemini only**, redacted, and only while the account lets Pip read its callers' words
  (`gap_topics`' rules, for the same reason): the input is what callers said.
- **What the model sees**: the campaign's purpose and goal, its own reasons with how many gave
  each, counted here, a few people's redacted lines, and the business's own facts, which are there
  to check a claim against and not to sell from.
- **What is refused**: an aim or an opening with a figure nothing above holds, one a campaign's own
  words would be refused for, or one too long. An aim that cannot be used leaves the owner's box
  empty; an opening that cannot only loses that example.
- **Metered** against the client's AI allowance. Two reasons that say the same are put under one
  (`answer_reasons.join`) from the same answer.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.agents.assist_leg import google_assist_leg
from apps.api.billing.ai_quota import new_assist_ref, require_ai_assist
from apps.api.campaigns import again_aim, answer_reasons, call_again, sorted_people
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.crm import assist as crm_assist
from apps.api.crm.note_language import asked_in, read_language
from apps.api.db.session import tenant_session
from apps.workers.insight_check import unsourced_figures
from apps.workers.lead_fields_draft import business_context
from apps.workers.script_assist import JsonAnswer, ask_json

log = get_logger(__name__)

JOB_NAME: Final = again_aim.JOB
ASSIST_FEATURE_AGAIN_AIM: Final = "campaign_again_aim"
MAX_TOKENS: Final = 700
TIMEOUT_S: Final = 30.0
#: Enough people to see what the undecided are like, few enough to keep the request small.
PEOPLE_READ: Final = 12
EXAMPLES: Final = 3
OPENS_MAX: Final = 240

#: Where the people of each group stand, and what would help them.
_THEY: Final[dict[again_aim.AimedGroup, tuple[str, str]]] = {
    "interested": (
        "Some accepted the offer or asked for its next step, and have not taken that step yet.",
        "take the step they have not taken",
    ),
    "undecided": ("Some heard the offer and left it open.", "decide"),
}

SYSTEM_PROMPT: Final = (
    "A business's phone agent rang a list of people. {they} The business may have the agent ring "
    "those people once more. You see what the campaign is for, the reasons they gave and how many "
    "gave each, and what some of them said. "
    "aim: the one thing the agent should do on that second call that would help most of these "
    "people {help}, as an instruction to the agent: one plain sentence, at most 150 characters. It "
    "starts from what they said: answer what they asked, ask how it went with what they wanted to "
    "check, take away the difficulty they named. Never hurry or press them, never say that time or "
    "places are running out, never offer a price, a discount, a date or a promise that the "
    "business's facts do not state, and never tell the agent to persuade somebody who refused. "
    "openings: for each numbered person marked with *, what the agent would say first once they "
    "are on the line and it has said who is calling: one or two short spoken sentences that pick "
    "up what that person said last time and lead to the aim. Never their name, never a fact "
    "that is not above. "
    "same: pairs of reason keys of one list that mean the same thing, [the one to drop, the one "
    "to keep]; [] when none do. "
    'Return ONLY JSON: {{"aim": string, "openings": [{{"n": the person\'s number, "opens": '
    'string}}], "same": [[key, key]]}}.'
)
_SCHEMA: Final = {
    "type": "object",
    "properties": {
        "aim": {"type": "string"},
        "openings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"n": {"type": "integer"}, "opens": {"type": "string"}},
                "required": ["n", "opens"],
                "additionalProperties": False,
            },
        },
        "same": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
    },
    "required": ["aim", "openings", "same"],
    "additionalProperties": False,
}


@dataclass(frozen=True, slots=True)
class Suggested:
    aim: str
    openings: dict[int, str]
    same: dict[str, str]


def instruction_for(group: again_aim.AimedGroup) -> str:
    they, help_them = _THEY[group]
    return SYSTEM_PROMPT.format(they=they, help=help_them)


def prompt_for(
    description: str,
    brief: str,
    reasons: Sequence[sorted_people.Reason],
    people: Sequence[sorted_people.Person],
    known: Sequence[answer_reasons.Reason],
) -> str:
    counts = "\n".join(f"- {r.label}: {r.count}" for r in reasons) or "(none given)"
    said = "\n".join(
        f"{n}{'*' if n <= EXAMPLES else ''}. {p.why}. Their words: "
        + " / ".join(line.words for line in p.said)
        for n, p in enumerate(people, start=1)
    )
    keys = "\n".join(f"- {r.group}: {r.key} = {r.label}" for r in known) or "(none)"
    return (
        f"The business's facts, only to check what you say:\n{description}\n\n"
        f"The campaign: {brief}\n\nWhy, and how many:\n{counts}\n\n"
        f"Some of them:\n{said}\n\nReason keys:\n{keys}"
    )


def parse(raw: dict[str, Any], *, sources: str, people: int) -> Suggested | None:
    """The answer, held to what code can check; None when its aim cannot be used, so the ladder's
    repair gets its chance."""
    facts = {"all": sources}
    words = raw.get("aim")
    if not isinstance(words, str) or unsourced_figures(words, facts):
        return None
    try:
        aim = call_again.clean_aim(words)
    except ProblemError:
        return None
    openings: dict[int, str] = {}
    found = raw.get("openings")
    for item in found if isinstance(found, list) else []:
        n = item.get("n") if isinstance(item, dict) else None
        opens = " ".join(str(item.get("opens") or "").split()) if isinstance(item, dict) else ""
        if (
            isinstance(n, int)
            and not isinstance(n, bool)
            and 1 <= n <= min(people, EXAMPLES)
            and opens
            and len(opens) <= OPENS_MAX
            and not unsourced_figures(opens, facts)
        ):
            openings.setdefault(n, opens)
    pairs = raw.get("same")
    same = {
        str(pair[0]): str(pair[1])
        for pair in (pairs if isinstance(pairs, list) else [])
        if isinstance(pair, list) and len(pair) == 2
    }
    return Suggested(aim, openings, same)


async def suggest_again_aim(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    campaign_id = UUID(str(payload["campaign_id"]))
    group: again_aim.AimedGroup = "interested" if payload["group"] == "interested" else "undecided"
    try:
        outcome = await _suggest(tenant_id, campaign_id, group, str(payload["of"]))
    except Exception:
        # The owner's box is empty and they write their own; nothing anybody said is logged.
        log.exception("again_aim_crashed", extra={"campaign_id": str(campaign_id)})
        outcome = "failed"
    if outcome != "ready":
        async with tenant_session(tenant_id) as session:
            await again_aim.not_made(session, campaign_id, group)
    log.info("again_aim", extra={"campaign_id": str(campaign_id), "outcome": outcome})
    return outcome


async def _suggest(
    tenant_id: UUID, campaign_id: UUID, group: again_aim.AimedGroup, made_of: str
) -> str:
    async with tenant_session(tenant_id) as session:
        if not await account_content_may_reach_models(session, tenant_id=tenant_id):
            return "no_consent"
        try:
            await require_ai_assist(session, tenant_id=tenant_id)
        except ProblemError:
            return "no_allowance"
        language = await read_language(session, tenant_id)
        campaign = await sorted_people.campaign_of(session, campaign_id)
        seen = await sorted_people.overview(session, campaign)
        people, _total = await sorted_people.page(
            session,
            campaign,
            group=group,
            reason=None,
            limit=PEOPLE_READ,
            offset=0,
            left_to_call=True,
        )
        brief = (
            await session.execute(
                text("SELECT purpose, goal FROM campaigns WHERE id = :cid"), {"cid": campaign_id}
            )
        ).one()
    people = [p for p in people if p.said]
    leg = google_assist_leg()
    if not people:
        return "nobody"
    if not leg.serves_dashboard:
        return "no_model"
    description, _vertical = await business_context(tenant_id)
    reasons = [r for r in seen.groups[group].reasons if r.key != sorted_people.NOT_CLEAR]
    about = ". ".join(str(part).rstrip(".") for part in brief if part) or "not written down"
    prompt = prompt_for(description, about, reasons, people, campaign.reasons)
    try:
        answer: JsonAnswer[Suggested] = await ask_json(
            prompt,
            asked_in(instruction_for(group), language, "each opening"),
            parse=lambda raw: parse(raw, sources=prompt, people=len(people)),
            json_format={
                "type": "json_schema",
                "json_schema": {"name": "again_aim", "strict": True, "schema": _SCHEMA},
            },
            tenant_leg=leg,
            max_tokens=MAX_TOKENS,
            task="again_aim",
            timeout_s=TIMEOUT_S,
            health_leg="script",
            gemini_only=True,
        )
    except ProblemError as refused:
        async with tenant_session(tenant_id) as session:
            await crm_assist.meter_refusal(
                session, tenant_id=tenant_id, refusal=refused, feature=ASSIST_FEATURE_AGAIN_AIM
            )
        return "refused"
    async with tenant_session(tenant_id) as session:
        await crm_assist.meter_earlier(
            session, tenant_id=tenant_id, earlier=answer.earlier, feature=ASSIST_FEATURE_AGAIN_AIM
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=answer,
            feature=ASSIST_FEATURE_AGAIN_AIM,
            model=answer.model,
        )
    async with tenant_session(tenant_id) as session:
        await answer_reasons.join(session, campaign_id, answer.value.same)
        # Somebody erased while the model was answering has no words left, and gets no example.
        here = await sorted_people.people_of(session, campaign, [p.id for p in people[:EXAMPLES]])
        now = datetime.now(UTC).isoformat()
        await again_aim.save(
            session,
            campaign_id,
            group,
            {
                "state": "ready",
                "of": made_of,
                "asked_at": now,
                "at": now,
                "aim": answer.value.aim,
                "examples": [
                    {"contact_id": str(people[n - 1].id), "opens": opens}
                    for n, opens in sorted(answer.value.openings.items())
                    if people[n - 1].id in here and here[people[n - 1].id].said
                ],
            },
        )
    return "ready"


__all__ = [
    "ASSIST_FEATURE_AGAIN_AIM",
    "JOB_NAME",
    "SYSTEM_PROMPT",
    "Suggested",
    "instruction_for",
    "parse",
    "prompt_for",
    "suggest_again_aim",
]
