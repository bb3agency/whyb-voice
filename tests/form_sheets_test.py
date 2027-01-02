"""A Google Form read from the sheet it saves to (D-1416, `ingest/form_sheets`, `linked_forms`).

FAILS IF: an answer from before the form was linked is called; an answer is taken twice because the
sheet was sorted, edited, shown in another format or had rows deleted, or is missed for it; answers
given while Google could not be read are lost; two workers read one sheet at once; one answer that
cannot be taken keeps the rest waiting; or the owner is not told why a sheet can no longer be read.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest
from apps.api.actions.schema import PreparedRequest
from apps.api.campaigns import form_routes, forms
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.ingest import form_sheets
from apps.workers import linked_forms
from sqlalchemy import text
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
)
from tests.lead_dial_routes_test import _client
from tests.linked_forms_test import World, _campaign, _phone, _world

pytestmark = [pytest.mark.rls]

IST = ZoneInfo("Asia/Kolkata")
HEADER = ["Timestamp", "Your name", "Mobile number", "Can we call you?", "Visit on"]
SHEET = "1AbcdefGhijklmnopQrstuvwxyz0123456789"


def _kept(at: datetime) -> float:
    """A moment as Google keeps it: days since 30 Dec 1899 on the sheet's own clock."""
    return (at.astimezone(IST).replace(tzinfo=None) - datetime(1899, 12, 30)) / timedelta(days=1)


class Google:
    """One spreadsheet, answering the requests the reader makes of Google Sheets."""

    def __init__(self) -> None:
        self.tabs: dict[str, list[list[Any]]] = {"Form responses 1": [list(HEADER)], "Notes": []}
        self.failure: Exception | None = None
        self.asked: list[str] = []
        self.zone: str | None = "Asia/Kolkata"

    @property
    def rows(self) -> list[list[Any]]:
        return self.tabs["Form responses 1"]

    def answer(self, phone: str, *, at: datetime | None = None, yes: str = "Yes") -> list[Any]:
        row = [_kept(at or datetime.now(UTC)), "Ravi", int(phone), yes, 46388]
        self.rows.append(row)
        return row

    def _grid(self, a1: str, *, shown: bool) -> list[list[Any]]:
        name, _, cells = a1.rpartition("!")
        tab = self.tabs.get(name.strip("'"))
        if tab is None:
            raise form_sheets.SheetRefusedError("tab_missing")
        first, last = (int("".join(c for c in end if c.isdigit())) for end in cells.split(":"))
        part = tab[first - 1 : last]
        if not shown:
            return part
        return [[self._said(cell) for cell in row] for row in part]

    @staticmethod
    def _said(cell: Any) -> str:
        if cell == 46388:
            return "1/1/2027"
        return "1/1/2027 10:00:00" if type(cell) is float else str(cell)

    async def ask(self, request: PreparedRequest, client: httpx.AsyncClient) -> Any:
        if self.failure is not None:
            raise self.failure
        parts = urlsplit(request.url)
        self.asked.append(parts.path)
        query = parse_qs(parts.query)
        if parts.path.endswith("values:batchGet"):
            return {
                "valueRanges": [{"values": self._grid(a1, shown=True)} for a1 in query["ranges"]]
            }
        if "/values/" in parts.path:
            return {"values": self._grid(unquote(parts.path.split("/values/")[1]), shown=False)}
        return {
            "properties": {"timeZone": self.zone} if self.zone else {},
            "sheets": [{"properties": {"title": name}} for name in self.tabs],
        }


@pytest.fixture
def google(monkeypatch: pytest.MonkeyPatch) -> Google:
    fake = Google()

    async def token(*_args: object, **_kwargs: object) -> str:
        return "token"

    monkeypatch.setattr(form_sheets, "ask", fake.ask)
    monkeypatch.setattr(form_sheets, "token_of", token)
    monkeypatch.setattr(form_routes, "sheets_token", token)
    return fake


async def _credential(world: World) -> UUID:
    credential = uuid.uuid4()
    await world.run(
        "INSERT INTO integration_credentials (id, tenant_id, kind, label, ciphertext, "
        "nonce, dek_wrapped, dek_nonce, kek_version) VALUES "
        "(:i, :t, 'google_sheets', 'Google', '\\x00', '\\x00', '\\x00', '\\x00', 1)",
        i=credential,
        t=world.tenant,
    )
    return credential


