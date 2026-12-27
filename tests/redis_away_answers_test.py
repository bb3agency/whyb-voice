"""Redis away: a route that cannot go on without it asks the person to try again, and is asked
again by the console itself. It used to say that something had gone wrong at our end."""

from __future__ import annotations

import json
from typing import Any

import pytest
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import unhandled_problem_response
from redis import exceptions as redis_errors
from redis.asyncio import Redis


async def _refused() -> BaseException:
    """What the client raises when nothing listens."""
    store: Any = Redis.from_url("redis://127.0.0.1:1", socket_connect_timeout=1)
    with pytest.raises(redis_errors.ConnectionError) as met:
        await store.get("x")
    await store.aclose()
    return met.value


async def test_a_store_that_is_away_is_answered_try_again() -> None:
    for met in (
        await _refused(),
        redis_errors.TimeoutError("silent"),
        redis_errors.OutOfMemoryError("command not allowed when used memory > 'maxmemory'"),
    ):
        with alert_scope() as raised:
            answer = unhandled_problem_response("/v1/campaigns/x/landlines", met)
        body = json.loads(bytes(answer.body))
        assert (answer.status_code, body["retryable"]) == (503, True), type(met).__name__
        assert answer.headers["Retry-After"] == "5"
        assert "went wrong at our end" not in body["detail"]
        assert raised == [f"unhandled_exception:{type(met).__name__}"], "and it is still recorded"


async def test_a_wrong_question_to_the_store_is_our_own_fault() -> None:
    with alert_scope():
        answer = unhandled_problem_response("/v1/leads", redis_errors.DataError("a list"))
    assert answer.status_code == 500
