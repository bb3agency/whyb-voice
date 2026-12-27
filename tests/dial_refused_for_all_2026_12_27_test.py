"""A dial refused for the account, its number or our key: whoever is next would be told the same."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.own_call_loop_test import carrier  # noqa: F401 - fixture
from tests.shared_lines_plivo_test import World, _business, _people_of, world  # noqa: F401
from tests.shared_lines_support import only_these_clients

pytestmark = [pytest.mark.rls]


# --- a refusal every dial would meet ------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "said", "alarm"),
    [
        (401, "authentication failed", "engine_dial_setup_refused"),
        (
            400,
            "+918000000001 cannot place calls as its compliance application is not in "
            "'accepted' status",
            "carrier_number_papers_not_accepted",
        ),
    ],
    ids=["our-key", "its-number"],
)
async def test_a_dial_refused_for_the_account_is_not_asked_again_for_the_whole_list(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
    status: int,
    said: str,
    alarm: str,
) -> None:
    """Each person behind it was asked for and put away for half an hour, three every half minute
    down a list of thousands, on lines another client was waiting for; nobody here was told."""
    refused = await _business(monkeypatch, people=30, at_once=3)
    other = await _business(monkeypatch, people=6, at_once=2)
    only_these_clients(monkeypatch, {refused: 0, other: 0})
    async with tenant_session(refused) as session:
        ours = (await session.execute(text("SELECT e164 FROM phone_numbers"))).scalar_one()
    asked: list[str] = []
    dial = world.plivo._dial

    def answer(body: dict[str, Any]) -> httpx.Response:
        if f"+{body['from'].lstrip('+')}" != ours:
            return dial(body)
        asked.append(body["to"])
        return httpx.Response(status, json={"error": said})

    monkeypatch.setattr(world.plivo, "_dial", answer)
    with alert_scope() as raised:
        for _ in range(4):
            await world.tick()
            await world.run_jobs()
    assert len(asked) == 1, "the second would be told the same"
    assert raised.count(alarm) == 1
    assert {attempts for _, attempts in await _people_of(refused)} == {0}
    assert world.plivo.on == 2, "the other client goes on calling"
