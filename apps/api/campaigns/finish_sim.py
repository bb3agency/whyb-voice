"""When a campaign ends, by running the rest of it two hundred times (D-1210).

Simulated rather than divided (people left x minutes ÷ lines), because a campaign's end is mostly
waiting: for the second try of whoever did not pick up, for the calling hours to open, for the last
call to finish. Each run draws how often people answer, how long they talk and how many lines there
are, from what is known and how little that is, so the spread of the runs is the honest range.

Pure: no clock, no database, and the same `seed` gives the same answer. People are moved in groups
of the same number of tries, a step of the clock at a time, so ten thousand of them cost no more
than a hundred.
"""

from __future__ import annotations

import heapq
import math
import random
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Final

from whyb_shared.calling_window import IST

from apps.api.campaigns.business_window import day_open
from apps.api.campaigns.call_timing import calling_window, spread_retry_at
from apps.api.campaigns.finish_shapes import HOLD_MIDDLES, CallShape

RUNS: Final = 200
#: How far ahead a campaign is run. One not over by then has no finish worth saying.
HORIZON: Final = timedelta(days=60)
#: The clock's step: fine enough that a campaign of minutes is told in minutes, coarse enough that
#: one of days stays cheap.
_STEP_LEAST_S: Final = 15.0
_STEP_MOST_S: Final = 1200.0
_STEPS_AIMED_AT: Final = 100
#: The part of the runs left out at each end: 1 in 10, so 8 in 10 finish inside the range.
_TAIL: Final = 0.1


@dataclass(frozen=True, slots=True)
class Waiting:
    """People alike: tries they have had, and when they may be called next."""

    tried: int
    due: datetime
    people: int


@dataclass(frozen=True, slots=True)
class Rest:
    """What is left of a campaign, and what it may do."""

    now: datetime
    waiting: Sequence[Waiting]
    #: The calls at once it can have: the most now, and the fewest it has really had lately.
    lines_most: int
    lines_least: int
    max_tries: int
    gaps_minutes: Sequence[int]
    spread_retries: bool
    hours: dict[str, Any] | None
    holidays: Collection[date]
    #: Seconds between one call's end and the next one's dial on the same line.
    gap_s: float
    #: Calls that may start each second, over every client.
    starts_per_s: float


@dataclass(frozen=True, slots=True)
class Finish:
    at: datetime
    early: datetime
    late: datetime


@dataclass(slots=True)
class _Clock:
    """The instants the campaign may dial at, as steps: (when, how long, the hour in IST)."""

    starts: list[float] = field(default_factory=list)
    lengths: list[float] = field(default_factory=list)
    hours: list[int] = field(default_factory=list)


def _clock(rest: Rest, step_s: float) -> _Clock:
    clock = _Clock()
    window = calling_window(rest.hours)
    if window is None:
        return clock
    today = rest.now.astimezone(IST).date()
    for offset in range(HORIZON.days):
        day = today + timedelta(days=offset)
        if day in rest.holidays or not day_open(rest.hours, day):
            continue
        at = max(datetime.combine(day, window[0], IST), rest.now)
        end = datetime.combine(day, window[1], IST)
        while at < end:
            length = min(step_s, (end - at).total_seconds())
            clock.starts.append(at.timestamp())
            clock.lengths.append(length)
            clock.hours.append(at.astimezone(IST).hour)
            at += timedelta(seconds=length)
    return clock


def _mean_and_spread(weights: Sequence[float]) -> tuple[float, float, float]:
    total = sum(weights)
    if total <= 0:
        return 0.0, 0.0, 0.0
    mean = sum(w * m for w, m in zip(weights, HOLD_MIDDLES, strict=True)) / total
    square = sum(w * m * m for w, m in zip(weights, HOLD_MIDDLES, strict=True)) / total
    return mean, math.sqrt(max(0.0, square - mean * mean)), total


def _drawn_mean(rng: random.Random, facts: tuple[float, float, float], ring_s: float) -> float:
    mean, spread, calls = facts
    if calls <= 0:
        return ring_s
    return max(1.0, rng.gauss(mean, spread / math.sqrt(max(calls, 1.0))))


def _shifted(rate: float, shift: float) -> float:
    """`rate` moved by `shift` in log-odds, which keeps it a share."""
    odds = math.log(rate / (1.0 - rate)) + shift
    return 1.0 / (1.0 + math.exp(-odds))


