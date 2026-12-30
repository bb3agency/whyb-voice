"""Who reads a file, when, and what of its owner's answer goes with it (D-658, D-1348, D-1349)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.kb import service as kb_service
from apps.api.kb import uploads
from apps.workers import kb_ingest
from sqlalchemy import text
from tests.conftest import FakeS3
from tests.kb_workflow_test import _tenant_with_published_agent

pytestmark = pytest.mark.rls


async def _tenant() -> uuid.UUID:
    tenant_id, _agent = await _tenant_with_published_agent()
    return uuid.UUID(str(tenant_id))


async def _file(tenant_id: uuid.UUID, words: str, name: str = "Prices") -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await uploads.create_upload(
            session,
            tenant_id=tenant_id,
            name=name,
            filename="prices.txt",
            content_type="text/plain",
            data=words.encode(),
            submitted_by=None,
            auto_approve=True,
        )


def _payload(tenant_id: uuid.UUID, made: dict[str, Any], *, approves: bool) -> dict[str, Any]:
    return {
        "tenant_id": str(tenant_id),
        "source_id": str(made["source_id"]),
        "may_self_approve": approves,
    }


async def _row(tenant_id: uuid.UUID, made: dict[str, Any]) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await uploads.get_upload(session, made["id"])


async def test_a_file_the_sweep_read_first_is_still_approved_by_its_own_job(s3: FakeS3) -> None:
    """FAILS IF: an account member's file whose job came late waits for a review for ever, because
    the sweep, which may approve nothing, had read it already."""
    tenant_id = await _tenant()
    made = await _file(tenant_id, "A visit costs 300 rupees.")
    swept = await kb_ingest.ingest_kb_source({}, _payload(tenant_id, made, approves=False))
    assert swept == "awaiting_review"
    late = await kb_ingest.ingest_kb_source({}, _payload(tenant_id, made, approves=True))
    assert late == "published:v1"
    assert (await _row(tenant_id, made))["is_live"]


async def test_a_file_another_job_reads_is_waited_for_past_every_retry(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a reading of up to 300 s outlasts the retries (150 s) of the job that approves."""
    from apps.workers.kb_read import one_reader

    tenant_id = await _tenant()
    made = await _file(tenant_id, "A visit costs 300 rupees.")
    queued: list[tuple[dict[str, Any], float]] = []

    async def enqueue(_job: str, payload: dict[str, Any], *, job_id: str, _defer_by: float) -> str:
        queued.append((payload, _defer_by))
        return job_id

    monkeypatch.setattr(kb_ingest, "enqueue", enqueue)
    payload = _payload(tenant_id, made, approves=True)
    async with tenant_session(tenant_id) as other:
        assert await one_reader(other, uuid.UUID(str(made["source_id"])))
        waited = 0.0
        while waited < 300:
            assert await kb_ingest.ingest_kb_source({"job_try": 3}, payload) == "being_read"
            payload, wait_s = queued[-1]
            waited += wait_s
    assert payload["may_self_approve"] is True
    assert await kb_ingest.ingest_kb_source({}, payload) == "published:v1"

    async with tenant_session(tenant_id) as other:
        assert await one_reader(other, uuid.UUID(str(made["source_id"])))
        with pytest.raises(kb_ingest.BeingReadError):
            await kb_ingest.ingest_kb_source(
                {"job_try": 3}, {**payload, "turns": kb_ingest.TURNS_MAX, "may_self_approve": False}
            )


async def test_a_file_kept_off_calls_stays_off_them_when_it_is_replaced(s3: FakeS3) -> None:
    tenant_id = await _tenant()
    first = await _file(tenant_id, "Our plan for the next year.", name="Plan")
    await kb_ingest.ingest_kb_source({}, _payload(tenant_id, first, approves=True))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE kb_uploads SET calls_use = 'no' WHERE id = :u"), {"u": first["id"]}
        )
        await kb_service.withdraw_source(
            session, tenant_id=tenant_id, source_id=uuid.UUID(str(first["source_id"])), keep=True
        )
    second = await _file(tenant_id, "Our new plan for the next year.", name="Plan")
    outcome = await kb_ingest.ingest_kb_source({}, _payload(tenant_id, second, approves=True))
    row = await _row(tenant_id, second)
    assert (outcome, row["calls_use"], row["is_live"]) == ("kept_off_calls", "no", False)
    assert row["ingest_status"] == "processed"
    assert (await _row(tenant_id, first))["review_state"] == "archived", "one item on the list"


