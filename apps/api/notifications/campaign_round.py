"""Tell the owner everyone on a campaign has been called once (D-1315): a bell item, an email and
a WhatsApp message, while the campaign goes on trying whoever did not answer.

The dispatcher marks the moment (`mark`) in the transaction that finds nobody left uncalled, and
queues the message there, so it is sent once for a run of the campaign however often the tick
looks. People added after that moment do not send it again; a campaign started again with people
never called does (`campaigns/service.launch_campaign` clears the mark).

A campaign with nobody left to try is finished at the same moment. Its owner gets the finished
email (`notifications/campaign_finished`), so only the WhatsApp message goes from here. One that
repeats waits for its next run and gets no such email: all of it goes from here.

The figures are the campaign's own results (`campaigns/results.summary`). No phone number and no
caller's name is in any of the three.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.display import display_count
from apps.api.compliance.pacing import RECENTLY_CALLED_RULE
from apps.api.core.owner_text import counted
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy.caller_words import CallerWords

JOB: Final = "notify_campaign_first_round"
WHATSAPP_JOB: Final = "send_campaign_round_whatsapp"
KIND: Final = "campaign_first_round"

#: The person `cc` was reached lately by another campaign or call, so this one leaves them for
#: days yet ("Skip people called recently"). `IS TRUE`, because somebody never claimed has neither
#: a rule nor a time, and `NOT` of an unknown would count them as called.
HELD_SQL: Final = (
    f"((cc.status = 'pending' AND cc.included AND cc.waiting_rule = '{RECENTLY_CALLED_RULE}' "
    "AND cc.next_attempt_at > now()) IS TRUE)"
)

#: Somebody on the campaign `c` has still to have their first call, or is on it now. Not one it
#: holds for days: every list shares people with another, and the owner would be told of a round
#: a week after it ended.
UNCALLED_SQL: Final = (
    "EXISTS (SELECT 1 FROM campaign_contacts cc WHERE cc.campaign_id = c.id "
    f"AND ((cc.status = 'pending' AND cc.included AND cc.attempts = 0 AND NOT {HELD_SQL}) "
    "OR (cc.status = 'dialing' AND cc.attempts <= 1)))"
)

_MARK = text(
    "UPDATE campaigns c SET first_round_at = now() "
    "WHERE c.id = :cid AND c.first_round_at IS NULL AND c.status IN "
    "('running', 'completed', 'scheduled') "
    "AND EXISTS (SELECT 1 FROM campaign_contacts cc WHERE cc.campaign_id = c.id "
    f"AND cc.last_call_id IS NOT NULL) AND NOT {UNCALLED_SQL} RETURNING c.first_round_at"
)


@dataclass(frozen=True, slots=True)
class Round:
    calls: int
    called: int
    answered: int
    interested: int
    call_backs: int
    asked_to_stop: int
    #: People who did not answer and are called again.
    again: int
    tries: int
    #: People not called yet because they were reached lately (`HELD_SQL`).
    held: int = 0
    #: Who heard the whole message, on a campaign that plays one; None when its agent talks.
    heard_all: int | None = None


async def mark(session: AsyncSession, *, campaign_id: UUID) -> datetime | None:
    """Date the end of the first round, once. None when it is not over, or was dated before."""
    return (await session.execute(_MARK, {"cid": campaign_id})).scalar_one_or_none()


def dedupe_key(campaign_id: UUID, at: datetime) -> str:
    return f"campaign-round:{campaign_id}:{at.isoformat()}"


async def queue(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, at: datetime, over: bool
) -> None:
    """In the transaction that marked it. `over`: nobody is left to try, so it finished too."""
    await enqueue_outbox_once(
        session,
        job=JOB,
        payload={
            "tenant_id": str(tenant_id),
            "campaign_id": str(campaign_id),
            "at": at.isoformat(),
            "over": over,
        },
        dedupe_key=dedupe_key(campaign_id, at),
    )


async def queue_whatsapp(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, at: datetime
) -> None:
    """Once the alert gate says send, or its quiet hours are over."""
    await enqueue_outbox_once(
        session,
        job=WHATSAPP_JOB,
        payload={"tenant_id": str(tenant_id), "campaign_id": str(campaign_id)},
        dedupe_key=f"campaign-round-whatsapp:{campaign_id}:{at.isoformat()}",
    )


def figures(result: dict[str, Any], *, again: int, tries: int, held: int = 0) -> Round:
    """From `campaigns/results.summary`."""
    tags = result.get("outcome_tags") or {}
    played = result.get("played")
    return Round(
        heard_all=int(played["heard_all"]) if played else None,
        calls=int(result.get("calls") or 0),
        called=int(result.get("tried") or 0),
        answered=int(result.get("people_answered") or 0),
        interested=int(result.get("interested_leads") or 0),
        call_backs=int(tags.get("call_back_booked") or 0),
        asked_to_stop=int(result.get("opt_outs") or 0),
        again=again,
        tries=tries,
        held=held,
    )


def label(name: str) -> str:
    return " ".join(name.split())[:80] or "Your campaign"


def title(name: str, said: Round, words: CallerWords) -> str:
    if said.heard_all is not None:
        return (
            f"{label(name)}: everyone called once. {counted(said.answered, 'person', 'people')} "
            f"answered, {display_count(said.heard_all)} heard the whole message."
        )
    return (
        f"{label(name)}: everyone called once. {counted(said.answered, 'person', 'people')} "
        f"answered, {counted(said.interested, words.new_lead, words.new_leads)}, "
        f"{counted(said.call_backs, 'call-back', 'call-backs')} booked."
    )


def lines(name: str, said: Round) -> list[str]:
    if said.again:
        who = counted(said.again, "person", "people")
        rest = f"{who} did not answer. We are calling them again, up to {said.tries} calls each."
    else:
        rest = "Nobody is left to call again."
    if not said.held:
        return [label(name), rest]
    held = counted(said.held, "person was", "people were")
    return [label(name), rest, f"{held} called lately, so we call them later."]


def tiles(said: Round) -> list[tuple[str, str]]:
    return [
        (display_count(said.called), "person called" if said.called == 1 else "people called"),
        (display_count(said.answered), "answered"),
        (display_count(said.call_backs), "call-back" if said.call_backs == 1 else "call-backs")
        if said.heard_all is None
        else (display_count(said.heard_all), "heard it all"),
    ]


def facts(said: Round, words: CallerWords) -> list[tuple[str, str]]:
    if said.heard_all is not None:
        return [
            ("Calls made", display_count(said.calls)),
            ("To call again", display_count(said.again)),
        ]
    new_leads = words.new_leads
    return [
        ("Calls made", display_count(said.calls)),
        (new_leads[:1].upper() + new_leads[1:], display_count(said.interested)),
        ("To call again", display_count(said.again)),
        ("Asked not to be called", display_count(said.asked_to_stop)),
    ]


def whatsapp_variables(name: str, said: Round) -> tuple[str, ...]:
    """`ops/admin_whatsapp_templates.json`, `campaign_round`."""
    return (
        label(name),
        display_count(said.calls),
        display_count(said.answered),
        display_count(said.interested),
        display_count(said.call_backs),
        display_count(said.again),
    )


__all__ = [
    "HELD_SQL",
    "JOB",
    "KIND",
    "UNCALLED_SQL",
    "WHATSAPP_JOB",
    "Round",
    "dedupe_key",
    "facts",
    "figures",
    "label",
    "lines",
    "mark",
    "queue",
    "queue_whatsapp",
    "tiles",
    "title",
    "whatsapp_variables",
]
