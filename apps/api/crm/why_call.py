"""Why one call is placed, from its own facts: which sentence the person hears first
(`whyb_shared.spoken_style.CallWhy`) and what the agent is told of the call it follows (D-1170).

Every call placed because of another call is described here, so a call back, a missed caller rung
back, a Follow-up and Call again say the same true things of it. Nothing here guesses: a call that
follows none we can name carries no reason, and the agent's opening then says only who is calling.

What is told is our summary of THAT call and what it left to do, redacted, never a transcript and
never another call with the person: remembering those is the owner's switch (`caller_memory`).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_clock import dated, when_was
from whyb_shared.engine import call_variable_value
from whyb_shared.spoken_style import CallWhy

from apps.api.crm.cut_short import cut_short_sql

#: The most of the summary and of the next step that is told, so both fit `CALL_REASON_MAX` beside
#: the reason itself.
SUMMARY_CHARS: Final = 300
LEFT_TO_DO_CHARS: Final = 120

SENTENCE_END: Final = re.compile(r"(?<=[.!?\u0964])\s+")


def whole_sentences(words: str, limit: int) -> str:
    """As many whole sentences of `words` as fit in `limit`, so an agent is never told half of one
    and takes it for the whole. A first sentence longer than that is cut on a word."""
    line = " ".join(words.split())
    kept = ""
    for sentence in SENTENCE_END.split(line):
        longer = f"{kept} {sentence}".strip()
        if len(longer) > limit:
            break
        kept = longer
    return kept or call_variable_value(line, limit)


BROKE_OFF: Final = "That call broke off before it was finished, through a fault of ours."

_CALL_SQL: Final = text(
    "SELECT COALESCE(c.started_at, c.created_at) AS at, c.direction, c.status, "
    "c.outcome_tag, c.summary, c.next_step, c.next_step_by, "
    f"{cut_short_sql('c')} AS cut FROM calls c WHERE c.id = :cid"
)


@dataclass(frozen=True, slots=True)
class FollowedCall:
    """The call this one follows: why that makes us ring, and what to tell the agent of it."""

    why: CallWhy | None
    told: str


def told_of(
    *,
    at: datetime | None,
    summary: str | None,
    next_step: str | None,
    next_step_by: str | None,
    cut: bool,
) -> str:
    """What was said on the earlier call, how long ago, where it stopped and what was left, as one
    line; empty when none of it is known. `at`: when it was. A "tomorrow" in it carries its date
    (`call_clock.dated`): the call may be placed minutes later."""
    # Imported here: `crm.service` reads this module for Call again.
    from apps.api.crm.service import redacted_summary

    def of_then(words: str | None) -> str:
        said = redacted_summary(words) or ""
        return dated(said, at) if at is not None else said

    ago = f", {when_was(at, datetime.now(UTC))}" if at is not None else ""
    said = of_then(summary)
    told = f"On that call{ago}: {whole_sentences(said, SUMMARY_CHARS)}"
    parts = [told] if said.strip() else []
    if cut:
        parts.append(BROKE_OFF)
    left = of_then(next_step)
    if left.strip() and next_step_by != "nobody":
        parts.append(f"Left to do: {whole_sentences(left, LEFT_TO_DO_CHARS)}")
    return " ".join(part if part[-1] in ".!?" else f"{part}." for part in parts)


def why_after(*, direction: str, status: str, outcome: str | None, cut: bool) -> CallWhy | None:
    """The reason a call that ended like this gives for the next one; None when it was ours and
    nobody answered, which is nothing to tell the person about."""
    if cut:
        return "cut_short"
    if direction == "inbound" and (status != "completed" or outcome == "missed"):
        return "missed"
    if status == "completed" and outcome != "missed":
        return "follow_up"
    return None


async def followed_call(session: AsyncSession, call_id: UUID | None) -> FollowedCall | None:
    """The call `call_id`, or None when there is none on this account."""
    if call_id is None:
        return None
    row: Any = (await session.execute(_CALL_SQL, {"cid": call_id})).first()
    if row is None:
        return None
    return FollowedCall(
        why=why_after(
            direction=str(row.direction),
            status=str(row.status),
            outcome=row.outcome_tag,
            cut=bool(row.cut),
        ),
        told=told_of(
            at=row.at,
            summary=row.summary,
            next_step=row.next_step,
            next_step_by=row.next_step_by,
            cut=bool(row.cut),
        ),
    )


__all__ = [
    "BROKE_OFF",
    "SENTENCE_END",
    "FollowedCall",
    "followed_call",
    "told_of",
    "whole_sentences",
    "why_after",
]
