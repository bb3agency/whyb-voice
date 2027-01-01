"""Questions to answer (D-893 lane L5): one list, answered through the teach path.

Each test names the failure it guards against: a question asked twice under two names, a
practice or setup question asked when the business already said it, a draft offered with no
source or written from stale inputs, a model call in the request, an answer that never
reaches the agents or leaves the gaps open, and a neighbour's rows.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, cast

import pytest
from apps.api.agents import test_conversations
from apps.api.core.errors import ProblemError
from apps.api.crm import assist as crm_assist
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.insights import service as gap_service
from apps.api.main import app
from apps.api.teach import facts as fact_store
from apps.api.teach import questions
from apps.workers import teach_questions as draft_worker
from apps.workers.kb_ingest import publish_kb_source
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.conftest import accept_agreements, create_org_with_receptionist
from whyb_shared import verticals


@dataclass(frozen=True)
class _Turn:
    speaker: Any
    text: str


#: The retail type's own facts, answered: most tests here are about the questions every
#: business is asked, and the type's facts have tests of their own below.
_TYPE_FACTS_ANSWERED: Final = json.dumps(
    [
        {"slot": slot.key, "label": slot.label, "value": "Answered."}
        for slot in verticals.of("retail").facts
    ]
)


async def _tenant(*, type_facts_answered: bool = True) -> tuple[uuid.UUID, uuid.UUID, str]:
    created = await create_org_with_receptionist(
        name="Raghava Organics",
        slug=f"tq-{uuid.uuid4().hex[:8]}",
        vertical_template="retail",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    await accept_agreements(tenant_id)
    # The fixture's account comes with a filled-in profile; these tests start from an
    # account that has told us nothing yet.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE business_profiles SET hours = '{}'::jsonb, branches = '[]'::jsonb, "
                "services = '[]'::jsonb, facts = CAST(:facts AS jsonb)"
            ),
            {"facts": _TYPE_FACTS_ANSWERED if type_facts_answered else "[]"},
        )
    return tenant_id, uuid.UUID(str(created["agent_id"])), str(created["slug"])


async def _call(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> uuid.UUID:
    call_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) VALUES (:id, :tid, :aid, :ecid, "
                "'inbound', 'completed', now(), now(), now())"
            ),
            {"id": call_id, "tid": tenant_id, "aid": agent_id, "ecid": f"tq-{call_id.hex}"},
        )
    return call_id


async def _gap(tenant_id: uuid.UUID, agent_id: uuid.UUID, caller: str) -> uuid.UUID:
    call_id = await _call(tenant_id, agent_id)
    await gap_service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        turns=[_Turn("caller", caller), _Turn("agent", "Sorry, I don't know about that.")],
    )
    return call_id


async def _profile(tenant_id: uuid.UUID, **values: str) -> None:
    columns = ", ".join(values)
    params = ", ".join(f"CAST(:{k} AS jsonb)" for k in values)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                f"INSERT INTO business_profiles (id, tenant_id, {columns}, created_at, "
                f"updated_at) VALUES (:id, :tid, {params}, now(), now()) "
                "ON CONFLICT (tenant_id) DO UPDATE SET "
                + ", ".join(f"{k} = EXCLUDED.{k}" for k in values)
            ),
            {"id": uuid.uuid4(), "tid": tenant_id, **values},
        )


async def _list(tenant_id: uuid.UUID, **kwargs: Any) -> questions.QuestionList:
    async with tenant_session(tenant_id) as session:
        return await questions.list_questions(session, tenant_id=tenant_id, **kwargs)


async def _owner(tenant_id: uuid.UUID) -> str:
    user_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:id, :email, now(), now())"
            ),
            {"id": user_id, "email": f"{user_id}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:id, :tid, :uid, 'owner', now(), now())"
            ),
            {"id": uuid.uuid4(), "tid": tenant_id, "uid": user_id},
        )
    return f"dev:client:{user_id}"


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


# --- the list -------------------------------------------------------------------------


async def test_one_topic_is_one_question_across_agents_ranked_by_calls() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "How much is the chilli powder?")
    latest = await _gap(tenant_id, agent_id, "What is the price of turmeric?")
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    found = await _list(tenant_id)
    keys = [q.key for q in found.items]
    assert keys.count("pricing") == 1
    pricing = next(q for q in found.items if q.key == "pricing")
    assert pricing.why == "callers" and pricing.callers == 2
    assert pricing.question == questions.TOPIC_QUESTIONS["pricing"]
    assert pricing.latest_call_id == latest
    # Most-asked first: two calls on prices before one on delivery.
    assert keys.index("pricing") < keys.index("delivery")


async def test_practice_and_setup_questions_appear_only_while_nothing_answers_them() -> None:
    tenant_id, _agent_id, _ = await _tenant()
    keys = {q.key: q.why for q in (await _list(tenant_id)).items}
    # Not judged to quote prices yet, so no price question (G1-1).
    assert keys == {"timings": "setup", "location": "setup"}

    await _profile(
        tenant_id,
        hours='{"mon": {"opens": "09:00", "closes": "18:00"}}',
        services='[{"name": "Chilli powder", "price_inr": "120"}]',
    )
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=["The shop is on MG Road, opposite the bus stand."],
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )
        # The profile's priced service is what practice callers needed too (D-849).
        assert await test_conversations.missing_facts(session) == []
    assert (await _list(tenant_id)).items == []


async def test_an_agent_scope_narrows_the_callers_questions_only() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    other = await _list(tenant_id, agent_id=uuid.uuid4())
    assert "delivery" not in {q.key for q in other.items}
    assert {q.why for q in other.items} == {"setup"}


# --- answering and dismissing -----------------------------------------------------------


async def test_answering_saves_a_fact_closes_every_gap_on_the_topic_and_republishes() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    async with tenant_session(tenant_id) as session:
        settled = await questions.answer_question(
            session,
            tenant_id=tenant_id,
            key="delivery",
            answer="We deliver across Hyderabad within two days.",
            saved_by=None,
            client_user_id=None,
            auto_approve=True,
        )
        assert settled.gaps_closed == 1 and settled.fact_id is not None
        origin = (
            await session.execute(
                text("SELECT origin FROM kb_facts WHERE id = :id"), {"id": settled.fact_id}
            )
        ).scalar()
        assert origin == "call_gap"
        status = (
            await session.execute(
                text("SELECT status FROM knowledge_gaps WHERE topic_key = 'delivery'")
            )
        ).scalar()
        assert status == "taught"
        # The facts source got a new version: that is how the next call carries it.
        versions = (
            await session.execute(
                text("SELECT count(*) FROM kb_sources WHERE name = :name"),
                {"name": fact_store.FACTS_SOURCE_NAME},
            )
        ).scalar()
        assert versions == 1
    assert "delivery" not in {q.key for q in (await _list(tenant_id)).items}

    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as again:
            await questions.answer_question(
                session,
                tenant_id=tenant_id,
                key="delivery",
                answer="Twice.",
                saved_by=None,
                client_user_id=None,
                auto_approve=True,
            )
    assert again.value.code == "question_not_open"


async def test_a_short_answer_is_kept_with_the_question_it_answers() -> None:
    """The fact was the answer alone, so "No" to refunds told every agent only "No", and "No"
    to a second question was skipped as already known."""
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Can I get a refund?")
    await _gap(tenant_id, agent_id, "What about the warranty?")
    await _gap(tenant_id, agent_id, "Zumba classes for grandmother Lakshmi?")
    listed = (await _list(tenant_id)).items
    raw = next(q for q in listed if q.key.startswith("q_"))
    # Whoever answers is told which answers have to stand without their question.
    assert [q.key for q in listed if not questions.keeps_the_question(q)] == [raw.key]
    await _answer(tenant_id, "refund", "No")
    await _answer(tenant_id, "warranty", "No")
    await _answer(tenant_id, raw.key, "Yes, on Sundays")
    async with tenant_session(tenant_id) as session:
        facts = [f.text for f in await fact_store.list_facts(session)]
    assert facts == [
        f"{questions.TOPIC_QUESTIONS['refund']} No",
        f"{questions.TOPIC_QUESTIONS['warranty']} No",
        # Words only the caller said are not copied out of their call.
        "Yes, on Sundays",
    ]


async def test_a_dismissed_setup_question_stays_dismissed_until_a_caller_asks_it() -> None:
    tenant_id, agent_id, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await questions.dismiss_question(
            session,
            tenant_id=tenant_id,
            key="location",
            reason="We only take calls; there is no shop.",
            client_user_id=None,
        )
    assert "location" not in {q.key for q in (await _list(tenant_id)).items}
    await _gap(tenant_id, agent_id, "Where is your shop address?")
    asked = next(q for q in (await _list(tenant_id)).items if q.key == "location")
    assert asked.why == "callers" and asked.callers == 1


# --- taking a dismissal back --------------------------------------------------------------


async def _dismiss(tenant_id: uuid.UUID, key: str) -> datetime:
    async with tenant_session(tenant_id) as session:
        settled = await questions.dismiss_question(
            session, tenant_id=tenant_id, key=key, reason="Not ours.", client_user_id=None
        )
    assert settled.dismissed_at is not None
    return settled.dismissed_at


async def _undo(tenant_id: uuid.UUID, key: str, at: datetime) -> questions.Reopened:
    async with tenant_session(tenant_id) as session:
        return await questions.undo_dismissal(
            session, tenant_id=tenant_id, key=key, dismissed_at=at
        )


async def _answer(tenant_id: uuid.UUID, key: str, answer: str) -> None:
    async with tenant_session(tenant_id) as session:
        await questions.answer_question(
            session,
            tenant_id=tenant_id,
            key=key,
            answer=answer,
            saved_by=None,
            client_user_id=None,
            auto_approve=True,
        )


async def _gap_rows(tenant_id: uuid.UUID, key: str) -> dict[uuid.UUID, tuple[str, str | None]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT agent_id, status, resolution FROM knowledge_gaps WHERE topic_key = :k"),
            {"k": key},
        )
        return {r.agent_id: (r.status, r.resolution) for r in rows}


async def _second_agent(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> uuid.UUID:
    """Another agent of the account, copied from its first one."""
    other = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        columns = [
            str(c)
            for c in (
                await session.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_name = 'agents' AND is_generated = 'NEVER' "
                        "AND column_name NOT IN ('id', 'name', 'engine_agent_id')"
                    )
                )
            ).scalars()
        ]
        kept = ", ".join(columns)
        await session.execute(
            text(
                f"INSERT INTO agents (id, name, {kept}) "
                f"SELECT :new, 'Second', {kept} FROM agents WHERE id = :old"
            ),
            {"new": other, "old": agent_id},
        )
    return other


async def test_an_undone_dismissal_brings_the_question_back_as_it_was() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    await _gap(tenant_id, agent_id, "Do you deliver to Miyapur?")
    before = next(q for q in (await _list(tenant_id)).items if q.key == "delivery")
    at = await _dismiss(tenant_id, "delivery")
    assert "delivery" not in {q.key for q in (await _list(tenant_id)).items}

    undone = await _undo(tenant_id, "delivery", at)
    assert undone.changed and undone.gaps_reopened == 1
    assert next(q for q in (await _list(tenant_id)).items if q.key == "delivery") == before
    assert await _gap_rows(tenant_id, "delivery") == {agent_id: ("open", None)}

    # A second press is one undo.
    again = await _undo(tenant_id, "delivery", at)
    assert not again.changed and again.gaps_reopened == 0


async def test_a_question_asked_again_meanwhile_comes_back_with_the_new_calls_counted() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    at = await _dismiss(tenant_id, "delivery")
    await _gap(tenant_id, agent_id, "Do you deliver to Miyapur?")
    # The client said it is not theirs to answer, so the call alone does not reopen it.
    assert "delivery" not in {q.key for q in (await _list(tenant_id)).items}
    await _undo(tenant_id, "delivery", at)
    assert next(q for q in (await _list(tenant_id)).items if q.key == "delivery").callers == 2


async def test_an_undo_reopens_only_what_that_dismissal_closed() -> None:
    """Two agents' gaps on one topic, dismissed at two times: each undo is its own."""
    tenant_id, first, _ = await _tenant()
    second = await _second_agent(tenant_id, first)
    await _gap(tenant_id, first, "Do you deliver to Kukatpally?")
    earlier = await _dismiss(tenant_id, "delivery")
    await _gap(tenant_id, second, "Do you deliver to Miyapur?")
    later = await _dismiss(tenant_id, "delivery")

    undone = await _undo(tenant_id, "delivery", later)
    assert undone.gaps_reopened == 1
    assert await _gap_rows(tenant_id, "delivery") == {
        first: ("dismissed", "Not ours."),
        second: ("open", None),
    }
    # The earlier dismissal still stands on its own record, and can still be taken back.
    assert (await _undo(tenant_id, "delivery", earlier)).gaps_reopened == 1
    assert {status for status, _ in (await _gap_rows(tenant_id, "delivery")).values()} == {"open"}


