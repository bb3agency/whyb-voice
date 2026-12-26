"""Every dial whose answer was lost is asked about in its turn (`_resolve_unconfirmed_dials`).

A campaign is over when each of its people is settled, so one dial the phone system cannot say
anything about may neither keep the ones behind it from being asked about nor the campaign open
for ever.
"""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from apps.api.core.redis import get_redis
from apps.api.db.session import tenant_session
from apps.api.engine import outage
from apps.api.engine.vendor_http import (
    EngineRejectedError,
    unreachable_error,
    unreadable_problem,
)
from apps.workers import campaign_dispatch
from sqlalchemy import text
from tests import engine_dial_hold_test as hold
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
    _tick_one_campaign,
)


def _no_answer() -> Exception:
    return unreachable_error(httpx.ReadTimeout("no answer"))


class _Asked(hold._Engine):
    """Says of every dial that it was never placed, except the ones in `mute`."""

    def __init__(self) -> None:
        super().__init__(failure=httpx.ReadTimeout("no answer"))
        self.mute: dict[str, Exception] = {}
        self.asked: list[str] = []

    async def find_placed_call(self, reference: str, *, agent_ref: str | None = None) -> str | None:
        self.asked.append(reference)
        if reference in self.mute:
            raise self.mute[reference]
        return self.placed.get(reference)


async def _lost_dials(
    monkeypatch: pytest.MonkeyPatch, people: int, *, hours: int = 1
) -> tuple[_Asked, uuid.UUID, uuid.UUID, list[str]]:
    phones = tuple(f"98766{uuid.uuid4().int % 10**5:05d}" for _ in range(people))
    tenant_id, campaign_id = await hold._campaign(phones)
    engine = _Asked()
    hold._use(monkeypatch, engine)
    hold._quiet_alarms(monkeypatch)
    for _ in phones:
        await _tick_one_campaign(tenant_id, campaign_id, slots=1)
        await get_redis().delete(*outage.state_keys())
    calls = [call_id for call_id, *_ in await hold._calls(tenant_id)]
    assert len(calls) == people
    async with tenant_session(tenant_id) as session:
        for place, call_id in enumerate(calls):
            await session.execute(
                text(
                    "UPDATE calls SET created_at = now() - make_interval(hours => :h) "
                    "+ make_interval(secs => :place) WHERE id = :c"
                ),
                {"h": hours, "place": place, "c": call_id},
            )
    engine.asked.clear()
    return engine, tenant_id, campaign_id, calls


async def _campaign_status(tenant_id: uuid.UUID, campaign_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        return str(
            await session.scalar(
                text("SELECT status FROM campaigns WHERE id = :c"), {"c": campaign_id}
            )
        )


async def test_a_dial_nobody_can_speak_for_does_not_keep_the_next_from_being_asked_about(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant_id, campaign_id, [first, second] = await _lost_dials(monkeypatch, 2)
    monkeypatch.setattr(campaign_dispatch, "UNCONFIRMED_RESOLVE_PER_VISIT", 1)
    engine.mute = {first: _no_answer()}

    settled = [
        await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id) for _ in range(3)
    ]

    assert engine.asked == [first, second, first], "each in its turn, the longest unasked first"
    assert settled == [0, 1, 0]
    assert await hold._contacts(tenant_id, campaign_id) == [("dialing", 1), ("pending", 0)]


async def test_several_nobody_can_speak_for_take_turns(monkeypatch: pytest.MonkeyPatch) -> None:
    engine, tenant_id, campaign_id, calls = await _lost_dials(monkeypatch, 3)
    engine.mute = {call: _no_answer() for call in calls}
    for _ in range(6):
        await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id)
    assert engine.asked == calls * 2, "one a visit, and the next visit starts behind it"


async def test_a_dial_the_phone_system_answers_uselessly_about_costs_the_others_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """It is answering, so there is no outage to spare: the same visit goes on to the next."""
    engine, tenant_id, campaign_id, [first, second] = await _lost_dials(monkeypatch, 2)
    engine.mute = {first: unreadable_problem()}
    assert await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id) == 1
    assert engine.asked == [first, second]


async def test_a_held_phone_system_does_not_keep_anothers_dials_waiting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, tenant_id, campaign_id, [first, second] = await _lost_dials(monkeypatch, 2)
    monkeypatch.setattr(campaign_dispatch, "UNCONFIRMED_RESOLVE_PER_VISIT", 1)
    looked: list[bool] = []

    async def held_once() -> bool:
        looked.append(True)
        return len(looked) == 1

    monkeypatch.setattr(campaign_dispatch, "hold_is_on", held_once)
    assert await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id) == 0
    assert await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id) == 1
    calls = {call_id: status for call_id, status, _ in await hold._calls(tenant_id)}
    assert (calls[first], calls[second]) == ("queued", "failed")


async def test_without_redis_the_oldest_is_asked_about_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant_id, campaign_id, calls = await _lost_dials(monkeypatch, 2)

    def gone() -> Any:
        raise ConnectionError("redis")

    async def not_held() -> bool:
        return False

    monkeypatch.setattr(campaign_dispatch, "hold_is_on", not_held)
    monkeypatch.setattr(campaign_dispatch, "get_redis", gone)
    assert await campaign_dispatch._resolve_unconfirmed_dials(tenant_id, campaign_id) == 2
    assert engine.asked == calls


@pytest.mark.parametrize(
    ("answer", "hours", "ends"),
    [
        (unreadable_problem(), 25, True),
        (EngineRejectedError(status=404), 25, True),
        # Not yet a day; our own key refused; the phone system down: each may still be answered.
        (unreadable_problem(), 23, False),
        (EngineRejectedError(status=401), 25, False),
        (EngineRejectedError(status=503), 25, False),
        (_no_answer(), 25, False),
    ],
)
async def test_the_campaign_completes_once_the_rest_is_answered(
    monkeypatch: pytest.MonkeyPatch, answer: Exception, hours: int, ends: bool
) -> None:
    """A dial the phone system still says nothing useful about a day later never will be
    answered. That person may have been rung, so they are finished with, not called again."""
    engine, tenant_id, campaign_id, [first, second] = await _lost_dials(monkeypatch, 2, hours=hours)
    engine.mute = {first: answer}
    engine.placed = {second: "out_found"}

    async def filed(_job: str, _payload: dict[str, Any], **_kw: Any) -> None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE campaign_contacts SET status = 'connected' WHERE last_call_id = :c"),
                {"c": second},
            )

    monkeypatch.setattr(campaign_dispatch, "enqueue", filed)
    dials = engine.dials
    for _ in range(3):
        await _tick_one_campaign(tenant_id, campaign_id)
        await get_redis().delete(*outage.state_keys())

    assert engine.dials == dials, "nobody is rung a second time"
    assert await hold._contacts(tenant_id, campaign_id) == [
        ("failed" if ends else "dialing", 1),
        ("connected", 1),
    ]
    assert await _campaign_status(tenant_id, campaign_id) == ("completed" if ends else "running")