def _asked(credential: UUID, **more: Any) -> dict[str, Any]:
    return {"credential_id": str(credential), "spreadsheet_id": SHEET, **more}


LINK = {
    "worksheet": "Form responses 1",
    "name": "Farm visit sign-up",
    "phone": "Mobile number",
    "person": "Your name",
    "consent": "Can we call you?",
}


async def _linked(world: World) -> UUID:
    credential = await _credential(world)
    async with _client() as http:
        made = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/google-sheet/link",
            headers=world.headers,
            json=_asked(credential, **LINK),
        )
    assert made.status_code == 201, made.text
    return UUID(made.json()["id"])


async def _look(world: World, form: UUID) -> str:
    await world.run("UPDATE form_sheets SET next_read_at = now() WHERE webhook_id = :f", f=form)
    return await linked_forms.read_form_sheet(
        {}, {"tenant_id": str(world.tenant), "webhook_id": str(form)}
    )


async def _people(world: World) -> int:
    return await world.count("campaign_contacts")


async def test_choosing_a_sheet_shows_its_columns_and_what_each_seems_to_be(
    google: Google,
) -> None:
    world = await _world()
    google.answer(_phone())
    credential = await _credential(world)
    async with _client() as http:
        read = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/google-sheet/read",
            headers=world.headers,
            json=_asked(credential),
        )
        google.tabs = {"Plans": [["Item", "Price"], ["Seed", 20]]}
        other = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/google-sheet/read",
            headers=world.headers,
            json=_asked(credential),
        )
    assert read.json() == {
        "tabs": [
            {
                "name": "Form responses 1",
                "columns": HEADER[1:],
                "suggestion": {
                    "phone": "Mobile number",
                    "name": "Your name",
                    "consent_field": "Can we call you?",
                },
            }
        ]
    }
    assert other.status_code == 422 and "Link to Sheets" in other.json()["detail"]


async def test_only_answers_after_linking_are_taken_each_once(google: Google) -> None:
    world = await _world()
    before = _phone()
    google.answer(before)
    form = await _linked(world)
    assert await _look(world, form) == "taken=0 more=False"
    phone = _phone()
    asked_at = datetime.now(UTC) - timedelta(minutes=3)
    google.answer(phone, at=asked_at)
    assert await _look(world, form) == "taken=1 more=False"
    assert await world.person(before) is None
    person = await world.person(phone)
    assert person.form_id == form and person.status == "pending"
    assert abs(person.form_asked_at - asked_at) < timedelta(seconds=1)
    kept = await world.one("SELECT custom, name FROM campaign_contacts WHERE form_id = :f", f=form)
    assert kept.custom == {"Visit on": "1/1/2027"}, "a date as its owner sees it"
    assert kept.name == "Ravi"
    assert await _look(world, form) == "taken=0 more=False"


async def test_sorting_editing_and_deleting_bring_nobody_back_and_lose_nobody(
    google: Google,
) -> None:
    world = await _world()
    form = await _linked(world)
    now = datetime.now(UTC)
    phones = [_phone() for _ in range(4)]
    for n, phone in enumerate(phones):
        google.answer(phone, at=now - timedelta(minutes=10 - n))
    assert await _look(world, form) == "taken=4 more=False"
    google.rows[1:] = list(reversed(google.rows[1:]))
    google.rows[1][1] = "Ravi Kumar"
    google.rows[2][2] = int(_phone())
    del google.rows[4]
    for row in google.rows:
        row.append("Called by Sita")
    late = _phone()
    google.rows.insert(1, [_kept(now), "New", int(late), "Yes", 46388, ""])
    assert await _look(world, form) == "taken=1 more=False"
    assert await _people(world) == 5
    assert await world.person(late) is not None


