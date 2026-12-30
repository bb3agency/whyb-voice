"""Two things at the same moment, each a database session of its own, held at the point that
matters."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.admin.closure_routes import close_account_confirmation
from apps.api.agents import caller_help, company_training
from apps.api.callbacks import service as callbacks
from apps.api.compliance import audit
from apps.api.crm import swipe
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.first_run import routes as first_run_routes
from apps.api.first_run import work
from apps.api.first_run.later_knowledge import rewrite_first_work
from apps.api.inbound import lines
from apps.api.tenancy import app_language
from apps.workers import campaign_script, kb_digest, pipeline
from apps.workers.script_writer import WriteResult
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.first_run_test import _owner
from tests.first_run_test import _tenant as first_run_tenant
from tests.first_run_work_test import SCRIPT, _drafted_line, _written
from tests.kb_digest_test import _answers, _site_owed
from tests.owner_alert_erasure_test import _lead_and_call, _phone
from tests.owner_alert_erasure_test import _tenant as _shop
from tests.tenant_closure_test import _admin, _client, _close, _tenant
from tests.two_at_once import beside, held_until_it_waits
from whyb_shared.engine import ExecutionSnapshot


async def _closes(tenant_id: uuid.UUID, token: str) -> None:
    answer = await _close(token, tenant_id, confirm=close_account_confirmation(tenant_id))
    assert answer.status_code == 200, answer.text


async def _suspends(tenant_id: uuid.UUID, token: str) -> None:
    async with _client() as http:
        answer = await http.post(
            f"/v1/admin/tenants/{tenant_id}/status",
            json={"status": "suspended", "reason": "Asked by the owner"},
            headers={"Authorization": f"Bearer {token}"},
        )
    assert answer.status_code == 200, answer.text


async def _changes_language(tenant_id: uuid.UUID, _token: str) -> None:
    async with tenant_session(tenant_id) as session:
        await app_language.write_language(session, tenant_id, language="te-IN")
        await audit.write_audit(
            session, action="organization.app_language", actor_type="system", tenant_id=tenant_id
        )


@pytest.mark.parametrize("change", [_closes, _suspends, _changes_language])
async def test_an_account_changes_while_something_of_it_is_being_recorded(
    change: Callable[[uuid.UUID, str], Awaitable[None]], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the change holds the account's row against the record, and waits for the record's
    turn: one of the two is thrown away."""
    tenant_id, token = await _tenant(), await _admin()
    async with _client() as http:  # The app's first request takes longest, and nothing waits here.
        await http.get("/healthz")
    head, holder = audit._current_head, asyncio.current_task()
    waiting: list[asyncio.Task[None]] = []

    async def held(session: AsyncSession) -> str:
        if asyncio.current_task() is holder:

            async def second() -> None:
                await change(tenant_id, token)

            waiting.append(await held_until_it_waits(session, second))
            assert not waiting[0].done(), "it never waited for the record"
        return await head(session)

    async def offered(*_: object, **__: object) -> bool:
        return True

    monkeypatch.setattr(app_language, "flag_enabled", offered)
    monkeypatch.setattr(audit, "_current_head", held)
    async with tenant_session(tenant_id) as session:
        await audit.write_audit(
            session, action="call.transcript_read", actor_type="system", tenant_id=tenant_id
        )
    await waiting[0]
    async with tenant_session(tenant_id) as session:
        kept = await session.scalars(text("SELECT action FROM audit_log ORDER BY at"))
        assert "call.transcript_read" in kept.all()


async def test_a_call_back_is_called_off_while_its_call_is_written_up() -> None:
    """FAILS IF: the write-up holds the call and waits for the call back, which holds the call back
    and waits for the call: the owner's press, or the write-up, is thrown away."""
    tenant_id, agent_id = await _shop()
    phone = _phone()
    lead_id, call_id = await _lead_and_call(tenant_id, agent_id, phone)
    callback_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await callbacks.book(
            session,
            callback_id=callback_id,
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=call_id,
            source_execution_id=f"exec_{call_id.hex}",
            lead_id=None,
            phone_e164=phone,
            requested_at=datetime.now(UTC) + timedelta(hours=3),
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    snapshot = ExecutionSnapshot(
        engine_call_id=f"exec_{call_id.hex}",
        status="completed",
        raw_status="completed",
        terminal=True,
        billable_ready=True,
        from_e164=phone,
    )

    async def written_up() -> uuid.UUID | None:
        return await pipeline._upsert_lead(
            tenant_id, agent_id, call_id, snapshot, direction="inbound", data={}, schema_version=1
        )

    async def pressed(session: AsyncSession) -> None:
        await session.execute(text(swipe._WAITING_ROW), {"id": callback_id})

    async def called_off(session: AsyncSession) -> None:
        changed = await swipe.change_callback(
            session, tenant_id=tenant_id, callback_id=callback_id, change="cancel"
        )
        assert changed.status == "cancelled"

    assert await beside(tenant_id, pressed, written_up, then=called_off) == lead_id
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT status, lead_id FROM scheduled_callbacks WHERE id = :id"),
                {"id": callback_id},
            )
        ).one()
    assert tuple(row) == ("cancelled", lead_id)


