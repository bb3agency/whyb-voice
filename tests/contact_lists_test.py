"""A raw list of people on a campaign, from the file to the campaign (D-1313): through its
routes and its job, against a second account too. Every number is made up."""

from __future__ import annotations

import asyncio
import csv
import io
import uuid
import zipfile
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import openpyxl
import pytest
from apps.api.campaigns import controls, list_routes, list_table, lists
from apps.api.db.session import tenant_session
from apps.workers import contact_lists, document_ocr, storage
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.campaign_controls_test import Account, _account, _campaign


@pytest.fixture
def bucket(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    held: dict[str, bytes] = {}

    async def keep(*, key: str, data: bytes, content_type: str) -> str:
        held[key] = data
        return key

    async def read(key: str) -> bytes | None:
        return held.get(key)

    async def drop(keys: Any) -> int:
        for key in keys:
            held.pop(key, None)
        return len(keys)

    monkeypatch.setattr(storage, "store_kb_object", keep)
    monkeypatch.setattr(contact_lists, "read_kb_object", read)
    monkeypatch.setattr(contact_lists, "delete_objects", drop)
    return held


@pytest.fixture
async def api() -> AsyncIterator[AsyncClient]:
    from apps.api.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        yield client


async def _run_reading(account: Account) -> str:
    async with tenant_session(account.tenant_id) as session:
        payload = await session.scalar(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :tid ORDER BY created_at DESC LIMIT 1"
            ),
            {"job": lists.READ_JOB, "tid": str(account.tenant_id)},
        )
    assert payload is not None
    return await contact_lists.read_contact_list({"job_try": 1}, dict(payload))


def _workbook(*sheets: list[list[object]]) -> bytes:
    book = openpyxl.Workbook()
    book.remove(book.active)
    for number, rows in enumerate(sheets):
        sheet = book.create_sheet(f"Sheet {number}")
        for row in rows:
            sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


async def _read_here(_job: str, data: bytes, extension: str, **_: Any) -> Any:
    return contact_lists.read_people(data, extension)


def _cell(words: str) -> str:
    return f"<w:tc><w:p><w:r><w:t>{words}</w:t></w:r></w:p></w:tc>"


def _word(body: str) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body>{body}</w:body></w:document>",
        )
    return out.getvalue()


async def _add_file(
    api: AsyncClient, account: Account, campaign: uuid.UUID, *files: tuple[str, bytes]
) -> Any:
    return await api.post(
        f"/v1/campaigns/{campaign}/lists/files",
        headers=account.headers,
        files=[("files", (name, data, "application/octet-stream")) for name, data in files],
    )


async def _page(
    api: AsyncClient, account: Account, campaign: uuid.UUID, list_id: str, **query: str
) -> dict[str, Any]:
    answer = await api.get(
        f"/v1/campaigns/{campaign}/lists/{list_id}", headers=account.headers, params=query
    )
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


