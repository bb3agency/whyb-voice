"""A person corrects a captured detail on a lead's page, and what may change it afterwards.

A call never writes over the correction, however often it is read again; what it heard is shown
beside it. A form the lead fills in since does replace it, and the timeline says so.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.crm.corrections import correct, standing
from apps.api.crm.schemas import CapturedFieldOut
from apps.api.crm.service import export_leads_csv
from apps.api.db.session import tenant_session
from apps.api.ingest.routes import SECRET_HEADER
from apps.workers import pipeline
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.lead_assignment_test import _client, _headers, _name_the_member, _the_member
from tests.lead_ingest_test import SECRET, _tenant_with_ingest
from tests.lead_upsert_redrive_test import _call

pytestmark = [pytest.mark.rls]

FIELDS = (
    '[{"key": "budget", "label": "Budget", "type": "number"},'
    ' {"key": "area", "label": "Area", "type": "enum", "enum_values": ["Kukatpally", "Miyapur"]},'
    ' {"key": "visit_on", "label": "Visit day", "type": "date"}]'
)

#: Past any version the shared seed gives its agent.
VERSION = 90


class Lead:
    """One account, its agent's details and one person who rang."""

    def __init__(self, tenant_id: uuid.UUID, slug: str, token: str) -> None:
        self.tenant_id, self.slug, self.token = tenant_id, slug, token
        self.caller = f"+9198{uuid.uuid4().int % 100000000:08d}"
        self.agent_id: Any = None
        self.id: Any = None

    async def rang(self, data: dict[str, Any], *, at: datetime, said: dict[str, str] | None = None):
        """A call from this person, read and filed as the pipeline does. Its file again."""
        call_id, snapshot = await _call(
            self.tenant_id, self.agent_id, caller=self.caller, started_at=at
        )
        async with tenant_session(self.tenant_id) as session:
            await session.execute(
                text(
                    "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, model, "
                    "prompt_version, data, valid, created_at, updated_at) VALUES (:id, :tid, :cid, "
                    f"{VERSION}, 'test', 1, CAST(:data AS jsonb), true, now(), now())"
                ),
                {
                    "id": uuid.uuid4(),
                    "tid": self.tenant_id,
                    "cid": call_id,
                    "data": pipeline._json(data),
                },
            )

        async def file() -> None:
            self.id = await pipeline._upsert_lead(
                self.tenant_id,
                self.agent_id,
                call_id,
                snapshot,
                direction="inbound",
                data=data,
                data_said=said,
                schema_version=VERSION,
            )

        await file()
        return call_id, file

    async def detail(self, key: str, *, call_id: uuid.UUID | None = None) -> dict[str, Any]:
        path = f"/v1/calls/{call_id}" if call_id else f"/v1/leads/{self.id}/captured"
        async with _client() as http:
            body = (await http.get(path, headers=_headers(self.slug, self.token))).json()
        fields = body["captured"] if call_id else body["fields"]
        return next(field for field in fields if field["key"] == key)

    async def correct(self, key: str, value: str | None, *, expected: Any) -> Any:
        async with _client() as http:
            return await http.put(
                f"/v1/leads/{self.id}/captured/{key}",
                headers=_headers(self.slug, self.token),
                json={"value": value, "expected": expected},
            )

    async def titles(self) -> list[str]:
        async with _client() as http:
            body = (
                await http.get(
                    f"/v1/leads/{self.id}/timeline", headers=_headers(self.slug, self.token)
                )
            ).json()
        return [f"{item['title']} · {item['actor_name']}" for item in body["items"]]

    async def row(self) -> tuple[Any, ...]:
        async with tenant_session(self.tenant_id) as session:
            return tuple(
                (
                    await session.execute(
                        text("SELECT data, data_said, name FROM leads WHERE id = :lid"),
                        {"lid": self.id},
                    )
                ).one()
            )


def _kind(answer: Any) -> str:
    return str(answer.json()["type"]).rsplit("/", 1)[-1]


