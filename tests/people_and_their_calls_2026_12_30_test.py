"""What the people a business deals with are rung for, and what is said of them.

FAILS IF: somebody who has just hung up on the agent loses the calls that wait for them, because
their call is not written up yet; or is rung in those minutes, before it is known that they talked.
"""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.follow_ups_runs_test import _call, _daytime, _run, _tick
from tests.outbound_together_test import _new_person
from tests.people_at_once_follow_ups_test import _tried_once

__all__ = ["_daytime"]


async def _written_up(tenant: UUID, call: UUID, outcome: str) -> None:
    """The call's outcome is known, and what waited for it is due."""
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE calls SET outcome_tag = :o WHERE id = :c"), {"o": outcome, "c": call}
        )
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute', "
                "next_attempt_at = NULL WHERE status = 'scheduled'"
            )
        )


@pytest.mark.parametrize(("outcome", "rung"), [("hung_up_early", 1), ("answered", 0)])
async def test_a_new_persons_first_call_waits_for_their_own_call_to_be_written_up(
    outcome: str, rung: int
) -> None:
    tenant, agent, follow_up, lead, phone = await _new_person()
    call = await _call(tenant, agent, lead_id=lead, phone=phone)
    assert (await _tick(tenant))["dialled"] == 0
    assert (await _run(tenant, follow_up))["status"] == "waiting"
    await _written_up(tenant, call, outcome)
    assert (await _tick(tenant))["dialled"] == rung
    assert (await _run(tenant, follow_up))["status"] == ("waiting" if rung else "done")


@pytest.mark.parametrize(("outcome", "rung"), [("hung_up_early", 1), ("answered", 0)])
async def test_a_next_try_waits_for_their_own_call_to_be_written_up(
    outcome: str, rung: int
) -> None:
    made = await _tried_once()
    await made.ended(ago="1 hour")
    await made.next_try()
    call = await _call(made.tenant, made.agent, lead_id=made.lead, phone=made.phone)
    await made.sql(
        "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute' "
        "WHERE status = 'scheduled'"
    )
    assert (await _tick(made.tenant))["dialled"] == 0
    assert (await _run(made.tenant, made.follow_up))["step_id"] == "s1"
    await _written_up(made.tenant, call, outcome)
    assert (await _tick(made.tenant))["dialled"] == rung


async def test_a_call_never_written_up_stands_as_a_talk() -> None:
    tenant, agent, follow_up, lead, phone = await _new_person()
    call = await _call(tenant, agent, lead_id=lead, phone=phone)
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE calls SET updated_at = now() - interval '31 minutes' WHERE id = :c"),
            {"c": call},
        )
    assert (await _tick(tenant))["dialled"] == 0
    assert (await _run(tenant, follow_up))["status"] == "done"