async def test_an_answer_given_since_stands_and_the_undo_is_refused() -> None:
    tenant_id, first, _ = await _tenant()
    second = await _second_agent(tenant_id, first)
    await _gap(tenant_id, first, "Do you deliver to Kukatpally?")
    at = await _dismiss(tenant_id, "delivery")
    # Another agent's caller asks, and the owner answers for every agent.
    await _gap(tenant_id, second, "Do you deliver to Miyapur?")
    await _answer(tenant_id, "delivery", "Yes, across Hyderabad.")
    with pytest.raises(ProblemError) as refused:
        await _undo(tenant_id, "delivery", at)
    assert refused.value.code == "question_not_waiting"
    assert await _gap_rows(tenant_id, "delivery") == {
        first: ("dismissed", "Not ours."),
        second: ("taught", "Yes, across Hyderabad."),
    }


async def test_a_dismissal_after_an_answer_leaves_the_answer_on_record() -> None:
    """Answered, asked again and then dismissed: the undo puts back the open gap and the
    earlier answer is still what the account settled."""
    tenant_id, first, _ = await _tenant()
    second = await _second_agent(tenant_id, first)
    await _gap(tenant_id, first, "Do you deliver to Kukatpally?")
    await _answer(tenant_id, "delivery", "Yes, across Hyderabad.")
    await _gap(tenant_id, second, "Do you deliver to Miyapur?")
    at = await _dismiss(tenant_id, "delivery")
    assert (await _undo(tenant_id, "delivery", at)).gaps_reopened == 1
    async with tenant_session(tenant_id) as session:
        settled = (await session.execute(text("SELECT settled FROM teach_questions"))).scalar()
    assert settled == "answered"


