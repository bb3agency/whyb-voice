"""A draft written from a description nobody had read is put right once, while it is ours."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.lead_fields import standard_fields
from apps.api.campaigns import script_history
from apps.api.db.session import tenant_session
from apps.api.first_run import later_knowledge
from apps.workers import first_run, first_run_left
from sqlalchemy import text
from tests.first_run_reading_test import BRIEF, READ, _described
from tests.first_run_test import _answer, _client, _no_meter


async def _old_draft(monkeypatch: pytest.MonkeyPatch, *, goal: str = BRIEF) -> tuple[UUID, UUID]:
    """An account from before the reading: its campaign holds the raw description and the
    trade's own list, and a script Pip wrote."""
    tenant_id, headers, _ = await _described(monkeypatch)
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    fields = [f.model_dump(mode="json") for f in standard_fields("clinic")]
    async with tenant_session(tenant_id) as session:
        campaign_id = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        await session.execute(
            text(
                "UPDATE campaigns SET main_task = :goal, extraction_fields = CAST(:f AS jsonb), "
                "script = '{\"schema_version\": 2}'::jsonb, script_proposal = NULL"
            ),
            {"goal": goal, "f": json.dumps(fields)},
        )
        await session.execute(
            text(
                "UPDATE first_runs SET reading = '{}'::jsonb, build_steps = '{}'::jsonb, "
                "updated_at = now() - interval '2 hours'"
            )
        )
    return tenant_id, UUID(str(campaign_id))


def _asked_again(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    asked: list[str] = []

    async def ask(_session: Any, *, kind: str, **_kwargs: Any) -> bool:
        asked.append(kind)
        return True

    monkeypatch.setattr(later_knowledge, "_ask_again", ask)
    return asked


async def _queued(tenant_id: UUID) -> list[dict[str, Any]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j AND payload->>'tenant_id' = :t"
            ),
            {"j": first_run_left.JOB_NAME, "t": str(tenant_id)},
        )
        return [dict(row) for row in rows.scalars()]


async def _look(tenant_id: UUID, monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    async def only(_walk: str, _fetch: Any, *, limit: int) -> list[UUID]:
        del limit
        return [tenant_id]

    monkeypatch.setattr(first_run_left, "rotating_page", only)
    await first_run_left.sweep_first_runs_unread({})
    return await _queued(tenant_id)


async def _campaign(tenant_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT main_task, extraction_fields AS fields, status FROM campaigns")
            )
        ).one()


async def test_an_old_draft_gets_the_goal_and_the_notes_of_who_it_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _ = await _old_draft(monkeypatch)
    asked = _asked_again(monkeypatch)
    [job] = await _look(tenant_id, monkeypatch)
    # A second look straight after asks for nothing: the first is under way.
    assert len(await _look(tenant_id, monkeypatch)) == 1
    async with tenant_session(tenant_id) as session:
        questions = await session.scalar(text("SELECT questions FROM first_runs"))
    assert await first_run_left.read_first_run_left({}, job) == "read"
    work = await _campaign(tenant_id)
    assert work.main_task.startswith("Call clinic owners") and work.fields == []
    assert asked == ["campaign"]
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT questions FROM first_runs")) == questions
    # Read now: a late second worker changes nothing more.
    assert await first_run_left.read_first_run_left({}, job) == "not_pending"
    assert asked == ["campaign"] and len(await _look(tenant_id, monkeypatch)) == 1


async def test_what_the_owner_wrote_on_the_campaign_stays(monkeypatch: pytest.MonkeyPatch) -> None:
    mine = "Ring the owners on my list and ask for a visit."
    tenant_id, _ = await _old_draft(monkeypatch, goal=mine)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET extraction_fields = extraction_fields - 0")
        )
    before = await _campaign(tenant_id)
    asked = _asked_again(monkeypatch)
    [job] = await _look(tenant_id, monkeypatch)
    assert await first_run_left.read_first_run_left({}, job) == "read"
    work = await _campaign(tenant_id)
    assert (work.main_task, work.fields) == (mine, before.fields) and asked == []


@pytest.mark.parametrize("status", ["running", "paused", "completed"])
async def test_a_campaign_that_has_begun_is_never_looked_at(
    monkeypatch: pytest.MonkeyPatch, status: str
) -> None:
    tenant_id, _ = await _old_draft(monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE campaigns SET status = :s"), {"s": status})
    assert await _look(tenant_id, monkeypatch) == []


async def test_a_description_changed_meanwhile_is_left_to_its_own_reading(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _ = await _old_draft(monkeypatch)
    asked = _asked_again(monkeypatch)
    [job] = await _look(tenant_id, monkeypatch)

    async def changed(request: str, _instruction: str, **kwargs: Any) -> SimpleNamespace:
        del request
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE first_runs SET brief = 'We sell sarees in Guntur.'"))
        return _answer(kwargs["parse"]({"reading": READ, "questions": []}))

    monkeypatch.setattr(first_run, "ask_json", changed)
    monkeypatch.setattr(first_run, "_meter", _no_meter)
    assert await first_run_left.read_first_run_left({}, job) == "nothing_read"
    assert (await _campaign(tenant_id)).main_task == BRIEF and asked == []


async def test_one_that_cannot_be_read_is_asked_three_times_and_no_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _ = await _old_draft(monkeypatch)
    for _ in range(first_run_left.READINGS_MAX + 2):
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE first_runs SET updated_at = now() - interval '2 hours'")
            )
        queued = await _look(tenant_id, monkeypatch)
    assert len(queued) == first_run_left.READINGS_MAX


async def test_a_script_the_owner_edited_is_not_written_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The real gate this time: no version of Pip's is on file, so nothing is asked for."""
    tenant_id, campaign_id = await _old_draft(monkeypatch)
    [job] = await _look(tenant_id, monkeypatch)
    assert await first_run_left.read_first_run_left({}, job) == "read"
    async with tenant_session(tenant_id) as session:
        assert not await script_history.pip_owns(session, "campaign", campaign_id)
        proposal = await session.scalar(text("SELECT script_proposal FROM campaigns"))
    assert proposal is None
    assert (await _campaign(tenant_id)).main_task.startswith("Call clinic owners")
