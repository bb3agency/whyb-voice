"""Somebody a campaign is still to try again, who has been spoken with since, is not rung again.

FAILS IF: they rang the business back after missing the campaign's call, or a person of the business
had them called back about it, they talked, and the campaign's next try rings them all the same; or
a hang-up, a test call or a call from before that try counts as having spoken with them.
"""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.core.settings import get_settings
from tests.campaign_cut_short_test import Cut, _another_call, _cut, _daytime
from tests.played_message_test import _tick, engine

__all__ = ["_daytime", "engine"]


async def _missed() -> Cut:
    """One person a running campaign rang once, unanswered, whose next try is due."""
    made = await _cut(status="running")
    await made.ended(made.call, "no_answer", outcome_tag="missed", ending=None)
    await made.run("UPDATE campaign_contacts SET next_attempt_at = now()")
    await made.run(
        "UPDATE campaigns SET consent_source = 'existing_customer', consent_collected_at = now()"
    )
    return made


async def _is_rung(made: Cut) -> bool:
    return bool((await _tick(made.tenant, made.campaign))["dialled"])


async def test_nobody_spoke_with_them_so_the_next_try_is_made() -> None:
    assert await _is_rung(await _missed())


async def test_they_rang_back_and_talked() -> None:
    made = await _missed()
    await made.ended(await _another_call(made, direction="inbound"))
    assert not await _is_rung(made)


async def test_they_were_called_back_about_it_and_talked() -> None:
    made = await _missed()
    pressed = await made.press()
    assert pressed["status"] == "queued", pressed
    await made.ended(pressed["call_id"], outcome_tag="needs_you", campaign_id=made.campaign)
    assert not await _is_rung(made)


async def test_they_rang_back_before_the_missed_call_was_filed() -> None:
    made = await _cut(status="running", attempts=3)
    await made.run(
        "UPDATE calls SET status = 'no_answer', outcome_tag = 'missed', ending = NULL "
        "WHERE id = :c",
        c=made.call,
    )
    await made.ended(await _another_call(made, direction="inbound"))
    assert await made.ended(made.call, "no_answer") == "connected"


@pytest.mark.parametrize(
    ("direction", "more"),
    [
        ("inbound", {"outcome_tag": "hung_up_early"}),
        ("inbound", {"status": "no_answer"}),
        # Somebody else's call to them: the campaign's own "skip people reached lately" decides.
        ("outbound", {}),
    ],
)
async def test_what_leaves_them_to_be_tried_again(
    direction: str, more: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    # The quiet time after a call they picked up (D-1419) is over, or switched off.
    monkeypatch.setattr(get_settings(), "follow_up_quiet_hours", 0)
    made = await _missed()
    await made.run("UPDATE campaigns SET skip_recent_days = NULL")
    call = await _another_call(made, direction=direction, **more)
    await made.ended(call, more.get("status", "completed"))
    assert await _is_rung(made)


async def test_whoever_was_reached_after_the_last_try_is_not_among_those_never_reached() -> None:
    made = await _cut(status="running", attempts=3)
    assert await made.ended(made.call, "no_answer", outcome_tag="missed", ending=None) == "failed"
    pressed = await made.press()
    await made.ended(pressed["call_id"], outcome_tag="needs_you", campaign_id=made.campaign)
    assert (await made.person())[0] == "connected"


async def test_talking_does_not_play_them_a_message_they_did_not_hear() -> None:
    made = await _missed()
    await made.run("UPDATE campaigns SET plays_message = true")
    await made.ended(await _another_call(made, direction="inbound"))
    assert (await made.person())[0] == "pending"
