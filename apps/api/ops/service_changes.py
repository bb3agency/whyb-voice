"""A service's state, and telling somebody when it changes (D-1168).

`settle` is the one writer of `outside_service_states.state`. In the same transaction as a change
somebody must hear of it owes one `outside_service_warnings` row and one outbox message, so a
change is never recorded and left untold. Whoever sends it reads it back with `read_change`.

What is told: getting worse, "answers again" after out, and back to fine. `very_low` and `out` are
told again once a day until somebody acknowledges them. Getting better without being fine is not
told, and neither is learning or losing sight of a figure.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine import acting_engine_name
from apps.api.ops.balance_models import OutsideServiceState, OutsideServiceWarning
from apps.api.ops.balance_registry import needed_for_calls, services
from apps.api.reliability.service import enqueue_outbox

log = get_logger(__name__)

State = Literal["fine", "low", "very_low", "out", "not_known"]
Why = Literal["credit", "key_refused", "date_passed", "figure"]
WARNING_JOB: Final = "send_service_warning"
ALARM: Final = "service_ran_out"
REPEAT_AFTER: Final = timedelta(days=1)
_REPEATED: Final = frozenset({"very_low", "out"})
#: How bad each is. Not knowing is no worse than fine: nobody is woken for it.
_WORSE: Final[dict[str, int]] = {"fine": 0, "not_known": 0, "low": 1, "very_low": 2, "out": 3}


@dataclass(frozen=True, slots=True)
class Judged:
    """What the figures say of one service now."""

    state: State
    why: Why | None = None
    left_inr: Decimal | None = None
    left_text: str | None = None
    pace_inr_per_day: Decimal | None = None
    days_left: Decimal | None = None
    as_of: datetime | None = None
    #: For the screen: `known_by`, and the `allowance` or `date` behind the text. None keeps what
    #: is held.
    known: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class ServiceChange:
    """One warning as it must be told. `from_state` out to anything better is "it answers again"."""

    service_key: str
    name: str
    from_state: State
    to_state: State
    why: Why | None
    left_text: str | None
    days_left: Decimal | None
    stops: str
    pay_url: str | None
    needed_for_calls: bool
    #: We place no calls because of it.
    calls_stopped: bool
    #: 0 for the change itself, then 1, 2, ... for each daily reminder.
    repeat: int
    at: datetime


def needed_now() -> frozenset[str]:
    """What the calls placed now cannot go on without, of what is set up: a key not saved is the
    engine set-up page's matter."""
    cfg = get_settings()
    return frozenset(
        key
        for key in needed_for_calls(acting_engine_name())
        if services()[key].set_up(cfg, typed=True)
    )


