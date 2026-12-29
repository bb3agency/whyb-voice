"""Tell the owner a campaign finished (D-1048, W5.2): a bell item and an email.

Queued by the dispatcher in the transaction that writes the campaign `completed`
(`workers/campaign_dispatch._settle_finished_campaign`), keyed on the campaign and its finish
instant, so a re-run tick never queues it twice and a repeat that finishes again is told
again. The figures are the campaign's own results (`campaigns/results.summary`): people
tried, people who became a lead, how many reached the campaign's own goal when it has one,
and people whose latest answered call booked a call back.
No phone number and no caller's name is in either the bell item or the email.

WhatsApp is not offered: our WhatsApp account has no approved template for this message, and
the hot-lead template carries only a reason (`workers/whatsapp._compose_variables`).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.display import display_count
from apps.api.core.owner_text import counted
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy.caller_words import CallerWords

JOB: Final = "notify_campaign_finished"
KIND: Final = "campaign_finished"


def dedupe_key(campaign_id: UUID, finished_at: datetime) -> str:
    return f"campaign-finished:{campaign_id}:{finished_at.isoformat()}"


async def queue(session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID) -> bool:
    """In the caller's transaction, beside the `completed` write. `updated_at` is the finish
    instant: the dispatcher's UPDATE wrote it in this same transaction."""
    finished_at = (
        await session.execute(
            text("SELECT updated_at FROM campaigns WHERE id = :cid"), {"cid": campaign_id}
        )
    ).scalar_one()
    queued = await enqueue_outbox_once(
        session,
        job=JOB,
        payload={
            "tenant_id": str(tenant_id),
            "campaign_id": str(campaign_id),
            "finished_at": finished_at.isoformat(),
        },
        dedupe_key=dedupe_key(campaign_id, finished_at),
    )
    return queued is not None


def figures(result: dict[str, Any]) -> tuple[int, int, int]:
    """(called, became a lead, asked for a call back) from `campaigns/results.summary`."""
    tags = result.get("outcome_tags") or {}
    return (
        int(result.get("tried") or 0),
        int(result.get("interested_leads") or 0),
        int(tags.get("call_back_booked") or 0),
    )


@dataclass(frozen=True, slots=True)
class Heard:
    """What a campaign that played a message has to say: nobody spoke, so there is no more."""

    called: int
    answered: int
    all_of_it: int


def heard(result: dict[str, Any]) -> Heard | None:
    played = result.get("played")
    if not played:
        return None
    return Heard(
        int(result.get("tried") or 0),
        int(result.get("people_answered") or 0),
        int(played["heard_all"]),
    )


def heard_title(name: str, said: Heard) -> str:
    return (
        f"{_label(name)} finished: {counted(said.called, 'person', 'people')} called, "
        f"{display_count(said.answered)} answered, {display_count(said.all_of_it)} heard the "
        "whole message."
    )


def heard_tiles(said: Heard) -> list[tuple[str, str]]:
    return [
        (display_count(said.called), "person called" if said.called == 1 else "people called"),
        (display_count(said.answered), "answered"),
        (display_count(said.all_of_it), "heard it all"),
    ]


def goal_reached(result: dict[str, Any]) -> int | None:
    """People whose latest answered call reached the campaign's goal; None while it has
    none (`campaigns/results._goal_counts`)."""
    goal = result.get("goal")
    return int(goal.get("reached") or 0) if isinstance(goal, dict) else None


def title(
    name: str,
    numbers: tuple[int, int, int],
    words: CallerWords,
    *,
    goal: int | None = None,
    cut_short: int = 0,
) -> str:
    """The campaign's own goal is counted when it has one: what it set out to do is the
    figure its owner reads first, whatever the business."""
    called, leads, call_backs = numbers
    label = _label(name)
    reached = "" if goal is None else f"{display_count(goal)} reached the goal, "
    return (
        f"{label} finished: {counted(called, 'person', 'people')} called, "
        f"{counted(leads, words.new_lead, words.new_leads)}, {reached}"
        f"{counted(call_backs, 'call-back', 'call-backs')} asked for."
        + (f" We cut {counted(cut_short, 'call', 'calls')} short." if cut_short else "")
    )


def _label(name: str) -> str:
    return " ".join(name.split())[:80] or "Your campaign"


def tiles(
    numbers: tuple[int, int, int], words: CallerWords, *, goal: int | None = None
) -> list[tuple[str, str]]:
    """The email's three numbers: called, who became a lead, and the campaign's own goal, or the
    call-backs asked for where it has none."""
    called, leads, call_backs = numbers
    last = (
        (display_count(goal), "reached the goal")
        if goal is not None
        else (display_count(call_backs), "call-back" if call_backs == 1 else "call-backs")
    )
    return [
        (display_count(called), "person called" if called == 1 else "people called"),
        (display_count(leads), words.new_lead if leads == 1 else words.new_leads),
        last,
    ]


def lines(name: str, numbers: tuple[int, int, int], *, cut_short: int = 0) -> list[str]:
    """What stands over the numbers: the campaign, and what the three do not say."""
    call_backs = numbers[2]
    more = [
        f"{counted(call_backs, 'person', 'people')} asked for a call back." if call_backs else "",
        f"We cut {counted(cut_short, 'call', 'calls')} short." if cut_short else "",
    ]
    return [_label(name), *([said] if (said := " ".join(filter(None, more))) else [])]


__all__ = [
    "JOB",
    "KIND",
    "dedupe_key",
    "figures",
    "goal_reached",
    "heard",
    "heard_tiles",
    "heard_title",
    "lines",
    "queue",
    "tiles",
    "title",
]
