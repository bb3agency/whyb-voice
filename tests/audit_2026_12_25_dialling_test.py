"""What the audit of 25 Dec 2026 found in campaigns and the compliance gate."""

from __future__ import annotations

import asyncio
import io
import re
import uuid
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import openpyxl
import pytest
from apps.api.campaigns import (
    agent_move,
    contact_sheet,
    controls,
    routes,
    scheduling,
    workspace,
)
from apps.api.campaigns.scheduling import GRACE, DueSchedule, fire_schedule, schedule_campaign
from apps.api.compliance import whatsapp_optin_routes
from apps.api.core.context import Principal
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.campaign_controls_test import _account, _audits, _campaign, _client
from tests.campaign_schedule_test import _ready_campaign, _scheduled_due, _status
from tests.public_api_test import _keyed
from whyb_shared.call_script import CallScript
from whyb_shared.document_ingest import DocumentBombError

pytestmark = [pytest.mark.rls]


async def test_calling_the_unreached_again_leaves_out_who_the_owner_switched_off() -> None:
    account = await _account()
    campaign_id = await _campaign(account, contacts=3, status="cancelled")
    async with tenant_session(account.tenant_id) as session:
        off = (
            await session.execute(
                text(
                    "SELECT id FROM campaign_contacts WHERE campaign_id = :c "
                    "AND phone_e164 = '+919876500001'"
                ),
                {"c": campaign_id},
            )
        ).scalar_one()
        await controls.set_included(
            session, campaign_id=campaign_id, contact_ids=[off], included=False
        )
        copy, added = await controls.duplicate_campaign(
            session,
            tenant_id=account.tenant_id,
            source_id=campaign_id,
            name=None,
            with_unreached=True,
        )
        phones = set(
            (
                await session.execute(
                    text("SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c"),
                    {"c": copy},
                )
            ).scalars()
        )
    assert added == 2
    assert phones == {"+919876500000", "+919876500002"}


async def test_giving_up_on_a_late_start_leaves_the_one_the_client_moved_it_to() -> None:
    """The tick read a start a day overdue; the client moved it before the tick gave up on it."""
    tenant_id, _, campaign_id = await _ready_campaign()
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        await schedule_campaign(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            start_at=now + timedelta(minutes=5),
        )
    read: DueSchedule = await _scheduled_due(tenant_id, campaign_id, now - GRACE)
    moved_to = now + timedelta(days=3)
    async with tenant_session(tenant_id) as session:
        await schedule_campaign(
            session, tenant_id=tenant_id, campaign_id=campaign_id, start_at=moved_to
        )
    async with tenant_session(tenant_id) as session:
        outcome = await fire_schedule(
            session, tenant_id=tenant_id, due=read, now=now + timedelta(minutes=1)
        )
    assert outcome == "raced"
    status, stored = await _status(tenant_id, campaign_id)
    assert (status, stored["start_at"]) == ("scheduled", moved_to.isoformat())
    assert stored["kind"] == scheduling.ONE_TIME


async def test_people_uploaded_to_a_campaign_are_in_the_audit_log() -> None:
    account = await _account()
    campaign_id = await _campaign(account)
    async with _client() as client:
        done = await client.post(
            f"/v1/campaigns/{campaign_id}/contacts",
            headers=account.headers,
            json={"contacts": [{"phone": "9876500000"}]},
        )
    assert done.status_code == 200, done.text
    assert "campaign.contacts_added" in await _audits(account.tenant_id, campaign_id)


# --- A contact list from an Excel sheet -------------------------------------------------------


def _xlsx(rows: list[list[Any]], *, dimension: str | None = None) -> bytes:
    """A workbook of `rows`; `dimension` overwrites the size its sheet declares."""
    book = openpyxl.Workbook()
    for row in rows:
        book.active.append(row)
    made = io.BytesIO()
    book.save(made)
    if dimension is None:
        return made.getvalue()
    return _with_sheet(
        made.getvalue(),
        lambda xml: re.sub(
            rb'<dimension ref="[^"]*"', b'<dimension ref="%b"' % dimension.encode(), xml
        ),
    )


