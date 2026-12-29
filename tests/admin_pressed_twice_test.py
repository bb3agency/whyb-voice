"""Two operators, or one operator twice, at the same moment. Each request below is its own
database session, so what decides is the database and not the order of the presses."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.billing.trial_routes import start_trial_confirmation
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from apps.api.ops.maintenance_routes import maintenance_confirmation
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.adversarial_pass_test import _make_org
from tests.impersonation_grant_test import _make_admin

pytestmark = [pytest.mark.rls]


async def _press(path: str, confirm: str, *bodies: dict[str, Any]) -> list[Response]:
    """Each body sent at once, each by an operator of its own."""
    operators = [(await _make_admin("superadmin"))[1] for _ in bodies]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        return await asyncio.gather(
            *(
                http.post(
                    path,
                    headers={"Authorization": f"Bearer {token}", "X-Confirm-Action": confirm},
                    json=body,
                )
                for token, body in zip(operators, bodies, strict=True)
            )
        )


async def test_planning_maintenance_at_once_makes_one_plan_and_tells_the_others_why() -> None:
    starts = datetime.now(UTC) + timedelta(days=20)
    body = {
        "starts_at": starts.isoformat(),
        "ends_at": (starts + timedelta(hours=1)).isoformat(),
        "reason": "A newer version of the database.",
    }
    answers = await _press(
        "/v1/ops/maintenance", maintenance_confirmation("schedule_maintenance"), body, body, body
    )
    made = [answer.json()["id"] for answer in answers if answer.status_code == 201]
    try:
        assert len(made) == 1, [answer.text for answer in answers]
        for answer in answers:
            if answer.status_code != 201:
                assert answer.status_code == 409, answer.text
                assert answer.json()["title"] == "Maintenance is already planned"
    finally:
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM platform_maintenance_windows WHERE id = ANY(:ids)"),
                {"ids": [uuid.UUID(window) for window in made]},
            )


async def _trials(tenant_id: uuid.UUID) -> tuple[int, int]:
    """How many trials the client has had, and how many "your trial has started" emails."""
    async with tenant_session(tenant_id) as session:
        trials = (await session.execute(text("SELECT count(*) FROM tenant_trials"))).scalar_one()
    async with untenanted_session() as session:
        told = (
            await session.execute(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = 'notify_trial_started' "
                    "AND payload ->> 'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        ).scalar_one()
    return int(trials), int(told)


async def test_the_same_trial_asked_for_twice_is_one_trial_and_one_email() -> None:
    tenant_id = uuid.UUID(str((await _make_org())["id"]))
    path = f"/v1/admin/tenants/{tenant_id}/trial"
    body = {"days": 14, "free_minutes": 20, "reason": "Asked on the phone"}
    confirm = start_trial_confirmation(tenant_id, 14)
    answers = await _press(path, confirm, body, body, body)
    assert {answer.status_code for answer in answers} == {201}, [a.text for a in answers]
    assert len({answer.json()["trial_id"] for answer in answers}) == 1
    assert await _trials(tenant_id) == (1, 1)
    # Other terms are a new trial, which the client is told about.
    (changed,) = await _press(path, confirm, body | {"free_minutes": 30})
    assert changed.status_code == 201 and changed.json()["free_minutes"] == 30
    assert await _trials(tenant_id) == (2, 2)


async def test_the_same_trial_asked_for_later_starts_again() -> None:
    tenant_id = uuid.UUID(str((await _make_org())["id"]))
    path = f"/v1/admin/tenants/{tenant_id}/trial"
    body = {"days": 14, "free_minutes": 20, "reason": "Asked on the phone"}
    confirm = start_trial_confirmation(tenant_id, 14)
    (first,) = await _press(path, confirm, body)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE tenant_trials SET started_at = started_at - interval '1 day', "
                "ends_at = ends_at - interval '1 day', erase_after = erase_after - interval '1 day'"
            )
        )
    (again,) = await _press(path, confirm, body)
    assert again.status_code == 201
    assert again.json()["trial_id"] != first.json()["trial_id"]
    assert await _trials(tenant_id) == (2, 2)
