"""Tell the admins that an outside service is running out, has run out, or is fine again (D-1169).

`ops/service_changes` decides that something changed and owes one `outside_service_warnings` row
for it; this sends it. Every admin who has a way switched on gets it by email, by WhatsApp, or
both (`ops/admin_warnings`).

**One message for several services.** A change waits `GATHER` for its neighbours, and then each
admin gets every change they are owed in one message per way (WhatsApp has one for trouble and
one for "fine again", because a template's words are fixed).

**It outlives what it reports on.** No AI writes a word of it. A row in
`outside_service_deliveries` says what reached whom, so a lost job, a mail outage or a WhatsApp
refusal is tried again by `sweep_service_warnings` for a day, and only where it did not arrive. A
warning about the email service is also sent by WhatsApp, and one about WhatsApp by email, even
to an admin who has that way switched off. When calls have stopped and nobody at all would be
told, everybody is emailed.

**The operators' alarm address** (`Settings.alerts_email`) is emailed by `core/alerting` the
moment something is out, with neither the database nor this queue in between, so an admin with that
same address is not emailed that first change a second time.

Ids, states and counts are logged; never an address or a number (hard rule 6).
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from urllib.parse import urlsplit
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.alerting import alert
from apps.api.core.console_links import admin_balances_link
from apps.api.core.logging import get_logger
from apps.api.core.queue import job_try
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.base import uuid7
from apps.api.db.session import untenanted_session
from apps.api.ops.admin_warnings import Channels, TemplateKey, everybody, send_whatsapp
from apps.api.ops.service_changes import ServiceChange, read_change
from apps.workers.email_render import OPERATOR_REASON, Email, product_email
from apps.workers.whatsapp import Destination

log = get_logger(__name__)

#: How long the first change waits, so that a key or a card failing everywhere is one message.
GATHER: Final = timedelta(seconds=20)
#: How far back an undelivered warning is still worth sending. The daily reminder takes over.
KEEP_TRYING: Final = timedelta(hours=24)
#: A claimed send nobody finished (the worker died) is free again after this.
CLAIM: Final = timedelta(minutes=5)
#: The wait after each failed try, doubled each time.
FIRST_WAIT: Final = timedelta(minutes=4)
LONGEST_WAIT: Final = timedelta(hours=2)
#: Tries that reached nobody before the operators' alarm says so.
TRIES_BEFORE_ALARM: Final = 3

#: The services that are themselves a way we warn people, by registry key.
EMAIL_SERVICE: Final = "resend"
WHATSAPP_SERVICE: Final = "whatsapp"

Way = Literal["email", "whatsapp"]


# --- the words ------------------------------------------------------------------------


def _days(days: Any) -> str | None:
    """ "about 7 days", from a number the estimate carries to one decimal."""
    if days is None:
        return None
    whole = int(days)
    if whole < 1:
        return "less than a day"
    return "about 1 day" if whole == 1 else f"about {whole} days"


def _left(change: ServiceChange) -> str:
    parts = [change.left_text or "Not known", _days(change.days_left)]
    return ", ".join(part for part in parts if part)


def _recovered(change: ServiceChange) -> bool:
    """It was out and now answers, though its figure may still be low or not known."""
    return (
        change.from_state == "out" and change.to_state not in {"out", "fine"} and not change.repeat
    )


def _is_trouble(change: ServiceChange) -> bool:
    return change.to_state in {"out", "very_low", "low"}


_LOW_WORDS: Final = {"very_low": "very low", "low": "low"}


def _state_words(change: ServiceChange) -> str:
    if change.to_state == "out":
        if change.why == "key_refused":
            return "refuses our key"
        return "has ended" if change.why == "date_passed" else "has run out"
    low = _LOW_WORDS.get(change.to_state)
    if _recovered(change):
        return f"answers again but is {low}" if low else "answers again"
    return f"is {low}" if low else "is fine again"


def _short_state(change: ServiceChange) -> str:
    if change.to_state == "out":
        return "key refused" if change.why == "key_refused" else "out"
    low = _LOW_WORDS.get(change.to_state)
    if _recovered(change):
        return f"answers again, {low}" if low else "answers again"
    return low or "fine"


def _pay_at(change: ServiceChange) -> str:
    return urlsplit(change.pay_url or "").netloc or "where we bought it"


def _worst_first(changes: Sequence[ServiceChange]) -> list[ServiceChange]:
    order = {"out": 0, "very_low": 1, "low": 2}
    return sorted(
        changes, key=lambda c: (order.get(c.to_state, 3), not c.needed_for_calls, c.name.lower())
    )


def _and(names: Sequence[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def compose_email(changes: Sequence[ServiceChange]) -> Email:
    """One email for everything an admin is owed, the worst first."""
    ordered = _worst_first(changes)
    worst = ordered[0]
    stopped = any(c.calls_stopped for c in ordered)
    if len(ordered) == 1:
        heading = f"{worst.name} {_state_words(worst)}"
        facts = [("Left", _left(worst))]
        if _is_trouble(worst):
            facts.append(("What stops", worst.stops))
            if worst.pay_url:
                facts.append(("Where to pay", worst.pay_url))
    else:
        trouble = [c for c in ordered if _is_trouble(c)]
        heading = (
            f"{_and([c.name for c in ordered])} are fine again"
            if not trouble
            else f"{len(trouble)} services need attention"
            if len(trouble) > 1
            else f"{worst.name} {_state_words(worst)}"
        )
        facts = [
            (
                f"{c.name}: {_short_state(c)}",
                _left(c)
                + (f". What stops: {c.stops}" if _is_trouble(c) else "")
                + (f" Pay: {c.pay_url}" if _is_trouble(c) and c.pay_url else ""),
            )
            for c in ordered
        ]
    line = (
        "No calls are placed until this is put right."
        if stopped
        else "Nothing more is needed from you now."
        if not _is_trouble(worst)
        else "Put this right now."
        if worst.to_state == "out"
        else "Pay before it runs out."
    )
    return product_email(
        subject=heading + (": calls have stopped" if stopped else ""),
        preheader=f"{_left(worst)}. {line}",
        heading=heading,
        lines=[line],
        facts=facts,
        cta="Open balances",
        url=admin_balances_link(),
        reason=OPERATOR_REASON,
    )


def compose_whatsapp(
    changes: Sequence[ServiceChange],
) -> list[tuple[TemplateKey, tuple[str, ...]]]:
    """The template messages for everything an admin is owed: trouble, then what is fine again."""
    ordered = _worst_first(changes)
    trouble = [c for c in ordered if _is_trouble(c)]
    fine = [c for c in ordered if not _is_trouble(c)]
    messages: list[tuple[TemplateKey, tuple[str, ...]]] = []
    if trouble:
        several = len(trouble) > 1
        stops = list(dict.fromkeys(c.stops for c in trouble))
        if any(c.calls_stopped for c in trouble):
            stops.insert(0, "Calls have stopped.")
        messages.append(
            (
                "service_low",
                (
                    ", ".join(f"{c.name} ({_short_state(c)})" for c in trouble),
                    "; ".join(f"{c.name}: {_left(c)}" if several else _left(c) for c in trouble),
                    " ".join(stops),
                    ", ".join(dict.fromkeys(_pay_at(c) for c in trouble)),
                ),
            )
        )
    if fine:
        several = len(fine) > 1
        messages.append(
            (
                "service_fine",
                (
                    ", ".join(c.name for c in fine),
                    "; ".join(f"{c.name}: {_left(c)}" if several else _left(c) for c in fine),
                ),
            )
        )
    return messages


TEST_EMAIL_HEADING: Final = "This is a test. Nothing is wrong."


def compose_test() -> tuple[Email, tuple[str, ...]]:
    """What "Send me a test" sends: the same email frame and the same WhatsApp template."""
    email = product_email(
        subject="Test: a warning about a service",
        preheader=TEST_EMAIL_HEADING,
        heading=TEST_EMAIL_HEADING,
        lines=["You will get an email like this when a service we pay for is running out."],
        cta="Open balances",
        url=admin_balances_link(),
        reason=OPERATOR_REASON,
    )
    return email, ("Test, nothing is wrong", "Everything is fine", "Nothing", "Nothing to pay")


# --- who is owed what -----------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Owed:
    """One message to one admin on one way."""

    admin: Channels
    way: Way
    changes: tuple[tuple[UUID, ServiceChange], ...]


def _ways(admin: Channels, change: ServiceChange, *, alarm_address: str | None) -> set[Way]:
    ways: set[Way] = set()
    if admin.email and (admin.email_on or change.service_key == WHATSAPP_SERVICE):
        ways.add("email")
    proved = admin.number is not None and admin.verified_at is not None
    if admin.whatsapp_to or (proved and change.service_key == EMAIL_SERVICE):
        ways.add("whatsapp")
    if _alarm_told(admin, change, alarm_address=alarm_address):
        ways.discard("email")
    return ways


def _alarm_told(admin: Channels, change: ServiceChange, *, alarm_address: str | None) -> bool:
    """`core/alerting` emailed this very change to this very address."""
    return (
        change.to_state == "out"
        and change.repeat == 0
        and bool(admin.email and alarm_address)
        and str(admin.email).strip().lower() == str(alarm_address).strip().lower()
    )


def who_gets_what(
    admins: Sequence[Channels],
    changes: Sequence[tuple[UUID, ServiceChange]],
    *,
    settled: set[tuple[UUID, UUID, str]],
    alarm_address: str | None,
) -> list[Owed]:
    """Every message still owed. `settled` holds (warning, admin, way) already sent, being sent
    or waiting for its next try."""
    owed: dict[tuple[UUID, Way], list[tuple[UUID, ServiceChange]]] = {}
    by_id = {admin.admin_id: admin for admin in admins}
    for warning_id, change in changes:
        ways = {a.admin_id: _ways(a, change, alarm_address=alarm_address) for a in admins}
        told = any(ways.values()) or any(
            _alarm_told(a, change, alarm_address=alarm_address) for a in admins
        )
        if change.to_state == "out" and change.needed_for_calls and not told:
            # Everybody has switched everything off: calls stopping is not theirs to miss.
            ways = {a.admin_id: {"email"} for a in admins if a.email}
        for admin_id, wanted in ways.items():
            for way in wanted:
                if (warning_id, admin_id, way) not in settled:
                    owed.setdefault((admin_id, way), []).append((warning_id, change))
    return [Owed(by_id[admin_id], way, tuple(items)) for (admin_id, way), items in owed.items()]


#: The newest change of each service in the last day: an older one nobody got is history.
_OPEN_WARNINGS: Final = (
    "SELECT DISTINCT ON (service_key) id, created_at FROM outside_service_warnings "
    "WHERE created_at > now() - make_interval(secs => :keep) "
    "ORDER BY service_key, created_at DESC"
)
_SETTLED: Final = (
    "SELECT warning_id, admin_user_id, channel FROM outside_service_deliveries "
    "WHERE warning_id = ANY(:ids) AND (status IN ('sent', 'skipped') "
    "OR (status = 'pending' AND updated_at > now() - make_interval(secs => :claim)) "
    "OR (status = 'failed' AND updated_at > now() - make_interval(secs => "
    "LEAST(:first * power(2, GREATEST(attempts - 1, 0)), :longest))))"
)
_CLAIM_SQL: Final = (
    "INSERT INTO outside_service_deliveries AS d (id, warning_id, admin_user_id, channel, "
    "status, attempts) VALUES (:id, :warning, :admin, :way, 'pending', 1) "
    "ON CONFLICT (warning_id, admin_user_id, channel) DO UPDATE SET status = 'pending', "
    "attempts = d.attempts + 1, detail = NULL, updated_at = now()"
)


async def _claim(session: AsyncSession) -> list[Owed]:
    """What is owed now, marked as being sent. Two runs at once cannot both take one message."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended('service-warnings', 0))")
    )
    rows = (
        await session.execute(text(_OPEN_WARNINGS), {"keep": KEEP_TRYING.total_seconds()})
    ).all()
    if not rows:
        return []
    ids = [UUID(str(row[0])) for row in rows]
    settled = {
        (UUID(str(r[0])), UUID(str(r[1])), str(r[2]))
        for r in (
            await session.execute(
                text(_SETTLED),
                {
                    "ids": ids,
                    "claim": CLAIM.total_seconds(),
                    "first": FIRST_WAIT.total_seconds(),
                    "longest": LONGEST_WAIT.total_seconds(),
                },
            )
        ).all()
    }
    read = [(warning_id, await read_change(session, warning_id)) for warning_id in ids]
    # None: a service taken off the list since.
    changes = [(warning_id, change) for warning_id, change in read if change is not None]
    owed = who_gets_what(
        await everybody(session),
        changes,
        settled=settled,
        alarm_address=get_settings().alerts_email,
    )
    for message in owed:
        for warning_id, _ in message.changes:
            await session.execute(
                text(_CLAIM_SQL),
                {
                    "id": uuid7(),
                    "warning": warning_id,
                    "admin": message.admin.admin_id,
                    "way": message.way,
                },
            )
    return owed


