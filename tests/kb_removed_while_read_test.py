"""A file is removed, and everybody else's AI answers, while the file is being read, which takes
minutes for a scan: neither waits for the reading, nothing of a removed file is kept or goes live,
and what the reader was paid for is metered all the same."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from decimal import Decimal
from typing import Any

import pytest
from apps.api.billing.ai_quota import bump_platform_ai_spend
from apps.api.db.session import long_running_statements, tenant_session
from apps.api.kb import uploads
from apps.workers import document_ocr, kb_ingest
from sqlalchemy import text
from tests.conftest import FakeS3
from tests.kb_read_copy_test import _ingest, _pdf, _pdf_upload, _png
from tests.kb_workflow_test import _tenant_with_published_agent
from whyb_shared.document_ingest import ExtractedText

pytestmark = pytest.mark.rls

#: A month nobody's real spend is counted in.
MONTH = "1999-01"


@pytest.fixture
def reads(monkeypatch: pytest.MonkeyPatch) -> Callable[[Callable[[int], Awaitable[None]]], None]:
    """The paid reader, which does the given thing while it reads each page or photo. What it cost
    goes on the platform's own row, as the real meter's does."""

    def reader(meanwhile: Callable[[int], Awaitable[None]]) -> None:
        async def read(images: Any, **_: Any) -> ExtractedText:
            await meanwhile(images[0].position)
            return ExtractedText(
                text="Dosa costs 80 rupees.",
                kind="image",
                provenance="ocr",
                unit_count=1,
                unit_name="images",
                needs_confirmation=True,
                model="gemini-test",
                prompt_tokens=1290,
                output_tokens=20,
            )

        async def meter(session: Any, **_: Any) -> None:
            await bump_platform_ai_spend(session, month=MONTH, amount=Decimal("0.01"))

        monkeypatch.setattr(document_ocr, "ocr_images", read)
        monkeypatch.setattr(kb_ingest, "ocr_images", read)
        monkeypatch.setattr(kb_ingest, "meter_ocr", meter)

    return reader


async def _requests(tenant_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        found = await session.execute(
            text("SELECT requests FROM platform_ai_spend WHERE month = :m"), {"m": MONTH}
        )
        return int(found.scalar() or 0)


async def _sources(tenant_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int((await session.execute(text("SELECT count(*) FROM kb_sources"))).scalar_one())


async def _photo(tenant_id: uuid.UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await uploads.create_upload(
            session,
            tenant_id=tenant_id,
            name="Board",
            filename="board.png",
            content_type="image/png",
            data=_png(),
            submitted_by=None,
            auto_approve=True,
        )


async def test_other_clients_ai_is_metered_while_a_scan_is_read(
    s3: FakeS3, reads: Callable[..., None]
) -> None:
    tenant_id, _agent = await _tenant_with_published_agent()
    other, _agent = await _tenant_with_published_agent()

    async def somebody_asks_pip(_page: int) -> None:
        with long_running_statements(1000):
            async with tenant_session(other) as session:
                await bump_platform_ai_spend(session, month=MONTH, amount=Decimal("0.01"))

    reads(somebody_asks_pip)
    before = await _requests(tenant_id)
    row = await _pdf_upload(tenant_id, _pdf(_png(), _png(), _png()))
    assert (await _ingest(tenant_id, row["source_id"])).startswith("published")
    assert await _requests(tenant_id) == before + 6


@pytest.mark.parametrize("kind", ["scan", "photo"])
async def test_a_file_can_be_removed_while_it_is_read(
    s3: FakeS3, reads: Callable[..., None], kind: str
) -> None:
    tenant_id, _agent = await _tenant_with_published_agent()
    kept = await _sources(tenant_id)
    row = (
        await _pdf_upload(tenant_id, _pdf(_png(), _png()))
        if kind == "scan"
        else await _photo(tenant_id)
    )
    pages = 2 if kind == "scan" else 1

    async def removed(page: int) -> None:
        if page == 1:
            with long_running_statements(1000):
                async with tenant_session(tenant_id) as session:
                    await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=row["id"])

    reads(removed)
    before = await _requests(tenant_id)
    assert await _ingest(tenant_id, row["source_id"]) == "gone"
    assert await _sources(tenant_id) == kept
    assert await _requests(tenant_id) == before + pages, "what was read was paid for"


async def test_a_file_is_read_by_one_job_at_a_time(s3: FakeS3, reads: Callable[..., None]) -> None:
    """The reading is paid for, and a message may be delivered twice."""
    tenant_id, _agent = await _tenant_with_published_agent()
    row = await _photo(tenant_id)
    seen: list[str] = []

    async def delivered_again(_page: int) -> None:
        with pytest.raises(kb_ingest.BeingReadError):
            await kb_ingest._ingest_kb_source(
                {"tenant_id": str(tenant_id), "source_id": str(row["source_id"])}
            )
        async with tenant_session(tenant_id) as session:
            seen.append((await uploads.get_upload(session, row["id"]))["ingest_status"])

    reads(delivered_again)
    before = await _requests(tenant_id)
    assert (await _ingest(tenant_id, row["source_id"])).startswith("published")
    assert await _requests(tenant_id) == before + 1
    assert seen == ["converting"], "the screen says that it is being read"
