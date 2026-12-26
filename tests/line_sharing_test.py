"""The rule that shares the lines, over one to sixty clients (D-1210)."""

from __future__ import annotations

import random
import uuid

import pytest
from apps.api.engine.erlang import lines_for, refused_share
from apps.api.engine.line_sharing import Sharer, deal, even_shares

GUARANTEED = 2


def _crowd(rng: random.Random, clients: int) -> list[Sharer]:
    out = []
    for _ in range(clients):
        most = rng.choice([1, 2, 4, 10, 10, 10, 10, 25])
        out.append(
            Sharer(
                uuid.UUID(int=rng.getrandbits(128)),
                on=rng.randint(0, most),
                wants=rng.choice([0, 1, 3, 20]),
                most=most,
                since=rng.random() * 1000,
            )
        )
    return out


@pytest.mark.parametrize("seed", range(120))
def test_what_the_rule_promises_everybody(seed: int) -> None:
    rng = random.Random(seed)
    crowd = _crowd(rng, 1 + seed % 60)
    free = rng.randint(0, 60)
    given = deal(crowd, free, guaranteed=GUARANTEED)
    after = {s.client: s.on + given.get(s.client, 0) for s in crowd}

    assert sum(given.values()) <= free
    for s in crowd:
        got = given.get(s.client, 0)
        assert got <= s.wants, "nobody is given a line it has no call for"
        assert got == 0 or after[s.client] <= s.most, "nobody passes its most"

    hungry = [s for s in crowd if given.get(s.client, 0) < s.wants and after[s.client] < s.most]
    if hungry:
        assert sum(given.values()) == free, "no line is left while somebody could call on it"
    for waits in hungry:
        for other in crowd:
            if not given.get(other.client):
                continue
            if after[waits.client] < GUARANTEED:
                assert after[other.client] <= GUARANTEED, "no third call while a second waits"
            else:
                assert after[other.client] <= max(after[waits.client] + 1, GUARANTEED), (
                    "above the guarantee, nobody is more than one call ahead of who still waits"
                )


@pytest.mark.parametrize("clients", [1, 5, 22, 23, 60])
def test_everybody_calling_gets_the_guarantee_while_it_fits(clients: int) -> None:
    lines = 45
    crowd = [Sharer(uuid.UUID(int=n + 1), 0, 100, 10) for n in range(clients)]
    given = deal(crowd, lines, guaranteed=GUARANTEED)
    assert max(given.values()) <= 10
    if clients * GUARANTEED <= lines:
        assert min(given.get(s.client, 0) for s in crowd) >= GUARANTEED
    else:
        assert sum(given.values()) == lines


def test_who_waited_longest_goes_first_when_the_guarantee_does_not_fit() -> None:
    crowd = [Sharer(uuid.UUID(int=n + 1), 0, 5, 10, since=float(100 - n)) for n in range(5)]
    given = deal(crowd, 3, guaranteed=GUARANTEED)
    assert list(given) == [crowd[4].client, crowd[3].client, crowd[2].client]
    assert set(given.values()) == {1}, "one each before anybody's second"


def test_a_client_that_starts_later_gets_the_next_lines_and_nobody_is_cut() -> None:
    """One client has nine of nine lines. Another begins: the next two that free are its own, and
    then they even out, one freed line at a time."""
    first, second = uuid.UUID(int=1), uuid.UUID(int=2)
    on = {first: 9, second: 0}
    for _call_ends in range(7):
        on[first] -= 1
        crowd = [
            Sharer(first, on[first], 20, 10, since=0.0),
            Sharer(second, on[second], 20, 10, since=50.0),
        ]
        [(client, one)] = deal(crowd, 1, guaranteed=GUARANTEED).items()
        assert one == 1
        on[client] += 1
        assert sum(on.values()) == 9
    assert sorted(on.values()) == [4, 5]


def test_dealing_one_line_at_a_time_comes_to_the_same_as_dealing_them_together() -> None:
    """The pass deals once and every dial deals again: they must not disagree."""
    rng = random.Random(7)
    for _ in range(50):
        crowd = [Sharer(s.client, s.on, s.wants, s.most, since=0.0) for s in _crowd(rng, 12)]
        at_once = deal(crowd, 15, guaranteed=0)
        now = {s.client: s for s in crowd}
        total = {s.client: 0 for s in crowd}
        for left in range(15, 0, -1):
            step = deal(now.values(), left, guaranteed=0)
            if not step:
                break
            client = next(iter(step))
            s = now[client]
            now[client] = Sharer(client, s.on + 1, s.wants - 1, s.most, 0.0)
            total[client] += 1
        assert {c: n for c, n in total.items() if n} == at_once


def test_even_shares_leave_calls_in_out_of_the_dealing() -> None:
    a, b = uuid.UUID(int=1), uuid.UUID(int=2)
    shares = even_shares(
        [(Sharer(a, 6, 10, 10), 4), (Sharer(b, 0, 10, 10), 0)], 8, guaranteed=GUARANTEED
    )
    assert shares == {b: 6, a: 2}, "four callers count towards what the first one has"


def test_erlang_b_against_the_published_table() -> None:
    """Offered loads at 1% blocking from the usual Erlang B table: 5 lines carry 1.36, 10 carry
    4.46, 20 carry 12.0."""
    for lines, load in ((5, 1.36), (10, 4.46), (20, 12.0)):
        assert refused_share(load, lines) == pytest.approx(0.01, abs=0.0005)
        assert lines_for(load * 0.99, refused_at_most=0.01, most=100) == lines
    assert lines_for(0.0, refused_at_most=0.01, most=100) == 0
    assert lines_for(500.0, refused_at_most=0.01, most=8) == 8
