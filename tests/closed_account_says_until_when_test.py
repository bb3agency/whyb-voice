"""Whoever was on the team of a closed account reads until when it can be opened again."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.core.auth import _account_closed
from apps.api.core.owner_text import ist_day
from apps.api.db.session import tenant_session
from apps.api.tenancy import closure
from sqlalchemy import text
from tests.first_day_walk_test import _address, _browser, _refused, _sets_up_a_business, _signs_up
from tests.first_day_walk_test import made as made
from tests.two_businesses_walk_test import _sign_up_is_open as _sign_up_is_open


async def _closes(tenant_id: UUID) -> datetime:
    async with tenant_session(tenant_id) as session:
        await closure.close_account(session, tenant_id=tenant_id, reason="closed", closed_by=None)
        found: Any = await session.scalar(text("SELECT erase_after FROM organizations"))
    assert isinstance(found, datetime)
    return found


async def test_the_refusal_names_the_last_day(made: list[UUID]) -> None:
    async with _browser() as browser:
        email = _address("owner")
        await _signs_up(browser, email)
        first = await _sets_up_a_business(browser, email, made)
        until = await _closes(first.tenant_id)
        said = _refused(await browser.get("/v1/me"), "account_closed")
        assert ist_day(until) in said["detail"] and "opened again" in said["detail"]
        assert "contact us" in said["remediation"]

        # Two closed, no business named: the one that can still come back is the one spoken of.
        second = await _sets_up_a_business(browser, email, made)
        await _closes(second.tenant_id)
        async with tenant_session(first.tenant_id) as session:
            await session.execute(
                text("UPDATE organizations SET deleted_at = now(), erase_after = NULL")
            )
        del browser.headers["X-Org-Slug"]
        assert "opened again" in _refused(await browser.get("/v1/me"), "account_closed")["detail"]


@pytest.mark.parametrize(
    ("erased", "days", "says"),
    [(True, None, "have been deleted"), (False, -1, "about to be deleted"), (False, None, "about")],
)
def test_no_day_is_promised_once_it_has_passed(erased: bool, days: int | None, says: str) -> None:
    now = datetime(2026, 12, 27, 6, tzinfo=UTC)
    after = None if days is None else now + timedelta(days=days)
    problem = _account_closed(erased=erased, erase_after=after, now=now)
    assert says in str(problem.detail)
    assert "2026" not in str(problem.detail)
