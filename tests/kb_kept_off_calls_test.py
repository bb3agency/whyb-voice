"""An owner's "no" to using a source on calls holds, whatever else is happening to it (D-1349)."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from apps.api.db.session import tenant_session
from apps.api.kb import service as kb_service
from apps.api.kb import uploads
from apps.api.kb.digest import use_on_calls
from apps.workers import kb_ingest, kb_site
from tests.kb_site_test import CLINIC, HOST, Web, _again, _html, _job, _read, _site, _tenant, web

__all__ = ["web"]

pytestmark = pytest.mark.rls


async def _answer(tenant_id: uuid.UUID, *upload_ids: Any, use: bool) -> None:
    async with tenant_session(tenant_id) as session:
        await use_on_calls(session, tenant_id=tenant_id, upload_ids=upload_ids, use=use)


async def _link(tenant_id: uuid.UUID, path: str) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name=path.strip("/"),
            url=f"{HOST}{path}",
            submitted_by=None,
            auto_approve=True,
        )


async def _live(tenant_id: uuid.UUID) -> dict[str, tuple[bool, str | None]]:
    """Each upload's `(live, the owner's answer)`, by its name."""
    async with tenant_session(tenant_id) as session:
        return {
            str(row["name"]): (bool(row["is_live"]), row["calls_use"])
            for row in await uploads.list_uploads(session)
            if row["review_state"] != "archived"
        }


async def test_a_no_said_while_it_is_on_its_way_to_the_agents_holds(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    made = await _link(tenant_id, "/fees")
    publish = kb_service.publish_unless_superseded

    async def after_the_answer(session: Any, *, tenant_id: Any, source_id: Any) -> Any:
        await _answer(tenant_id, made["id"], use=False)
        return await publish(session, tenant_id=tenant_id, source_id=source_id)

    monkeypatch.setattr(kb_service, "publish_unless_superseded", after_the_answer)
    await kb_ingest.ingest_kb_source(
        {}, {"tenant_id": str(tenant_id), "source_id": str(made["source_id"])}
    )
    assert await _live(tenant_id) == {"fees": (False, "no")}
    await _answer(tenant_id, made["id"], use=True)
    assert await _live(tenant_id) == {"fees": (True, "yes")}


async def test_a_no_said_while_it_is_put_live_waits_and_takes_it_off(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    made = await _link(tenant_id, "/fees")
    async with tenant_session(tenant_id) as session:
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=made["source_id"])
        said = asyncio.create_task(_answer(tenant_id, made["id"], use=False))
        await asyncio.wait({said}, timeout=0.5)
    await said
    assert await _live(tenant_id) == {"fees": (False, "no")}


async def test_a_website_kept_off_calls_stays_off_when_it_is_read_again(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    await _answer(tenant_id, *(page["upload_id"] for page in site["pages"]), use=False)
    web.site(
        {
            "/": CLINIC["/"].replace("</main>", '<a href="/braces">Braces</a></main>'),
            "/braces": _html("Braces", "<p>Braces cost 30,000 rupees in all.</p>"),
        }
    )
    await _again(tenant_id, site["id"])
    held = await _live(tenant_id)
    assert "Braces" in held
    assert set(held.values()) == {(False, "no")}


async def test_a_page_answered_or_removed_before_its_site_goes_live(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Its pages are on the screen while the rest are still being added."""
    web.site(CLINIC)
    tenant_id = await _tenant()
    finish = kb_site._finish

    async def after_the_owner(*args: Any, **kwargs: Any) -> str:
        async with tenant_session(tenant_id) as session:
            ids = {row["name"]: row["id"] for row in await uploads.list_uploads(session)}
        await _answer(tenant_id, ids["About us"], use=False)
        async with tenant_session(tenant_id) as session:
            await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=ids["Map"])
        return await finish(*args, **kwargs)

    monkeypatch.setattr(kb_site, "_finish", after_the_owner)
    site = await _read(tenant_id)
    assert (site["state"], site["pages_read"]) == ("ready", 5)
    held = await _live(tenant_id)
    assert held.pop("About us") == (False, "no")
    assert set(held.values()) == {(True, None)} and "Map" not in held
    assert await _job(tenant_id, site["id"]) == "already_read"
    assert (await _site(tenant_id, site["id"]))["state"] == "ready"


async def test_the_answer_is_about_the_item_and_not_one_version_of_it(web: Web) -> None:
    """A changed page waits for approval beside the one in use."""
    web.site(CLINIC)
    tenant_id = await _tenant()

    async def ingest(source_id: Any) -> None:
        await kb_ingest.ingest_kb_source(
            {}, {"tenant_id": str(tenant_id), "source_id": str(source_id)}
        )

    first = await _link(tenant_id, "/fees")
    await ingest(first["source_id"])
    async with tenant_session(tenant_id) as session:
        second = await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name="fees",
            url=f"{HOST}/fees",
            submitted_by=None,
            auto_approve=False,
        )
    await _answer(tenant_id, first["id"], use=False)
    async with tenant_session(tenant_id) as session:
        await uploads.approve_and_publish(
            session, tenant_id=tenant_id, source_id=second["source_id"], approved_by=None
        )
    await ingest(second["source_id"])
    async with tenant_session(tenant_id) as session:
        rows = {row["version"]: row for row in await uploads.list_uploads(session)}
    assert (rows[1]["review_state"], rows[2]["review_state"]) == ("archived", "approved")
    assert not rows[1]["is_live"] and not rows[2]["is_live"]
    # A screen opened before the change still shows the first one.
    await _answer(tenant_id, first["id"], use=True)
    async with tenant_session(tenant_id) as session:
        rows = {row["version"]: row for row in await uploads.list_uploads(session)}
    assert (rows[1]["is_live"], rows[2]["is_live"], rows[2]["calls_use"]) == (False, True, "yes")
