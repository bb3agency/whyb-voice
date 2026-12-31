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

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions.schema import PreparedRequest
from apps.api.actions.whatsapp import template_text
from apps.api.crm.swipe import connected_account
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import signup, templates
from apps.api.whatsapp.caller_locale import caller_locale
from apps.api.whatsapp.webhooks import Tap

#: `booked_at`: the confirmation that also says where to come.
BookingMessage = Literal["booked", "booked_at", "reminder", "late", "after"]
#: What each message's buttons stand for, in their order: the payload each is sent with
#: (`appointments.models.MessageAnswer`).
BUTTONS: Final[dict[BookingMessage, tuple[Tap, ...]]] = {
    "booked": (),
    "booked_at": (),
    "reminder": ("coming", "new_time", "cancel"),
    "late": ("new_time", "no"),
    "after": ("call_me", "no"),
}
#: The standard template that says each (`templates.BOOKING`).
PURPOSES: Final[dict[BookingMessage, str]] = {
    "booked": "booking_note",
    "booked_at": "booking_place",
    "reminder": "booking_reminder",
    "late": "booking_missed",
    "after": "booking_after",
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


def _standard(purpose: str) -> templates.StandardTemplate:
    return next(t for t in templates.BOOKING if t.purpose == purpose)


def _values(standard: templates.StandardTemplate, details: Details) -> list[str]:
    """One value per detail of the template, in its order."""
    known = {
        templates.BUSINESS_NAME_VARIABLE: details.business,
        templates.BOOKING_TIME_VARIABLE: details.when,
        templates.BUSINESS_ADDRESS_VARIABLE: details.address,
        templates.BUSINESS_PHONE_VARIABLE: details.phone,
    }
    return [template_text(known[label]) for label in standard.variables]


def language_for(message: BookingMessage, *, agent_language: str | None) -> str:
    """The Meta code this message is written in for a caller of this agent, else English."""
    return caller_locale(
        _standard(PURPOSES[message]).bodies, call_language=None, agent_language=agent_language
    )


def preview(message: BookingMessage, *, language: str, details: Details) -> Preview:
    """The message in WHYB Voice's words. A detail nobody knows yet stands as its name."""
    standard = _standard(PURPOSES[message])
    code = language if language in standard.bodies else templates.FALLBACK_LANGUAGE
    return Preview(
        title=standard.titles[code],
        body=_filled(standard.bodies[code], standard, details),
        buttons=standard.replies[code],
    )


def _filled(body: str, standard: templates.StandardTemplate, details: Details) -> str:
    for place, value in enumerate(_values(standard, details), start=1):
        body = body.replace("{{" + str(place) + "}}", value or f"[{standard.variables[place - 1]}]")
    return body


async def readiness(session: AsyncSession, message: BookingMessage) -> cm.Readiness:
    """Whether this client's own WhatsApp can carry it now, and through what. A key pasted from
    another company cannot: its templates are not ours to write, and no tap of theirs reaches us.

    While Meta has not approved the confirmation with the address, the one without it goes."""
    ready = await cm.through_meta(session, PURPOSES[message])
    if ready is None:
        return cm.Readiness("provider_setup" if await cm.keys(session) else "not_connected")
    if message == "booked_at" and not ready.routes:
        plain = await cm.through_meta(session, PURPOSES["booked"])
        if plain is not None and plain.routes:
            return plain
    return ready


async def _goes_as(
    session: AsyncSession, message: BookingMessage, *, agent_language: str | None
) -> cm.Route | None:
    ready = await readiness(session, message)
    return cm.choose(ready, call_language=None, agent_language=agent_language)


async def language_sent(
    session: AsyncSession, message: BookingMessage, *, agent_language: str | None
) -> str:
    """The language it goes in now to a caller of this agent; before Meta lets it go, the one it
    will."""
    route = await _goes_as(session, message, agent_language=agent_language)
    return route.language if route else language_for(message, agent_language=agent_language)


async def sent_as(
    session: AsyncSession, message: BookingMessage, *, language: str, details: Details
) -> Preview:
    """The message as it goes now, in the words the owner may have given it and through the
    template that carries it; before Meta lets it go, in ours."""
    route = await _goes_as(session, message, agent_language=language)
    ours = preview(message, language=language, details=details)
    if route is None or route.purpose is None:
        return ours
    held = (
        await session.execute(
            text(
                "SELECT header, body, button FROM whatsapp_templates "
                "WHERE account_id = :a AND name = :n AND language = :l"
            ),
            {"a": route.account_id, "n": route.template, "l": route.language},
        )
    ).first()
    if held is None:
        return ours
    standard = _standard(route.purpose)
    texts = (held.button or {}).get("texts")
    return Preview(
        title=str(held.header or ""),
        body=_filled(str(held.body), standard, details),
        buttons=tuple(str(one) for one in texts) if texts else ours.buttons,
    )


async def ensure_submitted(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Send Meta the ready-made messages this client's connected WhatsApp still lacks: an account
    connected before the bookings had any. True when they were queued."""
    account = await connected_account(session)
    if account is None or not await templates.standard_owed(
        session, tenant_id=tenant_id, account_id=account.id
    ):
        return False
    await signup.queue_templates(session, account_id=account.id, tenant_id=tenant_id, again=True)
    return True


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
    return await cm.prepare(
        session,
        tenant_id=tenant_id,
        route=route,
        to_e164=to_e164,
        # The template the route names, which for `booked_at` may be the one without an address.
        values=_values(_standard(route.purpose or PURPOSES[message]), details),
        reply_payloads=BUTTONS[message],
    )


__all__ = [
    "BUTTONS",
    "PURPOSES",
    "BookingMessage",
    "Details",
    "Preview",
    "Tap",
    "ensure_submitted",
    "language_for",
    "language_sent",
    "prepare",
    "preview",
    "readiness",
    "sent_as",
]