async def test_a_messy_workbook_becomes_a_clean_list_and_then_people(
    api: AsyncClient, bucket: dict[str, bytes]
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope, source, added_at, "
                "created_at) VALUES (:id, :tid, '+919900000005', 'tenant', 'manual', "
                "now(), now())"
            ),
            {"id": uuid.uuid4(), "tid": account.tenant_id},
        )
    book = _workbook(
        [
            ["Expo visitors"],
            ["S.No", "Cust.", "Mobile No", "Area"],
            [1, "RAVI KUMAR", 9900000001, "Kompally"],
            [2, "Padma", "99000 0002", "Uppal"],
            [3, "Suresh", "9900000003 / 9900000004", None],
            [4, "Mohan", "+91 99000 00005", "Miyapur"],
            [5, "Ravi again", "09900000001", None],
            [6, "Nobody", None, None],
        ],
        [["Name", "Mobile No"], ["Kavitha", "040 2345 6782"], ["Anitha", "9900000006"]],
    )
    answer = await _add_file(api, account, campaign, ("Expo visitors.xlsx", book))
    assert answer.status_code == 201, answer.text
    listed = answer.json()
    assert (listed["name"], listed["state"], listed["source"]) == (
        "Expo visitors.xlsx",
        "reading",
        "file",
    )
    assert len(bucket) == 1
    assert (await _run_reading(account)).startswith("read:")
    assert bucket == {}, "the file is somebody's customer list and is not kept"

    page = await _page(api, account, campaign, listed["id"])
    assert (
        page["about"] | {"parts": 2, "rows_read": 8, "ready": 2, "fix": 3, "left_out": 3}
        == (page["about"])
    )
    assert [(c["name"], c["role"]) for c in page["columns"]][:4] == [
        ("S.No", "skip"),
        ("Cust.", "name"),
        ("Mobile No", "phone"),
        ("Area", "detail"),
    ]
    ravi = page["items"][0]
    assert (ravi["phone_e164"], ravi["name"], ravi["details"]) == (
        "+919900000001",
        "Ravi Kumar",
        {"Area": "Kompally"},
    )
    left = await _page(api, account, campaign, listed["id"], place="left_out")
    assert left["reasons"] == {"twice": 1, "do_not_call": 1, "no_number": 1}
    fix = await _page(api, account, campaign, listed["id"], place="fix")
    problems = {p["problem"]: p for p in fix["items"]}
    assert set(problems) == {"short", "two", "landline"}

    base = f"/v1/campaigns/{campaign}/lists/{listed['id']}"
    for problem, change in (
        ("short", {"phone": "9900000002"}),
        ("two", {"both": True}),
        ("landline", {"call_landline": True}),
    ):
        done = await api.patch(
            f"{base}/rows/{problems[problem]['id']}", headers=account.headers, json=change
        )
        assert done.status_code == 200, done.text
    assert (done.json()["ready"], done.json()["fix"]) == (6, 0)

    added = await api.post(f"{base}/add", headers=account.headers)
    assert added.status_code == 200, added.text
    assert (added.json()["added"], added.json()["about"]["added"]) == (6, 6)
    assert (added.json()["about"]["ready"], added.json()["about"]["left_out"]) == (0, 3)

    people = (
        await api.get(
            f"/v1/campaigns/{campaign}/contacts",
            headers=account.headers,
            params={"list_id": listed["id"]},
        )
    ).json()
    assert people["total"] == 6
    ravi = next(p for p in people["items"] if p["phone_e164"] == "+919900000001")
    assert (ravi["details"], ravi["list_name"]) == ({"Area": "Kompally"}, "Expo visitors.xlsx")
    again = await api.post(f"{base}/add", headers=account.headers)
    assert again.status_code == 422 or again.status_code == 409, again.text


async def test_a_list_of_names_and_numbers_needs_nothing_else(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account)
    answer = await api.post(
        f"/v1/campaigns/{campaign}/lists/paste",
        headers=account.headers,
        json={"text": "Ravi 9900000001\nPadma - 99000 00002\n"},
    )
    assert answer.status_code == 201, answer.text
    page = await _page(api, account, campaign, answer.json()["id"])
    assert [c["name"] for c in page["columns"]] == ["Phone", "Name"]
    assert [(p["name"], p["details"]) for p in page["items"]] == [("Ravi", {}), ("Padma", {})]


async def test_choosing_another_column_checks_every_row_again_and_is_remembered(
    api: AsyncClient,
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    sheet = "Name\tHome phone\tOffice phone\nRavi\t9900000001\t9900000002\n"
    first = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste", headers=account.headers, json={"text": sheet}
        )
    ).json()
    page = await _page(api, account, campaign, first["id"])
    assert page["items"][0]["phone_e164"] == "+919900000001"
    changed = await api.patch(
        f"/v1/campaigns/{campaign}/lists/{first['id']}",
        headers=account.headers,
        json={"roles": ["name", "skip", "phone"], "name": "Home list"},
    )
    assert (changed.status_code, changed.json()["name"]) == (200, "Home list"), changed.text
    page = await _page(api, account, campaign, first["id"])
    assert page["items"][0]["phone_e164"] == "+919900000002"
    second = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste", headers=account.headers, json={"text": sheet}
        )
    ).json()
    page = await _page(api, account, campaign, second["id"])
    assert [c["role"] for c in page["columns"]] == ["name", "skip", "phone"]
    refused = await api.patch(
        f"/v1/campaigns/{campaign}/lists/{first['id']}",
        headers=account.headers,
        json={"roles": ["name", "phone", "phone"]},
    )
    assert "one column with the phone numbers" in refused.text