async def test_a_setup_question_comes_back_unless_the_business_has_told_us_since() -> None:
    tenant_id, _agent_id, _ = await _tenant()
    at = await _dismiss(tenant_id, "location")
    assert (await _undo(tenant_id, "location", at)).changed
    assert "location" in {q.key for q in (await _list(tenant_id)).items}

    at = await _dismiss(tenant_id, "location")
    await _profile(tenant_id, branches='[{"label": "Main", "address": "MG Road"}]')
    with pytest.raises(ProblemError) as refused:
        await _undo(tenant_id, "location", at)
    assert refused.value.code == "question_not_waiting"
    # Refused whole: the dismissal is still on record.
    async with tenant_session(tenant_id) as session:
        assert await questions.latest_dismissal(session, "location") == at


async def test_two_people_dismissing_at_once_are_one_dismissal() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    ended = await asyncio.gather(
        _dismiss(tenant_id, "delivery"), _dismiss(tenant_id, "delivery"), return_exceptions=True
    )
    refused = [one for one in ended if isinstance(one, ProblemError)]
    assert [r.code for r in refused] == ["question_not_open"]
    at = next(one for one in ended if isinstance(one, datetime))
    assert (await _undo(tenant_id, "delivery", at)).gaps_reopened == 1


async def test_a_neighbour_cannot_undo_a_dismissal() -> None:
    """HARD RULE 1: the same key and instant under another account touches nothing of ours."""
    tenant_id, agent_id, _ = await _tenant()
    neighbour, _n_agent, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    at = await _dismiss(tenant_id, "delivery")
    with pytest.raises(ProblemError):
        await _undo(neighbour, "delivery", at)
    assert await _gap_rows(tenant_id, "delivery") == {agent_id: ("dismissed", "Not ours.")}


