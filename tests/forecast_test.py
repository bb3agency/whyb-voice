"""Next month's estimate (`analytics/forecast`, D-1407): the method against series whose answer is
known, and against many random businesses whose next month is then counted.
"""

from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal

import pytest
from apps.api.analytics import forecast as f

RULES = f.Rules(weeks_back=8, fewest_weeks=6, sure_pct=80, widest_span=Decimal("2.5"))


def _weeks(*totals: int) -> list[Decimal]:
    return [Decimal(n) for n in totals]


# --- the parts ------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("sure", "degrees", "table"),
    [
        # NIST/SEMATECH e-Handbook of Statistical Methods, 1.3.6.7.2 (upper critical values).
        (80, 3, "1.638"),
        (80, 7, "1.415"),
        (90, 5, "2.015"),
        (95, 3, "3.182"),
        (95, 10, "2.228"),
        (95, 50, "2.009"),
    ],
)
def test_students_t_is_the_published_tables(sure: int, degrees: int, table: str) -> None:
    assert abs(f.student_t(sure, degrees) / Decimal(table) - 1) < Decimal("0.003")


@pytest.mark.parametrize(
    ("today", "month", "days"),
    [
        (date(2026, 12, 31), date(2027, 1, 1), 31),
        (date(2027, 1, 31), date(2027, 2, 1), 28),
        (date(2028, 1, 15), date(2028, 2, 1), 29),
        (date(2027, 3, 1), date(2027, 4, 1), 30),
    ],
)
def test_the_next_month_and_its_length(today: date, month: date, days: int) -> None:
    assert f.next_month(today) == (month, days)


def test_only_weeks_that_are_over_and_that_the_account_was_there_for() -> None:
    wednesday = date(2026, 12, 30)
    long_ago = f.whole_weeks(wednesday, began=date(2025, 1, 1), back=8)
    assert long_ago is not None
    assert (long_ago.start, long_ago.end, long_ago.days) == (
        date(2026, 11, 2),
        date(2026, 12, 27),
        56,
    )
    # Sunday's own week is not over yet; on Monday it is.
    sunday = f.whole_weeks(date(2026, 12, 27), began=date(2025, 1, 1), back=1)
    monday = f.whole_weeks(date(2026, 12, 28), began=date(2025, 1, 1), back=1)
    assert sunday is not None and sunday.end == date(2026, 12, 20)
    assert monday is not None and monday.end == date(2026, 12, 27)
    # Begun on a Tuesday: that week is only a part of one. Begun on a Monday: it is whole.
    tuesday = f.whole_weeks(wednesday, began=date(2026, 12, 8), back=8)
    assert tuesday is not None and tuesday.start == date(2026, 12, 14)
    on_monday = f.whole_weeks(wednesday, began=date(2026, 12, 7), back=8)
    assert on_monday is not None and on_monday.start == date(2026, 12, 7)
    assert f.whole_weeks(wednesday, began=date(2026, 12, 22), back=8) is None
    assert f.whole_weeks(wednesday, began=None, back=8) is None


# --- businesses whose answer is known ---------------------------------------------------


@pytest.mark.parametrize(("days", "low", "high"), [(28, 400, 400), (30, 428, 429), (31, 442, 443)])
def test_the_same_week_every_week_is_that_week_times_the_month(
    days: int, low: int, high: int
) -> None:
    found, why = f.estimate(_weeks(*[100] * 8), days=days, rules=RULES)
    assert why is None
    assert found == f.Span(low=Decimal(low), high=Decimal(high))


def test_a_steady_business_by_hand() -> None:
    """Weeks 90 and 110 in turn: mean 100, s = 10 * sqrt(8/7) = 10.690; four weeks more, so
    spread = 1.415 * 10.690 * sqrt(4 + 16/8) = 37.05."""
    found, _ = f.estimate(_weeks(*[90, 110] * 4), days=28, rules=RULES)
    assert found == f.Span(low=Decimal(362), high=Decimal(438))


def test_one_huge_campaign_week_leaves_no_estimate() -> None:
    assert f.estimate(_weeks(20, 22, 19, 21, 900, 20, 23, 18), days=30, rules=RULES) == (
        None,
        "too_wide",
    )


def test_a_new_account_has_no_estimate_until_it_has_the_weeks() -> None:
    assert f.estimate(_weeks(*[40] * 5), days=30, rules=RULES) == (None, "too_few_weeks")
    assert f.estimate([], days=30, rules=RULES) == (None, "too_few_weeks")
    assert f.estimate(_weeks(*[40] * 6), days=30, rules=RULES)[1] is None


