"""Lines for people ringing in, by the standard telephone formula (Erlang B)."""

from __future__ import annotations


def refused_share(load: float, lines: int) -> float:
    """The share of callers who find every one of `lines` taken, when `load` calls are on at once
    on average: B(0) = 1, B(n) = load·B(n-1) / (n + load·B(n-1)). The recursion rather than the
    formula of factorials, which overflows at a few hundred lines."""
    share = 1.0
    for line in range(1, lines + 1):
        share = load * share / (line + load * share)
    return share


def lines_for(load: float, *, refused_at_most: float, most: int) -> int:
    """The fewest lines at which no more than `refused_at_most` of callers are refused, up to
    `most`. None are needed where nobody rang."""
    if load <= 0:
        return 0
    return next((n for n in range(1, most) if refused_share(load, n) <= refused_at_most), most)


__all__ = ["lines_for", "refused_share"]