async def test_the_undo_route_takes_the_dismissals_own_answer_and_is_audited_once() -> None:
    tenant_id, agent_id, slug = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    headers = {"Authorization": f"Bearer {await _owner(tenant_id)}", "X-Org-Slug": slug}
    path = "/v1/teach/questions/delivery/dismiss"
    async with _client() as http:
        dismissed = await http.post(path, headers=headers, json={})
        named = {"dismissed_at": dismissed.json()["dismissed_at"]}
        undone = await http.post(f"{path}/undo", headers=headers, json=named)
        again = await http.post(f"{path}/undo", headers=headers, json=named)
        await _answer(tenant_id, "delivery", "Yes, across Hyderabad.")
        late = await http.post(f"{path}/undo", headers=headers, json=named)
    assert undone.status_code == 200, undone.text
    assert undone.json() == {"key": "delivery", "gaps_reopened": 1}
    assert again.json() == {"key": "delivery", "gaps_reopened": 0}
    assert late.status_code == 409 and "answered or removed again since" in late.json()["detail"]
    async with tenant_session(tenant_id) as session:
        audits = (
            await session.execute(
                text(
                    "SELECT action FROM audit_log WHERE tenant_id = :tid "
                    "AND object_type = 'teach_question' ORDER BY created_at"
                ),
                {"tid": tenant_id},
            )
        ).scalars()
    assert list(audits) == ["teach_question.dismiss", "teach_question.dismiss_undone"]