async def locked_state(session: AsyncSession, key: str) -> OutsideServiceState:
    await session.execute(
        insert(OutsideServiceState).values(service_key=key).on_conflict_do_nothing()
    )
    return (
        await session.execute(
            select(OutsideServiceState)
            .where(OutsideServiceState.service_key == key)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def last_warning(session: AsyncSession, key: str) -> OutsideServiceWarning | None:
    return (
        await session.execute(
            select(OutsideServiceWarning)
            .where(OutsideServiceWarning.service_key == key)
            .order_by(OutsideServiceWarning.created_at.desc(), OutsideServiceWarning.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


def _is_told(before: str, now: str) -> bool:
    if before == now:
        return False
    return _WORSE[now] > _WORSE[before] or before == "out" or (now == "fine" and _WORSE[before] > 0)


async def _owe(
    session: AsyncSession, held: OutsideServiceState, before: str, *, repeat: int, now: datetime
) -> None:
    warning = OutsideServiceWarning(
        service_key=held.service_key,
        from_state=before,
        to_state=held.state,
        why=held.why,
        left_text=held.left_text,
        days_left=held.days_left,
        calls_stopped=held.refused_why is not None and held.service_key in needed_now(),
        repeat=repeat,
        created_at=now,
    )
    session.add(warning)
    await session.flush()
    await enqueue_outbox(session, job=WARNING_JOB, payload={"warning_id": str(warning.id)})
    log.info(
        "service_state_told",
        extra={"service": held.service_key, "from": before, "to": held.state, "repeat": repeat},
    )


async def settle(
    session: AsyncSession, key: str, judged: Judged, *, now: datetime | None = None
) -> OutsideServiceState:
    """Record what is known of `key` now and owe the warning, if one is due. The service's own
    refusal outranks every figure of ours."""
    now = now or datetime.now(UTC)
    held = await locked_state(session, key)
    before = held.state
    held.left_inr, held.left_text = judged.left_inr, judged.left_text
    held.pace_inr_per_day, held.days_left = judged.pace_inr_per_day, judged.days_left
    held.as_of = judged.as_of
    if judged.known is not None:
        held.known = judged.known
    held.state = "out" if held.refused_why else judged.state
    held.why = held.refused_why or judged.why
    held.updated_at = now
    if held.state != before or held.state_since is None:
        held.state_since = now
    if _is_told(before, held.state):
        await _owe(session, held, before, repeat=0, now=now)
    elif held.state in _REPEATED:
        last = await last_warning(session, key)
        if last is None or last.to_state != held.state:
            # It improved to here untold, or was judged before anything was told.
            return held
        if last.acknowledged_at is None and now - last.created_at >= REPEAT_AFTER:
            await _owe(session, held, last.from_state, repeat=last.repeat + 1, now=now)
    return held


def _what_to_do(key: str, why: str) -> str:
    service = services()[key]
    where = f" at {service.pay_url}" if service.pay_url else ""
    if why == "key_refused":
        return (
            f"It refuses our key or our account. Check the account{where}, and save a working key "
            "in the console under Credentials."
        )
    if why == "date_passed":
        return f"Its date has passed. Pay it{where}, then type the new date on the balances page."
    return f"Add credit{where}."


def raise_alarm(key: str, why: str, *, calls_stopped: bool) -> None:
    """The one page for a service that ran out, unless its own watch raises one. Mailed without the
    database or the outbox, which the warning beside it needs."""
    service = services()[key]
    if service.own_alarm:
        return
    held = (
        " No call is placed meanwhile and callers get the business's own phone where one is set. "
        "It is asked again every minute and calls start again by themselves."
        if calls_stopped
        else ""
    )
    alert(
        "CORE_LOGIC",
        ALARM,
        detail=f"{service.name} has run out. {service.stops} {_what_to_do(key, why)}{held}",
        episode=f"service:{key}",
        service=key,
    )


def close_alarm(key: str) -> None:
    resolve_alert("CORE_LOGIC", ALARM, episode=f"service:{key}")


async def read_change(session: AsyncSession, warning_id: UUID) -> ServiceChange | None:
    """None for an id that names no warning, or one of a service no longer on the list."""
    row = await session.get(OutsideServiceWarning, warning_id)
    service = services().get(row.service_key) if row is not None else None
    if row is None or service is None:
        return None
    return ServiceChange(
        service_key=service.key,
        name=service.name,
        from_state=row.from_state,  # type: ignore[arg-type]
        to_state=row.to_state,  # type: ignore[arg-type]
        why=row.why,  # type: ignore[arg-type]
        left_text=row.left_text,
        days_left=row.days_left,
        stops=service.stops,
        pay_url=service.pay_url,
        needed_for_calls=bool(service.needed_by),
        calls_stopped=row.calls_stopped,
        repeat=row.repeat,
        at=row.created_at,
    )


async def refused_now() -> dict[str, tuple[str, datetime]]:
    """Every service that refuses us, why and since when, from the record itself."""
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT service_key, refused_why, refused_since FROM outside_service_states "
                "WHERE refused_why IS NOT NULL"
            )
        )
        return {str(key): (str(why), since) for key, why, since in rows.all()}


__all__ = [
    "ALARM",
    "REPEAT_AFTER",
    "WARNING_JOB",
    "Judged",
    "ServiceChange",
    "State",
    "Why",
    "close_alarm",
    "last_warning",
    "locked_state",
    "needed_now",
    "raise_alarm",
    "read_change",
    "refused_now",
    "settle",
]
