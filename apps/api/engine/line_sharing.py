"""Who gets the next free line: the one rule every client's calls out are held to (D-1210).

Lines are dealt one at a time. Whoever has fewer calls on than every client is guaranteed goes
first, and among them whoever has waited longest; after that, whoever has the fewest calls on. So
nobody is given a third call while a client wanting its second waits, what is left is shared evenly
between those who can use it, and no line stays idle while somebody could call on it.

No call going on is ever cut: a client over its even share keeps its calls and is given no more
until the others have caught up. Proportional shares were the alternative; with two to ten calls
each they round to the same numbers and are harder to explain to the client who asks.
"""

from __future__ import annotations

import heapq
from collections.abc import Iterable
from dataclasses import dataclass, replace
from uuid import UUID


@dataclass(frozen=True, slots=True)
class Sharer:
    client: UUID
    #: Its calls on now, in and out.
    on: int
    #: More calls it would place now if it had the lines.
    wants: int
    #: The most it may have at once, in and out.
    most: int
    #: When it was last given a line, as a Unix time; 0 for never.
    since: float = 0.0


def deal(sharers: Iterable[Sharer], free: int, *, guaranteed: int) -> dict[UUID, int]:
    """How many of `free` lines each client is given now, in the order they are first served. A
    client given none is not in it."""

    def place(sharer: Sharer, given: int) -> tuple[int, int, float, str]:
        level = sharer.on + given
        if level < guaranteed:
            # Somebody served a moment ago has waited least, whatever its last call says.
            return (0, given, sharer.since, str(sharer.client))
        return (1, level, sharer.since, str(sharer.client))

    def may_take(sharer: Sharer, given: int) -> bool:
        return given < sharer.wants and sharer.on + given < sharer.most

    held = {sharer.client: sharer for sharer in sharers}
    line = [(place(s, 0), s.client) for s in held.values() if may_take(s, 0)]
    heapq.heapify(line)
    dealt: dict[UUID, int] = {}
    left = free
    while left > 0 and line:
        _, client = heapq.heappop(line)
        given = dealt.get(client, 0) + 1
        dealt[client] = given
        left -= 1
        if may_take(held[client], given):
            heapq.heappush(line, (place(held[client], given), client))
    return dealt


def even_shares(
    sharers: Iterable[tuple[Sharer, int]], lines: int, *, guaranteed: int
) -> dict[UUID, int]:
    """The calls out each client comes to once every call now on has ended and its line has been
    dealt again: each sharer with how many of its calls on are calls in, which are not dealt."""
    settled = [
        replace(sharer, on=inbound, wants=sharer.wants + sharer.on - inbound)
        for sharer, inbound in sharers
    ]
    return deal(settled, lines, guaranteed=guaranteed)


__all__ = ["Sharer", "deal", "even_shares"]
