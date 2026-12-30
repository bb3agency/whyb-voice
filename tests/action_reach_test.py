"""One request that fails is not an outage: an agent's in-call actions are asked again before
anybody is mailed that they cannot reach us (D-1347)."""

from __future__ import annotations

import time
import uuid
from typing import Any

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.engine import pipecat_actions
from apps.api.engine.in_call_actions import ActionTestResult
from apps.api.reliability.engine_actions import not_reached
from apps.workers import action_reach, engine_reconciliation
from apps.workers.action_reach import ask_again, ask_agent_actions_again
from apps.workers.engine_reconciliation import SWEEP_INTERVAL_S, sweep_engine_drift
from tests.engine_drift_reconciliation_test import (
    RecordingEngine,
    _engine,
    _only,
    _published_agent,
)

ALARM = "engine_actions_unreachable"
OK = ActionTestResult(ok=True, status=200)
SLOW = ActionTestResult(ok=False, status=0, error="ReadTimeout")

Queued = list[tuple[dict[str, Any], dict[str, Any]]]


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> Queued:
    jobs: Queued = []

    async def keep(job: str, payload: dict[str, Any], **options: Any) -> str:
        assert job == ask_agent_actions_again.__name__
        jobs.append((payload, options))
        return str(options["job_id"])

    monkeypatch.setattr(action_reach, "enqueue", keep)
    return jobs


def _answers(monkeypatch: pytest.MonkeyPatch, answer: ActionTestResult | Exception | None) -> None:
    async def probe(**_: Any) -> ActionTestResult | None:
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(action_reach, "probe_agent_actions", probe)


async def _first(queued: Queued, *, minutes_ago: float = 2) -> dict[str, Any]:
    await ask_again(
        tenant_id=uuid.uuid4(), agent_id=uuid.uuid4(), engine="pipecat", engine_agent_ref="ref-1"
    )
    payload, options = queued.pop()
    assert options["_defer_by"] == action_reach.AGAIN_AFTER
    return {**payload, "away_since": time.time() - minutes_ago * 60}


@pytest.mark.parametrize("answer", [OK, None])
async def test_actions_that_answer_the_second_time_mail_nobody(
    monkeypatch: pytest.MonkeyPatch, queued: Queued, answer: ActionTestResult | None
) -> None:
    payload = await _first(queued, minutes_ago=60)
    _answers(monkeypatch, answer)
    with alert_scope() as raised:
        assert await ask_agent_actions_again({}, payload) == "answered"
    assert (raised, queued) == ([], [])


async def test_actions_still_away_are_asked_again_and_nobody_is_told_yet(
    monkeypatch: pytest.MonkeyPatch, queued: Queued
) -> None:
    payload = await _first(queued)
    _answers(monkeypatch, SLOW)
    with alert_scope() as raised:
        assert await ask_agent_actions_again({}, payload) == "still_away"
    assert raised == []
    ((again, options),) = queued
    # The same outage under an id of its own: a kept result would refuse the repeat.
    assert again == {**payload, "round": 2}
    assert options["job_id"].endswith(":2")


async def test_actions_away_for_the_minutes_in_settings_are_told_with_what_was_wrong(
    monkeypatch: pytest.MonkeyPatch, queued: Queued
) -> None:
    """FAILS IF: a real outage of the in-call actions goes unmailed."""
    monkeypatch.setattr(get_settings(), "agent_actions_away_minutes", 7)
    told: list[dict[str, Any]] = []
    monkeypatch.setattr(action_reach, "alert", lambda *a, **kw: told.append({"code": a[1], **kw}))
    payload = await _first(queued, minutes_ago=7.1)
    _answers(monkeypatch, SLOW)
    assert await ask_agent_actions_again({}, payload) == "told"
    ((one),) = told
    assert one["code"] == ALARM and one["agent_id"] == payload["agent_id"]
    assert "7 minutes" in one["detail"] and "ReadTimeout" in one["detail"]
    assert queued == []


async def test_an_agent_no_longer_there_is_not_an_outage(
    monkeypatch: pytest.MonkeyPatch, queued: Queued
) -> None:
    payload = await _first(queued, minutes_ago=60)
    _answers(monkeypatch, ProblemError.not_found("Agent"))
    with alert_scope() as raised:
        assert await ask_agent_actions_again({}, payload) == "not_asked"
    assert (raised, queued) == ([], [])


async def test_the_sweep_asks_again_and_does_not_mail_on_one_failure(
    monkeypatch: pytest.MonkeyPatch, queued: Queued
) -> None:
    """FAILS IF: one dropped request at :07 or :37 is a mail again."""
    engine = RecordingEngine()
    _tenant, agent_id, ref = await _published_agent(engine)
    await _only(ref)

    async def failed(**_: Any) -> str:
        return "probe_failed"

    monkeypatch.setattr(engine_reconciliation, "check_agent_actions", failed)
    with _engine(engine), alert_scope() as raised:
        await sweep_engine_drift({})
    assert ALARM not in raised
    ((payload, _options),) = queued
    assert (payload["agent_id"], payload["engine_agent_ref"]) == (str(agent_id), ref)


@pytest.mark.parametrize(
    ("answer", "wrong"),
    [
        (OK, None),
        (None, None),
        (SLOW, "ReadTimeout"),
        (ActionTestResult(ok=False, status=0), "unanswered"),
        (ActionTestResult(ok=False, status=503), "status 503"),
        (ActionTestResult(ok=True, status=204), "status 204"),
    ],
)
def test_what_was_wrong_is_said(answer: ActionTestResult | None, wrong: str | None) -> None:
    assert not_reached(answer) == wrong


def test_one_outage_is_watched_once() -> None:
    """The longest wait an operator may set ends before the sweep comes round again."""
    field = type(get_settings()).model_fields["agent_actions_away_minutes"]
    longest = max(m.le for m in field.metadata if hasattr(m, "le"))
    assert longest * 60 + action_reach.AGAIN_AFTER.total_seconds() < SWEEP_INTERVAL_S


async def test_our_own_loop_says_what_kept_the_request_from_being_answered(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def refuse(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    class Route:
        secret = "s"

    class Tool:
        action_id, url = "a1", "https://api.example.test/v1/worker/engine-actions/x"

    async def route(_: str) -> Route:
        return Route()

    async def tools(_self: Any, _ref: str) -> list[Tool]:
        return [Tool()]

    monkeypatch.setattr(pipecat_actions.records, "read_route", route)
    monkeypatch.setattr(pipecat_actions.PipecatActions, "list_actions", tools)
    made = pipecat_actions.PipecatActions(httpx.AsyncClient(transport=httpx.MockTransport(refuse)))
    assert (await made.test("ref", "a1", {})).error == "ConnectTimeout"
