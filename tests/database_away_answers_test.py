"""PostgreSQL away: what a person reads."""

from __future__ import annotations

import json

import pytest
from apps.api.core.alerting import alert_scope
from apps.api.core.errors import unhandled_problem_response
from apps.api.db.session import untenanted_session
from psycopg import errors as pg_errors
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError, OperationalError
from sqlalchemy.ext.asyncio import create_async_engine


async def _refused() -> BaseException:
    """Nothing listens there: a stopped PostgreSQL."""
    engine = create_async_engine("postgresql+psycopg://nobody@127.0.0.1:1/none")
    with pytest.raises(OperationalError) as met:
        async with engine.connect():
            pass
    await engine.dispose()
    return met.value


async def _ended() -> BaseException:
    """A restart ends the connections it finds (57P01)."""
    with pytest.raises(DBAPIError) as met:
        async with untenanted_session() as session:
            await session.execute(text("SELECT pg_terminate_backend(pg_backend_pid())"))
            await session.execute(text("SELECT 1"))
    return met.value


def _full() -> BaseException:
    return OperationalError("INSERT", {}, pg_errors.DiskFull("could not extend file"))


@pytest.mark.parametrize("cause", ["refused", "ended", "full"])
async def test_a_person_is_told_to_try_again_and_the_console_may_ask_by_itself(cause: str) -> None:
    exc = {"refused": _refused, "ended": _ended}[cause] if cause != "full" else None
    met = _full() if exc is None else await exc()
    with alert_scope() as raised:
        answer = unhandled_problem_response("/v1/leads", met)
    body = json.loads(bytes(answer.body))
    assert answer.status_code == 503 and body["retryable"] is True
    assert answer.headers["Retry-After"] == "5"
    assert body["type"].endswith("/database_unreachable")
    # What was sent as the line broke may have been saved.
    assert "nothing was changed" not in body["detail"] and "check first" in body["remediation"]
    assert len(raised) == 1 and raised[0].startswith("database_busy:")


async def test_a_fault_of_our_own_is_still_ours() -> None:
    broken = IntegrityError("INSERT", {}, pg_errors.NotNullViolation("x"))
    with alert_scope() as raised:
        answer = unhandled_problem_response("/v1/leads", broken)
    assert answer.status_code == 500
    assert raised == ["unhandled_exception:IntegrityError"]


async def test_a_session_whose_connection_died_is_answered_the_same() -> None:
    """A route that caught the first error meets this one at its next question."""
    from sqlalchemy.exc import PendingRollbackError

    with pytest.raises(PendingRollbackError) as met:
        async with untenanted_session() as session:
            with pytest.raises(DBAPIError):
                await session.execute(text("SELECT pg_terminate_backend(pg_backend_pid())"))
                await session.execute(text("SELECT 1"))
            await session.execute(text("SELECT 1"))
    with alert_scope():
        assert unhandled_problem_response("/v1/leads", met.value).status_code == 503
        ours = PendingRollbackError("this Session's transaction has been rolled back")
        assert unhandled_problem_response("/v1/leads", ours).status_code == 500