async def test_a_workbook_longer_than_a_list_is_refused_and_never_cut(
    api: AsyncClient, bucket: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(contact_lists, "MOST_ROWS_READ", 5 + list_table.TOP_ROWS)
    monkeypatch.setattr(list_table, "MAX_ROWS", 5)
    monkeypatch.setattr(contact_lists, "read_apart", _read_here)
    account = await _account()
    campaign = await _campaign(account)

    async def read(people: int) -> dict[str, Any]:
        rows = [[f"P{n}", 9900000000 + n] for n in range(people)]
        book = _workbook([["Expo visitors"], ["Name", "Mobile"], *rows])
        added = (await _add_file(api, account, campaign, ("a.xlsx", book))).json()
        await _run_reading(account)
        page = await _page(api, account, campaign, added["id"])
        return dict(page["about"])

    whole = await read(5)
    assert (whole["state"], whole["ready"]) == ("ready", 5)
    longer = await read(6)
    assert longer["state"] == "failed" and "Split it" in longer["detail"]


async def test_a_google_sheet_is_asked_for_past_its_title_and_says_which_tabs_were_not_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert list_table.MOST_ROWS_READ >= list_table.MAX_ROWS + list_table.TOP_ROWS
    asked: list[Any] = []

    async def answers(request: Any) -> Any:
        asked.append(request.url)
        if len(asked) % 2:
            return {"sheets": [{"properties": {"title": f"T{n}"}} for n in range(tabs)]}
        return {"valueRanges": [{"values": [["Name", "Mobile"], ["Ravi", "9900000001"]]}]}

    monkeypatch.setattr(list_routes, "ask_sheets", answers)
    tabs = 20
    table, note = await list_routes._sheet_people("a" * 20, "token")
    assert (len(table.rows), note) == (1, None)
    # A title and the column names stand over the people, and a longer sheet must be seen to be one.
    assert f"{list_table.MOST_ROWS_READ + 1}" in asked[1]
    tabs = 23
    _, note = await list_routes._sheet_people("a" * 20, "token")
    assert note is not None and "20 tabs of 23" in note


async def test_a_hidden_tab_is_left_out_as_a_hidden_sheet_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[str] = []

    async def answers(request: Any) -> Any:
        asked.append(request.url)
        if len(asked) == 1:
            return {
                "sheets": [
                    {"properties": {"title": "Shown"}},
                    {"properties": {"title": "Put away", "hidden": True}},
                ]
            }
        return {"valueRanges": [{"values": [["Name", "Mobile"], ["Ravi", "9900000001"]]}]}

    monkeypatch.setattr(list_routes, "ask_sheets", answers)
    table, _ = await list_routes._sheet_people("a" * 20, "token")
    assert "hidden" in asked[0] and "Shown" in asked[1] and "Put" not in asked[1]

    book = openpyxl.load_workbook(
        io.BytesIO(_workbook(table_rows := [["Name", "Mobile"], ["Ravi", 9900000001]], table_rows))
    )
    book.worksheets[1].sheet_state = "hidden"
    out = io.BytesIO()
    book.save(out)
    read, _, _ = contact_lists.read_people(out.getvalue(), "xlsx")
    assert (read.columns, len(read.rows)) == (table.columns, len(table.rows))


async def test_word_text_and_a_misnamed_workbook_are_read(
    api: AsyncClient, bucket: dict[str, bytes]
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    word = _word(
        "<w:p><w:r><w:t>Our visitors</w:t></w:r></w:p><w:tbl>"
        + "".join(
            f"<w:tr>{''.join(map(_cell, row))}</w:tr>"
            for row in (("Name", "Phone"), ("Ravi", "9900000001"))
        )
        + "</w:tbl><w:p><w:r><w:t>Padma 9900000002</w:t></w:r></w:p>"
    )
    for name, data, ready in (
        ("list.docx", word, 2),
        ("list.txt", b"Ravi 9900000001\nPadma 9900000002\nAnitha 9900000003", 3),
        ("list.csv", _workbook([["Phone"], ["9900000001"]]), 1),
    ):
        listed = (await _add_file(api, account, campaign, (name, data))).json()
        await _run_reading(account)
        page = await _page(api, account, campaign, listed["id"])
        assert page["about"]["ready"] == ready, (name, page)


async def test_photos_of_one_register_are_one_list_and_an_unclear_digit_is_asked_about(
    api: AsyncClient, bucket: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    pages = iter(
        ["Name\tMobile\nRavi\t9900000001\nPadma\t99000 0?002", "Phone\tName\n9900000003\tAnitha"]
    )
    asked: list[str] = []

    async def read(images: Any, *, prompt: str = "") -> Any:
        asked.append(prompt)
        from whyb_shared.document_ingest import ExtractedText

        return ExtractedText(
            text=next(pages),
            kind="image",
            provenance="ocr",
            unit_count=1,
            unit_name="images",
            needs_confirmation=True,
        )

    monkeypatch.setattr(document_ocr, "ocr_images", read)
    answer = await _add_file(
        api, account, campaign, ("one.jpg", b"\xff\xd8one"), ("two.jpg", b"\xff\xd8two")
    )
    assert answer.status_code == 201, answer.text
    assert (answer.json()["name"], answer.json()["source"]) == ("2 photos", "photos")
    await _run_reading(account)
    assert asked == [document_ocr.PEOPLE_LIST_PROMPT] * 2
    page = await _page(api, account, campaign, answer.json()["id"])
    assert (page["about"]["ready"], page["about"]["fix"]) == (2, 1)
    assert (page["about"]["pages"], page["about"]["pages_read"]) == (2, 2)
    assert bucket == {}


async def test_a_reader_that_is_off_says_so_and_a_file_of_words_says_so(
    api: AsyncClient, bucket: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await _account()
    campaign = await _campaign(account)

    async def off(images: Any, *, prompt: str = "") -> Any:
        raise document_ocr.OcrUnavailableError(reason="google_credential_missing")

    monkeypatch.setattr(document_ocr, "ocr_images", off)
    await _add_file(api, account, campaign, ("page.png", b"\x89PNG"))
    assert await _run_reading(account) == "failed:reader"
    await _add_file(api, account, campaign, ("notes.txt", b"Our prices are good."))
    await _run_reading(account)
    held = (await api.get(f"/v1/campaigns/{campaign}/lists", headers=account.headers)).json()
    assert [(one["state"], one["detail"]) for one in held["lists"]] == [
        ("failed", lists.NOBODY_DETAIL),
        ("failed", contact_lists.NOT_NOW),
    ]
    assert bucket == {}


@pytest.mark.parametrize(
    ("files", "said"),
    [
        ([("old.xls", b"x")], "Save it as .xlsx"),
        ([("song.mp3", b"x")], "can't read a list"),
        ([("empty.csv", b"")], "empty"),
        ([("a.csv", b"x"), ("b.csv", b"x")], "Only photos"),
    ],
)
async def test_a_file_we_cannot_take_is_refused_in_words(
    api: AsyncClient, bucket: dict[str, bytes], files: list[tuple[str, bytes]], said: str
) -> None:
    account = await _account()
    campaign = await _campaign(account)
    answer = await _add_file(api, account, campaign, *files)
    assert answer.status_code == 422, answer.text
    assert said in answer.text
    assert bucket == {}


async def test_leads_become_a_list_checked_like_any_other(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account)
    async with tenant_session(account.tenant_id) as session:
        for number, status in (("+919900000001", "hot"), ("+919900000002", "lost")):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                    "data, created_at, updated_at) VALUES (:id, :tid, :aid, :phone, 'Ravi', "
                    "'manual', :status, '{}', now(), now())"
                ),
                {
                    "id": uuid.uuid4(),
                    "tid": account.tenant_id,
                    "aid": account.agent_id,
                    "phone": number,
                    "status": status,
                },
            )
    answer = await api.post(
        f"/v1/campaigns/{campaign}/lists/leads",
        headers=account.headers,
        json={"status": "hot", "name": "Hot leads"},
    )
    assert answer.status_code == 201, answer.text
    page = await _page(api, account, campaign, answer.json()["id"])
    assert [p["phone_e164"] for p in page["items"]] == ["+919900000001"]


async def test_another_account_sees_and_changes_nothing(api: AsyncClient) -> None:
    ours, theirs = await _account(), await _account()
    campaign = await _campaign(ours)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=ours.headers,
            json={"text": "Ravi 9900000001"},
        )
    ).json()
    base = f"/v1/campaigns/{campaign}/lists"
    row = (await _page(api, ours, campaign, listed["id"]))["items"][0]["id"]
    for method, path, body in (
        ("GET", base, None),
        ("GET", f"{base}/{listed['id']}", None),
        ("PATCH", f"{base}/{listed['id']}", {"name": "x"}),
        ("PATCH", f"{base}/{listed['id']}/rows/{row}", {"leave_out": True}),
        ("POST", f"{base}/{listed['id']}/add", None),
        ("POST", f"{base}/paste", {"text": "Ravi 9900000001"}),
        ("DELETE", f"{base}/{listed['id']}", None),
    ):
        answer = await api.request(method, path, headers=theirs.headers, json=body)
        assert answer.status_code == 404, (method, path, answer.text)
    async with tenant_session(theirs.tenant_id) as session:
        for table in ("contact_lists", "contact_list_rows"):
            assert await session.scalar(text(f"SELECT count(*) FROM {table}")) == 0


