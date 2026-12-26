"""When a campaign ends, as simulated (`campaigns/finish_sim`, D-1210)."""

from __future__ import annotations

import random
import sys
import time
from datetime import UTC, date, datetime, timedelta

import pytest
from apps.api.campaigns.finish_shapes import (
    HOLD_EDGES,
    HOLD_MIDDLES,
    LEANS_ON,
    CallShape,
    shape_of,
    weigh,
)
from apps.api.campaigns.finish_sim import Rest, Waiting, foresee
from apps.workers.campaign_finish import widening_for
from whyb_shared.calling_window import IST

#: 11:00 IST on a Tuesday.
NOW = datetime(2026, 8, 11, 5, 30, tzinfo=UTC)


def _bin(seconds: float) -> int:
    return sum(seconds >= edge for edge in HOLD_EDGES)


def _shape(calls: int, *, rate: float = 0.5, talk: float = 70.0, ring: float = 28.0) -> CallShape:
    spoke = round(calls * rate)
    rows = [(11, True, _bin(talk), spoke), (11, False, _bin(ring), calls - spoke)]
    return shape_of(rows)


def _rest(people: int, **over: object) -> Rest:
    facts: dict[str, object] = {
        "now": NOW,
        "waiting": [Waiting(0, NOW, people)] if people else [],
        "lines_most": 5,
        "lines_least": 5,
        "max_tries": 1,
        "gaps_minutes": [30, 120],
        "spread_retries": False,
        "hours": None,
        "holidays": (),
        "gap_s": 2.0,
        "starts_per_s": 2.0,
    }
    return Rest(**{**facts, **over})  # type: ignore[arg-type]


def test_a_plain_campaign_takes_people_times_time_over_lines() -> None:
    finish = foresee(_rest(300), _shape(1000), seed=1)
    assert finish is not None
    # Half talk about 67.5 s and half ring 27.5 s, and each line waits 2 s between: 49.5 s a call.
    expected = 300 * 49.5 / 5
    assert (finish.at - NOW).total_seconds() == pytest.approx(expected, rel=0.08)
    assert finish.early <= finish.at <= finish.late


def test_nobody_is_called_outside_the_hours_or_on_a_holiday() -> None:
    late = datetime(2026, 8, 11, 15, 20, tzinfo=UTC)  # 20:50 IST
    finish = foresee(
        _rest(300, now=late, waiting=[Waiting(0, late, 300)], holidays=(date(2026, 8, 12),)),
        _shape(1000),
        seed=1,
    )
    assert finish is not None
    ends = finish.at.astimezone(IST)
    assert ends.date() == date(2026, 8, 13) and ends.hour == 9


def test_a_second_try_waits_for_its_gap() -> None:
    finish = foresee(_rest(5, max_tries=2), _shape(1000, rate=0.3), seed=3)
    assert finish is not None
    assert finish.at - NOW > timedelta(minutes=30)


def test_the_same_question_has_the_same_answer() -> None:
    assert foresee(_rest(80), _shape(200), seed=9) == foresee(_rest(80), _shape(200), seed=9)


def test_fewer_past_calls_and_fewer_sure_lines_make_a_wider_range() -> None:
    sure = foresee(_rest(400), _shape(5000), seed=2)
    unsure = foresee(_rest(400, lines_least=2), _shape(30), seed=2)
    assert sure is not None and unsure is not None
    assert unsure.late - unsure.early > 2 * (sure.late - sure.early)


def test_a_campaign_that_cannot_end_has_no_finish() -> None:
    assert foresee(_rest(10, hours={"start": "22:00", "end": "23:00"}), _shape(500), seed=1) is None


def test_ten_thousand_people_are_foreseen_in_well_under_a_second() -> None:
    """Three tries each with other times of day for the retries, over about a week. Measured at
    0.2 to 0.6 s, in this process's own time: other work on the machine is not counted, and
    neither is the coverage run's tracer, which makes this arithmetic seven times slower."""
    waiting = [
        Waiting(tried, NOW + timedelta(minutes=10 * n), 100) for tried in (0, 1) for n in range(50)
    ]
    rest = _rest(1, waiting=waiting, max_tries=3, spread_retries=True)
    shape = _shape(1000, rate=0.35)
    tracer = sys.gettrace()
    sys.settrace(None)
    try:
        began = time.process_time()
        finish = foresee(rest, shape, seed=4)
        took = time.process_time() - began
    finally:
        sys.settrace(tracer)
    assert finish is not None
    assert took < 3.0


