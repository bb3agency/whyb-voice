"""Copies of a caller's words, name or number that no clock and no erasure reached: tests saved
from calls and their runs, the number on an old call, alerts to the owner, failed jobs."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.agents.test_conversations import real_key
from apps.api.compliance.deletion import request_erasure
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.retention import execute_deletion_request, sweep_tenant
from sqlalchemy import text
from tests.owner_alert_erasure_test import _lead_and_call, _phone, _tenant

WORDS = "Can Lakshmi's report be collected on Sunday?"
OLD = timedelta(days=400)
VERY_OLD = timedelta(days=1200)


async def _one(tenant_id: uuid.UUID, sql: str, **params: Any) -> Any:
    async with tenant_session(tenant_id) as session:
        return (await session.execute(text(sql), params)).scalar()


async def _do(tenant_id: uuid.UUID, sql: str, **params: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(text(sql), params)


async def _age_call(tenant_id: uuid.UUID, call_id: uuid.UUID, age: timedelta) -> None:
    at = datetime.now(UTC) - age
    await _do(
        tenant_id,
        "UPDATE calls SET ended_at = :at, created_at = :at WHERE id = :c",
        at=at,
        c=call_id,
    )


async def _case(tenant_id: uuid.UUID, agent_id: uuid.UUID, call_id: uuid.UUID | None) -> uuid.UUID:
    case_id = uuid7()
    await _do(
        tenant_id,
        "INSERT INTO agent_test_cases (id, tenant_id, agent_id, source_call_id, title, "
        "caller_lines, expected, status) VALUES (:id, :t, :a, :c, 'Report', "
        "CAST(:lines AS jsonb), 'Says yes', 'idle')",
        id=case_id,
        t=tenant_id,
        a=agent_id,
        c=call_id,
        lines=json.dumps([WORDS]),
    )
    return case_id


async def _gap(tenant_id: uuid.UUID, agent_id: uuid.UUID, call_id: uuid.UUID, topic: str) -> str:
    gap_id = uuid7()
    await _do(
        tenant_id,
        "INSERT INTO knowledge_gaps (id, tenant_id, agent_id, topic_key, topic_label, "
        "occurrence_count, call_count, example_question_redacted, example_answer_redacted, "
        "top_signal, first_seen_at, last_seen_at, status) VALUES (:id, :t, :a, :k, 'Reports', 1, "
        "1, :q, 'I do not know.', 'dont_know', now(), now(), 'open')",
        id=gap_id,
        t=tenant_id,
        a=agent_id,
        k=topic,
        q=WORDS,
    )
    await _do(
        tenant_id,
        "INSERT INTO knowledge_gap_occurrences (id, tenant_id, agent_id, call_id, topic_key, "
        "topic_label, question_redacted, answer_redacted, signal, hit_count) VALUES (:id, :t, "
        ":a, :c, :k, 'Reports', :q, 'I do not know.', 'dont_know', 1)",
        id=uuid7(),
        t=tenant_id,
        a=agent_id,
        c=call_id,
        k=topic,
        q=WORDS,
    )
    return str(gap_id)


async def _run(
    tenant_id: uuid.UUID,
    agent_id: uuid.UUID,
    *,
    key: str,
    source: str,
    case_id: uuid.UUID | None = None,
    turns: str = WORDS,
) -> uuid.UUID:
    run_id = uuid7()
    scenario = {
        "key": key,
        "source": source,
        "case_id": str(case_id) if case_id else None,
        "turns": [turns],
    }
    await _do(
        tenant_id,
        "INSERT INTO agent_test_runs (id, tenant_id, agent_id, status, scenarios, results) "
        "VALUES (:id, :t, :a, 'done', CAST(:s AS jsonb), CAST(:s AS jsonb))",
        id=run_id,
        t=tenant_id,
        a=agent_id,
        s=json.dumps([scenario]),
    )
    return run_id


async def _runs(tenant_id: uuid.UUID) -> set[uuid.UUID]:
    async with tenant_session(tenant_id) as session:
        return set((await session.execute(text("SELECT id FROM agent_test_runs"))).scalars())


async def _erase(tenant_id: uuid.UUID, phone: str) -> None:
    async with tenant_session(tenant_id) as session:
        made = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(made.id)})


async def test_an_erasure_takes_every_test_run_that_repeats_the_callers_words() -> None:
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    _lead, call_id = await _lead_and_call(tenant_id, agent_id, phone)
    _other_lead, other_call = await _lead_and_call(tenant_id, agent_id, _phone())
    gap = await _gap(tenant_id, agent_id, call_id, "reports")
    other_gap = await _gap(tenant_id, agent_id, other_call, "parking")
    deleted_case = await _case(tenant_id, agent_id, call_id)
    asked_a_deleted_test = await _run(
        tenant_id, agent_id, key="saved_1", source="saved", case_id=deleted_case
    )
    await _do(tenant_id, "DELETE FROM agent_test_cases WHERE id = :i", i=deleted_case)
    asked_the_question = await _run(tenant_id, agent_id, key=real_key(gap), source="real")
    kept = {
        await _run(tenant_id, agent_id, key="standard_1", source="standard", turns="Hello"),
        await _run(tenant_id, agent_id, key=real_key(other_gap), source="real"),
        await _run(
            tenant_id,
            agent_id,
            key="saved_2",
            source="saved",
            case_id=await _case(tenant_id, agent_id, None),
        ),
    }

    await _erase(tenant_id, phone)

    left = await _runs(tenant_id)
    assert asked_the_question not in left, "the caller's question was asked again in a test"
    assert asked_a_deleted_test not in left, "the owner had deleted the saved test, not its run"
    assert left == kept


async def test_saved_tests_go_with_the_transcript_they_were_copied_from() -> None:
    tenant_id, agent_id = await _tenant()
    _lead, old_call = await _lead_and_call(tenant_id, agent_id, _phone())
    _lead2, new_call = await _lead_and_call(tenant_id, agent_id, _phone())
    await _age_call(tenant_id, old_call, OLD)
    old_case = await _case(tenant_id, agent_id, old_call)
    new_case = await _case(tenant_id, agent_id, new_call)
    gap = await _gap(tenant_id, agent_id, old_call, "reports")
    await _do(
        tenant_id,
        "UPDATE knowledge_gaps SET last_seen_at = :at WHERE id = :g",
        at=datetime.now(UTC) - OLD,
        g=uuid.UUID(gap),
    )
    await _run(tenant_id, agent_id, key="saved_1", source="saved", case_id=old_case)
    await _run(tenant_id, agent_id, key=real_key(gap), source="real")
    kept = await _run(tenant_id, agent_id, key="saved_2", source="saved", case_id=new_case)
    for call in (old_call, new_call):
        await _do(
            tenant_id,
            "INSERT INTO call_test_case_drafts (id, tenant_id, call_id, requested_by, expected) "
            "VALUES (:id, :t, :c, :u, 'Tells Lakshmi the hours')",
            id=uuid7(),
            t=tenant_id,
            c=call,
            u=uuid7(),
        )

    await sweep_tenant(tenant_id)

    assert await _runs(tenant_id) == {kept}
    assert await _one(tenant_id, "SELECT id FROM agent_test_cases") == new_case
    assert await _one(tenant_id, "SELECT call_id FROM call_test_case_drafts") == new_call


async def test_a_run_older_than_the_period_goes_whatever_it_asked() -> None:
    tenant_id, agent_id = await _tenant()
    await _do(
        tenant_id,
        "INSERT INTO agent_test_runs (id, tenant_id, agent_id, status, results, created_at) "
        "VALUES (:id, :t, :a, 'done', '[]'::jsonb, :at)",
        id=uuid7(),
        t=tenant_id,
        a=agent_id,
        at=datetime.now(UTC) - OLD,
    )
    counts = await sweep_tenant(tenant_id)
    assert counts["agent_tests"] == 1
    assert await _runs(tenant_id) == set()


async def _numbers(tenant_id: uuid.UUID, call_id: uuid.UUID) -> str | None:
    found = await _one(tenant_id, "SELECT from_e164 FROM calls WHERE id = :c", c=call_id)
    return None if found is None else str(found)


async def test_the_number_leaves_a_call_no_period_keeps_any_more() -> None:
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    lead_id, call_id = await _lead_and_call(tenant_id, agent_id, phone)
    await _age_call(tenant_id, call_id, VERY_OLD)
    await sweep_tenant(tenant_id)
    assert await _numbers(tenant_id, call_id) == phone, "the client still works this lead"

    await _do(
        tenant_id,
        "UPDATE leads SET updated_at = :at WHERE id = :l",
        at=datetime.now(UTC) - VERY_OLD,
        l=lead_id,
    )
    await sweep_tenant(tenant_id)
    assert await _numbers(tenant_id, call_id) is None


@pytest.mark.parametrize(("transcript_days", "kept"), [(1500, True), (365, False)])
async def test_a_number_stays_while_a_longer_period_still_keeps_the_words(
    transcript_days: int, kept: bool
) -> None:
    """An erasure finds a call by its number, so the number may not go before the transcript."""
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    _lead, call_id = await _lead_and_call(tenant_id, agent_id, phone)
    await _do(tenant_id, "UPDATE calls SET lead_id = NULL WHERE id = :c", c=call_id)
    await _do(
        tenant_id,
        "UPDATE retention_policies SET ttl_days = :d WHERE data_category = 'transcript'",
        d=transcript_days,
    )
    await _age_call(tenant_id, call_id, VERY_OLD)
    await sweep_tenant(tenant_id)
    assert await _numbers(tenant_id, call_id) == (phone if kept else None)


async def test_alerts_and_failed_jobs_about_a_person_run_out_with_the_lead() -> None:
    tenant_id, agent_id = await _tenant()
    _lead, call_id = await _lead_and_call(tenant_id, agent_id, _phone())
    old, new = datetime.now(UTC) - VERY_OLD, datetime.now(UTC) - OLD
    contact = uuid7()
    await _do(
        tenant_id,
        "INSERT INTO team_alert_contacts (id, tenant_id, channel, address, verified_at) "
        "VALUES (:id, :t, 'email', :e, now())",
        id=contact,
        t=tenant_id,
        e=f"{contact.hex}@example.com",
    )
    await _do(
        tenant_id,
        "INSERT INTO team_alerts (id, tenant_id, agent_id, call_id, contact_id, trigger, reasons, "
        "status, attempts, created_at) VALUES (:id, :t, :a, :c, :k, 'after_call', "
        '\'[{"kind": "field", "value": "Diabetes"}]\'::jsonb, \'sent\', 1, :at)',
        id=uuid7(),
        t=tenant_id,
        a=agent_id,
        c=call_id,
        k=contact,
        at=old,
    )
    for at in (old, new):
        await _do(
            tenant_id,
            "INSERT INTO notification_deliveries (id, tenant_id, kind, channel, dedupe_key, state, "
            "title, created_at) VALUES (:id, :t, 'call_failed', 'phone', :k, 'sent', "
            "'A call from Venkata Ramana failed', :at)",
            id=uuid7(),
            t=tenant_id,
            k=uuid.uuid4().hex,
            at=at,
        )
        await _do(
            tenant_id,
            "INSERT INTO outbox_messages (id, job, payload, status, created_at) VALUES (:id, "
            "'deliver_outbound_webhook', CAST(:p AS jsonb), 'failed', :at)",
            id=uuid7(),
            p=json.dumps({"tenant_id": str(tenant_id), "data": {"name": "Venkata Ramana"}}),
            at=at,
        )

    await sweep_tenant(tenant_id)

    assert await _one(tenant_id, "SELECT count(*) FROM notification_deliveries") == 1
    assert await _one(tenant_id, "SELECT reasons::text FROM team_alerts") == "[]"
    async with untenanted_session() as session:
        left = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE status = 'failed' "
                "AND payload->>'tenant_id' = :t"
            ),
            {"t": str(tenant_id)},
        )
        # Every suite shares this table, and a row left in it is counted by the others.
        await session.execute(
            text("DELETE FROM outbox_messages WHERE payload->>'tenant_id' = :t"),
            {"t": str(tenant_id)},
        )
    assert left == 1, "one inside the period is still the operator's to send again"