async def test_staff_who_may_not_dismiss_may_not_undo() -> None:
    tenant_id, _agent_id, slug = await _tenant()
    at = await _dismiss(tenant_id, "location")
    token = await _owner(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE memberships SET role = 'staff'"))
    async with _client() as http:
        refused = await http.post(
            "/v1/teach/questions/location/dismiss/undo",
            headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug},
            json={"dismissed_at": at.isoformat()},
        )
    assert refused.status_code == 403


# --- drafts -------------------------------------------------------------------------------


async def test_a_read_queues_one_draft_per_inputs_and_none_without_a_change() -> None:
    tenant_id, _agent_id, _ = await _tenant()
    first = await _list(tenant_id, queue_drafts=True)
    assert all(q.drafting for q in first.items)
    again = await _list(tenant_id, queue_drafts=True)
    assert all(q.drafting for q in again.items)
    assert await _queued(tenant_id) == len(first.items)

    # A new fact changes the inputs, so each draft is queued again exactly once.
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=["We sell only organic spices."],
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )
    await _list(tenant_id, queue_drafts=True)
    assert await _queued(tenant_id) == 2 * len(first.items)

    # Nor do the seconds it takes that fact to reach the agents' knowledge.
    async with tenant_session(tenant_id) as session:
        published = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'publish_kb_source' "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        ).scalars()
    for payload in published.all():
        await publish_kb_source({}, dict(payload))
    await _list(tenant_id, queue_drafts=True)
    assert await _queued(tenant_id) == 2 * len(first.items)


async def _queued(tenant_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(
            (
                await session.execute(
                    text(
                        "SELECT count(*) FROM outbox_messages WHERE job = :job "
                        "AND payload->>'tenant_id' = :tid"
                    ),
                    {"job": questions.DRAFT_JOB, "tid": str(tenant_id)},
                )
            ).scalar_one()
        )


def test_a_draft_is_kept_only_with_a_source_that_exists() -> None:
    sources = [questions.Source("profile", "Your business profile", "Hours: Mon 09:00-18:00")]
    grounded = draft_worker.parse_draft({"answer": " We open at 9. ", "source": 1}, sources)
    assert grounded is not None and grounded.answer == "We open at 9."
    assert grounded.source is sources[0]
    with pytest.raises(UnusableAnswerError):
        draft_worker.parse_draft({"answer": "We open at 9.", "source": 7}, sources)
    unsourced = draft_worker.parse_draft({"answer": "We open at 9.", "source": None}, sources)
    assert unsourced is not None and unsourced.answer is None
    empty = draft_worker.parse_draft({"answer": None, "source": None}, sources)
    assert empty is not None and empty.answer is None


def test_a_draft_with_a_figure_its_source_does_not_hold_is_not_used() -> None:
    """A-21: the cited source is checked, not only named."""
    sources = [questions.Source("profile", "Your business profile", "Hours: Mon 09:00-18:00")]
    for invented in ("We open at 8.", "It costs ₹500."):
        with pytest.raises(UnusableAnswerError) as refused:
            draft_worker.parse_draft({"answer": invented, "source": 1}, sources)
        # The rule goes back to the model for its one repair, never the answer's words.
        assert invented not in refused.value.problems
    kept = draft_worker.parse_draft({"answer": "We are open 9 to 18.", "source": 1}, sources)
    assert kept is not None and kept.answer == "We are open 9 to 18."


async def test_a_script_that_states_the_hours_and_address_is_not_asked_them_again() -> None:
    """A-20: coverage reads the agent's own script, not only facts and documents."""
    tenant_id, agent_id, _ = await _tenant()
    from apps.api.agents import script_builder
    from whyb_shared.call_script import CallScript

    async with tenant_session(tenant_id) as session:
        await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=CallScript(
                schema_version=2,
                goal="Answer callers.",
                business_line="We are open 9am to 8pm, on MG Road near the bus stand.",
            ),
            notes=None,
            created_by=None,
        )
    keys = {q.key for q in (await _list(tenant_id)).items}
    assert "timings" not in keys and "location" not in keys