async def _lead() -> Lead:
    tenant_id, slug, token = await _make_tenant()
    lead = Lead(tenant_id, slug, token)
    await _name_the_member(await _the_member(tenant_id), "Priya Nair")
    async with tenant_session(tenant_id) as session:
        lead.agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        await session.execute(
            text(
                "INSERT INTO extraction_schemas (id, tenant_id, agent_id, version, fields, "
                "created_at, updated_at) VALUES (:id, :tid, :aid, "
                ":version, CAST(:fields AS jsonb), now(), now())"
            ),
            {
                "id": uuid.uuid4(),
                "tid": tenant_id,
                "aid": lead.agent_id,
                "version": VERSION,
                "fields": FIELDS,
            },
        )
    return lead


async def test_a_correction_stands_over_a_later_call_which_is_shown_beside_it() -> None:
    lead = await _lead()
    now = datetime.now(UTC)
    first, file_first_again = await lead.rang(
        {"budget": 4500000, "need": "పెన్సిలిన్"},
        at=now - timedelta(days=1),
        said={"need": "పెన్సిలిన్ పడదు"},
    )

    answer = await lead.correct("budget", "54 lakh", expected=4500000)
    assert answer.status_code == 200, answer.text
    assert (await lead.correct("need", "None", expected="పెన్సిలిన్")).status_code == 200

    budget = await lead.detail("budget")
    assert budget["value"] == 5400000
    assert budget["correction"]["by"] == "Priya Nair"
    assert budget["correction"]["heard"] is None
    assert (await lead.titles())[:2] == [
        "What they want corrected · Priya Nair",
        "Budget corrected · Priya Nair",
    ]

    # The same call read again, then another call that heard something else.
    await file_first_again()
    second, _ = await lead.rang(
        {"budget": 6000000, "need": "dust", "area": "Miyapur"},
        at=now + timedelta(minutes=5),
        said={"need": "దుమ్ము"},
    )
    data, said, _name = await lead.row()
    assert data == {"budget": 5400000, "need": "None", "area": "Miyapur"}
    assert said is None, "a call's own words stood behind a detail a person had corrected"
    budget = await lead.detail("budget")
    assert budget["value"] == 5400000
    assert (budget["correction"]["heard"], budget["correction"]["heard_call_id"]) == (
        6000000,
        str(second),
    )

    # Each call keeps what it heard, and says what the lead has.
    on_the_call = await lead.detail("budget", call_id=first)
    assert on_the_call["value"] == 4500000
    assert on_the_call["correction"]["value"] == 5400000

    # And what leaves the product is the corrected value.
    async with tenant_session(lead.tenant_id) as session:
        file = (await export_leads_csv(session, search=lead.caller[-10:])).csv
    assert '"None"' in file
    assert "dust" not in file


async def test_what_was_typed_is_read_by_the_details_own_type() -> None:
    lead = await _lead()
    await lead.rang({"budget": 100}, at=datetime.now(UTC))

    for key, typed, stored in (
        ("budget", "45 lakh", 4500000),
        ("area", "miyapur", "Miyapur"),
        ("visit_on", "2027-01-14", "2027-01-14"),
    ):
        held = (await lead.detail(key))["value"]
        answer = await lead.correct(key, typed, expected=held)
        assert answer.status_code == 200, answer.text
        assert (await lead.detail(key))["value"] == stored
    assert (await lead.detail("area"))["choices"] == ["Kukatpally", "Miyapur"]

    for key, typed in (("budget", "soon"), ("area", "Delhi"), ("visit_on", "next week")):
        held = (await lead.detail(key))["value"]
        answer = await lead.correct(key, typed, expected=held)
        assert (answer.status_code, _kind(answer)) == (422, "detail_not_usable")
        assert (await lead.detail(key))["value"] == held

    # Taken away: gone, and it stays gone.
    assert (await lead.correct("area", "", expected="Miyapur")).status_code == 200
    await lead.rang({"area": "Kukatpally"}, at=datetime.now(UTC) + timedelta(minutes=5))
    area = await lead.detail("area")
    assert (area["value"], area["correction"]["heard"]) == (None, "Kukatpally")

    assert (await lead.correct("no_such_detail", "x", expected=None)).status_code == 404