async def test_leaving_the_first_of_two_out_brings_the_second_in(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "Ravi 9900000001\nRavi Kumar 9900000001"},
        )
    ).json()
    assert (listed["ready"], listed["left_out"]) == (1, 1)
    first = (await _page(api, account, campaign, listed["id"]))["items"][0]
    changed = await api.patch(
        f"/v1/campaigns/{campaign}/lists/{listed['id']}/rows/{first['id']}",
        headers=account.headers,
        json={"leave_out": True},
    )
    assert (changed.json()["ready"], changed.json()["left_out"]) == (1, 1)
    page = await _page(api, account, campaign, listed["id"])
    assert page["items"][0]["name"] == "Ravi Kumar"
    left = await _page(api, account, campaign, listed["id"], place="left_out", reason="you")
    assert left["total"] == 1


async def test_people_are_corrected_moved_removed_and_taken_away_as_a_file(
    api: AsyncClient,
) -> None:
    account = await _account()
    campaign, other = await _campaign(account), await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={
                "text": "Name,Phone,Area\nRavi,9900000001,Uppal\nPadma,9900000002,\n"
                "Anitha,9900000003,=HYPERLINK(1)\nMohan,9900000004,Kompally"
            },
        )
    ).json()
    await api.post(f"/v1/campaigns/{campaign}/lists/{listed['id']}/add", headers=account.headers)
    contacts = f"/v1/campaigns/{campaign}/contacts"
    people = (await api.get(contacts, headers=account.headers)).json()["items"]
    held = {p["name"]: p["id"] for p in people}

    fixed = await api.patch(
        f"{contacts}/{held['Ravi']}",
        headers=account.headers,
        json={"phone": "9900000009", "name": "Ravi Kumar", "details": {"Area": ""}},
    )
    assert fixed.status_code == 204, fixed.text
    twice = await api.patch(
        f"{contacts}/{held['Ravi']}", headers=account.headers, json={"phone": "9900000002"}
    )
    assert "already on this campaign" in twice.text
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaign_contacts SET attempts = 1, status = 'connected' "
                "WHERE campaign_id = :c AND phone_e164 = '+919900000004'"
            ),
            {"c": campaign},
        )
    called = await api.patch(
        f"{contacts}/{held['Mohan']}", headers=account.headers, json={"phone": "9900000008"}
    )
    assert "already called" in called.text

    slug_headers = await _confirmed(account)
    file = await api.post(f"{contacts}/people.csv", headers=slug_headers, json={})
    assert file.status_code == 200, file.text
    rows = list(csv.reader(io.StringIO(file.text)))
    assert rows[0] == ["Phone", "Name", "Area"]
    assert len(rows) == 5
    assert not any(cell.startswith("=") for row in rows for cell in row)
    bare = await api.post(f"{contacts}/people.csv", headers=account.headers, json={})
    assert bare.status_code in (401, 403, 409, 422, 428), bare.text

    moved = await api.post(
        f"{contacts}/move",
        headers=account.headers,
        json={"contact_ids": [held["Padma"], held["Mohan"]], "to_campaign_id": str(other)},
    )
    assert moved.json() == {"moved": 1, "stayed": 1}, moved.text
    there = (await api.get(f"/v1/campaigns/{other}/contacts", headers=account.headers)).json()
    assert [p["name"] for p in there["items"]] == ["Padma"]
    removed = await api.post(
        f"{contacts}/remove", headers=account.headers, json={"contact_ids": [held["Anitha"]]}
    )
    assert removed.json() == {"removed": 1, "stayed": 0}
    gone = await api.delete(
        f"/v1/campaigns/{campaign}/lists/{listed['id']}",
        headers=account.headers,
        params={"people": "true"},
    )
    assert gone.json() == {"people": 1}, "Mohan was called, so he stays"
    left = (await api.get(contacts, headers=account.headers)).json()
    assert [(p["name"], p["list_id"]) for p in left["items"]] == [("Mohan", None)]