def _with_sheet(data: bytes, change: Callable[[bytes], bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as old, zipfile.ZipFile(out, "w") as new:
        for entry in old.infolist():
            part = old.read(entry)
            new.writestr(entry, change(part) if entry.filename.endswith("sheet1.xml") else part)
    return out.getvalue()


async def _sheet(data: bytes) -> Any:
    account = await _account()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        return await http.post(
            "/v1/campaigns/contacts/from-excel",
            files={"file": ("people.xlsx", data)},
            headers=account.headers,
        )


async def test_everybody_on_a_sheet_is_read_whatever_size_it_says_it_is() -> None:
    """Some exporters write the sheet's size as "A1"; reading by it kept the first cell only."""
    rows = [
        ["name", "phone", "city"],
        ["Asha", 9876500001.0, None],
        ["Ravi", "9876500002", "Kurnool"],
    ]
    for data in (_xlsx(rows), _xlsx(rows, dimension="A1")):
        read = await _sheet(data)
        assert read.status_code == 200, read.text
        assert read.json() == {
            "csv": "name,phone,city\r\nAsha,9876500001,\r\nRavi,9876500002,Kurnool\r\n",
            "rows": 3,
        }


async def test_a_sheet_damaged_inside_is_refused_in_words() -> None:
    damaged = _with_sheet(_xlsx([["phone"], ["9876500001"]]), lambda xml: xml[: len(xml) // 2])
    read = await _sheet(damaged)
    assert read.status_code == 422, read.text
    assert read.json()["type"].endswith("contact_sheet_unreadable")


async def test_a_small_file_that_unpacks_to_gigabytes_is_never_unpacked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/sharedStrings.xml", b"0" * (40 * 1024 * 1024))
    opened: list[object] = []

    def unpacks(*_a: Any, **_kw: Any) -> None:
        opened.append(True)
        raise ValueError

    monkeypatch.setattr(contact_sheet.openpyxl, "load_workbook", unpacks)
    with pytest.raises(DocumentBombError):
        contact_sheet.sheet_as_csv(packed.getvalue())
    assert opened == []
    read = await _sheet(packed.getvalue())
    assert read.status_code == 422, read.text
    assert read.json()["type"].endswith("contact_sheet_unreadable")


# --- An agent's new name in its campaigns' scripts --------------------------------------------


async def test_a_rename_keeps_what_the_owner_saved_while_it_ran() -> None:
    account = await _account()
    campaign_id = await _campaign(account)
    old = CallScript(schema_version=2, opening_line="Hello, this is Asha.", goal="Before.")
    async with tenant_session(account.tenant_id) as session:
        await workspace.save_script(session, campaign_id, old, author="owner")

    async def rename() -> None:
        async with tenant_session(account.tenant_id) as session:
            await agent_move.follow_rename(
                session,
                tenant_id=account.tenant_id,
                agent_id=account.agent_id,
                old_name="Asha",
                new_name="Meera",
            )

    async with tenant_session(account.tenant_id) as owner:
        await workspace.save_script(
            owner, campaign_id, old.model_copy(update={"goal": "After."}), author="owner"
        )
        running = asyncio.create_task(rename())
        await asyncio.sleep(0.5)
        assert not running.done()
    await running
    async with tenant_session(account.tenant_id) as session:
        kept = (await workspace.read_workspace(session, campaign_id)).script
    assert kept is not None
    assert (kept.opening_line, kept.goal) == ("Hello, this is Meera.", "After.")


# --- What a delete records --------------------------------------------------------------------


async def test_deleting_a_finished_campaign_is_not_recorded_as_deleting_a_draft(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    account = await _account()
    campaign_id = await _campaign(account, status="cancelled")
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET archived_at = now() WHERE id = :c"), {"c": campaign_id}
        )
    monkeypatch.setattr(get_settings(), "campaign_delete_started", True)
    summaries: list[Any] = []

    async def noted(*_a: Any, **kw: Any) -> None:
        summaries.append(kw["summary"])

    monkeypatch.setattr(routes, "write_audit", noted)
    async with _client() as http:
        gone = await http.delete(f"/v1/campaigns/{campaign_id}", headers=account.headers)
    assert gone.status_code == 200, gone.text
    assert [s["from"] for s in summaries] == ["cancelled"]


# --- WhatsApp alerts in a view-as session -----------------------------------------------------


async def test_a_view_as_session_reads_no_ones_whatsapp_agreement() -> None:
    """`user_id` is the operator's there, so the owner's screen said the account had no mobile
    number."""
    account = await _account()
    viewer = Principal(
        realm="admin",
        user_id=uuid.uuid4(),
        tenant_id=account.tenant_id,
        role="operator",
        impersonating=True,
    )
    async with tenant_session(account.tenant_id) as session:
        answer = await whatsapp_optin_routes.read(session, viewer)
    assert (answer.status, answer.messageable) == ("none", False)


async def test_the_public_api_still_adds_people_to_a_campaign() -> None:
    """It shares the console upload's function, which nothing else calls with a real campaign."""
    tenant_id, agent_id, _headers, key = await _keyed()
    campaign_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status) "
                "VALUES (:id, :t, :a, 'Check-ups', 'service', 'draft')"
            ),
            {"id": campaign_id, "t": tenant_id, "a": agent_id},
        )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        added = await http.post(
            f"/api/v1/campaigns/{campaign_id}/contacts",
            json={"contacts": [{"phone": "9876500099"}]},
            headers=key,
        )
    assert added.status_code == 200, added.text
    assert added.json()["added"] == 1
    async with untenanted_session() as session:
        row = (
            await session.execute(
                text(
                    "SELECT actor_type, object_id FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'campaign.contacts_added'"
                ),
                {"t": tenant_id},
            )
        ).one()
    assert tuple(row) == ("api_key", str(campaign_id)), "who put people on a list is on record"