async def test_two_answers_of_one_instant_are_two(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    at = datetime.now(UTC)
    google.answer(_phone(), at=at)
    google.answer(_phone(), at=at)
    assert await _look(world, form) == "taken=2 more=False"
    assert await _look(world, form) == "taken=0 more=False"


async def test_a_long_run_of_answers_is_taken_a_part_at_a_time(
    google: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "form_sheet_rows_at_once", 3)
    world = await _world()
    form = await _linked(world)
    for n in range(7):
        google.answer(_phone(), at=datetime.now(UTC) - timedelta(minutes=10 - n))
    assert [await _look(world, form) for _ in range(3)] == [
        "taken=3 more=True",
        "taken=3 more=True",
        "taken=1 more=False",
    ]
    due = await world.one(
        "SELECT next_read_at > now() FROM form_sheets WHERE webhook_id=:f", f=form
    )
    assert due[0] is True


async def test_two_workers_read_it_once(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    google.answer(_phone())
    await world.run("UPDATE form_sheets SET next_read_at = now() WHERE webhook_id = :f", f=form)
    payload = {"tenant_id": str(world.tenant), "webhook_id": str(form)}
    done = await asyncio.gather(*(linked_forms.read_form_sheet({}, payload) for _ in range(3)))
    assert sorted(done) == ["not_its_turn", "not_its_turn", "taken=1 more=False"]
    assert await _people(world) == 1


async def test_a_no_in_the_sheet_is_kept_and_never_called(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    phone = _phone()
    google.answer(phone, yes="No")
    await _look(world, form)
    assert await world.person(phone) is None
    assert await world.count("leads", "phone_e164 = :p", p=f"+91{phone}") == 1


async def test_a_row_without_a_number_keeps_nobody_waiting_and_is_in_the_record(
    google: Google,
) -> None:
    world = await _world()
    form = await _linked(world)
    google.rows.append([_kept(datetime.now(UTC) - timedelta(minutes=5)), "Nobody", "", "Yes", ""])
    phone = _phone()
    google.answer(phone)
    assert await _look(world, form) == "taken=1 more=False"
    assert await world.person(phone) is not None
    failed = await world.one(
        "SELECT count(*), max(last_error) FROM webhook_inbox_events WHERE provider = :p "
        "AND status = 'failed'",
        p=f"ingest:{form}",
    )
    assert tuple(failed) == (1, "ingest_no_phone")
    assert await _look(world, form) == "taken=0 more=False"


async def test_an_answer_that_breaks_is_tried_again_and_the_rest_are_taken(
    google: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = await _world()
    form = await _linked(world)
    broken, fine = _phone(), _phone()
    google.answer(broken, at=datetime.now(UTC) - timedelta(minutes=2))
    google.answer(fine)
    take = linked_forms.form_intake.take

    async def once(config: Any, fields: dict[str, str], **kwargs: Any) -> Any:
        if fields["Mobile number"] == broken:
            raise RuntimeError("ours")
        return await take(config, fields, **kwargs)

    monkeypatch.setattr(linked_forms.form_intake, "take", once)
    assert await _look(world, form) == "taken=1 more=False"
    assert await world.person(fine) is not None
    monkeypatch.setattr(linked_forms.form_intake, "take", take)
    assert await _look(world, form) == "taken=1 more=False"
    assert await world.person(broken) is not None


async def _shown(world: World, form: UUID) -> Any:
    async with _client() as http:
        page = await http.get(f"/v1/campaigns/{world.campaign}/forms", headers=world.headers)
    return next(f for f in page.json()["forms"] if f["id"] == str(form))


@pytest.mark.parametrize("problem", sorted(set(form_sheets.PROBLEMS) - {"away"}))
async def test_a_sheet_that_cannot_be_read_says_why_and_heals_by_itself(
    google: Google, problem: str
) -> None:
    world = await _world()
    form = await _linked(world)
    google.failure = form_sheets.SheetRefusedError(problem)
    assert await _look(world, form) == problem
    shown = await _shown(world, form)
    assert shown["problem"] == form_sheets.PROBLEMS[problem]
    phone = _phone()
    google.answer(phone)
    google.failure = None
    assert await _look(world, form) == "taken=1 more=False", "what came meanwhile is not lost"
    assert (await _shown(world, form))["problem"] is None
    assert await world.person(phone) is not None


async def test_google_not_answering_is_said_only_when_it_goes_on_and_looks_grow_apart(
    google: Google,
) -> None:
    world = await _world()
    form = await _linked(world)
    google.failure = form_sheets.SheetAwayError()
    waits = []
    for _ in range(8):
        assert await _look(world, form) == "google_away"
        row = await world.one(
            "SELECT next_read_at - updated_at, problem FROM form_sheets WHERE webhook_id = :f",
            f=form,
        )
        waits.append((round(row[0].total_seconds() / 60), row[1]))
    assert [w for w, _ in waits] == [2, 4, 8, 16, 32, 60, 60, 60]
    assert [p for _, p in waits] == [None] * 4 + ["away"] * 4


async def test_a_column_taken_away_is_a_problem_and_not_everybody_again(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    google.answer(_phone())
    await _look(world, form)
    for row in google.rows:
        row.insert(0, "Sl no" if row[0] == "Timestamp" else 1)
    assert await _look(world, form) == "columns_changed"
    assert await _people(world) == 1


async def test_linked_again_it_is_the_same_form_and_takes_what_it_missed(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    taken, missed = _phone(), _phone()
    google.answer(taken)
    await _look(world, form)
    google.tabs["Answers"] = google.tabs.pop("Form responses 1")
    assert await _look(world, form) == "tab_missing"
    row = [_kept(datetime.now(UTC)), "Late", int(missed), "Yes", 46388]
    google.tabs["Answers"].append(row)
    credential = await _credential(world)
    async with _client() as http:
        again = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/google-sheet/link",
            headers=world.headers,
            json=_asked(credential, **{**LINK, "worksheet": "Answers"}),
        )
    assert again.json() == {"id": str(form)}
    assert await _look(world, form) == "taken=1 more=False"
    assert await world.person(missed) is not None


async def test_one_form_is_not_linked_to_two_campaigns(google: Google) -> None:
    world = await _world()
    await _linked(world)
    other = await _campaign(world)
    credential = await _credential(world)
    async with _client() as http:
        refused = await http.post(
            f"/v1/campaigns/{other}/forms/google-sheet/link",
            headers=world.headers,
            json=_asked(credential, **LINK),
        )
    assert refused.status_code == 422 and "Farm visits" in refused.json()["detail"]


async def test_a_column_that_is_not_there_is_refused(google: Google) -> None:
    world = await _world()
    credential = await _credential(world)
    async with _client() as http:
        refused = await http.post(
            f"/v1/campaigns/{world.campaign}/forms/google-sheet/link",
            headers=world.headers,
            json=_asked(credential, **{**LINK, "phone": "Telephone"}),
        )
    assert refused.status_code == 422 and "phone number" in refused.json()["detail"]


async def test_a_linked_sheet_keeps_a_phone_column(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    async with _client() as http:
        refused = await http.put(
            f"/v1/lead-sources/{form}/mapping", headers=world.headers, json={"mapping": {}}
        )
    assert refused.status_code == 422 and "phone number" in refused.json()["detail"]
    assert (await _look(world, form)).startswith("taken=")


async def test_answers_older_than_the_days_allowed_are_shown_and_not_called(
    google: Google,
) -> None:
    world = await _world()
    form = await _linked(world)
    phone = _phone()
    google.answer(phone, at=datetime.now(UTC) - timedelta(days=9))
    await _look(world, form)
    assert await world.person(phone) is None
    assert {"kind": "blocked", "rule": forms.TOO_LATE_RULE} in await world.notes(phone)


async def test_without_the_files_zone_an_answer_is_as_old_as_the_look_before_it(
    google: Google,
) -> None:
    world = await _world()
    google.zone = None
    form = await _linked(world)
    looked = (await world.one("SELECT last_read_at FROM form_sheets WHERE webhook_id=:f", f=form))[
        0
    ]
    phone = _phone()
    google.answer(phone)
    await _look(world, form)
    assert (await world.person(phone)).form_asked_at == looked


async def test_the_tick_finds_the_sheets_due_and_leaves_the_rest(google: Google) -> None:
    world = await _world()
    form = await _linked(world)
    await world.run("UPDATE form_sheets SET next_read_at = now() WHERE webhook_id = :f", f=form)
    async with tenant_session(world.tenant) as session:
        due = (
            await session.execute(text("SELECT scanned_tenant_id FROM linked_form_scan()"))
        ).all()
    assert [world.tenant] == [row[0] for row in due if row[0] == world.tenant]
    assert await linked_forms._one_account(world.tenant) == (1, 0)
    await world.run("UPDATE inbound_webhooks SET active = false WHERE id = :f", f=form)
    assert await linked_forms._one_account(world.tenant) == (0, 0)


@pytest.mark.parametrize("table", ["form_sheets", "form_sheet_rows"])
async def test_another_tenant_sees_no_row(google: Google, table: str) -> None:
    world, stranger = await _world(), await _world(launch=False)
    google.answer(_phone())
    await _linked(world)
    assert await world.count(table) == 1
    assert await stranger.count(table) == 0
    async with tenant_session(stranger.tenant) as session:
        with pytest.raises(Exception, match="row-level security"):
            await session.execute(
                text(
                    "INSERT INTO form_sheet_rows (id, tenant_id, webhook_id, row_key) "
                    "VALUES (gen_random_uuid(), :t, :f, 'x')"
                ),
                {"t": world.tenant, "f": world.form},
            )


# --- what Google answers, and the look each minute ------------------------------------------


@pytest.mark.parametrize(
    ("status", "problem"),
    [(401, "reconnect"), (403, "not_shared"), (404, "not_found"), (400, "tab_missing")],
)
async def test_each_refusal_of_google_is_its_own_plain_words(status: int, problem: str) -> None:
    with pytest.raises(form_sheets.SheetRefusedError) as refused:
        await _ask(httpx.Response(status, json={}))
    assert refused.value.problem == problem and problem in form_sheets.PROBLEMS


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(429, json={}),
        httpx.Response(503, json={}),
        httpx.Response(200, text="<html>"),
        httpx.ConnectError("no"),
    ],
)
async def test_google_being_away_is_nobodys_fault(answer: httpx.Response | Exception) -> None:
    with pytest.raises(form_sheets.SheetAwayError):
        await _ask(answer)


async def _ask(answer: httpx.Response | Exception) -> Any:
    def reply(_request: httpx.Request) -> httpx.Response:
        if isinstance(answer, Exception):
            raise answer
        return answer

    request = PreparedRequest(
        method="GET",
        url=f"https://sheets.googleapis.com/v4/spreadsheets/{SHEET}",
        headers={},
        json_body=None,
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
        return await form_sheets.ask(request, client)


async def test_a_google_account_taken_away_is_said_and_not_tried() -> None:
    world = await _world()
    async with httpx.AsyncClient() as client, tenant_session(world.tenant) as session:
        for credential in (None, uuid.uuid4()):
            with pytest.raises(form_sheets.SheetRefusedError) as refused:
                await form_sheets.token_of(
                    session, tenant_id=world.tenant, credential_id=credential, client=client
                )
            assert refused.value.problem == "disconnected"


async def test_each_minute_asks_for_the_sheets_that_are_due_once(
    google: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = await _world()
    form = await _linked(world)
    asked: list[tuple[str, str]] = []

    async def note(job: str, payload: dict[str, Any], *, job_id: str) -> None:
        asked.append((payload["webhook_id"], job_id))

    monkeypatch.setattr(linked_forms, "enqueue", note)
    mine = lambda: [job for webhook, job in asked if webhook == str(form)]  # noqa: E731

    await world.run("UPDATE form_sheets SET next_read_at = now() - interval '1 second'")
    await linked_forms.linked_form_tick({})
    assert len(mine()) == 1
    await world.run("UPDATE inbound_webhooks SET active = false WHERE id = :f", f=form)
    await linked_forms.linked_form_tick({})
    assert len(mine()) == 1, "a form switched off is not read"


async def test_one_account_that_fails_does_not_stop_the_others(
    google: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _linked(await _world())
    await _linked(await _world())
    seen = 0

    async def fails_first(_tenant: UUID) -> tuple[int, int]:
        nonlocal seen
        seen += 1
        if seen == 1:
            raise RuntimeError("down")
        return 1, 0

    monkeypatch.setattr(linked_forms, "_one_account", fails_first)
    said = await linked_forms.linked_form_tick({})
    assert seen >= 2 and said.endswith("failed=1")