async def test_somebody_left_out_is_not_called_by_the_campaign_they_are_moved_to(
    api: AsyncClient,
) -> None:
    account = await _account()
    campaign, other = await _campaign(account), await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "Ravi 9900000001\nPadma 9900000002\nAnitha 9900000003"},
        )
    ).json()
    await api.post(f"/v1/campaigns/{campaign}/lists/{listed['id']}/add", headers=account.headers)
    contacts = f"/v1/campaigns/{campaign}/contacts"
    people = (await api.get(contacts, headers=account.headers)).json()["items"]
    held = {p["name"]: p["id"] for p in people}
    await api.post(
        f"{contacts}/include",
        headers=account.headers,
        json={"all": False, "contact_ids": [held["Padma"]], "included": False},
    )
    # Anitha by her number, and somebody who was never on the list at all.
    async with tenant_session(account.tenant_id) as session:
        await controls.leave_out(
            session,
            tenant_id=account.tenant_id,
            campaign_id=campaign,
            phones=["9900000003", "9900000004"],
        )
    everybody = (await api.get(contacts, headers=account.headers)).json()["items"]
    moved = await api.post(
        f"{contacts}/move",
        headers=account.headers,
        json={"contact_ids": [p["id"] for p in everybody], "to_campaign_id": str(other)},
    )
    assert moved.json() == {"moved": 4, "stayed": 0}, moved.text
    async with tenant_session(account.tenant_id) as session:
        there = (
            await session.execute(
                text(
                    "SELECT phone_e164, name, included, left_out FROM campaign_contacts "
                    "WHERE campaign_id = :c ORDER BY phone_e164"
                ),
                {"c": other},
            )
        ).all()
    assert [tuple(row) for row in there] == [
        ("+919900000001", "Ravi", True, None),
        ("+919900000002", "Padma", False, None),
        ("+919900000003", "Anitha", False, "listed"),
        ("+919900000004", None, False, "added"),
    ]


