"""An operator's board asks for the clients that hold something, not for every client.

Each board walked the whole directory, so opening it cost more with every client that joined,
whatever it held. These count statements, never seconds.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from typing import Any

import pytest
from apps.api.agents.voice_curation import count_agents_by_engine_voice
from apps.api.db.holding import clients_holding
from apps.api.db.session import (
    admin_session,
    get_engine,
    session_tenant,
    tenant_session,
    untenanted_session,
)
from apps.api.quality.sampling import fleet_counts
from sqlalchemy import event, text
from tests.api_security_test import _make_tenant
from tests.qa_sampling_test import LAST_WEEK, _client, _drawn, _make_admin, _queue, _tenant


@contextmanager
def _statements() -> Iterator[list[str]]:
    seen: list[str] = []

    def capture(_conn: Any, _cursor: Any, statement: str, *_: Any) -> None:
        seen.append(statement)

    engine = get_engine().sync_engine
    event.listen(engine, "before_cursor_execute", capture)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", capture)


@pytest.mark.parametrize(
    "path",
    [
        "/v1/admin/whatsapp",
        "/v1/admin/calling-number-filings",
        "/v1/admin/qa-samples",
        "/v1/ops/vendor-deletions",
        "/v1/ops/voices/gnani-voices",
        "/v1/ops/voices/koyal-voices",
        "/v1/ops/voices/mayna-hearing",
    ],
)
async def test_a_client_with_nothing_on_a_board_costs_it_nothing(path: str) -> None:
    headers = {"Authorization": f"Bearer {await _make_admin('superadmin')}"}

    async def asked() -> int:
        async with _client() as http:
            with _statements() as seen:
                response = await http.get(path, headers=headers)
        assert response.status_code == 200, response.text
        return len(seen)

    await asked()  # What a first request reads once per process is not the board's.
    before = await asked()
    for _ in range(3):
        await _make_tenant()
    assert await asked() == before


async def test_only_the_operators_directory_names_holders_and_the_session_is_left_as_it_was() -> (
    None
):
    tenant_id = await _tenant()
    samples = await _drawn(tenant_id, count=2)
    assert samples
    other_id = await _tenant()
    async with admin_session() as directory:
        assert set(await fleet_counts(directory)) >= {tenant_id}
        assert other_id not in await fleet_counts(directory)
        sample_id = await _one_sample(tenant_id)
        assert await clients_holding(directory, "qa_sample", [sample_id]) == {tenant_id}
        entered = await directory.scalar(text("SELECT current_setting('app.tenant_id', true)"))
        assert not entered, "the scan left the operator's session inside a client"
    async with untenanted_session() as nobody:
        assert await clients_holding(nobody, "qa_sample", [sample_id]) == frozenset()
        assert await fleet_counts(nobody) == {}
    # A client's own session lists its own organization only, so it learns of nobody else.
    async with tenant_session(other_id) as session:
        assert await clients_holding(session, "qa_sample", [sample_id]) == frozenset()
        assert await fleet_counts(session) == {}
        assert await session_tenant(session) == other_id


async def _one_sample(tenant_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        return str(await session.scalar(text("SELECT id FROM qa_call_samples LIMIT 1")))


async def test_a_page_of_the_queue_is_the_same_rows_whatever_its_size() -> None:
    """Clients of one name, several weeks and a page that ends inside a client's week."""
    name = f"Twin Clinic {uuid.uuid4().hex[:6]}"
    twins = [await _tenant(), await _tenant()]
    for tenant_id in twins:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE organizations SET name = :n WHERE id = :t"),
                {"n": name, "t": tenant_id},
            )
        await _drawn(tenant_id, count=60)
        await _drawn(tenant_id, count=40, when=LAST_WEEK - timedelta(weeks=1))
    token = await _make_admin()
    for order in ("oldest", "newest"):
        first = await _queue(token, status="all", order=order, limit=100)
        whole = first["items"]
        for offset in range(100, first["total"], 100):
            whole += (await _queue(token, status="all", order=order, limit=100, offset=offset))[
                "items"
            ]
        assert len(whole) == first["total"]
        paged: list[Any] = []
        for offset in range(0, min(first["total"], 40), 3):
            page = await _queue(token, status="all", order=order, limit=3, offset=offset)
            assert page["total"] == first["total"]
            paged += page["items"]
        assert paged == whole[: len(paged)]
        mine = [r["week_start"] for r in whole if r["tenant_name"] == name]
        assert len(mine) == 10
        assert mine == sorted(mine, reverse=order == "newest")


async def test_the_voices_page_counts_every_client_in_one_read() -> None:
    voice = f"engine:t{uuid.uuid4().hex[:10]}"
    for status in ("live", "draft"):
        tenant_id = await _tenant()
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE agents SET engine_voice_id = :v, status = :s"),
                {"v": voice, "s": status},
            )
    with _statements() as seen:
        used = (await count_agents_by_engine_voice())[voice]
    assert (used.live, used.ready, used.not_published) == (1, 0, 1)
    assert len(seen) == 2, "one to open the operator's session and one to count"
