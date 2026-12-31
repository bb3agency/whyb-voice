"""`kb_index_documents` until its table is dropped (hard rule 8): a neighbour cannot see a row of
it (hard rule 1), and erasing an account empties it."""

from __future__ import annotations

import uuid

import pytest
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers.account_words import erase_account_words
from sqlalchemy import text
from tests.kb_workflow_test import _tenant_with_published_agent


async def _tenant_with_a_row() -> uuid.UUID:
    tenant_id = uuid.UUID(str((await _tenant_with_published_agent())[0]))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO kb_index_documents "
                "(id, tenant_id, source_id, document_id, content_sha256) "
                "VALUES (:id, :tid, :sid, :did, 'digest')"
            ),
            {"id": uuid7(), "tid": tenant_id, "sid": uuid7(), "did": uuid7()},
        )
    return tenant_id


async def _visible_to(tenant_id: uuid.UUID) -> set[uuid.UUID]:
    """With no tenant predicate, so the policy alone scopes the read."""
    async with tenant_session(tenant_id) as session:
        return set((await session.scalars(text("SELECT tenant_id FROM kb_index_documents"))).all())


@pytest.mark.rls
async def test_a_neighbour_cannot_see_a_row() -> None:
    mine, theirs = await _tenant_with_a_row(), await _tenant_with_a_row()
    assert await _visible_to(mine) == {mine}
    assert await _visible_to(theirs) == {theirs}


async def test_erasing_an_account_empties_its_rows_and_only_its_own() -> None:
    erased, neighbour = await _tenant_with_a_row(), await _tenant_with_a_row()
    async with tenant_session(erased) as session:
        await erase_account_words(session, tenant_id=erased)
    assert await _visible_to(erased) == set()
    assert await _visible_to(neighbour) == {neighbour}