async def test_removing_a_list_keeps_whom_its_owner_left_out(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account)
    lists_at = f"/v1/campaigns/{campaign}/lists"

    async def add() -> str:
        listed = await api.post(
            f"{lists_at}/paste",
            headers=account.headers,
            json={"text": "Ravi 9900000001\nPadma 9900000002"},
        )
        await api.post(f"{lists_at}/{listed.json()['id']}/add", headers=account.headers)
        return str(listed.json()["id"])

    first = await add()
    async with tenant_session(account.tenant_id) as session:
        await controls.leave_out(
            session, tenant_id=account.tenant_id, campaign_id=campaign, phones=["9900000001"]
        )
    gone = await api.delete(
        f"{lists_at}/{first}", headers=account.headers, params={"people": "true"}
    )
    assert gone.json() == {"people": 1}
    # The same file again: "never dialled by it, whatever is uploaded later".
    await add()
    async with tenant_session(account.tenant_id) as session:
        to_call = (
            await session.execute(
                text(
                    "SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c AND included"
                ),
                {"c": campaign},
            )
        ).scalars()
    assert list(to_call) == ["+919900000002"]


async def _confirmed(account: Account) -> dict[str, str]:
    async with tenant_session(account.tenant_id) as session:
        slug = await session.scalar(text("SELECT slug FROM organizations"))
    return {
        **account.headers,
        "X-Org-Slug": str(slug),
        "X-Confirm-Action": f"export_leads:{slug}",
    }


