"""Migration a4c7e2d9f815: rows earlier releases left empty are filled, and a constraint is
validated only where nothing breaks it. Run as the owner, whom FORCEd RLS binds too, over accounts
planted in the state it is about."""

from __future__ import annotations

import importlib.util
import os
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import ModuleType
from uuid import UUID

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import Engine, create_engine, text
from tests.conftest import create_org_with_receptionist

pytestmark = pytest.mark.anyio

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
FIRST_PAID = "ck_organizations_first_paid_via_enum"
#: One of the six it validates, whose column migration c8f2a6d4e1b7 has dropped since.
DROPPED = "ck_agents_knowledge_pack_sha256_hex"


def _module() -> ModuleType:
    (path,) = VERSIONS.glob("a4c7e2d9f815_*.py")
    spec = importlib.util.spec_from_file_location("filled", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def owner() -> Iterator[Engine]:
    url = os.environ.get("ALEMBIC_DATABASE_URL") or os.environ["DATABASE_URL"]
    engine = create_engine(url.replace("+asyncpg", "+psycopg"))
    yield engine
    engine.dispose()


def _run(engine: Engine) -> None:
    """The step as `alembic upgrade head` runs it: one transaction per migration, which its
    autocommit block leaves."""
    revision = _module()
    still = tuple(entry for entry in revision._UNCHECKED if DROPPED not in entry)
    assert len(still) == len(revision._UNCHECKED) - 1
    revision._UNCHECKED = still
    with engine.connect() as conn:
        context = MigrationContext.configure(conn, opts={"transaction_per_migration": True})
        with context.begin_transaction(_per_migration=True), Operations.context(context):
            revision.upgrade()


async def _account(*, billing: str | None = None) -> tuple[UUID, UUID]:
    made = await create_org_with_receptionist(
        name="Unfilled Clinic",
        slug=f"unfilled-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=billing,
        language="te-IN",
        created_by=None,
    )
    return UUID(str(made["id"])), UUID(str(made["agent_id"]))


async def _member(tenant_id: UUID, *, days: int, role: str = "owner", gone: bool = False) -> str:
    """Somebody who joined that many days ago."""
    user_id = uuid.uuid4()
    address = f"{user_id.hex[:12]}@example.in"
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, deactivated_at) VALUES "
                "(:u, :e, CASE WHEN :gone THEN now() END)"
            ),
            {"u": user_id, "e": address, "gone": gone},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, user_id, tenant_id, role, created_at, updated_at) "
                "VALUES (gen_random_uuid(), :u, :t, :r, :at, now())"
            ),
            {"u": user_id, "t": tenant_id, "r": role, "at": _ago(days)},
        )
    return address


def _ago(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


async def _lead(tenant_id: UUID, agent_id: UUID, calls: list[tuple[int, str | None]]) -> UUID:
    """A lead with no first call written, and one call per (days ago, why it was not placed)."""
    lead_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, data) "
                "VALUES (:l, :t, :a, :p, 'webhook', 'new', '{}')"
            ),
            {
                "l": lead_id,
                "t": tenant_id,
                "a": agent_id,
                "p": f"+9198{uuid.uuid4().int % 10**8:08d}",
            },
        )
        for days, refused in calls:
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, "
                    "direction, status, started_at, not_placed_reason) VALUES "
                    "(gen_random_uuid(), :t, :a, :l, :e, 'outbound', 'completed', :at, :why)"
                ),
                {
                    "t": tenant_id,
                    "a": agent_id,
                    "l": lead_id,
                    "e": f"x_{uuid.uuid4().hex[:12]}",
                    "at": _ago(days),
                    "why": refused,
                },
            )
    return lead_id


async def _first_call_days_ago(tenant_id: UUID, lead_id: UUID) -> int | None:
    async with tenant_session(tenant_id) as session:
        at = await session.scalar(
            text(
                "SELECT c.started_at FROM leads l JOIN calls c ON c.id = l.first_call_id "
                "WHERE l.id = :l"
            ),
            {"l": lead_id},
        )
    return None if at is None else round((datetime.now(UTC) - at) / timedelta(days=1))


async def _billing(tenant_id: UUID) -> str | None:
    async with tenant_session(tenant_id) as session:
        return await session.scalar(text("SELECT billing_email FROM organizations"))


async def _registered(tenant_id: UUID) -> bool:
    async with untenanted_session() as session:
        return bool(
            await session.scalar(
                text(
                    "SELECT EXISTS (SELECT 1 FROM retention_worklist WHERE tenant_id = :t "
                    "AND reason = 'planned_campaign')"
                ),
                {"t": tenant_id},
            )
        )


