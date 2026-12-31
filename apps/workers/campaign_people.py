"""Whom one campaign rings, read by a model from its owner's own words (D-1373).

Asked only on an account whose calls were read as calls to other businesses and whose trade brings
health or danger rules to a call with the public (`campaigns/people_read.asks_whom`): on every
other account the answer would change nothing. One small request for each campaign and each change
of its main task, metered as the script writing it is part of. Left unasked or unanswered, the
campaign keeps the rules.
"""

from __future__ import annotations

import json
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.agents.assist_leg import account_assist_leg
from apps.api.agents.business_fit import business_fit
from apps.api.billing.ai_quota import read_ai_quota
from apps.api.campaigns.people_read import (
    PEOPLE_READ_KEY,
    CampaignPeople,
    asks_whom,
    campaign_people,
)
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.first_run.reading import PEOPLE_KINDS, PEOPLE_KINDS_MEANING, PeopleKind
from apps.workers.script_assist import JsonAnswer, ask_json

log = get_logger(__name__)

#: One request's budget: a few words in, one word out.
TIMEOUT_S: Final = 30.0

INSTRUCTION: Final = (
    "You read what one calling campaign is for, in its owner's own words, in any language, and say "
    "who the people it rings are to the business. people_kind is one of: "
    + PEOPLE_KINDS_MEANING
    + ". Judge only by whom the campaign rings, never by the business's trade or by whom its other "
    "calls are to: a company that sells to clinics rings clinic owners in one campaign and may "
    'ring patients in another. Return ONLY JSON: {"people_kind": "..."}.'
)

_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_campaign_people",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {"people_kind": {"type": "string", "enum": list(PEOPLE_KINDS)}},
            "required": ["people_kind"],
            "additionalProperties": False,
        },
    },
}


def request_text(people: CampaignPeople) -> str:
    return (
        f"The account's calls in general are to: {people.account_people or 'other businesses'}\n"
        f"The campaign's name: {people.name}\n"
        f"What the campaign is for:\n{people.words}"
    )


def parsed(raw: dict[str, Any]) -> PeopleKind | None:
    """The kind named; None, which is no answer, for a word that is none of them."""
    said = raw.get("people_kind")
    return next((kind for kind in PEOPLE_KINDS if kind == said), None)


async def read_campaign_people(tenant_id: UUID, campaign_id: UUID, *, asked: bool) -> None:
    """Read whom the campaign rings where that matters and its words have not been read. `asked`:
    somebody asked for its script to be written, so its words go to a model anyway; a pass nobody
    asked for reads them only while Pip is on."""
    from apps.workers.script_writer import meter

    async with tenant_session(tenant_id) as session:
        if not asks_whom(await business_fit(session, tenant_id)):
            return
        people = await campaign_people(session, campaign_id)
        if people is None or people.kind is not None or not people.words:
            return
        allowed = asked or await account_content_may_reach_models(session, tenant_id=tenant_id)
        quota = await read_ai_quota(session, tenant_id=tenant_id)
        leg = await account_assist_leg(session)
    if not allowed or quota.at_ceiling or quota.platform_paused:
        return
    spent: JsonAnswer[PeopleKind] | ProblemError
    try:
        spent = await ask_json(
            request_text(people),
            INSTRUCTION,
            parse=parsed,
            azure_format=_FORMAT,
            tenant_leg=leg,
            max_tokens=100,
            task="campaign_people",
            timeout_s=TIMEOUT_S,
        )
    except ProblemError as refused:
        log.info("campaign_people_unread", extra={"reason": refused.code})
        spent = refused
    async with tenant_session(tenant_id) as session:
        await meter(session, tenant_id, [spent])
        if isinstance(spent, ProblemError):
            return
        await session.execute(
            text(
                "UPDATE campaigns SET script_heal_fixed = script_heal_fixed || "
                "jsonb_build_object(CAST(:key AS text), CAST(:held AS jsonb)) WHERE id = :c"
            ),
            {
                "key": PEOPLE_READ_KEY,
                "held": json.dumps({"kind": spent.value, "of": people.digest}),
                "c": campaign_id,
            },
        )


__all__ = ["INSTRUCTION", "parsed", "read_campaign_people", "request_text"]