async def send_email(address: str, message: Email, *, key: str | None = None) -> bool:
    transport = get_transport(EmailPurpose.OPERATOR)
    # Off the event loop: the mail transports are synchronous (`comp_notices`' reason).
    return await asyncio.to_thread(
        lambda: transport.send(
            to=address,
            subject=message.subject,
            body=message.text,
            html=message.html,
            idempotency_key=key,
        )
    )


async def _send(message: Owed) -> tuple[bool, str | None]:
    """(it arrived at the carrier, why not)."""
    changes = [change for _, change in message.changes]
    if message.way == "email":
        key = f"service-warning/{message.admin.admin_id}/" + "-".join(
            sorted(str(warning_id)[-12:] for warning_id, _ in message.changes)
        )
        sent = await send_email(str(message.admin.email), compose_email(changes), key=key)
        return sent, None if sent else "email_not_sent"
    destination = Destination(
        to_e164=str(message.admin.number), opt_in_at=message.admin.verified_at
    )
    for template, variables in compose_whatsapp(changes):
        result = await send_whatsapp(destination, template, variables)
        if not result.delivered:
            return False, result.reason
    return True, None


async def _settle(message: Owed, sent: bool, why: str | None) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE outside_service_deliveries SET status = :status, detail = :why, "
                "updated_at = now() WHERE warning_id = ANY(:ids) AND admin_user_id = :admin "
                "AND channel = :way"
            ),
            {
                "status": "sent" if sent else "failed",
                "why": why,
                "ids": [warning_id for warning_id, _ in message.changes],
                "admin": message.admin.admin_id,
                "way": message.way,
            },
        )


