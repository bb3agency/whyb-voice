"""A campaign's next try and a call with the same person at the same moment (two sessions each).

A call is over minutes before it is written up, and only the write-up's last step takes its person
off the campaign's tries. FAILS IF: the campaign rings somebody who has just talked with the
business because that step has not run; it finds them claimed by the tick and settles nobody, and
they are rung; or somebody who only hung up at once is taken for one who talked.
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from apps.api.campaigns import cut_short
from apps.api.db.session import tenant_session
from apps.workers import campaign_dispatch
from tests.campaign_cut_short_test import Cut, _another_call, _daytime
from tests.campaign_spoken_since_test import _is_rung, _missed
from tests.played_message_test import engine

__all__ = ["_daytime", "engine"]


async def _waiting_rule(made: Cut) -> str | None:
    rule = (
        await made.run("SELECT waiting_rule FROM campaign_contacts WHERE id = :c", c=made.contact)
    ).scalar_one()
    return None if rule is None else str(rule)


async def test_they_talked_and_the_call_is_still_being_written_up() -> None:
    made = await _missed()
    call = await _another_call(made, direction="inbound", outcome_tag=None)
    assert not await _is_rung(made)
    assert await made.person() == ("pending", 1, made.call)
    assert await _waiting_rule(made) == campaign_dispatch.JUST_SPOKEN_RULE
    assert await made.ended(call, outcome_tag="needs_you") is None
    assert (await made.person())[0] == "connected"


async def test_what_the_call_came_to_is_written_and_its_last_step_is_not_reached() -> None:
    made = await _missed()
    await _another_call(made, direction="inbound")
    assert not await _is_rung(made)
    assert await made.person() == ("connected", 1, made.call)


async def test_a_call_nobody_ever_writes_up_does_not_hold_them_for_good() -> None:
    made = await _missed()
    call = await _another_call(made, direction="inbound", outcome_tag=None)
    await made.run("UPDATE calls SET updated_at = now() - interval '1 hour' WHERE id = :c", c=call)
    assert not await _is_rung(made)
    assert (await made.person())[0] == "connected"


@pytest.mark.parametrize("more", [{"outcome_tag": "hung_up_early"}, {"status": "no_answer"}])
async def test_a_call_that_came_to_nothing_leaves_the_try_to_be_made(more: dict[str, Any]) -> None:
    made = await _missed()
    await _another_call(made, direction="inbound", **more)
    assert await _is_rung(made)


async def test_somebody_not_tried_yet_is_called_though_they_rang_us() -> None:
    made = await _missed()
    await made.run("UPDATE campaign_contacts SET attempts = 0 WHERE id = :c", c=made.contact)
    await _another_call(made, direction="inbound")
    assert await _is_rung(made)


async def test_the_write_up_ends_while_the_tick_holds_the_person(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The settling finds them claimed, not waiting; the dial still does not go out."""
    made = await _missed()
    call = await _another_call(made, direction="inbound")
    asked = campaign_dispatch.campaign_dialable_now
    settled: list[int] = []

    async def settle_first(*args: Any, **kwargs: Any) -> Any:
        async with tenant_session(made.tenant) as other:
            settled.append(await cut_short.settle_spoken(other, call))
        return await asked(*args, **kwargs)

    monkeypatch.setattr(campaign_dispatch, "campaign_dialable_now", settle_first)
    assert not await _is_rung(made)
    assert settled == [0], "the tick had not claimed them yet, so this proves nothing"
    assert await made.person() == ("connected", 1, made.call)


async def test_the_settling_and_the_claim_meet_on_the_same_row() -> None:
    """The settling holds the row as the tick claims: the claim passes them by."""
    made = await _missed()
    call = await _another_call(made, direction="inbound")
    async with tenant_session(made.tenant) as other:
        assert await cut_short.settle_spoken(other, call) == 1
        assert not await asyncio.wait_for(_is_rung(made), 20)
    assert await made.person() == ("connected", 1, made.call)


async def test_call_back_pressed_as_the_tick_reaches_them_rings_them_once() -> None:
    made = await _missed()
    pressed, _ = await asyncio.gather(made.press_raw(), _is_rung(made))
    placed = await made.run(
        "SELECT count(*) FROM calls WHERE to_e164 = :p AND id <> :c AND direction = 'outbound' "
        "AND not_placed_reason IS NULL",
        p=made.phone,
        c=made.call,
    )
    assert placed.scalar_one() == 1, pressed.text
