"""The clients of the WhatsApp walk (`scripts/walk_whatsapp.py`): two businesses with a signed-in
owner each, printed as JSON for the browser to be them. Run inside the walk's own stack only."""

from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any

from apps.api.authn.cookies import cookie_name
from apps.api.authn.sessions import issue_session
from apps.api.db.session import credential_session, tenant_session, untenanted_session
from sqlalchemy import text
from tests.conftest import accept_agreements, create_org_with_receptionist


async def _business(name: str, slug: str) -> dict[str, Any]:
    made = await create_org_with_receptionist(
        name=name,
        slug=f"{slug}-{uuid.uuid4().hex[:6]}",
        vertical_template="clinic",
        billing_email=f"owner@{slug}.example",
        language="te-IN",
        created_by=None,
    )
    tenant, user = uuid.UUID(str(made["id"])), uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:i, :e, now(), now())"
            ),
            {"i": user, "e": f"{user}@example.com"},
        )
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:i, :t, :u, 'owner', now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant, "u": user},
        )
    await accept_agreements(tenant)
    async with credential_session() as session:
        issued = await issue_session(session, realm="client", subject_id=user)
    return {
        "name": name,
        "slug": made["slug"],
        "cookie": {"name": cookie_name("client", secure=False), "value": issued.token},
    }


async def main() -> None:
    world = [
        await _business("Lakshmi Traders", "lakshmi"),
        await _business("Sri Homes", "srihomes"),
    ]
    print("WORLD " + json.dumps(world), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
