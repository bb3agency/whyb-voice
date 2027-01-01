"""The one address a form tool is given (D-1416, `ingest/form_hook_routes`).

FAILS IF: an address that does not exist can be told from one that does; the secret is stored in
the clear, or said anywhere but once; a second sending of an entry changes anything; a flood is
taken, or one person's number reaches the counter; an entry we cannot use is answered as an error;
or what a form calls its fields is not learnt from the first entry.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.ingest import meta
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
)
from tests.lead_dial_routes_test import _client
from tests.linked_forms_test import World, _phone, _world

pytestmark = [pytest.mark.rls]

ENTRY = {"Your name": "Ravi", "May we call you?": "Yes", "Crop": "Paddy"}


async def _address(world: World, name: str = "Website enquiry") -> tuple[UUID, str]:
    async with _client() as http:
        made = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/website",
            headers=world.headers,
            json={"name": name},
        )
    assert made.status_code == 201, made.text
    return UUID(made.json()["id"]), str(made.json()["push_path"])


async def _send(path: str, **kwargs: Any) -> Any:
    async with _client() as http:
        return await http.post(path, **kwargs)


async def test_the_first_entry_teaches_it_and_its_person_is_called_by_the_campaign() -> None:
    world = await _world()
    form, address = await _address(world)
    phone = _phone()
    got = await _send(address, json={"tel-472": phone, **ENTRY})
    assert got.status_code == 200 and got.json() == {"status": "received"}
    person = await world.person(phone)
    assert person.form_id == form and person.status == "pending"
    row = await world.one(
        "SELECT mapping, seen_fields, entries FROM inbound_webhooks WHERE id = :f", f=form
    )
    assert row.mapping == {
        "phone": "tel-472",
        "name": "Your name",
        "consent_field": "May we call you?",
    }
    assert row.seen_fields == ["tel-472", "Your name", "May we call you?", "Crop"]
    details = await world.one(
        "SELECT custom, name FROM campaign_contacts WHERE form_id = :f", f=form
    )
    assert details.custom == {"Crop": "Paddy"} and details.name == "Ravi"
    async with _client() as http:
        page = await http.get(f"/v1/campaigns/{world.campaign}/forms", headers=world.headers)
    shown = next(f for f in page.json()["forms"] if f["id"] == str(form))
    assert shown["entries"] == shown["entries_today"] == shown["waiting"] == 1
    assert shown["fields"] == row.seen_fields and shown["kind"] == "website"


async def test_what_the_owner_chose_stands_and_a_new_question_is_a_detail() -> None:
    world = await _world()
    form, address = await _address(world)
    phone, other = _phone(), _phone()
    await _send(address, json={"Phone": phone, "Office": other, **ENTRY})
    async with _client() as http:
        changed = await http.put(
            f"/v1/lead-sources/{form}/mapping",
            headers=world.headers,
            json={"mapping": {"phone": "Office", "name": "Your name"}},
        )
    assert changed.status_code == 200, changed.text
    third = _phone()
    await _send(address, json={"Phone": phone, "Office": third, "Village": "Kothur", **ENTRY})
    assert await world.person(third) is not None
    assert (await world.person(third)).village == "Kothur"


async def test_every_wrong_address_gives_the_same_answer() -> None:
    world = await _world()
    form, address = await _address(world)
    path = address.split("?")[0]
    signed = await world.new_form(world.campaign, kind="signed")
    off, off_address = await _address(world, "Old")
    await world.run("UPDATE inbound_webhooks SET active = false WHERE id = :f", f=off)
    answers = [
        await _send(wrong, json=ENTRY)
        for wrong in (
            f"/hooks/v1/form/{uuid.uuid4()}?token=x",
            f"{path}?token=wrong",
            path,
            f"/hooks/v1/form/{signed}?token=x",
            off_address,
        )
    ]
    bodies = []
    for answer in answers:
        assert answer.status_code == 404
        body = answer.json()
        for varies in ("instance", "trace_id", "request_id"):
            body.pop(varies, None)
        bodies.append(body)
    assert all(body == bodies[0] for body in bodies), bodies
    assert str(form) not in str(bodies)
    # And the door for senders that sign does not open for a form's address.
    other = await _send(f"/hooks/v1/ingest/{form}", json=ENTRY, headers={"X-Ingest-Secret": "x"})
    assert other.status_code == 404


async def test_the_address_is_kept_sealed_said_once_and_replaced(
    caplog: pytest.LogCaptureFixture,
) -> None:
    world = await _world()
    with caplog.at_level(logging.DEBUG):
        form, address = await _address(world)
        token = address.split("token=")[1]
        await _send(address, json={"phone": _phone(), **ENTRY})
    assert not [r for r in caplog.records if token in r.getMessage() or token in str(r.__dict__)]
    stored = (await world.one("SELECT secret_ref FROM inbound_webhooks WHERE id = :f", f=form))[0]
    assert token not in stored
    async with _client() as http:
        listed = await http.get("/v1/lead-sources", headers=world.headers)
        fresh = await http.post(
            f"/v1/lead-sources/{form}/rotate-secret",
            headers=world.headers,
            json={"grace_minutes": 0},
        )
    assert token not in listed.text
    replaced = fresh.json()["push_path"]
    assert replaced.startswith(f"/hooks/v1/form/{form}?token=") and replaced != address
    assert (await _send(address, json=ENTRY)).status_code == 404
    assert (await _send(replaced, json={"phone": _phone(), **ENTRY})).status_code == 200


async def test_the_same_entry_sent_again_changes_nothing() -> None:
    world = await _world()
    form, address = await _address(world)
    entry = {"phone": _phone(), **ENTRY}
    for _ in range(3):
        assert (await _send(address, json=entry)).status_code == 200
    assert await world.count("campaign_contacts") == 1
    row = await world.one("SELECT entries FROM inbound_webhooks WHERE id = :f", f=form)
    assert row[0] == 1


@pytest.mark.parametrize("kind", ["data", "files"])
async def test_an_ordinary_post_and_a_multipart_one_are_taken(kind: str) -> None:
    world = await _world()
    _form, address = await _address(world)
    phone = _phone()
    entry: dict[str, Any] = {"phone": phone, **ENTRY}
    sent = (
        {"data": entry}
        if kind == "data"
        else {"data": entry, "files": {"photo": ("a.jpg", b"\xff\xd8", "image/jpeg")}}
    )
    assert (await _send(address, **sent)).status_code == 200
    assert await world.person(phone) is not None


async def test_an_entry_without_a_phone_is_answered_200_and_kept_in_the_record() -> None:
    world = await _world()
    form, address = await _address(world)
    for body in ({"json": ENTRY}, {"content": b"not a form", "headers": {"content-type": "x/y"}}):
        assert (await _send(address, **body)).status_code == 200
    async with _client() as http:
        seen = await http.get("/v1/lead-sources/activity", headers=world.headers)
        page = await http.get(f"/v1/campaigns/{world.campaign}/forms", headers=world.headers)
    refused = [i for i in seen.json()["items"] if i["lead_source_id"] == str(form)]
    assert {i["outcome"] for i in refused} == {"rejected"}
    assert {i["error"] for i in refused} == {"ingest_no_phone"}
    shown = next(f for f in page.json()["forms"] if f["id"] == str(form))
    assert shown["fields"] == list(ENTRY), "its fields can be matched all the same"


async def test_a_very_large_entry_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    world = await _world()
    _form, address = await _address(world)
    big = b"x" * (meta.MAX_BODY_BYTES + 1)
    assert (await _send(address, content=big)).status_code == 413


async def test_a_flood_is_told_to_send_again_and_one_number_is_left_unread(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = await _world()
    form, address = await _address(world)
    monkeypatch.setattr(get_settings(), "form_entries_per_phone_per_hour", 2)
    phone = _phone()
    for n in range(4):
        sent = await _send(address, json={"phone": phone, "Village": f"V{n}", **ENTRY})
        assert sent.status_code == 200, "the sender is not told"
    assert (await world.person(phone)).village == "V1"
    held = [str(key) for key in await get_redis().keys(f"*{form}*")]
    assert held and not [key for key in held if phone in key]
    monkeypatch.setattr(get_settings(), "form_entries_per_minute", 5)
    statuses = [(await _send(address, json={"phone": _phone()})).status_code for _ in range(6)]
    assert statuses[-1] == 429


async def test_an_address_needs_leave_to_change_the_account() -> None:
    world = await _world()
    await world.run("UPDATE memberships SET role = 'staff'")
    async with _client() as http:
        made = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/website",
            headers=world.headers,
            json={"name": "x"},
        )
        seen = await http.get(f"/v1/campaigns/{world.campaign}/forms", headers=world.headers)
    assert made.status_code == 403
    assert seen.status_code == 200


async def test_a_form_can_be_made_from_the_sources_page_for_one_campaign() -> None:
    world = await _world()
    async with _client() as http:
        made = await http.post(
            "/v1/lead-sources",
            headers=world.headers,
            json={
                "source": "website_form",
                "name": "Shop enquiries",
                "campaign_id": str(world.campaign),
            },
        )
        listed = await http.get("/v1/lead-sources", headers=world.headers)
    assert made.status_code == 201, made.text
    row = next(i for i in listed.json()["items"] if i["id"] == made.json()["id"])
    assert (row["name"], row["campaign_id"]) == ("Shop enquiries", str(world.campaign))


async def test_no_table_keeps_an_entry_beside_the_person() -> None:
    """Erasure reaches the lead and the campaign's row; an entry must be nowhere else."""
    world = await _world()
    form, address = await _address(world)
    await _send(address, json={"phone": _phone(), **ENTRY, "Village": "Zzyzxpur"})
    for table in ("inbound_webhooks", "form_sheets", "form_sheet_rows"):
        rows = await world.run(f"SELECT to_jsonb(t)::text FROM {table} t")
        assert not [r for r in rows.scalars() if "Zzyzxpur" in r]
    inbox = await world.run(
        "SELECT to_jsonb(e)::text FROM webhook_inbox_events e WHERE provider = :p",
        p=f"ingest:{form}",
    )
    kept = list(inbox.scalars())
    assert kept and not [r for r in kept if "Zzyzxpur" in r]
