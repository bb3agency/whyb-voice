"""Work one service out afresh and record it (D-1168).

THE ONE WAY A STATE CHANGES, whatever set it off: a reading on schedule, a message from the service
(`service_told`), something typed, or a refusal on a call (`service_hold`, which ends in the same
`settle`). What is known is put together here, worst first: the service's own refusal, what it last
told us, what was read, estimated or typed.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final

from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ops.balance_models import OutsideServiceState
from apps.api.ops.balance_reading import Left, entries_of, judge, levels_for, what_is_left
from apps.api.ops.balance_registry import Service
from apps.api.ops.service_changes import (
    Judged,
    close_alarm,
    locked_state,
    raise_alarm,
    settle,
)
from apps.api.ops.service_told import Told, still_holds, told_from
from apps.api.reliability.service_refusals import worked_at

#: A figure that can no longer be read is shown with its age for this long, and is then not known.
FIGURE_LASTS: Final = timedelta(days=1)
_WORSE: Final = ("not_known", "fine", "low", "very_low", "out")


def _kept_figures(held: OutsideServiceState, now: datetime) -> Judged | None:
    """The last good figures, while they are young enough to mean something."""
    if held.as_of is None or now - held.as_of > FIGURE_LASTS or held.state == "not_known":
        return None
    return Judged(
        held.state,  # type: ignore[arg-type]
        held.why,  # type: ignore[arg-type]
        held.left_inr,
        held.left_text,
        held.pace_inr_per_day,
        held.days_left,
        held.as_of,
        known=dict(held.known or {}),
    )


def _with_word(judged: Judged, told: Told) -> Judged:
    """What the service told us, where that is worse than what we worked out."""
    if told.state == "better" or _WORSE.index(told.state) <= _WORSE.index(judged.state):
        return judged
    return replace(
        judged,
        state=told.state,
        why="credit" if told.state == "out" else None,
        left_text=told.text,
        as_of=told.when(),
        known={**(judged.known or {}), "known_by": "told"},
    )


def _judged(
    service: Service,
    left: Left,
    held: OutsideServiceState,
    told: Told | None,
    *,
    worked: datetime | None,
    typed: datetime | None,
    now: datetime,
) -> Judged:
    before: dict[str, Any] = held.known or {}
    judged: Judged | None = None
    if left.failed and left.known_by == "nothing":
        judged = _kept_figures(held, now)
    if judged is None:
        judged = judge(service, left, levels_for(service, held), before=held.state, now=now)
    if told is not None and still_holds(told, now=now, worked=worked, typed=typed):
        judged = _with_word(judged, told)
    failed_at = before.get("read_failed_at") or now.isoformat()
    return replace(
        judged,
        known={
            **(judged.known or {}),
            "told": None if told is None else told.kept(),
            "read_failed_at": failed_at if left.failed else None,
        },
    )


async def _forget(key: str, now: datetime) -> None:
    """A service we no longer use has nothing left to warn of. Not through `settle`, which would
    tell every admin that one which had run out answers again."""
    async with untenanted_session() as session:
        held = await locked_state(session, key)
        held.state, held.state_since, held.updated_at = "not_known", now, now
        held.why = held.refused_why = held.refused_since = None
        held.left_inr = held.left_text = held.pace_inr_per_day = held.days_left = None
        held.as_of, held.known = None, {}
    close_alarm(key)


async def work_out(
    service: Service, *, told: Told | None = None, now: datetime | None = None
) -> str:
    """Its state now. No session is open while a vendor or every account is read."""
    now = now or datetime.now(UTC)
    async with untenanted_session() as session:
        entries = await entries_of(session, service.key)
        known = await session.get(OutsideServiceState, service.key)
        heard = told is not None or bool(known is not None and (known.known or {}).get("told"))
        judged_before = known is not None and known.state != "not_known"
    if not heard and not service.set_up(get_settings(), typed=bool(entries)):
        if judged_before:
            await _forget(service.key, now)
        return "not_in_use"
    left = await what_is_left(service, entries, now=now)
    stamp = (await worked_at()).get(service.key)
    async with untenanted_session() as session:
        held = await locked_state(session, service.key)
        last = told_from((held.known or {}).get("told"))
        if told is not None and (last is None or told.when() > last.when()):
            last = told
        judged = _judged(
            service,
            left,
            held,
            last,
            worked=None if stamp is None else datetime.fromtimestamp(stamp, UTC),
            typed=max((entry.created_at for entry in entries), default=None),
            now=now,
        )
        refused = held.refused_why is not None
        settled = await settle(session, service.key, judged, now=now)
        state = settled.state
    if not refused:
        # A refusal raises and closes its own (`service_hold`).
        if state == "out":
            raise_alarm(service.key, judged.why or "figure", calls_stopped=False)
        else:
            close_alarm(service.key)
    return state


#: How often each is looked at: closely while something is wrong, rarely while all is well. A date
#: moves by the day, and a figure by the hour.
_CLOSELY: Final = timedelta(minutes=10)
_HOURLY: Final = timedelta(hours=1)
_RARELY: Final = timedelta(hours=6)


def is_due(service: Service, held: OutsideServiceState | None, now: datetime) -> bool:
    if held is None:
        return True
    if held.state in ("low", "very_low", "out") or (held.known or {}).get("read_failed_at"):
        every = _CLOSELY
    else:
        every = _RARELY if service.kind == "date" else _HOURLY
    # The watch itself runs every ten minutes, and never exactly.
    return now - held.updated_at >= every - timedelta(minutes=1)


__all__ = ["FIGURE_LASTS", "is_due", "work_out"]
