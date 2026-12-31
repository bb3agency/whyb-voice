"""What clients can use, one master switch each: the console's Client features page (D-1403).

A feature that is off stops for every client at once and leaves their console; what each client
chose for it stays stored and holds again when it is back on. On, each client chooses. Where each
switch acts is in the feature's own module, which reads the setting live.

This module is the page: its groups and rows, their words, the setting that is each row's master,
the settings that are only a client's starting value, and how many clients used each one lately. The
values, their version tokens and every write are the configuration surface's own (`GET` and
`PUT /v1/ops/config`), so a switch here is confirmed, reasoned and audited like any setting.

A setting named here as `lives_here` is shown on this page and not in Configuration, whose search
still finds it and leads here. A master that has more to it than on and off (which clients may use
urgent calls, what a lookup costs) stays in Configuration as well.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.appointments.settings import choices
from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import enter_tenant, untenanted_session

log = get_logger(__name__)

#: "Used by" looks back this far.
USED_WITHIN_DAYS: Final = 30

Value = bool | int | str
Words = Callable[[Any], str]


@dataclass(frozen=True, slots=True)
class Start:
    """One setting a client has until it chooses its own."""

    key: str
    label: str
    words: Words
    #: The values offered. The one in force is always among them, whoever set it.
    values: tuple[Value, ...]
    #: Shown only while another of the row's settings holds one of these.
    only_with: tuple[str, tuple[Value, ...]] | None = None
    #: Stands beside the one before it where there is room.
    beside: bool = False


@dataclass(frozen=True, slots=True)
class Feature:
    id: str
    label: str
    line: str
    master: str
    starts: tuple[Start, ...] = ()
    #: The master is shown on this page alone.
    lives_here: bool = True


@dataclass(frozen=True, slots=True)
class Group:
    id: str
    label: str
    features: tuple[Feature, ...]


def _counted(amount: int, word: str) -> str:
    return f"{amount} {word}" if amount == 1 else f"{amount} {word}s"


def length_words(minutes: int) -> str:
    """ "20 minutes", "2 hours", "1 hour 30 minutes", "1 day"."""
    if minutes >= 1440 and minutes % 1440 == 0:
        return _counted(minutes // 1440, "day")
    hours, rest = divmod(minutes, 60)
    said = [_counted(hours, "hour")] if hours else []
    return " ".join([*said, *([_counted(rest, "minute")] if rest or not hours else [])])


def _hour(of_day: int) -> str:
    return f"{of_day % 12 or 12} {'am' if of_day < 12 else 'pm'}"


def _on_off(on: bool) -> str:
    return "On" if on else "Off"


def _tries(more: int) -> str:
    return {0: "No", 1: "Once", 2: "Twice"}.get(more, f"{more} times")


def _days_later(days: int) -> str:
    return "Same day" if days == 0 else f"{_counted(days, 'day')} later"


def _wait(minutes: int) -> str:
    return "At once" if minutes == 0 else length_words(minutes)


_BY: Final[Mapping[str, str]] = {
    "call": "Call",
    "whatsapp": "WhatsApp",
    "both": "WhatsApp, then a call",
}


def _numbers(name: str) -> tuple[Value, ...]:
    """The figures a client is offered for this, so both are asked from one list."""
    return tuple(int(value) for value in choices()[name])


def _hours(name: str) -> tuple[Value, ...]:
    return tuple(int(str(value)[:2]) for value in choices()[name])


def _starts_as(key: str) -> Start:
    return Start(key, "Starts as", _on_off, (True, False))


#: The waits offered between the tries of a new person's call, in minutes, and before a campaign's
#: WhatsApp.
_TRY_AGAIN_AFTER: Final[tuple[Value, ...]] = (10, 30, 60, 120, 240, 1440)
_WHATSAPP_AFTER: Final[tuple[Value, ...]] = (0, 5, 10, 30, 60, 120, 1440)


def groups() -> tuple[Group, ...]:
    """The page, in its order."""
    calls_them = ("call", "both")
    return (
        Group(
            "bookings",
            "Bookings",
            (
                Feature(
                    "bookings",
                    "Bookings page",
                    "For businesses that take bookings",
                    "client_bookings_on",
                    (
                        Start(
                            "appointment_duration_minutes",
                            "How long one takes",
                            length_words,
                            _numbers("duration_minutes"),
                        ),
                    ),
                ),
                Feature(
                    "booking-message",
                    "Message when they book",
                    "WhatsApp with the time and address",
                    "client_booking_message_on",
                    (
                        _starts_as("appointment_booked_message_on"),
                        Start(
                            "appointment_booked_message_address",
                            "Say where to come",
                            lambda on: "Yes" if on else "No",
                            (True, False),
                        ),
                    ),
                ),
                Feature(
                    "booking-reminder",
                    "Reminder before the time",
                    "Call, WhatsApp or both",
                    "client_booking_reminder_on",
                    (
                        _starts_as("appointment_reminder_on"),
                        Start(
                            "appointment_reminder_by",
                            "Remind them by",
                            lambda by: _BY[by],
                            ("call", "whatsapp", "both"),
                        ),
                        Start(
                            "appointment_reminder_minutes",
                            "Before the time",
                            length_words,
                            _numbers("reminder_minutes"),
                        ),
                        Start(
                            "appointment_evening_hour",
                            "If that is too early",
                            lambda hour: f"Evening before, {_hour(hour)}",
                            _hours("evening_at"),
                            beside=True,
                        ),
                        Start(
                            "appointment_reply_wait_minutes",
                            "No reply? Call after",
                            length_words,
                            _numbers("reply_wait_minutes"),
                            only_with=("appointment_reminder_by", ("both",)),
                        ),
                        Start(
                            "appointment_tries",
                            "No answer? Call again",
                            _tries,
                            _numbers("tries"),
                            only_with=("appointment_reminder_by", calls_them),
                        ),
                        Start(
                            "appointment_retry_minutes",
                            "After",
                            length_words,
                            _numbers("retry_minutes"),
                            only_with=("appointment_tries", (1, 2, 3)),
                            beside=True,
                        ),
                    ),
                ),
                Feature(
                    "booking-late",
                    "If they do not come",
                    "Call or WhatsApp",
                    "client_booking_late_on",
                    (
                        _starts_as("appointment_late_on"),
                        Start(
                            "appointment_late_by",
                            "Reach them by",
                            lambda by: _BY[by],
                            ("call", "whatsapp"),
                        ),
                        Start(
                            "appointment_late_minutes",
                            "After the time",
                            length_words,
                            _numbers("late_minutes"),
                        ),
                    ),
                ),
                Feature(
                    "booking-after",
                    "After the visit",
                    "Call or WhatsApp",
                    "client_booking_after_on",
                    (
                        _starts_as("appointment_after_on"),
                        Start(
                            "appointment_after_by",
                            "Reach them by",
                            lambda by: _BY[by],
                            ("call", "whatsapp"),
                        ),
                        Start(
                            "appointment_after_days", "When", _days_later, _numbers("after_days")
                        ),
                        Start(
                            "appointment_after_hour", "At", _hour, _hours("after_at"), beside=True
                        ),
                    ),
                ),
                Feature(
                    "calendar-events",
                    "Events typed into Google Calendar",
                    "Brought into the bookings page",
                    "appointment_calendar_new_events",
                ),
            ),
        ),
        Group(
            "calls",
            "Calls",
            (
                Feature(
                    "new-enquiries",
                    "Call new enquiries again",
                    "When nobody picks up",
                    "client_new_lead_retry_on",
                    (
                        Start("new_lead_retries", "No answer? Call again", _tries, (0, 1, 2, 3)),
                        Start(
                            "new_lead_retry_minutes",
                            "After",
                            length_words,
                            _TRY_AGAIN_AFTER,
                            only_with=("new_lead_retries", (1, 2, 3)),
                            beside=True,
                        ),
                    ),
                ),
                Feature(
                    "urgent-callers",
                    "Urgent callers",
                    "Rings the client's team at once",
                    "urgent_hand_over_for",
                    lives_here=False,
                ),
                Feature(
                    "web-facts",
                    "Facts from the web during a call",
                    "Weather and public facts",
                    "public_lookup_enabled",
                    lives_here=False,
                ),
            ),
        ),
        Group(
            "campaigns",
            "Campaigns",
            (
                Feature(
                    "campaign-whatsapp",
                    "WhatsApp after a campaign call",
                    "To people who agreed to it",
                    "client_campaign_whatsapp_on",
                    (
                        Start(
                            "campaign_whatsapp_follow_up_wait_minutes",
                            "After the call",
                            _wait,
                            _WHATSAPP_AFTER,
                        ),
                    ),
                ),
                Feature(
                    "recorded-message",
                    "Play a recorded message",
                    "A call without an agent",
                    "client_played_message_on",
                ),
            ),
        ),
        Group(
            "whatsapp",
            "WhatsApp",
            (
                Feature(
                    "whatsapp-app",
                    "Keep the WhatsApp Business app",
                    "Clients use the app and WHYB Voice on one number",
                    "whatsapp_coexistence_enabled",
                ),
            ),
        ),
    )


def features() -> tuple[Feature, ...]:
    return tuple(feature for group in groups() for feature in group.features)


def feature_of() -> dict[str, str]:
    """The feature each setting shown on this page alone belongs to, by its key."""
    return {
        key: feature.id
        for feature in features()
        for key in (
            *((feature.master,) if feature.lives_here else ()),
            *(start.key for start in feature.starts),
        )
    }


def options_of(start: Start) -> list[tuple[Value, str]]:
    held = getattr(get_settings(), start.key)
    values = list(start.values)
    if held not in values:
        values.append(held)
        if all(isinstance(value, int) for value in values):
            values.sort()
    return [(value, start.words(value)) for value in values]


def waits_for(feature: Feature) -> str | None:
    """What must be done before this one can be switched on, or None."""
    if feature.master != "public_lookup_enabled" or get_settings().public_lookup_enabled:
        return None
    from apps.api.public_lookup.offer import missing

    return " ".join(missing(everyone=True)) or None


# --- who used it --------------------------------------------------------------------------

#: One account's answer for every feature, by its id: did it do its work there since `:since`? What
#: was done and not what is switched on, so a WhatsApp nobody could be sent counts nobody.
_STEP_SQL: Final = "EXISTS (SELECT 1 FROM appointment_steps WHERE at >= :since AND kind IN {})"
_WHATSAPP_SQL: Final = (
    "EXISTS (SELECT 1 FROM appointment_messages WHERE kind = '{}' AND status = 'sent' "
    "AND sent_at >= :since)"
)
_USED: Final[Mapping[str, str]] = {
    "bookings": "EXISTS (SELECT 1 FROM appointments WHERE created_at >= :since)",
    "booking-message": _WHATSAPP_SQL.format("booked"),
    "booking-reminder": (
        _STEP_SQL.format("('reminder_tried', 'reminder_answered', 'reminder_missed')")
        + " OR "
        + _WHATSAPP_SQL.format("reminder")
    ),
    "booking-late": (
        _STEP_SQL.format("('late_answered', 'late_missed')") + " OR " + _WHATSAPP_SQL.format("late")
    ),
    "booking-after": (
        _STEP_SQL.format("('after_tried', 'after_answered', 'after_missed')")
        + " OR "
        + _WHATSAPP_SQL.format("after")
    ),
    "calendar-events": (
        "EXISTS (SELECT 1 FROM appointments WHERE source = 'calendar' AND created_at >= :since)"
    ),
    "new-enquiries": (
        "EXISTS (SELECT 1 FROM follow_up_run_events e JOIN follow_up_runs r ON r.id = e.run_id "
        "JOIN follow_up_versions v ON v.id = r.version_id WHERE e.kind = 'call' "
        "AND e.attempt > 0 AND e.call_id IS NOT NULL AND e.at >= :since "
        "AND v.trigger->>'kind' = 'new_lead')"
    ),
    "urgent-callers": (
        "EXISTS (SELECT 1 FROM handoff_attempts WHERE urgent AND started_at >= :since)"
    ),
    "web-facts": (
        "EXISTS (SELECT 1 FROM usage_events WHERE unit_type = 'public_lookup' "
        "AND occurred_at >= :since)"
    ),
    "campaign-whatsapp": (
        "EXISTS (SELECT 1 FROM follow_up_run_events e JOIN follow_up_runs r ON r.id = e.run_id "
        "JOIN follow_ups f ON f.id = r.follow_up_id WHERE e.kind = 'whatsapp' "
        "AND e.result = 'sent' AND e.at >= :since AND f.starter = 'campaign_whatsapp')"
    ),
    "recorded-message": (
        "EXISTS (SELECT 1 FROM calls WHERE played_s IS NOT NULL AND direction = 'outbound' "
        "AND NOT trial_call AND NOT paid_test_call AND created_at >= :since)"
    ),
    "whatsapp-app": (
        "EXISTS (SELECT 1 FROM whatsapp_accounts WHERE onboarding = 'business_app' "
        "AND status = 'connected')"
    ),
}
_USED_SQL: Final = text(
    "SELECT " + ", ".join(f'({used}) AS "{feature}"' for feature, used in _USED.items())
)


async def used_by(now: datetime) -> dict[str, int] | None:
    """How many clients used each feature in the last `USED_WITHIN_DAYS` days; None when that could
    not be read, so that no count is ever shown that is not one.

    The directory, then each client's own rows under its own scope, as `billing/spend_routes` walks
    them: a page somebody opens, never one that is read again by itself."""
    since = now - timedelta(days=USED_WITHIN_DAYS)
    counts = dict.fromkeys(_USED, 0)
    try:
        tenants: Sequence[UUID] = await live_tenants()
        async with untenanted_session() as scoped:
            for tenant_id in tenants:
                await enter_tenant(scoped, tenant_id)
                row = (await scoped.execute(_USED_SQL, {"since": since})).mappings().one()
                for feature, used in row.items():
                    counts[str(feature)] += bool(used)
    except Exception as exc:
        log.warning("client_features_uncounted", extra={"error": type(exc).__name__})
        return None
    return counts


__all__ = [
    "USED_WITHIN_DAYS",
    "Feature",
    "Group",
    "Start",
    "Value",
    "feature_of",
    "features",
    "groups",
    "length_words",
    "options_of",
    "used_by",
    "waits_for",
]