async def test_a_detail_a_form_named_with_a_slash_can_be_corrected() -> None:
    lead = await _lead()
    await lead.rang({"budget": 100}, at=datetime.now(UTC))
    async with tenant_session(lead.tenant_id) as session:
        await session.execute(
            text("""UPDATE leads SET data = data || '{"Area/City": "Miyapur"}' WHERE id = :lid"""),
            {"lid": lead.id},
        )
    answer = await lead.correct("Area%2FCity", "Kukatpally", expected="Miyapur")
    assert answer.status_code == 200, answer.text
    assert (await lead.detail("Area/City"))["value"] == "Kukatpally"


async def test_a_change_made_meanwhile_is_not_written_over_unseen() -> None:
    lead = await _lead()
    await lead.rang({"budget": 100}, at=datetime.now(UTC))
    assert (await lead.correct("budget", "200", expected=100)).status_code == 200

    answer = await lead.correct("budget", "300", expected=100)
    assert (answer.status_code, _kind(answer)) == (409, "detail_changed")
    assert (await lead.detail("budget"))["value"] == 200
    # Saved twice by a second press: nothing new on the timeline.
    assert (await lead.correct("budget", "200", expected=200)).status_code == 200
    assert [t for t in await lead.titles() if t.startswith("Budget")] == [
        "Budget corrected · Priya Nair"
    ]


async def test_a_corrected_name_is_the_name_the_lead_goes_by() -> None:
    lead = await _lead()
    await lead.rang({"name": "Raavi"}, at=datetime.now(UTC))
    assert (await lead.correct("name", "Ravi Kumar", expected="Raavi")).status_code == 200
    assert (await lead.row())[2] == "Ravi Kumar"


async def test_a_form_filled_in_since_replaces_it_and_the_timeline_says_so() -> None:
    """The person typed it themselves, and unlike a call's reading it is kept nowhere else."""
    tenant_id, _agent_id, webhook_id = await _tenant_with_ingest()
    phone = f"98{uuid.uuid4().int % 100000000:08d}"

    async def sent(budget: str) -> tuple[uuid.UUID, Any, list[Any]]:
        async with _client() as http:
            answer = await http.post(
                f"/hooks/v1/ingest/{webhook_id}",
                json={"phone_number": phone, "full_name": "Ravi", "budget_lakhs": budget},
                headers={SECRET_HEADER: SECRET},
            )
        assert answer.status_code == 202, answer.text
        async with tenant_session(tenant_id) as session:
            lead_id, data = (
                await session.execute(
                    text("SELECT id, data FROM leads WHERE phone_e164 = :p"), {"p": f"+91{phone}"}
                )
            ).one()
            marks = (
                await session.execute(
                    text(
                        "SELECT payload->>'kind' FROM lead_events WHERE lead_id = :l AND "
                        "payload->>'key' = 'budget' ORDER BY created_at, id"
                    ),
                    {"l": lead_id},
                )
            ).scalars()
            return lead_id, data["budget"], list(marks)

    lead_id, budget, marks = await sent("45")
    assert (budget, marks) == ("45", [])
    field = CapturedFieldOut(key="budget", label="Budget", type="text", core=False, current=True)
    async with tenant_session(tenant_id) as session:
        assert await correct(
            session, lead_id, field, typed="55", expected="45", actor=str(uuid.uuid4())
        )
    async with tenant_session(tenant_id) as session:
        assert (await standing(session, lead_id))["budget"].value == "55"

    _lead_id, budget, marks = await sent("60")
    assert (budget, marks) == ("60", ["detail_corrected", "detail_replaced"])
    async with tenant_session(tenant_id) as session:
        assert await standing(session, lead_id) == {}


async def test_another_business_cannot_reach_it() -> None:
    lead = await _lead()
    await lead.rang({"budget": 100}, at=datetime.now(UTC))
    other = await _lead()
    other.id = lead.id
    assert (await other.correct("budget", "1", expected=100)).status_code == 404
    assert (await lead.detail("budget"))["value"] == 100