async def _due(tenants: list[uuid.UUID], limit: int) -> list[str]:
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        others = await session.execute(
            text("SELECT DISTINCT tenant_id FROM kb_uploads WHERE tenant_id <> ALL(:ours)"),
            {"ours": tenants},
        )
        rows = await session.execute(
            text(kb_ingest._DUE_LINKS_SQL),
            {
                "due": now - kb_ingest.RESCRAPE_AFTER,
                "site_due": now - kb_ingest.RESCRAPE_SITE_PAGE_AFTER,
                "limit": limit,
                "closed": list(others.scalars()),
            },
        )
        return [str(row.source_url) for row in rows]


async def test_a_sites_pages_are_checked_weekly_and_share_the_sweep(s3: FakeS3) -> None:
    big, small = await _tenant(), await _tenant()

    async def link(tenant_id: uuid.UUID, path: str, days: int, site: uuid.UUID | None) -> None:
        async with tenant_session(tenant_id) as session:
            made = await uploads.create_link(
                session,
                tenant_id=tenant_id,
                name=None,
                url=f"https://clinic.example/{path}",
                submitted_by=None,
                auto_approve=True,
                site_id=site,
            )
            await session.execute(
                text("UPDATE kb_uploads SET last_checked_at = :at WHERE id = :u"),
                {"at": datetime.now(UTC) - timedelta(days=days), "u": made["id"]},
            )

    site = uuid.uuid4()
    async with tenant_session(big) as session:
        await session.execute(
            text(
                "INSERT INTO kb_sites (id, tenant_id, home_url, host, state, pages_wanted) VALUES "
                "(:i, :t, 'https://clinic.example/', 'clinic.example', 'ready', 15)"
            ),
            {"i": site, "t": big},
        )
    for n in range(4):
        await link(big, f"old-{n}", 20 + n, site)
    await link(big, "three-days", 3, site)
    await link(small, "alone", 2, None)
    everything = await _due([big, small], 50)
    assert len(everything) == 5 and not any("three-days" in url for url in everything)
    assert "https://clinic.example/alone" in await _due([big, small], 2)


MENU = "".join(f"<li><a href='/{n}'>Section number {n}</a></li>" for n in range(60))
FRONT = (
    f"<nav><ul>{MENU}</ul></nav><main><h1>Welcome</h1><p>We look after the teeth of the whole "
    "town and have done so for twenty years, by the lake.</p></main>"
)
PRICES = (
    f"<nav><ul>{MENU}</ul></nav><main><h1>Prices</h1><p>A visit costs 300 rupees, a filling 900 "
    "rupees and a crown 6,000 rupees, with every tax inside.</p></main>"
)


@pytest.mark.parametrize(
    ("held", "now", "is_front"),
    [(PRICES, FRONT, False), (FRONT, FRONT.replace("twenty", "thirty"), True)],
)
async def test_a_page_that_is_gone_is_told_from_the_front_page_by_its_cleaned_words(
    held: str, now: str, is_front: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The menu both pages carry is no part of the comparison any more, so a price list that is
    gone shares nothing with the front page, and another address of the front page nearly all."""

    async def page(_url: str) -> bytes:
        return held.encode()

    monkeypatch.setattr(kb_ingest, "fetch_page", page)
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        made = await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name="Page",
            url="https://clinic.example/page",
            submitted_by=None,
            auto_approve=True,
        )
    await kb_ingest.ingest_kb_source({}, _payload(tenant_id, made, approves=True))
    assert (
        await kb_ingest._was_the_front_page(
            tenant_id=tenant_id, upload_id=made["id"], page=now.encode()
        )
        is is_front
    )
    assert kb_ingest.page_digest(held.encode()) != kb_ingest.page_digest(
        held.replace("Section number 7", "Section number seven").encode()
    ), "the change check hashes the whole page's words, not the cleaned ones"
