"""How calls go, as counts, and how much a campaign's own few calls lean on everybody's
(`campaigns/finish_sim`, D-1210).

Counts only: how many calls were tried and answered in each hour of the day, and how long a line was
held, answered and not. Four sources, each leaning on the one before it: everybody's calls, the same
kind of business's, this client's, this campaign's. A source with few calls of its own is worth
`LEANS_ON` calls of the one before, so the first estimate is sensible and the campaign's own shape
takes over within some tens of calls (the empirical-Bayes estimate of a rate by a prior of so many
pseudo-counts).
"""

from __future__ import annotations

from bisect import bisect_left
from collections.abc import Iterable
from dataclasses import dataclass, field
from itertools import pairwise
from typing import Final, Literal

FinishSource = Literal["campaign", "client", "similar", "everyone"]

#: The upper edges, in seconds, of the bins a held line is counted in: `outbound_call_shapes`
#: (migration d9f4b1c7e263) counts by these, so a change here is a new migration there.
HOLD_EDGES: Final = (
    5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 90, 120, 150, 180, 240, 300, 420, 600, 900, 1500,
)  # fmt: skip
#: What a call in each bin is taken to have lasted: the middle, and for the last one a call at the
#: longest an agent is usually given.
HOLD_MIDDLES: Final = (
    2.5,
    *((low + high) / 2 for low, high in pairwise(HOLD_EDGES)),
    2100.0,
)
#: How many of its own calls a source needs before it says more than the one it leans on.
LEANS_ON: Final = 30
#: The same for one hour of the day against the whole day.
HOUR_LEANS_ON: Final = 20.0


@dataclass(slots=True)
class CallShape:
    tried: list[float] = field(default_factory=lambda: [0.0] * 24)
    answered: list[float] = field(default_factory=lambda: [0.0] * 24)
    #: Calls by how long the line was held: not answered, then answered.
    held: tuple[list[float], list[float]] = field(
        default_factory=lambda: ([0.0] * len(HOLD_MIDDLES), [0.0] * len(HOLD_MIDDLES))
    )

    @property
    def calls(self) -> float:
        return sum(self.tried)

    def add(self, *, hour: int, answered: bool, bin_: int, calls: float) -> None:
        self.tried[hour] += calls
        self.answered[hour] += calls if answered else 0.0
        self.held[int(answered)][min(bin_, len(HOLD_MIDDLES) - 1)] += calls

    def without(self, part: CallShape) -> CallShape:
        """These calls less `part`, which are among them, so no call is counted twice."""

        def less(own: list[float], theirs: list[float]) -> list[float]:
            return [max(0.0, a - b) for a, b in zip(own, theirs, strict=True)]

        return CallShape(
            less(self.tried, part.tried),
            less(self.answered, part.answered),
            (less(self.held[0], part.held[0]), less(self.held[1], part.held[1])),
        )

    def leaning_on(self, other: CallShape) -> CallShape:
        """This one's own counts, and up to `LEANS_ON` calls' worth of `other`."""
        weight = min(1.0, LEANS_ON / other.calls) if other.calls else 0.0

        def with_theirs(own: list[float], theirs: list[float]) -> list[float]:
            return [a + weight * b for a, b in zip(own, theirs, strict=True)]

        return CallShape(
            with_theirs(self.tried, other.tried),
            with_theirs(self.answered, other.answered),
            (
                with_theirs(self.held[0], other.held[0]),
                with_theirs(self.held[1], other.held[1]),
            ),
        )

    def all_held_for(self, seconds: float) -> None:
        """Every answered call held its line for this long: one that plays a message."""
        answered = self.held[1]
        total = sum(answered)
        answered[:] = [0.0] * len(answered)
        answered[bisect_left(HOLD_EDGES, seconds)] = total

    def answer_rate(self, hour: int) -> float:
        calls = self.calls
        overall = (sum(self.answered) + 1.0) / (calls + 2.0)
        return (self.answered[hour] + HOUR_LEANS_ON * overall) / (self.tried[hour] + HOUR_LEANS_ON)


def shape_of(rows: Iterable[tuple[int, bool, int, float]]) -> CallShape:
    """From (hour of the day in IST, answered, bin, calls)."""
    shape = CallShape()
    for hour, answered, bin_, calls in rows:
        shape.add(hour=int(hour), answered=bool(answered), bin_=int(bin_), calls=float(calls))
    return shape


@dataclass(frozen=True, slots=True)
class Evidence:
    shape: CallShape
    #: The source it rests on most: the nearest one with enough calls of its own.
    based_on: FinishSource
    calls_used: int


def weigh(
    *, campaign: CallShape, client: CallShape, similar: CallShape, everyone: CallShape
) -> Evidence | None:
    """None while no source has enough calls to say anything."""
    sources: tuple[tuple[FinishSource, CallShape], ...] = (
        ("campaign", campaign),
        ("client", client),
        ("similar", similar),
        ("everyone", everyone),
    )
    nearest = next((s for s in sources if s[1].calls >= LEANS_ON), None)
    if nearest is None:
        return None
    shape = everyone
    for source in (similar, client, campaign):
        shape = source.leaning_on(shape)
    return Evidence(shape, nearest[0], round(nearest[1].calls))


__all__ = [
    "HOLD_EDGES",
    "HOLD_MIDDLES",
    "LEANS_ON",
    "CallShape",
    "Evidence",
    "FinishSource",
    "shape_of",
    "weigh",
]
