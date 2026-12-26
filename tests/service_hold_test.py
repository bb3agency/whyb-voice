"""Nobody is rung by an agent that cannot think or hear (`ops/service_hold`, D-1168).

The service is a fake that answers as the real ones document it; the record, the hold, the warnings
and the campaign tick are real.
"""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import pytest
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine import outage
from apps.api.engine.fake import FakeEngine
from apps.api.ops import service_ask, service_changes, service_hold
from apps.api.ops.balance_models import OutsideServiceState
from apps.api.ops.balance_registry import needed_for_calls, services
from apps.api.ops.balance_watch import work_out
from apps.api.ops.service_ask import read_answer
from apps.api.ops.service_changes import read_change
from apps.api.reliability import loop_reading, service_refusals
from apps.api.reliability.loop_reading import LoopReading
from apps.workers import balances, campaign_dispatch
from apps.workers.settings import FUNCTIONS
from arq.worker import Function
from sqlalchemy import text
from tests import engine_dial_hold_test as hold
from tests.call_fixtures import forget_outside_services
from tests.engine_dial_hold_test import _daytime, _settle_what_this_module_started
from whyb_shared.provider_credit import out_of_credit

__all__ = ["_daytime", "_settle_what_this_module_started"]

NO_CREDIT = '{"error": {"code": 402, "status": "RESOURCE_EXHAUSTED", "message": "Your prepayment'
NO_CREDIT += ' credits are depleted."}}'
BUSY = '{"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded for'
BUSY += ' metric: generate_content_requests_per_minute"}}'


class Asked:
    """What each service answers, and how often it was asked."""

    def __init__(self) -> None:
        self.answer: service_ask.Answer = "works"
        self.asked: list[str] = []


@pytest.fixture(autouse=True)
async def _clean(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    async def clean() -> None:
        await forget_outside_services()
        await get_redis().delete(
            loop_reading.KEY,
            *(service_hold._KEY_REFUSED.format(key=key) for key in services()),
            *outage.state_keys(),
        )

    await clean()
    yield
    await clean()


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch) -> Asked:
    """Calls need Gemini and Sarvam here, as on our own loop, and the dial itself is a fake's."""
    now = Asked()

    async def ask(key: str) -> service_ask.Answer:
        now.asked.append(key)
        return now.answer

    monkeypatch.setattr(service_ask, "ask", ask)
    monkeypatch.setattr(service_changes, "needed_now", lambda: frozenset({"gemini", "sarvam"}))
    monkeypatch.setattr(get_settings(), "service_ask_every_minutes", 60)
    return now


@pytest.fixture
def alarms(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []
    monkeypatch.setattr(
        service_changes, "alert", lambda _stage, code, **kw: seen.append(kw["episode"])
    )
    monkeypatch.setattr(
        service_changes,
        "resolve_alert",
        lambda _stage, code, **kw: seen.append(f"-{kw['episode']}"),
    )
    return seen


async def _told() -> list[tuple[str, str, bool]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT from_state, to_state, calls_stopped FROM outside_service_warnings "
                "ORDER BY created_at, id"
            )
        )
        return [(row[0], row[1], row[2]) for row in rows.all()]


# --- credit, or too many requests ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "said", "found"),
    [
        (200, "{}", "works"),
        (402, NO_CREDIT, "credit"),
        (402, "", "credit"),
        (429, NO_CREDIT.replace("402", "429"), "unknown"),
        (429, BUSY, "unknown"),
        (429, '{"error": {"code": "rate_limit_exceeded_error"}}', "unknown"),
        (429, '{"error": {"code": "seat_budget_exhausted_error"}}', "unknown"),
        (408, "", "unknown"),
        (403, '{"error": {"code": "invalid_api_key_error"}}', "key_refused"),
        (400, '{"error": {"details": [{"reason": "API_KEY_INVALID"}]}}', "key_refused"),
        (400, '{"error": {"message": "max_tokens is not allowed"}}', "unknown"),
        (503, NO_CREDIT, "unknown"),
    ],
)
def test_an_empty_account_is_told_from_too_many_requests(
    status: int, said: str, found: str
) -> None:
    assert read_answer(status, said) == found


def test_a_word_of_credit_alone_is_believed_only_where_statuses_are_shared() -> None:
    assert out_of_credit(None, "quota_exceeded") and not out_of_credit(500, "quota_exceeded")


def test_what_a_call_needs_is_what_has_no_stand_in() -> None:
    assert needed_for_calls("pipecat") == {"gemini", "sarvam", "plivo"}
    assert needed_for_calls("bolna") == {"gemini", "sarvam", "bolna"}
    assert needed_for_calls("fake") == frozenset()