async def test_the_worker_stores_a_grounded_draft_and_the_list_offers_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent_id, _ = await _tenant()
    await _profile(tenant_id, branches='[{"label": "Main", "address": "MG Road"}]')
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=["Chilli powder is 120 rupees for 250 g."],
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )
        # Prices are known now; only the hours question is left.
    listed = await _list(tenant_id, queue_drafts=True)
    assert [q.key for q in listed.items] == ["timings"]
    async with tenant_session(tenant_id) as session:
        fingerprint = (
            await session.execute(
                text("SELECT inputs_hash FROM teach_questions WHERE question_key = 'timings'")
            )
        ).scalar_one()

    seen: dict[str, str] = {}

    async def fake_ask_json(description: str, instruction: str, **kwargs: Any) -> Any:
        seen["prompt"] = description
        assert kwargs["gemini_only"] is True
        value = kwargs["parse"]({"answer": "Open every day, near MG Road.", "source": 1})
        return JsonAnswer(value=value, capability=cast(Any, _Capability()), model="fake")

    class _Capability:
        available = True
        reason = None
        disclosure = None

    class _Leg:
        serves_dashboard = True

    async def no_meter(*args: Any, **kwargs: Any) -> None:
        return None

    monkeypatch.setattr(draft_worker, "ask_json", fake_ask_json)
    monkeypatch.setattr(draft_worker, "google_assist_leg", lambda: _Leg())
    monkeypatch.setattr(crm_assist, "meter_assist", no_meter)
    monkeypatch.setattr(crm_assist, "meter_earlier", no_meter)

    async def allowed(session: Any, *, tenant_id: uuid.UUID) -> None:
        return None

    monkeypatch.setattr(draft_worker, "require_ai_assist", allowed)
    outcome = await draft_worker.draft_teach_question(
        {},
        {"tenant_id": str(tenant_id), "question_key": "timings", "inputs_hash": fingerprint},
    )
    assert outcome == "drafted"
    assert "When are you open?" in seen["prompt"]
    async with tenant_session(tenant_id) as session:
        stored = (
            await session.execute(
                text(
                    "SELECT draft_status, draft FROM teach_questions WHERE question_key = 'timings'"
                )
            )
        ).one()
    assert tuple(stored) == ("ready", "Open every day, near MG Road.")
    # A setup question the business's own words answer is not asked (G5-6).
    assert (await _list(tenant_id)).items == []

    # The same job delivered twice does nothing the second time.
    again = await draft_worker.draft_teach_question(
        {},
        {"tenant_id": str(tenant_id), "question_key": "timings", "inputs_hash": fingerprint},
    )
    assert again == "stale"


async def test_a_long_list_of_facts_never_crowds_out_the_file_that_answers() -> None:
    tenant_id, _agent_id, _token = await _tenant()
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=[f"Course number {n} runs in the evening." for n in range(60)]
            + ["The refund window is seven days."],
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )
        source_id = uuid.uuid4()
        await session.execute(
            text(
                "INSERT INTO kb_sources (id, tenant_id, name, kind, status, is_active, "
                "published_at, version) VALUES (:id, :t, 'Policy', 'text', 'approved', true, "
                "now(), 1)"
            ),
            {"id": source_id, "t": tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO kb_documents (id, tenant_id, source_id, idx, title, content) "
                "VALUES (:id, :t, :s, 0, 'Policy', 'Refunds and returns: give us the bill.')"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "s": source_id},
        )
        question = questions._asked("refund", "Refunds", "practice")
        found = await questions.draft_sources(session, tenant_id=tenant_id, question=question)
    assert len(found) <= questions.MAX_SOURCES
    assert [s.label for s in found if s.kind == "file"] == ["Policy"]
    assert any("refund window" in s.text for s in found if s.kind == "fact")


