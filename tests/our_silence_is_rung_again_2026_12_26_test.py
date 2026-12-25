"""Somebody a Follow-up rang, who picked up to silence because of a fault of ours, is rung again as
if they had not answered, and never without end (D-1215)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from uuid import UUID

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.compliance.service import add_to_dnc
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner
from apps.api.ingest.lead_policy import retry_still_wanted
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import (
    _call_follow_up,
    _callbacks_of,
    _daytime,
    _lead,
    _run,
    _start,
    _tick,
)

__all__ = ["_daytime"]

pytestmark = pytest.mark.anyio

SILENT = {"how": "provider_failed", "cut_short": True, "agent_spoke": False}
SPOKE = {**SILENT, "agent_spoke": True}


class Journey:
    """One lead of a one-step Follow-up, taken from try to try."""

    def __init__(self, tenant: UUID, follow_up: UUID, run: UUID, phone: str, lead: UUID) -> None:
        self.tenant, self.follow_up, self.run = tenant, follow_up, run
        self.phone, self.lead = phone, lead

    async def rings(self) -> UUID:
        """The tick places the try that is booked, whatever its time."""
        async with tenant_session(self.tenant) as session:
            await session.execute(
                text(
                    "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute' "
                    "WHERE status = 'scheduled'"
                )
            )
        placed = await dispatch_due_callbacks(self.tenant, slots=5)
        assert placed["dialled"] == 1, placed
        call = (await _run(self.tenant, self.follow_up))["waiting_call_id"]
        assert call is not None
        return UUID(str(call))

    async def ends(self, call: UUID, ending: dict[str, object] | None, status: str) -> list[UUID]:
        async with tenant_session(self.tenant) as session:
            await session.execute(
                text(
                    "UPDATE calls SET status = :s, ending = CAST(:e AS jsonb), "
                    "created_at = created_at - interval '1 day' WHERE id = :c"
                ),
                {"s": status, "e": json.dumps(ending) if ending else None, "c": call},
            )
            return await runner.on_call_ended(session, call_id=call)

    async def results(self) -> list[str]:
        async with tenant_session(self.tenant) as session:
            rows = await session.execute(
                text(
                    "SELECT result FROM follow_up_run_events WHERE run_id = :r AND kind = 'call' "
                    "ORDER BY attempt"
                ),
                {"r": self.run},
            )
            return [str(r[0]) for r in rows]


async def _journey(retries: int) -> Journey:
    tenant, agent = await _dialable_tenant()
    follow_up = await _call_follow_up(tenant, agent, retries=retries, retry_minutes=30)
    lead, phone = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, lead)
    await runner.drive(tenant, run)
    return Journey(tenant, follow_up, run, phone, lead)


async def test_with_no_try_of_its_own_left_the_first_gets_one_in_its_place_and_no_more() -> None:
    one = await _journey(retries=0)
    first = await one.rings()
    assert await one.ends(first, SILENT, "completed") == []
    booked = runner.callback_key(one.run, "s1", 1)
    assert (booked, "scheduled") in await _callbacks_of(one.tenant, one.run)
    async with tenant_session(one.tenant) as session:
        at = await session.scalar(
            text("SELECT requested_at FROM scheduled_callbacks WHERE source_execution_id = :k"),
            {"k": booked},
        )
    assert (at - datetime.now(UTC)).total_seconds() > 29 * 60, "after the step's own wait"
    # The same word of that call again books nothing more.
    async with tenant_session(one.tenant) as session:
        assert await runner.on_call_ended(session, call_id=first) == []

    second = await one.rings()
    assert await one.ends(second, SILENT, "completed") == [one.run]
    assert await one.results() == ["our_fault", "our_fault"]
    assert (await _run(one.tenant, one.follow_up))["status"] == "done"
    waiting = [k for k, status in await _callbacks_of(one.tenant, one.run) if status == "scheduled"]
    assert waiting == [], "a fault that lasts does not ring them a third time"


@pytest.mark.parametrize("retries", [1, 3])
async def test_the_tries_it_has_are_used_and_none_is_added_after_one_of_ours(retries: int) -> None:
    one = await _journey(retries=retries)
    for attempt in range(retries + 1):
        moved = await one.ends(await one.rings(), SILENT, "completed")
        assert moved == ([one.run] if attempt == retries else [])
    assert await one.results() == ["our_fault"] * (retries + 1)


async def test_a_last_try_we_broke_after_real_ones_is_made_again() -> None:
    one = await _journey(retries=3)
    for _ in range(3):
        await one.ends(await one.rings(), None, "no_answer")
    assert await one.ends(await one.rings(), SILENT, "completed") == []
    assert await one.ends(await one.rings(), SPOKE, "completed") == [one.run]
    assert await one.results() == [*["no_answer"] * 3, "our_fault", "answered"]


@pytest.mark.parametrize("ending", [SPOKE, None, {"how": "caller_hung_up", "agent_spoke": False}])
async def test_a_call_the_agent_spoke_on_or_they_left_is_answered(
    ending: dict[str, object] | None,
) -> None:
    one = await _journey(retries=0)
    assert await one.ends(await one.rings(), ending, "completed") == [one.run]
    assert await one.results() == ["answered"]


async def test_the_try_goes_through_the_gate_like_any_other() -> None:
    one = await _journey(retries=0)
    await one.ends(await one.rings(), SILENT, "completed")
    async with tenant_session(one.tenant) as session:
        await add_to_dnc(session, tenant_id=one.tenant, phone_e164=one.phone, source="manual")
    assert (await _tick(one.tenant))["dialled"] == 0
    assert "scheduled" not in {s for _k, s in await _callbacks_of(one.tenant, one.run)}


async def test_a_paused_follow_up_keeps_the_try_for_when_it_goes_on() -> None:
    one = await _journey(retries=0)
    call = await one.rings()
    async with tenant_session(one.tenant) as session:
        await session.execute(
            text("UPDATE follow_ups SET status = 'paused' WHERE id = :f"), {"f": one.follow_up}
        )
    assert await one.ends(call, SILENT, "completed") == []
    run = await _run(one.tenant, one.follow_up)
    assert (run["status"], run["attempt"]) == ("waiting", 1) and run["wake_at"] is not None


@pytest.mark.parametrize(("ending", "verdict"), [(SILENT, "dial"), (SPOKE, "answered")])
async def test_a_booked_try_does_not_stand_down_for_our_silence(
    ending: dict[str, object], verdict: str
) -> None:
    one = await _journey(retries=1)
    call = await one.rings()
    async with tenant_session(one.tenant) as session:
        await session.execute(
            text("UPDATE calls SET status = 'completed', ending = CAST(:e AS jsonb) WHERE id = :c"),
            {"e": json.dumps(ending), "c": call},
        )
        assert (
            await retry_still_wanted(
                session, lead_id=one.lead, phone_e164=one.phone, booked_at=datetime.now(UTC)
            )
            == verdict
        )
        await callbacks.settle_dialled(session)
        said = await session.scalar(
            text("SELECT last_refusal_reason FROM scheduled_callbacks WHERE last_call_id = :c"),
            {"c": call},
        )
    assert said == (callbacks.NOBODY_THERE_TRY_REASON if ending is SILENT else None)