async def test_the_earliest_placed_call_becomes_the_leads_first(owner: Engine) -> None:
    tenant_id, agent_id = await _account()
    called = await _lead(tenant_id, agent_id, [(2, None), (5, None), (9, "refused")])
    never = await _lead(tenant_id, agent_id, [(4, "refused")])
    filed = await _lead(tenant_id, agent_id, [(3, None), (8, None)])
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE leads SET first_call_id = (SELECT id FROM calls WHERE lead_id = :l "
                "ORDER BY started_at DESC LIMIT 1) WHERE id = :l"
            ),
            {"l": filed},
        )

    _run(owner)

    assert await _first_call_days_ago(tenant_id, called) == 5
    assert await _first_call_days_ago(tenant_id, never) is None
    assert await _first_call_days_ago(tenant_id, filed) == 3, "a written one is not judged again"


async def test_an_account_holding_people_is_found_and_an_empty_one_is_not(owner: Engine) -> None:
    holding, agent_id = await _account()
    empty, _ = await _account()
    await _lead(holding, agent_id, [])
    async with tenant_session(holding) as session:
        await session.execute(text("DELETE FROM retention_worklist"))

    _run(owner)
    _run(owner)

    assert await _registered(holding)
    assert not await _registered(empty)


async def test_an_open_account_without_an_address_gets_its_first_owners(owner: Engine) -> None:
    bare, _ = await _account()
    await _member(bare, days=90, gone=True)
    await _member(bare, days=80, role="staff")
    first = await _member(bare, days=30)
    await _member(bare, days=10)
    typed, _ = await _account(billing="accounts@example.in")
    await _member(typed, days=30)
    nobody, _ = await _account()
    closed, _ = await _account()
    await _member(closed, days=30)
    async with tenant_session(closed) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned', closed_at = now()")
        )

    _run(owner)

    assert await _billing(bare) == first
    assert await _billing(typed) == "accounts@example.in"
    assert await _billing(nobody) is None
    assert await _billing(closed) is None


async def test_a_constraint_a_row_breaks_is_left_and_named(
    owner: Engine, capsys: pytest.CaptureFixture[str]
) -> None:
    tenant_id, _ = await _account()
    with owner.begin() as conn:
        rule = str(
            conn.scalar(
                text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = :c"),
                {"c": FIRST_PAID},
            )
        ).removesuffix(" NOT VALID")
        conn.execute(text(f"ALTER TABLE organizations DROP CONSTRAINT {FIRST_PAID}"))
    try:
        await _first_paid(tenant_id, "a_word_nobody_uses")
        with owner.begin() as conn:
            conn.execute(
                text(f"ALTER TABLE organizations ADD CONSTRAINT {FIRST_PAID} {rule} NOT VALID")
            )

        _run(owner)

        assert not _validated(owner)
        said = capsys.readouterr().out
        assert f"{FIRST_PAID} stays unchecked: 1 row(s) of organizations break it" in said
    finally:
        with owner.begin() as conn:
            conn.execute(text(f"ALTER TABLE organizations DROP CONSTRAINT IF EXISTS {FIRST_PAID}"))
        await _first_paid(tenant_id, None)
        with owner.begin() as conn:
            conn.execute(
                text(f"ALTER TABLE organizations ADD CONSTRAINT {FIRST_PAID} {rule} NOT VALID")
            )

    _run(owner)
    assert _validated(owner), "with the row put right it is validated"


async def _first_paid(tenant_id: UUID, how: str | None) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE organizations SET first_paid_via = :how, first_paid_at = "
                "CASE WHEN CAST(:how AS text) IS NULL THEN NULL ELSE now() END"
            ),
            {"how": how},
        )


def _validated(engine: Engine) -> bool:
    with engine.connect() as conn:
        return bool(
            conn.scalar(
                text("SELECT convalidated FROM pg_constraint WHERE conname = :c"),
                {"c": FIRST_PAID},
            )
        )


async def test_no_account_is_left_open_to_the_owner(owner: Engine) -> None:
    """`organizations` is lifted only while its ids are read."""
    _run(owner)
    with owner.connect() as conn:
        assert conn.scalar(
            text("SELECT relforcerowsecurity FROM pg_class WHERE oid = 'organizations'::regclass")
        )
        assert not conn.scalar(text("SELECT current_setting('app.tenant_id', true)"))