async def test_a_draft_never_quotes_an_answer_the_owner_took_back_or_corrected() -> None:
    """The old answer stayed a source beside the fact it became, so a draft could offer the
    price the owner had just corrected, or hide a question only a removed fact answered."""
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    old = "We deliver across Hyderabad within two days."

    async def sources() -> list[str]:
        async with tenant_session(tenant_id) as session:
            question = questions._asked("delivery", "Delivery", "callers")
            return [
                s.text
                for s in await questions.draft_sources(
                    session, tenant_id=tenant_id, question=question
                )
            ]

    async with tenant_session(tenant_id) as session:
        settled = await questions.answer_question(
            session,
            tenant_id=tenant_id,
            key="delivery",
            answer=old,
            saved_by=None,
            client_user_id=None,
            auto_approve=True,
        )
    assert settled.fact_id is not None
    assert len([s for s in await sources() if old in s]) == 1
    async with tenant_session(tenant_id) as session:
        await fact_store.update_fact(
            session,
            tenant_id=tenant_id,
            fact_id=settled.fact_id,
            text_value="We deliver across Hyderabad within five days.",
            question=None,
            pinned=None,
            edited_by=None,
            auto_approve=True,
        )
    assert not [s for s in await sources() if old in s]
    assert [s for s in await sources() if "within five days" in s]
    async with tenant_session(tenant_id) as session:
        await fact_store.remove_fact(
            session,
            tenant_id=tenant_id,
            fact_id=settled.fact_id,
            removed_by=None,
            auto_approve=True,
        )
    assert not [s for s in await sources() if "Hyderabad" in s]