async def test_the_clean_list_is_a_file_too(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "ph: 099000 00001 RAVI KUMAR\nbad 12345678"},
        )
    ).json()
    file = await api.post(
        f"/v1/campaigns/{campaign}/lists/{listed['id']}/clean.csv",
        headers=await _confirmed(account),
    )
    assert file.status_code == 200, file.text
    rows = list(csv.reader(io.StringIO(file.text)))
    assert [cell.strip() for cell in rows[1]] == ["+919900000001", "Ravi Kumar"]
    assert len(rows) == 2


async def test_erasing_a_person_reaches_a_row_nobody_has_put_right(api: AsyncClient) -> None:
    from apps.workers.retention import _erase_contact_list_rows

    account = await _account()
    campaign = await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "Suresh 99000 00001 / 9900000002\nPadma 9900000003"},
        )
    ).json()
    async with tenant_session(account.tenant_id) as session:
        assert await _erase_contact_list_rows(session, phone="+919900000001") == 1
        assert await _erase_contact_list_rows(session, phone="+919900000001") == 0
    page = await _page(api, account, campaign, listed["id"])
    assert [p["name"] for p in page["items"]] == ["Padma"]


async def test_a_persons_copy_of_their_data_names_the_row_an_erasure_would_take(
    api: AsyncClient,
) -> None:
    """Their number may stand only in the words of the row, beside the one that was read."""
    from apps.api.compliance.export import build_subject_export

    account = await _account()
    campaign = await _campaign(account)
    await api.post(
        f"/v1/campaigns/{campaign}/lists/paste",
        headers=account.headers,
        json={"text": "Name\tPhone\tWho sent them\nPadma\t9900000003\tSuresh 99000 00001"},
    )
    # The row is Padma's: whoever is only mentioned in it is not told her name.
    for phone, names in (
        ("+919900000001", [None]),
        ("+919900000003", ["Padma"]),
        ("+919900000009", []),
    ):
        async with tenant_session(account.tenant_id) as session:
            document = await build_subject_export(
                session, tenant_id=account.tenant_id, phone_e164=phone
            )
        assert [row["name"] for row in document["campaign_contacts"]] == names, phone


async def test_a_promotional_campaign_that_has_started_takes_no_list(api: AsyncClient) -> None:
    account = await _account()
    campaign = await _campaign(account, status="running")
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET classification = 'promotional' WHERE id = :c"),
            {"c": campaign},
        )
    answer = await api.post(
        f"/v1/campaigns/{campaign}/lists/paste",
        headers=account.headers,
        json={"text": "Ravi 9900000001"},
    )
    assert "only before it starts" in answer.text


async def test_a_long_list_is_read_and_checked_quickly(api: AsyncClient) -> None:
    """Twenty thousand rows, the most a list may have, inside one job and one request."""
    account = await _account()
    campaign = await _campaign(account)
    sheet = "\n".join(["Name\tPhone\tArea", *(f"P{n}\t98{n:08d}\tUppal" for n in range(20_000))])
    from apps.api.campaigns.list_table import from_text

    async with tenant_session(account.tenant_id) as session:
        list_id = await lists.begin(
            session, tenant_id=account.tenant_id, campaign_id=campaign, name="Long", source="file"
        )
        await lists.store_table(
            session, tenant_id=account.tenant_id, list_id=list_id, table=from_text(sheet)
        )
    page = await _page(api, account, campaign, str(list_id), offset="19990", limit="10")
    assert (page["total"], len(page["items"])) == (20_000, 10)
    added = await api.post(f"/v1/campaigns/{campaign}/lists/{list_id}/add", headers=account.headers)
    assert added.json()["added"] == 20_000, added.text


