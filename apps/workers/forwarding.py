"""Forwarded lines (D-746): settling a forwarding test, hanging its legs up, and the quiet-line
sweep.

The test's own logic lives in `apps/api/forwarding/testing.py`; these are its jobs.
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session
from apps.api.forwarding import quiet
from apps.api.forwarding.testing import (
    ARRIVAL_WINDOW,
    SETTLE_JOB,
    hang_up_legs,
    settle_test,
)
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

#: The hourly sweep's minute: one no other fleet-wide walk uses.
FORWARDING_SWEEP_MINUTE: Final = 26
#: A test still `placing` this long after it was created never got its legs reported.
STALE_PLACING_S: Final = 600


def _ids(payload: dict[str, Any]) -> tuple[UUID, UUID]:
    return UUID(str(payload["tenant_id"])), UUID(str(payload["test_id"]))


async def settle_forwarding_test(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, test_id = _ids(payload)
    return await settle_test(tenant_id, test_id)


async def hang_up_forwarding_test(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, test_id = _ids(payload)
    return f"ended:{await hang_up_legs(tenant_id, test_id)}"


async def _fail_unplaced(session: AsyncSession) -> None:
    """Fail a test that never got its legs placed (the process died between)."""
    await session.execute(
        text(
            "UPDATE forwarding_tests SET status = 'failed', outcome = 'not_placed', "
            "failure_code = 'placing_abandoned', settled_at = now(), updated_at = now() "
            "WHERE status = 'placing' AND created_at < now() - make_interval(secs => :s)"
        ),
        {"s": STALE_PLACING_S},
    )
    # A line left reading "testing" by such a test goes back to what its last finished
    # test said.
    await session.execute(
        text(
            "UPDATE forwarded_lines l SET status = COALESCE((SELECT CASE WHEN t.outcome = "
            "'arrived' THEN 'working' ELSE 'not_working' END FROM forwarding_tests t "
            "WHERE t.id = l.last_test_id), 'untested'), updated_at = now() "
            "WHERE l.status = 'testing' AND NOT EXISTS (SELECT 1 FROM forwarding_tests f "
            "WHERE f.line_id = l.id AND f.status IN ('placing', 'ringing'))"
        )
    )


async def _sweep_tenant_lines(tenant_id: UUID) -> tuple[bool, int]:
    """One client's quiet-line check and late test settlement: (line went quiet, settled)."""
    async with tenant_session(tenant_id) as session:
        has_lines = (
            await session.execute(text("SELECT EXISTS (SELECT 1 FROM forwarded_lines)"))
        ).scalar()
        if not has_lines:
            return False, 0
        outcome = await quiet.sweep_tenant(session, tenant_id=tenant_id)
        await _fail_unplaced(session)
        stale = (
            await session.execute(
                text(
                    "SELECT id FROM forwarding_tests WHERE status = 'ringing' "
                    "AND window_ends_at < now() - make_interval(secs => :s)"
                ),
                {"s": ARRIVAL_WINDOW.total_seconds()},
            )
        ).all()
    for (test_id,) in stale:
        await settle_test(tenant_id, UUID(str(test_id)))
    return outcome == "quiet", len(stale)


async def sweep_forwarded_lines(ctx: dict[str, Any]) -> str:
    """Hourly: open or close quiet-line episodes, and settle tests whose job was lost. One
    client's failure is counted and alarmed after the walk; it does not stop the others."""
    quiet_lines = late = failed = probed = 0
    tenants = await live_tenants()
    # Budgeted and resumed (`fleet_walk`): past `job_timeout` arq cancels the tick and never
    # retries it, so the newest accounts' quiet lines and lost tests would never be seen. The
    # next hourly pass starts after the last account reached.
    budget = WalkBudget()
    async for tenant_id in resumed_walk("forwarded_lines", tenants, budget):
        probed += 1
        try:
            went_quiet, settled = await _sweep_tenant_lines(tenant_id)
        except Exception:
            failed += 1
            log.exception("forwarded_lines_tenant_failed", extra={"tenant_id": str(tenant_id)})
            continue
        quiet_lines += went_quiet
        late += settled
    unreached = len(tenants) - probed
    log.info(
        "forwarded_lines_swept",
        extra={
            "quiet": quiet_lines,
            "late_settled": late,
            "failed": failed,
            "unreached": unreached,
        },
    )
    if failed or unreached:
        alert(
            "WORKER_TERMINAL",
            "forwarded_lines_sweep_incomplete",
            detail=(
                f"{failed} client(s) could not be checked and {unreached} were not reached "
                "inside the time budget for a quiet forwarded line or a late forwarding test "
                "this hour; the sweep runs again in an hour, after the last one reached"
            ),
        )
    return f"quiet:{quiet_lines} late:{late} failed:{failed} unreached:{unreached}"


__all__ = [
    "FORWARDING_SWEEP_MINUTE",
    "SETTLE_JOB",
    "hang_up_forwarding_test",
    "settle_forwarding_test",
    "sweep_forwarded_lines",
]