async def test_no_draft_without_sources_and_no_model_call(monkeypatch: pytest.MonkeyPatch) -> None:
    # Nothing on file at all: an answered type fact would itself be a source.
    tenant_id, _agent_id, _ = await _tenant(type_facts_answered=False)
    await _list(tenant_id, queue_drafts=True)
    async with tenant_session(tenant_id) as session:
        fingerprint = (
            await session.execute(
                text("SELECT inputs_hash FROM teach_questions WHERE question_key = 'timings'")
            )
        ).scalar_one()

    async def never(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("no model call without a source")

    monkeypatch.setattr(draft_worker, "ask_json", never)
    outcome = await draft_worker.draft_teach_question(
        {},
        {"tenant_id": str(tenant_id), "question_key": "timings", "inputs_hash": fingerprint},
    )
    assert outcome == "no_sources"
    timings = next(q for q in (await _list(tenant_id)).items if q.key == "timings")
    assert timings.draft is None and timings.drafting is False


# --- the routes and the neighbour ---------------------------------------------------------


async def test_the_routes_list_answer_and_dismiss_and_write_audit_rows() -> None:
    tenant_id, agent_id, slug = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")
    token = await _owner(tenant_id)
    headers = {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
    async with _client() as http:
        listed = await http.get(
            "/v1/teach/questions", headers=headers, params={"agent_id": str(agent_id)}
        )
        assert listed.status_code == 200, listed.text
        body = listed.json()
        assert body["open_count"] == len(body["items"]) >= 1
        answered = await http.post(
            "/v1/teach/questions/delivery/answer",
            headers=headers,
            json={"answer": "Yes, across Hyderabad."},
        )
        assert answered.status_code == 200, answered.text
        assert answered.json()["gaps_closed"] == 1
        dismissed = await http.post(
            "/v1/teach/questions/location/dismiss",
            headers=headers,
            json={"reason": "No shop."},
        )
        assert dismissed.status_code == 200, dismissed.text
        unknown = await http.post(
            "/v1/teach/questions/no_such_topic/dismiss", headers=headers, json={}
        )
        assert unknown.status_code == 409
    async with tenant_session(tenant_id) as session:
        audits = (
            await session.execute(
                text(
                    "SELECT action FROM audit_log WHERE tenant_id = :tid "
                    "AND object_type = 'teach_question' ORDER BY created_at"
                ),
                {"tid": tenant_id},
            )
        ).all()
    assert [a[0] for a in audits] == ["teach_question.answer", "teach_question.dismiss"]


async def test_a_neighbour_sees_none_of_the_rows() -> None:
    tenant_id, _agent_id, _ = await _tenant()
    neighbour, _n_agent, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await questions.dismiss_question(
            session, tenant_id=tenant_id, key="location", reason=None, client_user_id=None
        )
    async with tenant_session(neighbour) as session:
        rows = (await session.execute(text("SELECT count(*) FROM teach_questions"))).scalar()
    assert rows == 0
    assert "location" in {q.key for q in (await _list(neighbour)).items}


async def _ready_draft(tenant_id: uuid.UUID, question: questions.Question) -> None:
    """The draft worker's stored outcome for `question`'s current inputs, without a model."""
    async with tenant_session(tenant_id) as session:
        fingerprint = questions.inputs_hash(await questions.inputs_marker(session), question)
        await session.execute(
            text(
                "INSERT INTO teach_questions (id, tenant_id, question_key, inputs_hash, "
                "draft_status, draft, draft_source_kind, draft_source_label, created_at, "
                "updated_at) VALUES (:id, :tid, :key, :hash, 'ready', :draft, 'fact', "
                "'What you taught', now(), now()) ON CONFLICT (tenant_id, question_key) DO "
                "UPDATE SET inputs_hash = EXCLUDED.inputs_hash, draft_status = 'ready', "
                "draft = EXCLUDED.draft, draft_source_kind = 'fact', "
                "draft_source_label = EXCLUDED.draft_source_label"
            ),
            {
                "id": uuid.uuid4(),
                "tid": tenant_id,
                "key": question.key,
                "hash": fingerprint,
                "draft": "We welcome customers from nine to six.",
            },
        )


async def test_hours_said_in_words_the_patterns_miss_are_not_asked_again() -> None:
    """G5-6: hours written in words `_HOURS_PATTERN` does not hear (another language, or
    English without "open" or a digit) are found by the grounded draft, and the setup
    question goes; a caller's question with a draft is still offered for the owner to keep."""
    tenant_id, agent_id, _ = await _tenant()
    await _profile(tenant_id, branches='[{"label": "Main", "address": "MG Road"}]')
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=["We welcome customers from nine to six."],
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )
    await _gap(tenant_id, agent_id, "Do you have parking near the shop?")
    listed = {q.key: q for q in (await _list(tenant_id)).items}
    assert listed["timings"].why == "setup"
    callers = next(q for q in listed.values() if q.why == "callers")

    await _ready_draft(tenant_id, listed["timings"])
    await _ready_draft(tenant_id, callers)
    after = {q.key: q for q in (await _list(tenant_id)).items}
    assert "timings" not in after
    assert after[callers.key].draft == "We welcome customers from nine to six."


# --- the business type's own facts ------------------------------------------------------


async def test_the_business_type_asks_for_its_own_facts_until_the_profile_holds_them() -> None:
    """A shop is asked where it delivers and what it stocks; a fact that answers a caller
    topic is asked under that topic's key, so it is one question with the callers' one."""
    tenant_id, _agent_id, _ = await _tenant(type_facts_answered=False)
    listed = {q.key: q for q in (await _list(tenant_id)).items}
    delivery = listed["delivery"]
    assert (delivery.why, delivery.topic) == ("setup", "Delivery areas")
    assert delivery.question == "Do you deliver, and where?"
    assert {"availability", "refund", "payment"} <= set(listed)

    await _profile(
        tenant_id,
        facts=json.dumps([{"slot": "delivery_areas", "label": "Delivery areas", "value": "5 km"}]),
    )
    after = {q.key for q in (await _list(tenant_id)).items}
    assert "delivery" not in after and "payment" in after


async def test_a_type_fact_with_no_caller_topic_is_asked_under_its_own_key() -> None:
    created = await create_org_with_receptionist(
        name="Bright Minds Tuition",
        slug=f"tq-{uuid.uuid4().hex[:8]}",
        vertical_template="education",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    await accept_agreements(tenant_id)
    listed = {q.key: q for q in (await _list(tenant_id)).items}
    batches = listed[f"{questions.SLOT_KEY_PREFIX}batches"]
    assert batches.question == "When do batches run?"
    # Another type's facts are never asked of it.
    assert "delivery" not in listed and "availability" not in listed


async def test_two_people_answering_one_question_at_once_leave_one_answer() -> None:
    tenant_id, agent_id, _ = await _tenant()
    await _gap(tenant_id, agent_id, "Do you deliver to Kukatpally?")

    async def answers(words: str) -> None:
        async with tenant_session(tenant_id) as session:
            await questions.answer_question(
                session,
                tenant_id=tenant_id,
                key="delivery",
                answer=words,
                saved_by=None,
                client_user_id=None,
                auto_approve=True,
            )

    ended = await asyncio.gather(
        answers("We deliver in two days."), answers("Only in the city."), return_exceptions=True
    )
    refused = [one for one in ended if isinstance(one, ProblemError)]
    assert ended.count(None) == 1 and [r.code for r in refused] == ["question_not_open"]
    async with tenant_session(tenant_id) as session:
        assert len(await fact_store.list_facts(session)) == 1