def test_an_account_that_stopped_has_no_estimate() -> None:
    assert f.estimate(_weeks(80, 84, 79, 82, 0, 0, 0, 0), days=30, rules=RULES)[1] == "too_wide"
    assert f.estimate(_weeks(*[0] * 8), days=30, rules=RULES) == (None, "too_wide")


def test_a_growing_business_is_told_what_weeks_like_these_come_to() -> None:
    """The method supposes weeks like the last ones, so it stands on their mean and not on where
    the climb leads: the screen says that a growing business will come out higher."""
    weeks = _weeks(60, 66, 72, 78, 84, 90, 96, 102)
    found, why = f.estimate(weeks, days=28, rules=RULES)
    assert why is None and found is not None
    assert found.low < 4 * 81 < found.high
    assert found.high < 4 * 120, "a month of the weeks this climb leads to"


def test_a_span_as_wide_as_allowed_is_shown_and_a_wider_one_is_not() -> None:
    weeks = _weeks(*[70, 130] * 4)
    found, _ = f.estimate(weeks, days=28, rules=RULES)
    assert found is not None
    times = found.high / found.low
    for widest, shown in ((times, True), (times - Decimal("0.01"), False)):
        rules = f.Rules(weeks_back=8, fewest_weeks=6, sure_pct=80, widest_span=widest)
        assert (f.estimate(weeks, days=28, rules=rules)[0] is not None) is shown


def test_money_stays_decimal_and_whole_rupees() -> None:
    weeks = [Decimal("1033.33"), Decimal("966.67")] * 4
    found, _ = f.estimate(weeks, days=30, rules=RULES)
    assert found is not None
    for end in (found.low, found.high):
        assert isinstance(end, Decimal) and end == end.to_integral_value()
    assert found.low < Decimal(1000) * 30 / 7 < found.high


# --- how often the real month falls inside --------------------------------------------------


def _hits(sure: int, *, businesses: int, seed: int) -> tuple[Decimal, Decimal]:
    """How often the next real month fell inside a span that was given, and how often one was.

    Each business has its own size, its own unevenness from day to day and from week to week, and
    quiet Sundays. It is asked on a random day, so the month starts anywhere in a week and the
    days still left of this month lie between the weeks read and the days counted."""
    r = random.Random(seed)
    rules = f.Rules(weeks_back=8, fewest_weeks=6, sure_pct=sure, widest_span=Decimal("2.5"))
    given = inside = 0
    for _ in range(businesses):
        today = date(2026, 1, 1) + timedelta(days=r.randrange(1461))
        month, days = f.next_month(today)
        began = today - timedelta(days=r.randrange(60, 200))
        size, evenness = r.uniform(5, 60), r.choice((3, 8, 30))
        swing = r.choice((0.0, 0.1, 0.25))
        counts: dict[date, int] = {}
        day, week = began, 1.0
        while day < month + timedelta(days=days):
            if day.weekday() == 0:
                week = max(0.1, r.gauss(1, swing))
            mean = size * week * (0.3 if day.weekday() == 6 else 1)
            counts[day] = round(r.gammavariate(evenness, mean / evenness))
            day += timedelta(days=1)
        window = f.whole_weeks(today, began=began, back=rules.weeks_back)
        assert window is not None
        totals = [counts[d] for d in window.calendar()]
        weeks = [Decimal(sum(totals[i : i + 7])) for i in range(0, len(totals), 7)]
        found, _why = f.estimate(weeks, days=days, rules=rules)
        if found is None:
            continue
        given += 1
        real = sum(n for d, n in counts.items() if d >= month)
        inside += found.low <= real <= found.high
    return Decimal(inside) / given, Decimal(given) / businesses


@pytest.mark.parametrize("sure", [70, 80, 90])
def test_the_real_month_falls_inside_about_as_often_as_it_says(sure: int) -> None:
    hit, given = _hits(sure, businesses=2000, seed=1407)
    print(f"sure {sure}%: inside {hit:.1%}, given to {given:.1%} of them")
    # Four standard errors of 2,000 businesses are 4 points; each end is rounded outward, which
    # only ever adds to it.
    assert abs(hit - Decimal(sure) / 100) < Decimal("0.04")
    assert given > Decimal("0.9")