async def test_a_row_nobody_added_goes_with_its_age(api: AsyncClient) -> None:
    from apps.workers import retention

    account = await _account()
    campaign = await _campaign(account)
    for name in ("Ravi 9900000001", "Padma 9900000002"):
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste", headers=account.headers, json={"text": name}
        )
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE contact_list_rows SET created_at = now() - interval '2 years' "
                "WHERE name = 'Ravi'"
            )
        )
        gone, deferred = await retention._sweep_in_batches(
            session,
            retention._CONTACT_LIST_ROW_EXPIRE_SQL,
            {"cutoff": datetime.now(UTC) - timedelta(days=365)},
        )
        assert (gone, deferred) == (1, False)
        assert (await session.scalars(text("SELECT name FROM contact_list_rows"))).all() == [
            "Padma"
        ]


async def test_somebody_erased_while_their_list_is_added_is_not_called(api: AsyncClient) -> None:
    """FAILS IF: an erasure that began before the list was added misses the person's new row on
    the campaign, which would be rung after the certificate."""
    from apps.api.compliance.deletion import request_erasure
    from apps.workers.retention import execute_deletion_request

    account = await _account()
    campaign = await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "Suresh 9900000001\nPadma 9900000003"},
        )
    ).json()
    async with tenant_session(account.tenant_id) as session:
        record = await request_erasure(
            session, tenant_id=account.tenant_id, phone_e164="+919900000001"
        )
    async with tenant_session(account.tenant_id) as session:
        added = await lists.add_people(
            session,
            tenant_id=account.tenant_id,
            campaign_id=campaign,
            list_id=uuid.UUID(listed["id"]),
        )
        assert added["added"] == 2
        erasure = asyncio.create_task(
            execute_deletion_request(
                {}, {"tenant_id": str(account.tenant_id), "request_id": str(record.id)}
            )
        )
        await asyncio.wait({erasure}, timeout=2)
        assert not erasure.done(), "it waits for the list being added"
    await erasure
    async with tenant_session(account.tenant_id) as session:
        phones = (
            await session.scalars(
                text("SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c"),
                {"c": campaign},
            )
        ).all()
    assert "+919900000001" not in phones
    assert "+919900000003" in phones


async def test_a_list_added_while_somebody_on_it_is_erased_leaves_them_out(
    api: AsyncClient,
) -> None:
    from apps.workers.retention import _erase_contact_list_rows

    account = await _account()
    campaign = await _campaign(account)
    listed = (
        await api.post(
            f"/v1/campaigns/{campaign}/lists/paste",
            headers=account.headers,
            json={"text": "Suresh 9900000001\nPadma 9900000003"},
        )
    ).json()
    async with tenant_session(account.tenant_id) as session:
        assert await _erase_contact_list_rows(session, phone="+919900000001") == 1
        adding = asyncio.create_task(
            api.post(f"/v1/campaigns/{campaign}/lists/{listed['id']}/add", headers=account.headers)
        )
        await asyncio.wait({adding}, timeout=2)
    assert (await adding).json()["added"] == 1


async def test_somebody_erased_while_their_file_waits_to_be_read_is_not_on_the_list(
    api: AsyncClient, bucket: dict[str, bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a file given before an erasure and read after it brings the person back. A person
    erased before the file was given is the client's to add again."""
    from apps.api.compliance.deletion import request_erasure
    from apps.workers.retention import execute_deletion_request

    monkeypatch.setattr(contact_lists, "read_apart", _read_here)
    account = await _account()
    campaign = await _campaign(account)

    async def erase(phone: str) -> None:
        async with tenant_session(account.tenant_id) as session:
            record = await request_erasure(session, tenant_id=account.tenant_id, phone_e164=phone)
        await execute_deletion_request(
            {}, {"tenant_id": str(account.tenant_id), "request_id": str(record.id)}
        )

    await erase("+919900000004")
    data = _workbook(
        [
            ["Name", "Phone"],
            ["Suresh", "9900000001"],
            ["Lakshmi", "9900000002 / 99000 00005"],
            ["Padma", "9900000003"],
            ["Ravi", "9900000004"],
        ]
    )
    listed = (await _add_file(api, account, campaign, ("people.xlsx", data))).json()
    await erase("+919900000001")
    await erase("+919900000005")
    assert (await _run_reading(account)).startswith("read:")
    page = await _page(api, account, campaign, listed["id"])
    assert [person["name"] for person in page["items"]] == ["Padma", "Ravi"]
