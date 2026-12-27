"""What an operator puts on the public status page has words in it, and is kept as they read."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
from apps.api.db.session import untenanted_session
from apps.api.healer.routes import status_confirmation
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio

POSTS = "/v1/ops/healer/status-posts"


@pytest.fixture
async def console() -> AsyncIterator[AsyncClient]:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    headers = {"Authorization": f"Bearer dev:admin:{admin_id}"}
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://api", headers=headers
    ) as http:
        yield http


async def test_a_notice_of_spaces_is_refused_and_a_padded_one_is_trimmed(
    console: AsyncClient,
) -> None:
    new = {"X-Confirm-Action": status_confirmation(None)}
    blank = await console.post(POSTS, json={"title": "    ", "component": "calls"}, headers=new)
    assert blank.status_code == 422, blank.text

    said = f"Some calls are not connecting {uuid.uuid4().hex[:6]}"
    posted = await console.post(
        POSTS, json={"title": f"  {said} ", "component": "calls"}, headers=new
    )
    assert posted.status_code == 200, posted.text
    incident = posted.json()
    assert incident["public_title"] == said

    path = f"/v1/ops/healer/incidents/{incident['id']}/status"
    change = {"X-Confirm-Action": status_confirmation(uuid.UUID(incident["id"]))}
    emptied = await console.put(path, json={"title": "   "}, headers=change)
    assert emptied.status_code == 422, emptied.text
    withdrawn = await console.put(path, json={"title": None}, headers=change)
    assert withdrawn.status_code == 200 and withdrawn.json()["public"] is False
