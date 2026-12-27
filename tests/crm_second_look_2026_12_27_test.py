"""Leads and calls as an owner meets them: what a second look on 27 Dec 2026 found wrong."""

from __future__ import annotations

import asyncio
import csv
import io
import uuid
from datetime import UTC, datetime

import httpx
import pytest
from apps.api.analytics import service as analytics
from apps.api.crm import service as crm
from apps.api.crm.attention import attention_queue
from apps.api.crm.captured import with_list_columns
from apps.api.crm.lens import CallFilters
from apps.api.crm.schemas import CapturedFieldOut
from apps.api.db.session import tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.analytics_summary_test import _caller_call, _lead
from tests.analytics_test import _agent, _ist, _today_ist
from tests.api_security_test import _make_tenant
from tests.attention_test import _blocked_lead, _tenant
from tests.lead_assignment_test import _client, _headers, _the_lead
from tests.lead_upsert_redrive_test import _call, _file

pytestmark = [pytest.mark.rls]


@pytest.mark.parametrize("cleared", ["", "   "])
async def test_a_name_the_owner_cleared_is_filled_by_the_next_call(cleared: str) -> None:
    """The wrong name is taken off the lead; the person says their own on the next call."""
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with _client() as http:
        answer = await http.patch(
            f"/v1/leads/{lead_id}", headers=_headers(slug, token), json={"name": cleared}
        )
    assert answer.status_code == 200, answer.text
    assert answer.json()["name"] is None

    async with tenant_session(tenant_id) as session:
        agent_id, phone = (
            await session.execute(
                text("SELECT agent_id, phone_e164 FROM leads WHERE id = :i"), {"i": lead_id}
            )
        ).one()
    call_id, snapshot = await _call(
        tenant_id, agent_id, caller=str(phone), started_at=datetime.now(UTC)
    )
    assert await _file(tenant_id, agent_id, call_id, snapshot, {"name": "Lakshmi"}) == lead_id
    async with tenant_session(tenant_id) as session:
        kept = (
            await session.execute(text("SELECT name FROM leads WHERE id = :i"), {"i": lead_id})
        ).scalar()
    assert kept == "Lakshmi"


async def _standing(tenant_id: uuid.UUID, lead_id: uuid.UUID) -> tuple[str, str]:
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT status, status_set_by FROM leads WHERE id = :i"), {"i": lead_id}
            )
        ).one()
    return str(row[0]), str(row[1])


async def test_a_mark_taken_back_counts_nobody_as_a_lead_and_leaves_the_stage_to_the_calls() -> (
    None
):
    """A thumb on "Won", then Undo: the lead stands as before the tap."""
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    headers = _headers(slug, token)

    async def leads_counted(http: httpx.AsyncClient) -> str:
        stats = (await http.get("/v1/analytics/stats", headers=headers)).json()
        return next(str(m["value"]) for m in stats["metrics"] if m["key"] == "leads")

    async with _client() as http:
        for body in (
            {"status": "won"},
            {"status": "new", "expected_status": "won"},
        ):
            answer = await http.patch(f"/v1/leads/{lead_id}", headers=headers, json=body)
            assert answer.status_code == 200, answer.text
        assert answer.json()["status_set_by"] == "system"
        assert await leads_counted(http) == "0"
        history = (await http.get(f"/v1/leads/{lead_id}/timeline", headers=headers)).json()
        assert [e["title"] for e in history["items"][:2]] == ["Moved to New", "Moved to Won"]

        # The after-call rules still own the stage, and a mark that stands still counts.
        assert await _standing(tenant_id, lead_id) == ("new", "system")
        await http.patch(f"/v1/leads/{lead_id}", headers=headers, json={"status": "won"})
        assert await leads_counted(http) == "1"
    assert await _standing(tenant_id, lead_id) == ("won", "person")


async def test_an_undo_gives_a_persons_own_earlier_choice_back_as_theirs() -> None:
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with _client() as http:
        for body in (
            {"status": "interested"},
            {"status": "lost"},
            {"status": "interested", "expected_status": "lost"},
        ):
            answer = await http.patch(
                f"/v1/leads/{lead_id}", headers=_headers(slug, token), json=body
            )
            assert answer.status_code == 200, answer.text
    assert await _standing(tenant_id, lead_id) == ("interested", "person")