def test_a_campaigns_own_calls_take_over_from_everybodys() -> None:
    everyone = _shape(5000, rate=0.2)
    none = weigh(campaign=CallShape(), client=CallShape(), similar=CallShape(), everyone=everyone)
    assert none is not None and none.based_on == "everyone" and none.calls_used == 5000
    few = weigh(
        campaign=_shape(20, rate=0.9),
        client=_shape(20, rate=0.9),
        similar=CallShape(),
        everyone=everyone,
    )
    many = weigh(
        campaign=_shape(400, rate=0.9),
        client=_shape(400, rate=0.9),
        similar=CallShape(),
        everyone=everyone,
    )
    assert few is not None and many is not None
    assert few.based_on == "everyone" and many.based_on == "campaign"
    assert none.shape.answer_rate(11) < few.shape.answer_rate(11) < many.shape.answer_rate(11)
    assert many.shape.answer_rate(11) == pytest.approx(0.87, abs=0.04)


def test_too_few_calls_say_nothing() -> None:
    thin = _shape(LEANS_ON - 1)
    assert weigh(campaign=thin, client=thin, similar=thin, everyone=thin) is None


def test_the_range_widens_until_it_holds_eight_in_ten() -> None:
    assert widening_for([5.0] * 9) == 1.0, "too few finished campaigns to say"
    assert widening_for([0.5] * 20) == 1.0, "never narrower than the simulation's own"
    assert widening_for([0.5] * 7 + [2.0, 9.0, 9.0]) == 2.0


def _really_happens(rng: random.Random, people: int, *, lines: int, rate: float) -> float:
    """One campaign call by call: no step of the clock and no groups, unlike the simulator.
    Seconds until the last call ends."""
    free = [0.0] * lines
    due = [(0.0, 0)] * people
    last = 0.0
    while due:
        due.sort()
        at, tried = due.pop(0)
        line = min(range(lines), key=lambda n: free[n])
        begins = max(at, free[line])
        spoke = rng.random() < rate
        held = max(5.0, rng.lognormvariate(4.1, 0.6)) if spoke else rng.uniform(15.0, 40.0)
        free[line] = begins + held + 2.0
        last = max(last, begins + held)
        if not spoke and tried + 1 < 2:
            due.append((begins + held + 1800.0, tried + 1))
    return last


def test_finished_campaigns_replayed_fall_inside_the_range() -> None:
    """A hundred invented campaigns, each with its own answer rate, foreseen from the forty calls
    before it and then played out one call at a time. The first fifty say how wide the range has to
    be; the last fifty are held to it. Eight in ten is what is aimed at, and fifty campaigns tell
    that to about six in a hundred, so the bound is one such step under it."""
    rng = random.Random(42)
    off: list[float] = []
    inside: list[bool] = []
    for n in range(100):
        rate, lines = rng.uniform(0.25, 0.7), rng.randint(2, 8)
        people = rng.randint(30, 120)
        seen: list[tuple[int, bool, int, float]] = []
        for _ in range(40):
            spoke = rng.random() < rate
            held = max(5.0, rng.lognormvariate(4.1, 0.6)) if spoke else rng.uniform(15.0, 40.0)
            seen.append((11, spoke, _bin(held), 1.0))
        own = shape_of(seen)
        known = weigh(
            campaign=own, client=own, similar=CallShape(), everyone=_shape(3000, rate=0.45)
        )
        assert known is not None
        finish = foresee(
            _rest(people, lines_most=lines, lines_least=lines, max_tries=2, gaps_minutes=[30]),
            known.shape,
            seed=n,
        )
        assert finish is not None
        ended = NOW + timedelta(seconds=_really_happens(rng, people, lines=lines, rate=rate))
        side = finish.late - finish.at if ended >= finish.at else finish.at - finish.early
        distance = abs(ended - finish.at) / max(side, timedelta(minutes=1))
        if n < 50:
            off.append(distance)
        else:
            inside.append(distance <= widening_for(off))
    share = sum(inside) / len(inside)
    print(f"range coverage: {share:.0%} of {len(inside)}, said {widening_for(off):.2f} times wider")
    assert share >= 0.74


def test_the_middles_lie_in_their_bins() -> None:
    assert [_bin(m) for m in HOLD_MIDDLES] == list(range(len(HOLD_MIDDLES)))