@pytest.fixture
async def drafted(monkeypatch: pytest.MonkeyPatch) -> tuple[uuid.UUID, uuid.UUID]:
    """An account whose first line waits for Pip's script, and the line."""

    async def no_voice(_tenant_id: uuid.UUID, _language: str, **_kw: object) -> None:
        return None

    monkeypatch.setattr(first_run_routes, "pick_voice", no_voice)
    tenant_id = await first_run_tenant()
    return tenant_id, await _drafted_line(tenant_id, await _owner(tenant_id))


async def _holds_the_first_run(session: AsyncSession) -> None:
    """What every save of the first run begins with."""
    await session.execute(text("SELECT 1 FROM first_runs FOR UPDATE"))


async def _script_of(tenant_id: uuid.UUID, line_id: uuid.UUID) -> lines.Line:
    async with tenant_session(tenant_id) as session:
        return await lines.read_line(session, line_id)


async def _asked(tenant_id: uuid.UUID, line_id: uuid.UUID) -> dict[str, str]:
    proposal = (await _script_of(tenant_id, line_id)).proposal
    assert proposal is not None
    return {
        "tenant_id": str(tenant_id),
        "line_id": str(line_id),
        "proposal_id": str(proposal.id),
    }


async def test_a_name_changed_as_the_first_script_lands_loses_neither(
    drafted: tuple[uuid.UUID, uuid.UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the draft holds the line and waits for the agent, whose new name waits for the
    line: a script that was paid for is thrown away, or the owner's press is."""
    tenant_id, line_id = drafted

    async def write(_request: object) -> WriteResult:
        return WriteResult(SCRIPT)

    monkeypatch.setattr(campaign_script, "write_script", write)
    asked = await _asked(tenant_id, line_id)

    async def renamed(session: AsyncSession) -> None:
        await work.save_agent(
            session,
            tenant_id=tenant_id,
            name="Kavya",
            language_primary="te-IN",
            languages_extra=["en-IN"],
            voice=None,
            user_id=None,
            may_spend_ai=False,
        )
        await lines.update_line(session, line_id, main_task="Book their visits.")

    store = campaign_script._store
    presses: list[asyncio.Task[None]] = []

    async def lands(session: AsyncSession, holder: Any, update: dict[str, Any]) -> bool:
        stored = await store(session, holder, update)
        if update.get("status") == "ready":

            async def press() -> None:
                async with tenant_session(tenant_id) as other:
                    await renamed(other)

            presses.append(await held_until_it_waits(session, press))
        return stored

    monkeypatch.setattr(campaign_script, "_store", lands)
    assert await campaign_script.draft_line_script({"job_try": 1}, asked) == "ready"
    await presses[0]
    line = await _script_of(tenant_id, line_id)
    assert line.script is not None and line.proposal is None
    assert line.main_task == "Book their visits."


async def test_the_description_changes_as_the_ready_made_script_is_given(
    drafted: tuple[uuid.UUID, uuid.UUID],
) -> None:
    """FAILS IF: each waits for the other, and the line is left with no script to ring."""
    tenant_id, line_id = drafted
    asked = await _asked(tenant_id, line_id)
    holder = campaign_script._line(tenant_id, line_id, uuid.UUID(asked["proposal_id"]))

    async def given() -> None:
        await campaign_script._ready_made_if_asked(holder)

    async def carried(session: AsyncSession) -> None:
        await lines.update_line(session, line_id, main_task="Book their visits.")

    await beside(tenant_id, _holds_the_first_run, given, then=carried)
    line = await _script_of(tenant_id, line_id)
    assert line.script is not None and line.main_task == "Book their visits."


async def test_the_description_is_saved_as_a_file_is_summed_up(
    drafted: tuple[uuid.UUID, uuid.UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: Continue waits for the training, which the digest holds while it waits for the
    first run: one is refused, or the training is never told of the file."""
    tenant_id, _line_id = drafted
    _answers(monkeypatch)
    await _site_owed(tenant_id, None)

    async def summed_up() -> str:
        return await kb_digest.write_kb_digests({}, {"tenant_id": str(tenant_id)})

    async def described(session: AsyncSession) -> None:
        await company_training.save_overview(session, tenant_id, "We sell plots in Guntur.")

    outcome = await beside(tenant_id, _holds_the_first_run, summed_up, then=described)
    assert outcome == "ready"
    async with tenant_session(tenant_id) as session:
        training = await company_training.read_training(session, tenant_id)
        reasons = await session.scalar(text("SELECT proposal->'reasons' FROM company_trainings"))
    assert training.overview == "We sell plots in Guntur."
    assert "knowledge_changed" in reasons


async def test_a_script_is_saved_as_new_knowledge_asks_for_it_again(
    drafted: tuple[uuid.UUID, uuid.UUID],
) -> None:
    """FAILS IF: the asking holds the line and waits for its agent, which the save holds."""
    tenant_id, line_id = drafted
    await _written(tenant_id, line_id)

    async def saves(session: AsyncSession) -> None:
        await caller_help.hold_agent(session, "line", line_id)

    async def goes_on(session: AsyncSession) -> None:
        await lines.update_line(session, line_id, main_task="Book their visits.")

    async def asks_again() -> bool:
        async with tenant_session(tenant_id) as session:
            return await rewrite_first_work(session, tenant_id=tenant_id)

    assert await beside(tenant_id, saves, asks_again, then=goes_on)
    line = await _script_of(tenant_id, line_id)
    assert line.proposal is not None and line.main_task == "Book their visits."
