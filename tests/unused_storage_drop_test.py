"""Migration `c8f2a6d4e1b7` drops what nothing uses (D-1414), and drops nothing while a campaign
still has a paper that Knowledge does not.

Each test is one transaction on the migrated database, rolled back: the downgrade makes the old
shapes again, and the upgrade runs as an owner that row-level security binds, as production's is.
"""

from __future__ import annotations

import uuid

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.db.base import uuid7
from sqlalchemy import Connection, text
from sqlalchemy.exc import IntegrityError
from tests.call_notices_holders_test import _campaign
from tests.call_notices_repair_migration_test import load_revision, rls_bound_owner
from tests.dispatch_budget_test import _tenant

pytestmark = pytest.mark.anyio

DROP = "c8f2a6d4e1b7_the_tables_and_columns_nothing_uses"


def _downgrade(connection: Connection) -> None:
    with Operations.context(MigrationContext.configure(connection)):
        load_revision(DROP).downgrade()


def _upgrade(connection: Connection) -> None:
    with Operations.context(MigrationContext.configure(connection)):
        load_revision(DROP).upgrade()


def _paper(connection: Connection, tenant_id: uuid.UUID, campaign_id: uuid.UUID) -> None:
    connection.execute(
        text(
            "INSERT INTO campaign_materials (id, tenant_id, campaign_id, kind, title, url) "
            "VALUES (:i, :t, :c, 'link', 'Price list', 'https://example.in/prices')"
        ),
        {"i": uuid7(), "t": tenant_id, "c": campaign_id},
    )


def _tables(connection: Connection) -> set[str]:
    return set(
        connection.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        ).scalars()
    )


async def test_a_paper_knowledge_does_not_have_stops_the_drop() -> None:
    tenant_id, agent_id = await _tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    with rls_bound_owner() as (connection, become):
        _downgrade(connection)
        _paper(connection, tenant_id, campaign_id)
        become()
        with pytest.raises(RuntimeError, match=r"1 campaign paper\(s\) are not in Knowledge"):
            _upgrade(connection)
        assert "campaign_materials" in _tables(connection)


async def test_a_paper_that_was_carried_over_does_not() -> None:
    tenant_id, agent_id = await _tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    with rls_bound_owner() as (connection, become):
        _downgrade(connection)
        _paper(connection, tenant_id, campaign_id)
        connection.execute(
            text(
                "INSERT INTO kb_sources (id, tenant_id, kind, name, status, version, is_active, "
                "created_at, updated_at) VALUES (:i, :t, 'text', 'Price list', 'approved', 1, "
                "true, now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id},
        )
        become()
        _upgrade(connection)
        assert _tables(connection).isdisjoint(load_revision(DROP)._TABLES)


async def test_what_a_shared_rule_says_of_the_columns_that_stay_still_holds() -> None:
    """Dropping a column takes every CHECK that names it, the half about other columns too."""
    tenant_id, _ = await _tenant()
    with rls_bound_owner() as (connection, _become):
        with pytest.raises(IntegrityError, match="sent_names_its_paper"), connection.begin_nested():
            connection.execute(
                text(
                    "INSERT INTO carrier_compliance_applications (id, tenant_id, carrier, status) "
                    "VALUES (:i, :t, 'plivo', 'submitted')"
                ),
                {"i": uuid7(), "t": tenant_id},
            )
        with (
            pytest.raises(IntegrityError, match="published_counts_nonneg"),
            connection.begin_nested(),
        ):
            connection.execute(
                text(
                    "INSERT INTO engine_agent_routes (engine, engine_agent_ref, tenant_id, "
                    "agent_id, published_payload_bytes) VALUES ('fake', :r, :t, :t, -1)"
                ),
                {"r": uuid.uuid4().hex, "t": tenant_id},
            )
