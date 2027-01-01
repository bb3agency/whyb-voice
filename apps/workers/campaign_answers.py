"""What a campaign call's person answered, from the after-call reading to the call's row (D-1413).

The question rides the reading every call already has (`whyb_shared.call_answer`); here is what is
asked of which call, and what becomes of the answer: held against the rest of the reading, its
reason filed under the campaign's own list, and kept redacted beside the reading it came from.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_answer import AnswerBrief, CallAnswer, consistent_answer, lines_of
from whyb_shared.extraction import ExtractionOutput, said_no

from apps.api.campaigns import answer_reasons
from apps.api.db.session import tenant_session
from apps.workers.gap_topics import named_topic
from apps.workers.moments import prompt_line_turns
from apps.workers.redaction import redact


async def brief_of(tenant_id: UUID, call_id: UUID) -> AnswerBrief | None:
    """What the reading of this call is told of its campaign; None for a call of none, and for one
    whose campaign plays a message, which nobody answers."""
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT g.purpose, g.goal, g.answer_reasons FROM calls c "
                    "JOIN campaigns g ON g.id = c.campaign_id "
                    "WHERE c.id = :cid AND c.played_s IS NULL AND NOT g.plays_message"
                ),
                {"cid": call_id},
            )
        ).first()
    if row is None:
        return None
    return AnswerBrief(
        purpose=str(row[0] or ""),
        goal=str(row[1] or ""),
        reasons=answer_reasons.offered(answer_reasons.parsed(row[2])),
    )


async def settled(
    tenant_id: UUID, call_id: UUID, extraction: ExtractionOutput, turns: Sequence[Any]
) -> dict[str, Any] | None:
    """The answer as the call's row keeps it; None when the reading gave none. Its reason is filed
    in a transaction of its own: the campaign's row is never held beside the call's."""
    answer = consistent_answer(
        extraction.campaign_answer,
        goal_reached=extraction.goal_reached,
        refused=said_no(extraction.refusal_reason),
        plainly_refused=extraction.refusal_reason == "not_interested",
        callback_requested=extraction.callback_requested,
    )
    if answer is None:
        return None
    return {
        "group": answer.group,
        "because": answer.because,
        # Model prose from the raw transcript, kept as `calls.goal_reason` is.
        "why": redact(answer.why).text or None,
        "reason": await _filed(tenant_id, call_id, answer),
        "again_on": answer.again_on,
        "turns": lines_of(answer, prompt_line_turns(turns)),
    }


async def _filed(tenant_id: UUID, call_id: UUID, answer: CallAnswer) -> str | None:
    if answer.reason_key is not None or answer.reason_name is None:
        return answer.reason_key
    async with tenant_session(tenant_id) as session:
        campaign_id = await session.scalar(
            text("SELECT campaign_id FROM calls WHERE id = :cid"), {"cid": call_id}
        )
        if campaign_id is None:
            return None
        known = {
            r.key: r.label
            for r in await answer_reasons.read(session, campaign_id)
            if r.group == answer.group
        }
        plain = redact(answer.reason_name).text
        named = named_topic(plain, known) if plain == answer.reason_name else None
        if named is None:
            return None
        return await answer_reasons.file_under(
            session, campaign_id=campaign_id, group=answer.group, key=named[0], label=named[1]
        )


async def store(session: AsyncSession, call_id: UUID, answer: dict[str, Any]) -> None:
    """Beside the reading, in its transaction."""
    await session.execute(
        text(
            "UPDATE call_extractions SET campaign_answer = CAST(:answer AS jsonb) "
            "WHERE call_id = :cid"
        ),
        {"cid": call_id, "answer": json.dumps(answer, ensure_ascii=False)},
    )


__all__ = ["brief_of", "settled", "store"]