async def deliver_owed() -> dict[str, int]:
    """Send everything owed now. One message failing never holds back the next."""
    async with untenanted_session() as session:
        owed = await _claim(session)
    tally = {"sent": 0, "failed": 0}
    for message in owed:
        try:
            sent, why = await _send(message)
        except Exception as exc:
            log.warning(
                "service_warning_send_failed",
                extra={"way": message.way, "error": type(exc).__name__},
            )
            sent, why = False, type(exc).__name__
        await _settle(message, sent, why)
        tally["sent" if sent else "failed"] += 1
    if tally["failed"]:
        await _say_if_nobody_was_told()
    if owed:
        log.info("service_warnings_sent", extra=tally)
    return tally


async def _say_if_nobody_was_told() -> None:
    """An alarm on the Alerts page when a warning has reached no admin at all after a few tries."""
    async with untenanted_session() as session:
        unheard = (
            await session.execute(
                text(
                    "SELECT count(*) FROM (SELECT d.warning_id FROM outside_service_deliveries d "
                    "JOIN outside_service_warnings w ON w.id = d.warning_id "
                    "WHERE w.created_at > now() - make_interval(secs => :keep) "
                    "GROUP BY d.warning_id HAVING bool_and(d.status <> 'sent') "
                    "AND max(d.attempts) >= :tries) u"
                ),
                {"keep": KEEP_TRYING.total_seconds(), "tries": TRIES_BEFORE_ALARM},
            )
        ).scalar_one()
    if int(unheard):
        alert(
            "WORKER_DELIVERY",
            "service_warning_undelivered",
            detail=f"{int(unheard)} warning(s) about an outside service reached no admin by email "
            "or WhatsApp. Open Balances and read them there.",
        )


async def send_service_warning(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """One change is owed to the admins; it goes with every other one owed by then."""
    if job_try(ctx) == 1:
        async with untenanted_session() as session:
            at = (
                await session.execute(
                    text("SELECT created_at FROM outside_service_warnings WHERE id = :id"),
                    {"id": UUID(str(payload["warning_id"]))},
                )
            ).scalar_one_or_none()
        wait = GATHER - (datetime.now(UTC) - at) if at is not None else timedelta(0)
        if wait > timedelta(0):
            raise Retry(defer=wait)
    tally = await deliver_owed()
    return f"sent {tally['sent']}, failed {tally['failed']}"


async def sweep_service_warnings(ctx: dict[str, Any]) -> str:
    """Send again what did not arrive, and what a lost job never sent."""
    del ctx
    tally = await deliver_owed()
    return f"sent {tally['sent']}, failed {tally['failed']}"


__all__ = [
    "EMAIL_SERVICE",
    "GATHER",
    "WHATSAPP_SERVICE",
    "Owed",
    "compose_email",
    "compose_test",
    "compose_whatsapp",
    "deliver_owed",
    "send_email",
    "send_service_warning",
    "sweep_service_warnings",
    "who_gets_what",
]
