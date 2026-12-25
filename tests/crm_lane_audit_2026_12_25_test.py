"""People, their history and their files, 25 Dec 2026."""

from __future__ import annotations

import logging

import pytest
from apps.api.core.errors import ProblemError
from apps.api.crm import find, notes
from apps.api.crm import routes as crm_routes
from apps.api.crm import service as crm
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.lead_assignment_test import _client, _headers, _the_lead

pytestmark = [pytest.mark.rls]


@pytest.mark.parametrize(
    ("payload", "title", "detail"),
    [
        (
            {
                "kind": "call_deferred",
                "rule": "calling_hours",
                "callback_at": "2026-12-26T03:30:00+00:00",
            },
            "Call booked for later",
            "26 Dec at 09:00 (IST)",
        ),
        ({"kind": "call_deferred", "rule": "follow_up_turn"}, "Call waiting", "their turn"),
        ({"kind": "held", "rule": "held_for_release"}, "Waiting for you", "Release it"),
        ({"kind": "call_unconfirmed", "code": "x"}, "Call not confirmed", "did not say"),
    ],
)
def test_the_history_says_what_became_of_a_new_leads_first_call(
    payload: dict[str, object], title: str, detail: str
) -> None:
    said = crm._project_event("note", payload, {})
    assert said[0] == title
    assert said[1] is not None and detail in said[1]


def test_a_list_of_answers_is_written_in_a_file_as_the_screen_shows_it() -> None:
    assert crm._csv_value(["2 BHK", "3 BHK"]) == "2 BHK, 3 BHK"
    assert crm._csv_value(["=1+1", "x"]) == "\t=1+1, x"


async def test_a_number_typed_in_telugu_digits_is_found() -> None:
    tenant_id, _, _ = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        phone = (
            await session.execute(
                text("SELECT phone_e164 FROM leads WHERE id = :i"), {"i": lead_id}
            )
        ).scalar_one()
        typed = str(phone)[-10:].translate({ord(str(d)): chr(0x0C66 + d) for d in range(10)})
        found = await find.find_people(session, typed, limit=5)
    assert [p.lead_id for p in found] == [lead_id]


def test_a_refusal_does_not_keep_the_requests_that_met_it() -> None:
    """One exception raised for everybody keeps the frames, and so the search text and the
    session, of every request that was ever refused with it."""
    kept: list[int] = []
    for _ in range(3):
        with pytest.raises(ProblemError) as refused:
            crm_routes._refuse_search_in_query("98765")
        frames, at = 0, refused.value.__traceback__
        while at is not None:
            frames, at = frames + 1, at.tb_next
        kept.append(frames)
    assert kept[0] == kept[1] == kept[2]
    assert not [name for name, value in vars(notes).items() if isinstance(value, ProblemError)]


async def test_the_audit_of_a_searched_bulk_change_says_it_was_searched(
    caplog: pytest.LogCaptureFixture,
) -> None:
    tenant_id, slug, token = await _make_tenant()
    await _the_lead(tenant_id)
    with caplog.at_level(logging.INFO, logger="apps.api.compliance.audit"):
        async with _client() as http:
            answer = await http.post(
                "/v1/leads/bulk",
                headers=_headers(slug, token),
                json={"scope": "filter", "action": "status", "status": "won", "search": "a"},
            )
    assert answer.status_code == 200, answer.text
    entry = next(r for r in caplog.records if r.getMessage() == "audit")
    assert entry.__dict__["searched"] is True


async def test_a_person_erased_since_the_call_is_not_offered_a_call_back() -> None:
    tenant_id, _, _ = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        call_id = (
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, "
                    "direction, status, from_e164, to_e164, created_at, updated_at) "
                    "SELECT gen_random_uuid(), tenant_id, agent_id, id, 'crm25-' || id, "
                    "'inbound', 'no_answer', phone_e164, '+918047000000', now(), now() "
                    "FROM leads WHERE id = :l RETURNING id"
                ),
                {"l": lead_id},
            )
        ).scalar_one()
        await session.execute(
            text("UPDATE leads SET deleted_at = now(), phone_e164 = 'erased-x' WHERE id = :l"),
            {"l": lead_id},
        )
        with pytest.raises(ProblemError) as refused:
            await crm.plan_callback(session, call_id)
    assert refused.value.code == "callback_no_lead"


def test_a_test_delivery_carries_only_outcomes_a_real_one_can() -> None:
    from apps.api.crm.outcomes import OUTCOME_TAGS
    from apps.api.integrations import events, service

    for event in service.EVENT_TYPES:
        outcome = events.sample_data(event).get("outcome")
        assert outcome is None or outcome in OUTCOME_TAGS, event
