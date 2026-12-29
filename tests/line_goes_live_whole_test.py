"""A line that goes live answers its number, or somebody goes on trying: the process that put it
live stopped before the number was pointed at it, or the phone company did not answer about it.
Until then the owner is not told that it is done."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import notes_live
from apps.api.core.errors import ProblemError
from apps.api.db.session import untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.api.inbound import publish
from apps.workers.job_notes_live import put_job_notes_live
from arq import Retry
from sqlalchemy import text
from tests.agent_lifecycle_test import _fresh_engine, _number
from tests.inbound_lines_test import _attach, _call, _line, _live_agent

pytestmark = pytest.mark.rls


async def _with_number(ref: str) -> tuple[UUID, UUID, UUID, str]:
    tenant_id, agent_id, token = await _live_agent()
    line_id = await _line(tenant_id, agent_id)
    number_id = await _number(tenant_id, agent_id, ref=ref)
    await _attach(tenant_id, line_id, number_id)
    return tenant_id, line_id, number_id, token


async def _queued(tenant_id: UUID) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j "
                "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
            ),
            {"j": notes_live.PUT_LIVE_JOB, "t": str(tenant_id)},
        )
        return [dict(row) for row in rows.scalars()]


def _not_answering(engine: FakeEngine, monkeypatch: pytest.MonkeyPatch) -> None:
    async def silent(*_: Any) -> None:
        raise ProblemError(
            kind="dependency", code="engine_unreachable", title="No answer", detail="No answer."
        )

    monkeypatch.setattr(engine, "bind_inbound_number", silent)


async def test_a_line_whose_process_stopped_half_way_is_finished_by_the_worker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _fresh_engine()
    tenant_id, line_id, _number_id, token = await _with_number("num_half_way")

    async def stopped(**_: Any) -> None:
        raise SystemExit

    with monkeypatch.context() as patched:
        patched.setattr(publish, "_route", stopped)
        with pytest.raises(SystemExit):
            await publish.put_line_live(tenant_id=tenant_id, line_id=line_id)
    _code, line = await _call(token, "GET", f"/{line_id}")
    assert line["live"], "it reads live"
    assert engine.inbound_agent_for("num_half_way") is None, "and its number rings nowhere"
    [payload] = await _queued(tenant_id)
    assert await put_job_notes_live({"job_try": 1}, payload) == "done"
    assert engine.inbound_agent_for("num_half_way") is not None
    assert len(await _queued(tenant_id)) == 1, "put live again, it asks for nothing more"


async def test_an_owner_is_not_told_live_while_nobody_answers_about_the_number(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _fresh_engine()
    tenant_id, line_id, _number_id, token = await _with_number("num_silent")
    with monkeypatch.context() as patched:
        _not_answering(engine, patched)
        code, told = await _call(token, "POST", f"/{line_id}/publish")
        assert code == 503 and told["remediation"] == "Nothing to do: it goes live by itself."
        payload = (await _queued(tenant_id))[-1]
        with pytest.raises(Retry):
            await put_job_notes_live({"job_try": 1}, payload)
    assert await put_job_notes_live({"job_try": 2}, payload) == "done"
    assert engine.inbound_agent_for("num_silent") is not None


async def test_a_number_put_on_a_live_line_is_asked_about_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = _fresh_engine()
    tenant_id, agent_id, _token = await _live_agent()
    line_id = await _line(tenant_id, agent_id)
    await publish.put_line_live(tenant_id=tenant_id, line_id=line_id)
    number_id = await _number(tenant_id, agent_id, ref="num_added")
    await _attach(tenant_id, line_id, number_id)
    before = len(await _queued(tenant_id))
    with monkeypatch.context() as patched:
        _not_answering(engine, patched)
        await publish.route_numbers(tenant_id=tenant_id, line_id=line_id)
    queued = await _queued(tenant_id)
    assert len(queued) == before + 1
    assert await put_job_notes_live({"job_try": 1}, queued[-1]) == "done"
    assert engine.inbound_agent_for("num_added") is not None
