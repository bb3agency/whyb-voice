"""A Follow-up switched off for a while and on again: nobody is rung who has talked with us
meanwhile, nobody is rung sooner than the owner's wait between tries, and no try is lost.

FAILS IF: the try a pause called off is booked again without asking what happened during the pause;
it is made at once instead of when it was to ring; or a pause lifted while a call is on, or in the
half minute after it, leaves the person with no next try.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner, service
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import (
    _call,
    _call_follow_up,
    _daytime,
    _lead,
    _run,
    _start,
    _tick,
)

__all__ = ["_daytime"]


class Tried:
    """One person a Follow-up has rung once, with one try left, thirty minutes on."""

    tenant: UUID
    agent: UUID
    follow_up: UUID
    run_id: UUID
    lead: UUID
    phone: str
    call: UUID

    async def sql(self, statement: str, **params: Any) -> Any:
        async with tenant_session(self.tenant) as session:
            return await session.execute(text(statement), params)

    async def ended(self, *, ago: str = "0 minutes") -> None:
        await self.sql(
            "UPDATE calls SET status = 'no_answer', "
            f"created_at = now() - interval '{ago}' WHERE id = :c",
            c=self.call,
        )
        async with tenant_session(self.tenant) as session:
            await runner.on_call_ended(session, call_id=self.call)

    async def pause(self) -> None:
        async with tenant_session(self.tenant) as session:
            await service.pause(session, self.follow_up)

    async def resume(self) -> None:
        async with tenant_session(self.tenant) as session:
            await service.resume(session, self.follow_up, tenant_id=self.tenant)

    async def next_try(self) -> datetime | None:
        """When the next try is booked for, once the worker has taken the run up."""
        await runner.drive(self.tenant, self.run_id)
        at = (
            await self.sql(
                "SELECT requested_at FROM scheduled_callbacks WHERE status = 'scheduled' "
                "AND source_execution_id LIKE :k",
                k=runner.callback_key(self.run_id, "s1", 1) + "%",
            )
        ).scalar_one_or_none()
        assert at is None or isinstance(at, datetime)
        return at


async def _tried_once() -> Tried:
    made = Tried()
    made.tenant, made.agent = await _dialable_tenant()
    made.follow_up = await _call_follow_up(made.tenant, made.agent, retries=1, retry_minutes=30)
    made.lead, made.phone = await _lead(made.tenant, made.agent)
    made.run_id = await _start(made.tenant, made.follow_up, made.lead)
    await runner.drive(made.tenant, made.run_id)
    assert (await _tick(made.tenant))["dialled"] == 1
    made.call = UUID(str((await _run(made.tenant, made.follow_up))["waiting_call_id"]))
    return made


@pytest.mark.parametrize("talked", [True, False])
async def test_somebody_who_talked_with_us_during_the_pause_is_not_rung_after_it(
    talked: bool,
) -> None:
    made = await _tried_once()
    await made.ended(ago="3 hours")
    await made.pause()
    if talked:
        call = await _call(
            made.tenant, made.agent, lead_id=made.lead, phone=made.phone, outcome="answered"
        )
        await made.sql(
            "UPDATE calls SET created_at = now() - interval '1 hour' WHERE id = :c", c=call
        )
    await made.resume()
    await made.next_try()
    await made.sql(
        "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute' "
        "WHERE status = 'scheduled'"
    )
    assert (await _tick(made.tenant))["dialled"] == (0 if talked else 1)
    assert (await _run(made.tenant, made.follow_up))["step_id"] == ("s2" if talked else "s1")


async def test_a_pause_lifted_while_the_call_is_on_keeps_the_next_try() -> None:
    made = await _tried_once()
    await made.pause()
    await made.resume()
    await made.ended()
    assert await made.next_try() is not None, await _run(made.tenant, made.follow_up)


async def test_a_pause_lifted_right_after_the_call_keeps_the_next_try() -> None:
    made = await _tried_once()
    await made.ended()
    await made.pause()
    await made.resume()
    assert await made.next_try() is not None, await _run(made.tenant, made.follow_up)


async def test_a_pause_does_not_bring_the_next_try_forward() -> None:
    made = await _tried_once()
    await made.ended()
    was = await made.next_try()
    await made.pause()
    await made.resume()
    assert was is not None and await made.next_try() == was
    assert was > datetime.now(UTC) + timedelta(minutes=25)
