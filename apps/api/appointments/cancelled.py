"""What the business is told when somebody cancels their booking on a call (D-1370).

It goes the ways a booking made on a call does: the owner's email and WhatsApp and the team's
addresses once the call is written up (`team_alerts/service.queue_after_call`), and the bell, the
computer and the phone (`crm/attention.bookings_cancelled`).
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import moment_words

from apps.api.tenancy.own_words import words_for

#: The reason's kind on an alert about the call (`team_alerts.reason_label`).
CANCELLED: Final = "booking_cancelled"

_ON_THIS_CALL_SQL: Final = text(
    "SELECT DISTINCT a.starts_at FROM appointment_steps s "
    "JOIN appointments a ON a.id = s.appointment_id WHERE s.call_id = :call "
    "AND s.kind = 'cancelled' AND s.by_kind = 'caller' AND a.state = 'cancelled' "
    "ORDER BY a.starts_at"
)


async def reasons(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> list[dict[str, Any]]:
    """The reason to tell the business of this call, when a booking was cancelled on it and is
    cancelled still. Times and the business's own word only: whose it was stands on the alert."""
    at = (await session.execute(_ON_THIS_CALL_SQL, {"call": call_id})).scalars().all()
    if not at:
        return []
    booking = (await words_for(session, tenant_id)).booking
    return [
        {
            "kind": CANCELLED,
            "label": f"Cancelled their {booking}",
            "values": [moment_words(one) for one in at],
        }
    ]


def only_cancelled(why: list[dict[str, Any]]) -> bool:
    """Whether a cancelled booking is all this alert is about: nobody waits for a call back."""
    return bool(why) and all(one.get("kind") == CANCELLED for one in why)


__all__ = ["CANCELLED", "only_cancelled", "reasons"]