# --- the hold -----------------------------------------------------------------------------------


async def test_a_refusal_stops_calls_at_once_and_is_told_once(
    asked: Asked, alarms: list[str]
) -> None:
    await loop_reading.keep_reading(LoopReading("takes_calls", taken_at=time.time()))
    await service_hold.note_refusal("gemini", "credit")
    await service_hold.note_refusal("gemini", "credit")
    refused = await outage.dial_hold_refusal()
    assert refused is not None and refused.code == outage.OUTAGE_HOLD_CODE
    assert "emini" not in f"{refused.title} {refused.detail} {refused.remediation}"
    assert await outage.hold_is_on(), "the client's banner says calls are paused"
    reading = await loop_reading.kept_reading()
    assert reading is not None and reading.standing == "down", "callers get the business's phone"
    assert await _told() == [("not_known", "out", True)]
    assert set(alarms) == {"service:gemini"}
    assert asked.asked == [], "nobody asks a service that has just said no"


async def test_a_dead_model_is_found_out_before_anybody_is_rung(
    asked: Asked, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """20 Dec 2026: the credit ran out in a quiet hour, and a person was rung to find out."""
    engine = FakeEngine()
    hold._use(monkeypatch, engine)
    dialled: list[str] = []

    async def dial(ref: str, to: str, ctx: Any) -> str:
        dialled.append(to)
        return "fake-call"

    monkeypatch.setattr(engine, "start_outbound_call", dial)
    # Calls another file left live in the shared database take no line of this test's.
    monkeypatch.setattr(campaign_dispatch, "outbound_line_pool", lambda *_a, **_k: 200)
    tenant_id, campaign_id = await hold._campaign(("+919800011001", "+919800011002"))
    asked.answer = "credit"
    await balances.watch_refusals({})
    await campaign_dispatch.dispatch_campaign_tick({})
    assert dialled == [] and await hold._calls(tenant_id) == []
    assert sorted(asked.asked) == ["gemini", "sarvam"]
    contacts = await hold._contacts(tenant_id, campaign_id)
    assert all(row == ("pending", 0) for row in contacts), contacts

    await campaign_dispatch.dispatch_campaign_tick({})
    assert sorted(asked.asked) == ["gemini", "sarvam"], "and the next tick asks nobody"

    asked.answer = "works"
    await balances.watch_refusals({})
    assert await outage.dial_hold_refusal() is None
    ticked = await campaign_dispatch.dispatch_campaign_tick({})
    assert dialled, f"calls start by themselves once it answers: {ticked}"
    assert "-service:gemini" in alarms
    # Both were refused and both came back.
    assert [row[:2] for row in await _told()].count(("out", "not_known")) == 2


async def test_a_service_seen_to_work_is_not_asked(asked: Asked) -> None:
    await service_refusals.note_worked("gemini", "sarvam")
    assert await outage.dial_hold_refusal() is None
    assert asked.asked == []
    long_ago = str(int(time.time()) - 2 * 3600)
    await get_redis().hset(service_refusals.ANSWERED_KEY, "gemini", long_ago)
    await balances.watch_refusals({})
    await balances.watch_refusals({})
    assert asked.asked == ["gemini"], "once, and its answer counts for the next hour"


async def test_one_nobody_could_reach_holds_nobody_and_no_dial_waits_for_it(asked: Asked) -> None:
    asked.answer = "unknown"
    for _ in range(3):
        assert await outage.dial_hold_refusal() is None
    assert asked.asked == [], "a slow service would hold up every client's calls"
    await balances.watch_refusals({})
    assert sorted(asked.asked) == ["gemini", "sarvam"]
    assert await outage.dial_hold_refusal() is None and await _told() == []


async def test_a_key_refused_once_stops_nobody_and_twice_stops_calls(
    asked: Asked, alarms: list[str]
) -> None:
    """Refused for a moment while it is replaced, by us or at their end."""
    await service_refusals.note_worked("sarvam")
    asked.answer = "key_refused"
    assert await service_hold.ask_now("gemini") == "unknown"
    assert await service_hold.ask_now("gemini") == "unknown", "the same moment is not a second time"
    assert await outage.dial_hold_refusal() is None and alarms == [] and await _told() == []
    first = service_hold._KEY_REFUSED.format(key="gemini")
    await get_redis().set(first, str(time.time() - 60), ex=600)
    await balances.watch_refusals({})
    assert await service_hold.calls_wait_for() == {"gemini"} and alarms[0] == "service:gemini"


async def test_a_key_that_works_again_begins_afresh(asked: Asked, alarms: list[str]) -> None:
    await service_refusals.note_worked("sarvam")
    first = service_hold._KEY_REFUSED.format(key="gemini")
    await get_redis().set(first, str(time.time() - 60), ex=600)
    assert await service_hold.ask_now("gemini") == "works"
    asked.answer = "key_refused"
    assert await service_hold.ask_now("gemini") == "unknown" and alarms == []


async def test_nothing_is_asked_where_calls_need_none_of_it(
    asked: Asked, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.undo()
    await balances.watch_refusals({})
    assert await service_hold.calls_wait_for() == frozenset() and asked.asked == []


async def test_a_voice_with_a_stand_in_stops_no_call(asked: Asked, alarms: list[str]) -> None:
    await service_refusals.note_worked("gemini", "sarvam")
    await service_hold.note_refusal("cartesia", "credit")
    assert await outage.dial_hold_refusal() is None
    assert await _told() == [("not_known", "out", False)]
    assert alarms == ["service:cartesia"]


async def test_a_service_we_gave_up_is_not_said_to_have_run_out_for_ever(
    asked: Asked, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Its key was taken out of the console, which is one way to put "it has run out" right."""
    brave = services()["brave"]
    monkeypatch.setattr(get_settings(), "brave_search_api_key", "a-key")
    await service_hold.note_refusal("brave", "credit")
    monkeypatch.setattr(get_settings(), "brave_search_api_key", None)
    assert await work_out(brave) == "not_in_use"
    assert alarms == ["service:brave", "-service:brave"]
    assert await _told() == [("not_known", "out", False)], "nobody is told that it answers again"
    async with untenanted_session() as session:
        held = await session.get(OutsideServiceState, "brave")
        assert held is not None and (held.state, held.refused_why) == ("not_known", None)
    assert await work_out(brave) == "not_in_use" and len(alarms) == 2


async def test_a_second_doubt_within_the_hour_is_looked_at_too() -> None:
    """A kept result refuses its job id for as long as it is kept, and the id is the service's."""
    registered = {fn.__name__: fn for fn in FUNCTIONS}[service_refusals.LOOK_JOB]
    assert isinstance(registered, Function) and registered.keep_result_s == 0


async def test_the_queued_look_asks_the_service_and_writes_down_its_answer(
    asked: Asked, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "gemini_api_key", "a-key")
    look = cast(Function, {fn.__name__: fn for fn in FUNCTIONS}[service_refusals.LOOK_JOB])
    await service_refusals.note_worked("gemini", "sarvam")
    asked.answer = "credit"
    first = await look.coroutine({}, {"service": "gemini"})
    assert first == "out" and asked.asked == ["gemini"]
    assert await look.coroutine({}, {"service": "gemini"}) == "out"
    assert len(await _told()) == 1, "told once, however often it is looked at"
    assert await look.coroutine({}, {"service": "one we gave up"}) == "unknown"


async def test_redis_without_its_copy_gets_it_back_from_the_record(
    asked: Asked, alarms: list[str]
) -> None:
    await service_hold.note_refusal("sarvam", "key_refused")
    await get_redis().delete(service_refusals.REFUSING_KEY, *outage.state_keys())
    asked.answer = "unknown"
    await balances.watch_refusals({})
    assert await service_hold.calls_wait_for() == {"sarvam"}
    assert await outage.hold_is_on()


async def test_the_change_is_read_back_whole_for_whoever_sends_it(
    asked: Asked, alarms: list[str]
) -> None:
    await service_hold.note_refusal("gemini", "credit")
    async with untenanted_session() as session:
        row = (
            await session.execute(
                text(
                    "SELECT w.id, m.job FROM outside_service_warnings w JOIN outbox_messages m "
                    "ON m.payload->>'warning_id' = w.id::text"
                )
            )
        ).one()
        change = await read_change(session, row.id)
    assert row.job == "send_service_warning" and change is not None
    assert (change.name, change.from_state, change.to_state, change.why) == (
        "Google Gemini",
        "not_known",
        "out",
        "credit",
    )
    assert change.calls_stopped and change.needed_for_calls and change.repeat == 0
    assert change.pay_url == "https://aistudio.google.com/billing"
    assert datetime.now(UTC) - change.at < timedelta(minutes=1)


# --- what a call says of the accounts it ran on ---------------------------------------------------


async def _after(asked: Asked, *, spoken_by: str = "sarvam", **report: Any) -> bool:
    """A call of that report is over: what it taught us."""
    from apps.api.worker import voice_service
    from tests.own_loop_fakes import a_report

    class Row:
        ref = "pipecat:x:y"
        carrier_call_id = "carrier-call"
        prompt_sha256 = ""

    return await voice_service._note_services(a_report(Row(), **report), spoken_by=spoken_by)  # type: ignore[arg-type]


async def test_a_call_that_met_an_empty_account_stops_the_next_one(
    asked: Asked, alarms: list[str]
) -> None:
    failed = {"end_reason": "provider_failed", "failed_provider": "thinking"}
    asked.answer = "credit"
    assert await _after(asked, **failed, failure_category="quota")
    assert await service_hold.calls_wait_for() == {"gemini"}
    assert asked.asked == ["gemini"] and alarms == ["service:gemini"]


@pytest.mark.parametrize("answer", ["works", "unknown"])
async def test_a_calls_word_for_it_alone_stops_nobody(
    asked: Asked, alarms: list[str], answer: service_ask.Answer
) -> None:
    """Their 429 can read like an empty account on the call, and then every client's calls stop."""
    asked.answer = answer
    failed = {"end_reason": "provider_failed", "failed_provider": "thinking"}
    assert not await _after(asked, **failed, failure_category="quota")
    assert await service_hold.calls_wait_for() == frozenset() and alarms == []
    again = await service_refusals.take_doubts()
    assert again == ({"gemini"} if answer == "unknown" else frozenset()), "asked within the minute"


async def test_a_call_that_ends_well_after_the_credit_ran_out_does_not_start_calls(
    asked: Asked, alarms: list[str]
) -> None:
    """It had its answers before. Calls would stop and start with every call that ends."""
    await service_hold.note_refusal("gemini", "credit")
    asked.answer = "credit"
    assert not await _after(asked)
    assert "gemini" in await service_hold.calls_wait_for() and "-service:gemini" not in alarms
    asked.answer = "works"
    assert not await _after(asked)
    assert await service_hold.calls_wait_for() == frozenset()


async def test_too_many_requests_stops_nobody(asked: Asked, alarms: list[str]) -> None:
    failed = {"end_reason": "provider_failed", "failed_provider": "thinking"}
    assert not await _after(asked, **failed, failure_category="rate_limit")
    assert await service_hold.calls_wait_for() == frozenset() and alarms == []


async def test_a_refused_key_is_asked_about_before_calls_stop(
    asked: Asked, alarms: list[str]
) -> None:
    failed = {"end_reason": "provider_failed", "failed_provider": "hearing"}
    assert not await _after(asked, **failed, failure_category="authentication")
    assert await service_hold.calls_wait_for() == frozenset(), "the key was being replaced"
    asked.answer = "key_refused"
    assert await _after(asked, **failed, failure_category="authentication")
    assert await service_hold.calls_wait_for() == {"sarvam"}
    assert asked.asked == ["sarvam", "sarvam"]


async def test_a_call_that_went_well_shows_that_they_serve_us(
    asked: Asked, alarms: list[str]
) -> None:
    await service_hold.note_refusal("cartesia", "credit")
    assert not await _after(asked, spoken_by="cartesia")
    assert alarms[-1] == "-service:cartesia"
    assert await outage.dial_hold_refusal() is None and asked.asked == []


async def test_a_dead_voice_that_was_stood_in_for_is_marked_and_stops_nobody(
    asked: Asked, alarms: list[str]
) -> None:
    assert not await _after(asked, spoken_by="cartesia", stand_in_why="quota")
    assert alarms == ["service:cartesia"]
    assert await service_hold.calls_wait_for() == frozenset()


async def test_our_own_loops_reading_says_no_while_it_could_not_think(
    asked: Asked, alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """What a ringing phone and every dial of our own loop go by (`reliability/loop_reading`)."""
    from apps.api.engine import loop_health

    async def well(_cfg: Any) -> tuple[str, loop_health.LoopHealth]:
        return "own_server", loop_health.LoopHealth("running", calls=0, max_calls=10, api="ok")

    monkeypatch.setattr(loop_health, "_where_calls_go", well)
    assert (await loop_health.take_reading(get_settings())).standing == "takes_calls"
    await service_hold.note_refusal("gemini", "credit")
    assert (await loop_health.take_reading(get_settings())).standing == "down"
    await service_hold.note_serving("gemini")
    assert (await loop_health.take_reading(get_settings())).standing == "takes_calls"
