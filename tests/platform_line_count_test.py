"""A dial's line count is platform-wide even inside a tenant session (D-697 follow-up).

`call_line_scan()` enumerates tenants from `engine_agent_routes`, whose policy shows every row only
while `app.tenant_id` is unset. It clears the setting for the walk and puts it back.
"""

from __future__ import annotations

import uuid

from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.line_pool import read_pool
from sqlalchemy import text


async def test_the_count_sees_every_tenant_and_puts_the_tenant_back() -> None:
    tenant_id = uuid.uuid4()
    async with untenanted_session() as session:
        everybody = await read_pool(session, outbound=10)
    async with tenant_session(tenant_id) as session:
        inside = await read_pool(session, outbound=10, dialling=tenant_id)
        after = (
            await session.execute(text("SELECT current_setting('app.tenant_id', true)"))
        ).scalar()
    assert set(inside.clients) == {*everybody.clients, tenant_id}
    assert inside.calls_on == everybody.calls_on
    assert after == str(tenant_id), "the caller's tenant is restored for its next write"
