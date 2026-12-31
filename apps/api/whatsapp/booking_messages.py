"""The WhatsApps a business's booking sends, from the client's own number (docs/APPOINTMENTS.md §8,
D-1400): what each says, whether it can go now, and the request that sends one.

When one goes, and to whom, is `appointments/messages`; this module knows templates and nothing of
bookings. A message is one of WHYB Voice's standard templates (`templates.STANDARD`), submitted for
the client and usable once Meta approves it. Its buttons are Meta's quick replies: a tap comes back
on the webhook with the id of the message it was on, and the payload set here when it was sent.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions.schema import PreparedRequest
from apps.api.whatsapp import caller_messages as cm

#: `booked_at`: the confirmation that also says where to come.
BookingMessage = Literal["booked", "booked_at", "reminder", "late", "after"]
#: What a button stands for, the payload it is sent with (`appointments.models.MessageAnswer`).
Tap = Literal["coming", "new_time", "cancel", "no", "call_me"]

BUTTONS: Final[dict[BookingMessage, tuple[Tap, ...]]] = {
    "booked": (),
    "booked_at": (),
    "reminder": ("coming", "new_time", "cancel"),
    "late": ("new_time", "no"),
    "after": ("call_me", "no"),
}


@dataclass(frozen=True, slots=True)
class Details:
    """What fills the blanks. `when` is already in the message's language."""

    business: str
    when: str
    phone: str
    address: str = ""


@dataclass(frozen=True, slots=True)
class Preview:
    """A message as its reader sees it: `*word*` is bold there, and a line is a line."""

    title: str
    body: str
    buttons: tuple[str, ...]


def language_for(message: BookingMessage, *, agent_language: str | None) -> str:
    """The Meta code this message is written in for a caller of this agent, else English."""
    raise NotImplementedError


def preview(message: BookingMessage, *, language: str, details: Details) -> Preview:
    raise NotImplementedError


async def readiness(session: AsyncSession, message: BookingMessage) -> cm.Readiness:
    """Whether this client's own WhatsApp can carry it now, and through what. A key pasted from
    another company cannot: its templates are not ours to write, and no tap of theirs reaches us."""
    raise NotImplementedError


async def prepare(
    session: AsyncSession,
    message: BookingMessage,
    *,
    tenant_id: UUID,
    route: cm.Route,
    to_e164: str,
    details: Details,
) -> PreparedRequest:
    """The request for `cm.put`, each button carrying its `Tap` as payload. Raises
    `cm.CannotSendError`."""
    raise NotImplementedError


async def ensure_submitted(session: AsyncSession, *, tenant_id: UUID) -> None:
    """Have Meta sent the booking messages this account does not have yet."""
    raise NotImplementedError


__all__ = [
    "BUTTONS",
    "BookingMessage",
    "Details",
    "Preview",
    "Tap",
    "ensure_submitted",
    "language_for",
    "prepare",
    "preview",
    "readiness",
]