def foresee(rest: Rest, shape: CallShape, *, seed: int, runs: int = RUNS) -> Finish | None:
    """None when it is not over within `HORIZON`, or may never call."""
    # Not a secret: repeatable draws.
    rng = random.Random(seed)
    people = sum(group.people for group in rest.waiting)
    if people <= 0:
        return Finish(rest.now, rest.now, rest.now)
    missed, answered = (_mean_and_spread(held) for held in shape.held)
    overall = min(0.98, max(0.02, (sum(shape.answered) + 1.0) / (shape.calls + 2.0)))
    typical = overall * answered[0] + (1 - overall) * (missed[0] or 30.0) + rest.gap_s
    work = people * typical / max(1, rest.lines_most)
    step = min(_STEP_MOST_S, max(_STEP_LEAST_S, work / _STEPS_AIMED_AT))
    clock = _clock(rest, step)
    if not clock.starts:
        return None
    rates = [min(0.98, max(0.02, shape.answer_rate(hour))) for hour in range(24)]
    # How unsure the answer rate is, in log-odds.
    unsure = 1.0 / math.sqrt(max(1.0, shape.calls * overall * (1.0 - overall)))
    retry_at: dict[tuple[int, int], float] = {}
    ends: list[float] = []
    for _ in range(runs):
        end = _one_run(
            rng,
            rest,
            clock,
            rates=[_shifted(rate, shift) for rate in rates]
            if (shift := rng.gauss(0.0, unsure))
            else rates,
            holds=(
                (_drawn_mean(rng, missed, 30.0), missed[1]),
                (_drawn_mean(rng, answered, 60.0), answered[1]),
            ),
            lines=rng.uniform(min(rest.lines_least, rest.lines_most), rest.lines_most),
            retry_at=retry_at,
        )
        ends.append(math.inf if end is None else end)
    ends.sort()
    late = ends[min(runs - 1, math.ceil(runs * (1 - _TAIL)) - 1)]
    if math.isinf(late):
        return None
    zone = rest.now.tzinfo
    return Finish(
        *(
            datetime.fromtimestamp(at, zone)
            for at in (ends[runs // 2], ends[math.floor(runs * _TAIL)], late)
        )
    )


def _next_try(
    rest: Rest, tried: int, step: int, clock: _Clock, known: dict[tuple[int, int], float]
) -> float:
    """When somebody who did not answer their `tried`th call, made in this step, is due again. The
    steps are the same in every run, so each answer is worked out once."""
    held = known.get((step, tried))
    if held is not None:
        return held
    gap = rest.gaps_minutes[min(tried - 1, len(rest.gaps_minutes) - 1)] * 60.0
    at = clock.starts[step] + clock.lengths[step] / 2 + gap
    if rest.spread_retries:
        failed = datetime.fromtimestamp(clock.starts[step], IST)
        earliest = datetime.fromtimestamp(at, IST)
        at = spread_retry_at(
            failed_at=failed, earliest=earliest, calling_hours=rest.hours
        ).timestamp()
    known[(step, tried)] = at
    return at


def _one_run(
    rng: random.Random,
    rest: Rest,
    clock: _Clock,
    *,
    rates: Sequence[float],
    holds: tuple[tuple[float, float], tuple[float, float]],
    lines: float,
    retry_at: dict[tuple[int, int], float],
) -> float | None:
    """When the last call of one run ends, as a Unix time."""
    (miss, miss_spread), (talk, talk_spread) = holds
    later = [(group.due.timestamp(), group.tried, group.people) for group in rest.waiting]
    heapq.heapify(later)
    ready: list[list[int]] = []  # [tries had, people]: first calls, then first come first called
    owed = 0.0  # line-seconds already spent past the last step
    last = rest.now.timestamp()
    steps = len(clock.starts)
    step = 0
    while step < steps:
        began, length = clock.starts[step], clock.lengths[step]
        while later and later[0][0] < began + length:
            _due, tried, people = heapq.heappop(later)
            # Whoever was never called goes before anybody's second try, as the dialler claims
            # them (`workers/campaign_dispatch`).
            if tried == 0 and ready:
                if ready[0][0] == 0:
                    ready[0][1] += people
                else:
                    ready.insert(0, [tried, people])
            elif ready and ready[-1][0] == tried:
                ready[-1][1] += people
            else:
                ready.append([tried, people])
        if not ready:
            if not later:
                return last
            due = later[0][0]
            step += 1
            while step < steps and clock.starts[step] + clock.lengths[step] <= due:
                step += 1
            owed = 0.0
            continue
        at_once = min(lines, sum(group[1] for group in ready))
        room = at_once * length - owed
        may_start = max(1, int(rest.starts_per_s * length))
        rate = rates[clock.hours[step]]
        each = rate * talk + (1 - rate) * miss + rest.gap_s
        while room > 0 and ready and may_start > 0:
            tried, people = ready[0]
            calls = min(people, may_start, max(1, round(room / each)))
            may_start -= calls
            spoke = rng.binomialvariate(calls, rate)
            missed = calls - spoke
            spent = calls * rest.gap_s
            if spoke:
                spent += max(spoke * 5.0, rng.gauss(spoke * talk, math.sqrt(spoke) * talk_spread))
            if missed:
                spent += max(
                    missed * 2.0, rng.gauss(missed * miss, math.sqrt(missed) * miss_spread)
                )
            room -= spent
            if people == calls:
                ready.pop(0)
            else:
                ready[0][1] = people - calls
            if missed and tried + 1 < rest.max_tries:
                heapq.heappush(
                    later, (_next_try(rest, tried + 1, step, clock, retry_at), tried + 1, missed)
                )
        used = at_once * length - room
        last = max(last, began + used / at_once)
        owed = max(0.0, -room)
        step += 1
    return None if ready or later else last


__all__ = ["HORIZON", "RUNS", "Finish", "Rest", "Waiting", "foresee"]