async def _second_agent(session: AsyncSession, first: uuid.UUID) -> uuid.UUID:
    added = uuid.uuid4()
    await session.execute(
        text(
            "INSERT INTO agents (id, tenant_id, name, direction, disclosure_line, "
            "ai_disclosure_line, recording_notice_line, caller_memory_notice_line, status, "
            "engine, created_at, updated_at) SELECT :new, tenant_id, 'Caller', 'outbound', "
            "disclosure_line, ai_disclosure_line, recording_notice_line, "
            "caller_memory_notice_line, status, engine, now(), now() FROM agents WHERE id = :a"
        ),
        {"new": added, "a": first},
    )
    return added


async def test_one_person_two_agents_spoke_with_is_one_repeat_caller() -> None:
    """The campaign's agent rang Lakshmi and reception answered her: a lead at each agent."""
    tenant_id, _slug, _token = await _make_tenant()
    phone = "+919811155501"
    async with tenant_session(tenant_id) as session:
        reception = await _agent(session)
        caller = await _second_agent(session, reception)
        for agent_id in (caller, reception):
            lead_id = await _lead(session, tenant_id, agent_id, "Lakshmi")
            await session.execute(
                text("UPDATE leads SET phone_e164 = :p WHERE id = :i"), {"p": phone, "i": lead_id}
            )
            await _caller_call(
                session,
                tenant_id,
                agent_id,
                at=_ist(_today_ist(), 0),
                lead_id=lead_id,
                number=phone,
            )
        out = await analytics.call_groups(
            session,
            window=analytics.resolve_window(days=7, to=None),
            by="caller",
            agent_id=None,
            test_calls=False,
            min_calls=2,
        )
    assert (out.groups_total, out.repeat_groups) == (1, 1)
    assert [(g.calls, g.number_tail) for g in out.groups] == [(2, "01")]
    assert out.groups[0].label == "Lakshmi" and out.groups[0].lead_id is not None


async def test_a_refused_lead_is_one_line_and_none_once_the_person_was_rung() -> None:
    """They sent the form twice outside the hours; in the morning the agent rang and nobody
    picked up. The queue said "was not called" twice, for good."""
    tenant_id, agent_id = await _tenant()
    lead_id = await _blocked_lead(tenant_id, agent_id, "calling_hours")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, "
                "created_at, updated_at) VALUES (gen_random_uuid(), :t, :l, 'note', "
                '\'{"kind": "blocked", "rule": "spend_cap"}\'::jsonb, \'system\', '
                "now() + interval '1 second', now())"
            ),
            {"t": tenant_id, "l": lead_id},
        )
        queue = await attention_queue(session)
        assert queue["counts"] == {"lead_blocked": 1}
        (item,) = queue["items"]
        assert (item["rule"], item["href"]) == ("spend_cap", f"/leads/{lead_id}")

        for placed in (False, True):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "status, lead_id, not_placed_reason, created_at, updated_at) VALUES "
                    "(gen_random_uuid(), :t, :a, gen_random_uuid()::text, 'outbound', "
                    "'no_answer', :l, :why, now() + interval '2 seconds', now())"
                ),
                {
                    "t": tenant_id,
                    "a": agent_id,
                    "l": lead_id,
                    "why": None if placed else "lines_full",
                },
            )
            left = (await attention_queue(session))["counts"].get("lead_blocked", 0)
            assert left == (0 if placed else 1)


async def test_a_corrected_name_reaches_every_agent_that_greets_the_person() -> None:
    """Two agents hold Ravi; the owner corrects him on one row of the Leads table."""
    tenant_id, slug, token = await _make_tenant()
    first = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        reception = await _agent(session)
        others = [await _second_agent(session, reception) for _ in range(2)]
        for other, name in zip(others, ("Ravi", "Sita"), strict=True):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                    "created_at, updated_at) SELECT gen_random_uuid(), tenant_id, :a, phone_e164, "
                    ":n, source, status, now(), now() FROM leads WHERE id = :l"
                ),
                {"a": other, "n": name, "l": first},
            )
    async with _client() as http:
        answer = await http.patch(
            f"/v1/leads/{first}", headers=_headers(slug, token), json={"name": "Raghu"}
        )
    assert answer.status_code == 200, answer.text
    async with tenant_session(tenant_id) as session:
        names = await session.execute(text("SELECT name FROM leads ORDER BY name"))
        assert list(names.scalars()) == ["Raghu", "Raghu", "Sita"]


async def test_the_calls_file_says_who_when_and_which_were_tests() -> None:
    """An owner counting customers from the file met rows with no day, no name, and their own
    test calls among the rest."""
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        for minutes, status, started, trial in (
            (10, "failed", False, False),
            (20, "completed", True, False),
            (30, "completed", True, True),
        ):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "status, lead_id, trial_call, business_outcome, business_outcome_label, "
                    "started_at, created_at, updated_at) VALUES (gen_random_uuid(), :t, :a, "
                    "gen_random_uuid()::text, 'outbound', :s, :l, :trial, 'visit', "
                    "'Wants a visit', CASE WHEN :started THEN now() "
                    "- make_interval(mins => :m) END, "
                    "now() - make_interval(mins => :m), now())"
                ),
                {
                    "t": tenant_id,
                    "a": agent_id,
                    "s": status,
                    "l": lead_id,
                    "trial": trial,
                    "started": started,
                    "m": minutes,
                },
            )
    async with _client() as http:
        listed = (await http.get("/v1/calls", headers=_headers(slug, token))).json()
    async with tenant_session(tenant_id) as session:
        file = await crm.export_calls_csv(session, CallFilters())
    rows = list(csv.DictReader(io.StringIO(file.csv)))
    assert [r["Status"] for r in rows] == ["Did not connect", "Completed", "Completed"]
    assert [c["status"] for c in listed] == ["failed", "completed", "completed"]
    assert all(r["Started (India time)"] for r in rows)
    assert [(r["Name"], r["Your outcome"], r["Test call"]) for r in rows] == [
        ("Ravi", "Wants a visit", "no"),
        ("Ravi", "Wants a visit", "no"),
        ("Ravi", "Wants a visit", "yes"),
    ]


async def test_the_leads_search_finds_a_name_written_in_its_own_script() -> None:
    """Find in the top bar found her by "lakshmi"; the search on Leads itself did not."""
    tenant_id, slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        for name in ("లక్ష్మి ప్రసాద్", "राजेश", "రాంబాబు"):
            await _lead(session, tenant_id, agent_id, name)
    async with _client() as http:
        for typed, name in (
            ("Lakshmi", "లక్ష్మి ప్రసాద్"),
            ("lakshmi prasad", "లక్ష్మి ప్రసాద్"),
            ("rajesh", "राजेश"),
            ("ram", "రాంబాబు"),
            ("rambabu", "రాంబాబు"),
            ("ravi", "Ravi"),
        ):
            page = await http.post(
                "/v1/leads/search", headers=_headers(slug, token), json={"search": typed}
            )
            assert page.status_code == 200, page.text
            assert [i["name"] for i in page.json()["items"]] == [name]
            assert page.json()["total"] == 1


def test_a_list_headed_in_telugu_fills_the_detail_of_that_name() -> None:
    def detail(key: str, label: str) -> CapturedFieldOut:
        return CapturedFieldOut(key=key, label=label, type="text", core=False, current=True)

    filled = with_list_columns(
        [detail("detail_1", "ఊరు"), detail("detail_2", "గ్రామం"), detail("city", "City")],
        columns={"ఊరు ": "గుంటూరు", "CITY": "Tenali"},
    )
    assert [f.value for f in filled] == ["గుంటూరు", None, "Tenali"]


async def test_two_people_changing_the_same_ticked_rows_both_finish() -> None:
    """One sees the list newest first, the other after a stage moved: the same rows, in
    another order, at the same moment."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        ids = [await _lead(session, tenant_id, agent_id, f"P{n}") for n in range(40)]

    async def change(order: list[uuid.UUID], status: str) -> int:
        async with tenant_session(tenant_id) as session:
            targets = await crm.resolve_bulk_targets(session, ids=order)
            done = await crm.apply_bulk_leads(
                session, targets=targets, action="status", status=status, actor="system"
            )
        return done.changed

    assert await asyncio.gather(change(ids, "contacted"), change(ids[::-1], "interested")) == [
        40,
        40,
    ]
