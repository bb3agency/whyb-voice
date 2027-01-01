"""The missing answers, from the caller's doubt to the next call that answers it (D-1154).

On the Rytu Khata call of 19 Dec 2026 a customer of a free app said "there is some fee on it,
isn't there"; the agent thanked him and hung up, the only fact said the team would explain, and
nobody was asked for the answer.

FAILS IF: words that only say somebody will explain count as an answer anywhere (the setup
questions, a draft, the owner's own answer); a doubt said as a statement never reaches the
list; one subject is asked twice, or without how many callers raised it; a later call the
answer did not cover is hidden behind it; a saved script's likely questions are not asked, or
come with an answer, or block; or an answered question is not found on the next call.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast, get_args

import pytest
from apps.api.agents import test_conversations
from apps.api.agents.lifecycle import create_agent
from apps.api.copilot import console_reads, question_actions
from apps.api.core.errors import ProblemError
from apps.api.crm import assist as crm_assist
from apps.api.crm.step_progress import (
    StepProgress,
    StepReading,
    Unanswered,
    progress_json,
    read_progress,
    store_progress,
)
from apps.api.db.session import tenant_session
from apps.api.insights import detection
from apps.api.insights import service as gap_service
from apps.api.teach import facts as fact_store
from apps.api.teach import questions
from apps.api.teach.holding import holding_answer, said_in_knowledge
from apps.api.worker import in_call_knowledge
from apps.workers import gap_topics, likely_questions, pipeline, step_progress
from apps.workers import teach_questions as draft_worker
from apps.workers.kb_ingest import publish_kb_source
from apps.workers.redaction import redact
from apps.workers.script_assist import JsonAnswer
from sqlalchemy import text
from tests.conftest import (
    accept_agreements,
    create_org_with_receptionist,
    turn_pip_on_for_tests,
)
from whyb_shared.call_script import CallScript, ConversationStage
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionSchemaSpec

#: The call's own two lines: a doubt with no question word, and the goodbye that answered it.
DOUBT = "దానికి ఏదో ఫీజు పెట్టారు కదండీ."
GOODBYE = "రైతు ఖాతా గురించి అడిగినందుకు thanks అండి, సెలవు."
HOLDING = "About any fee, our team will explain."
REAL = "The app is free. There is no fee to register or to use it."


# --- an answer that holds none ---------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        HOLDING,
        "Our team will explain.",
        "The team will confirm the price.",
        "If they ask the fee, say our team will let them know.",
        "Fees will be shared later.",
        "To be confirmed",
        "We will check and get back.",
        "Please ask our team.",
    ],
)
def test_words_that_only_promise_an_answer_hold_none(said: str) -> None:
    assert holding_answer(said)


@pytest.mark.parametrize(
    "said",
    [
        REAL,
        "The app is free, and our team will explain the plans.",
        "Rs. 500 a month; our team will explain the rest.",
        "Yes, our team will confirm the day.",
        "Callers give a name and a time and our team will confirm.",
        "We deliver across the city.",
        "",
    ],
)
def test_words_that_say_something_are_an_answer(said: str) -> None:
    assert not holding_answer(said)


# --- hearing a doubt said as a statement -----------------------------------------------


class _Turn:
    def __init__(self, speaker: Any, words: str) -> None:
        self.speaker, self.text = speaker, words


def _turns(*lines: tuple[str, str]) -> list[Any]:
    return [_Turn(speaker, words) for speaker, words in lines]


def test_the_calls_doubt_is_heard_only_through_its_readings() -> None:
    turns = _turns(("agent", "Are you using the app now?"), ("caller", DOUBT), ("agent", GOODBYE))
    # No question word and no deflection: the match alone never heard it, which is the fault.
    assert detection.detect_gaps(turns) == []
    (raised,) = detection.detect_gaps(turns, raised={1})
    assert raised.signal == "unanswered_question"
    assert (raised.question_redacted, raised.answer_redacted) == (DOUBT, GOODBYE)
    (judged,) = detection.detect_gaps(turns, unanswered=[(1, 2)])
    assert judged.question_redacted == DOUBT
    # Both readings naming it, one by another piece of the same turn, is one gap.
    split = _turns(("caller", "Hmm sir."), ("caller", DOUBT), ("agent", GOODBYE))
    assert len(detection.detect_gaps(split, raised={1}, unanswered=[(0, 2)])) == 1


def test_the_agents_own_honest_line_is_heard_as_a_question_left_open() -> None:
    """What every agent is told to say with no answer (`engine._what_they_may_say`, D-1153)."""
    turns = _turns(("caller", "Is there a fee?"), ("agent", "The team will share that. Go on?"))
    (gap,) = detection.detect_gaps(turns)
    assert gap.signal == "deferred_channel"


def test_a_doubt_the_agent_answered_is_no_gap() -> None:
    turns = _turns(("caller", "You have put some fee on it."), ("agent", REAL))
    assert detection.detect_gaps(turns, raised={0}) == []


def test_a_doubt_the_call_ended_on_is_kept_with_no_reply() -> None:
    (gap,) = detection.detect_gaps(_turns(("caller", DOUBT)), unanswered=[(0, None)])
    assert gap.answer_redacted == "" and gap.signal == "unanswered_question"


def test_two_questions_in_an_indian_script_are_two_topics() -> None:
    turns = _turns(
        ("caller", DOUBT), ("agent", GOODBYE), ("caller", DOUBT[:12]), ("agent", GOODBYE)
    )
    gaps = detection.detect_gaps(turns, unanswered=[(0, 1), (2, 3)])
    assert len({g.topic_key for g in gaps}) == 2
    assert {g.topic_label for g in gaps} == {detection.GENERAL_TOPIC[1]}
    assert all(g.topic_key.startswith(detection.WORDED_TOPIC_PREFIX) for g in gaps)


def test_the_step_reading_keeps_only_what_the_caller_said() -> None:
    lines = {
        1: ("caller", "Hello."),
        2: ("caller", "There is some fee on it."),
        3: ("agent", "Bye."),
    }
    names, spec = {1: "Why not yet"}, ExtractionSchemaSpec(fields=[])
    raw = {
        "steps": [],
        "unanswered": [
            {"caller_turn": 2, "quote": "some fee on it", "reply_turn": 3},
            {"caller_turn": 2, "quote": "some fee on it", "reply_turn": 1},
            {"caller_turn": 1, "quote": "never said", "reply_turn": 3},
            {"caller_turn": 3, "quote": "Bye.", "reply_turn": -1},
            "junk",
        ],
    }
    found = step_progress.checked(raw, names=names, lines=lines, spec=spec)
    assert found.unanswered == (Unanswered(turn_idx=2, reply_idx=3),)
    assert read_progress(json.loads(progress_json(found))) == found
    # An unnamed reply is the next agent line.
    unnamed = {"unanswered": [{"caller_turn": 2, "quote": "some fee", "reply_turn": -1}]}
    off = step_progress.checked(unnamed, names=names, lines=lines, spec=spec)
    assert off.unanswered == (Unanswered(turn_idx=2, reply_idx=3),)


# --- the account -----------------------------------------------------------------------


async def _tenant() -> tuple[uuid.UUID, uuid.UUID]:
    created = await create_org_with_receptionist(
        name="Field Notebook",
        slug=f"ma-{uuid.uuid4().hex[:8]}",
        vertical_template="online_service",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    await accept_agreements(tenant_id)
    await turn_pip_on_for_tests(tenant_id)
    return tenant_id, uuid.UUID(str(created["agent_id"]))


async def _call(tenant_id: uuid.UUID, agent_id: uuid.UUID, at: datetime | None) -> uuid.UUID:
    call_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) VALUES (:id, :tid, :aid, :ecid, "
                "'outbound', 'completed', :at, now(), now())"
            ),
            {
                "id": call_id,
                "tid": tenant_id,
                "aid": agent_id,
                "ecid": f"ma-{call_id.hex}",
                "at": at or datetime.now(UTC),
            },
        )
    return call_id


async def _finished_call(
    tenant_id: uuid.UUID, agent_id: uuid.UUID, *, at: datetime | None = None
) -> uuid.UUID:
    """The call as the pipeline leaves it for its insights stage: the first reading's moment on
    the doubt, and the step reading's unanswered point."""
    call_id = await _call(tenant_id, agent_id, at)
    transcript = [
        TranscriptTurn(call_id="x", idx=10, speaker="agent", text="Are you using the app now?"),
        TranscriptTurn(call_id="x", idx=11, speaker="caller", text=f"{DOUBT} +91 98765 43210"),
        TranscriptTurn(call_id="x", idx=12, speaker="agent", text=GOODBYE),
    ]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                "moments, created_at, updated_at) VALUES (:id, :tid, :cid, 1, '{}'::jsonb, "
                "CAST(:m AS jsonb), now(), now())"
            ),
            {
                "id": uuid.uuid4(),
                "tid": tenant_id,
                "cid": call_id,
                "m": json.dumps([{"kind": "complaint", "source": "model", "turn_idx": 11}]),
            },
        )
        await store_progress(
            session,
            call_id,
            StepProgress(
                steps=(StepReading(1, "Why not yet", "reached", turn_idx=11),),
                unanswered=(Unanswered(turn_idx=11, reply_idx=12),),
            ),
        )
    raised, pairs = await pipeline._left_unanswered(tenant_id, call_id, transcript)
    assert raised == {1} and pairs == [(1, 2)]
    await gap_service.record_call_gaps(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        turns=[
            detection.RedactedTurn(speaker=t.speaker, text=redact(t.text).text) for t in transcript
        ],
        raised=raised,
        unanswered=pairs,
    )
    return call_id


class _Leg:
    serves_dashboard = True


class _Capability:
    available = True
    reason = None
    disclosure = None


def _model(monkeypatch: pytest.MonkeyPatch, module: Any, answer: dict[str, Any]) -> list[str]:
    asked: list[str] = []

    async def fake_ask_json(description: str, instruction: str, **kwargs: Any) -> Any:
        asked.append(description)
        assert kwargs["gemini_only"]
        value = kwargs["parse"](answer)
        assert value is not None
        return JsonAnswer(value=value, capability=cast(Any, _Capability()), model="fake")

    async def nothing(*args: Any, **kwargs: Any) -> None:
        return None

    monkeypatch.setattr(module, "ask_json", fake_ask_json)
    monkeypatch.setattr(module, "google_assist_leg", lambda: _Leg())
    monkeypatch.setattr(module, "require_ai_assist", nothing)
    for meter in ("meter_assist", "meter_earlier", "meter_refusal"):
        monkeypatch.setattr(crm_assist, meter, nothing)
    return asked


NAMED: dict[str, Any] = {
    "topics": [
        {"n": 1, "key": None, "name": "App fee", "question": "Is there a fee to use the app?"}
    ]
}


async def _name(tenant_id: uuid.UUID, agent_id: uuid.UUID, call_id: uuid.UUID) -> None:
    payload = {"tenant_id": str(tenant_id), "agent_id": str(agent_id), "call_id": str(call_id)}
    assert await gap_topics.name_gap_topics({}, payload) == "named"


async def _items(tenant_id: uuid.UUID) -> list[questions.Question]:
    async with tenant_session(tenant_id) as session:
        return (await questions.list_questions(session, tenant_id=tenant_id)).items


async def _keys(tenant_id: uuid.UUID) -> set[str]:
    return {q.key for q in await _items(tenant_id)}


async def _teach(tenant_id: uuid.UUID, *facts: str) -> None:
    async with tenant_session(tenant_id) as session:
        await fact_store.add_facts(
            session,
            tenant_id=tenant_id,
            texts=list(facts),
            origin="taught",
            teaching_id=None,
            created_by=None,
            auto_approve=True,
        )


async def _answer(tenant_id: uuid.UUID, key: str, answer: str) -> questions.Settled:
    async with tenant_session(tenant_id) as session:
        return await questions.answer_question(
            session,
            tenant_id=tenant_id,
            key=key,
            answer=answer,
            saved_by=None,
            client_user_id=None,
            auto_approve=True,
        )


async def _payloads(tenant_id: uuid.UUID, job: str) -> list[dict[str, Any]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j "
                "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
            ),
            {"j": job, "t": str(tenant_id)},
        )
        return [dict(p) for p in rows.scalars()]


# --- the whole chain -------------------------------------------------------------------


async def test_a_doubt_on_two_agents_calls_is_asked_once_and_answered_on_every_next_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, first_agent = await _tenant()
    async with tenant_session(tenant_id) as session:
        second_agent = await create_agent(
            session,
            tenant_id=tenant_id,
            name="Second",
            direction="outbound",
            language_primary="te-IN",
        )
    # The fact that stood in for an answer on the day.
    await _teach(tenant_id, HOLDING)
    _model(monkeypatch, gap_topics, NAMED)
    for agent_id in (first_agent, second_agent):
        await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id))

    items = await _items(tenant_id)
    assert items[0].key == "t_app_fee"
    asked = [q for q in items if q.why == "callers"]
    assert [(q.key, q.question, q.callers) for q in asked] == [
        ("t_app_fee", "Is there a fee to use the app?", 2)
    ]
    assert set(asked[0].agent_ids) == {first_agent, second_agent}
    # The caller's words, redacted.
    assert asked[0].example is not None and DOUBT in asked[0].example
    assert "43210" not in asked[0].example

    # What stood in for an answer closes nothing.
    with pytest.raises(ProblemError) as refused:
        await _answer(tenant_id, "t_app_fee", "Our team will explain the fee.")
    assert refused.value.code == "answer_says_nothing_yet"
    assert "t_app_fee" in await _keys(tenant_id)

    settled = await _answer(tenant_id, "t_app_fee", REAL)
    assert settled.gaps_closed == 2
    assert "t_app_fee" not in await _keys(tenant_id)
    async with tenant_session(tenant_id) as session:
        # The line that only promised an answer is off every agent.
        assert [f.text for f in await fact_store.list_facts(session)] == [REAL]

    # The publishes the answer promised, run as the worker runs them.
    for payload in await _payloads(tenant_id, "publish_kb_source"):
        await publish_kb_source({}, payload)
    # What either agent asks mid-call is the client's one store.
    found = await in_call_knowledge.search_knowledge(
        tenant_id=tenant_id, question="Is there a fee to use the app?"
    )
    assert found["status"] == "found" and "no fee to register" in found["facts"]
    assert "team will explain" not in found["facts"]


async def test_what_the_call_page_says_went_unanswered_is_asked_when_no_steps_were_read() -> None:
    """An owner who has not turned Pip on gets no step reading. The first reading's mark is on the
    call's page ("Agent could not answer"), so the owner is asked too, in any language's letters."""
    tenant_id, agent_id = await _tenant()
    call_id = await _call(tenant_id, agent_id, None)
    transcript = [
        TranscriptTurn(call_id="x", idx=0, speaker="agent", text="నమస్తే, ఏం కావాలండి?"),
        TranscriptTurn(call_id="x", idx=1, speaker="caller", text="లేడీ డాక్టర్ ఉన్నారా"),
        TranscriptTurn(call_id="x", idx=2, speaker="agent", text="ఆ details నా దగ్గర లేవు అండి."),
        TranscriptTurn(call_id="x", idx=3, speaker="caller", text="hello"),
        TranscriptTurn(call_id="x", idx=4, speaker="agent", text="ఆ వినపడుతుందండి."),
    ]

    async def read(marked: int, progress: StepProgress | None) -> list[str]:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("DELETE FROM call_extractions WHERE call_id = :c"), {"c": call_id}
            )
            await session.execute(
                text(
                    "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                    "moments, created_at, updated_at) VALUES (:id, :t, :c, 1, '{}'::jsonb, "
                    "CAST(:m AS jsonb), now(), now())"
                ),
                {
                    "id": uuid.uuid4(),
                    "t": tenant_id,
                    "c": call_id,
                    "m": json.dumps(
                        [{"kind": "could_not_answer", "source": "model", "turn_idx": marked}]
                    ),
                },
            )
            if progress is not None:
                await store_progress(session, call_id, progress)
        await pipeline._knowledge_gaps_stage(tenant_id, agent_id, call_id, transcript)
        async with tenant_session(tenant_id) as session:
            rows = await session.execute(
                text("SELECT question_redacted FROM knowledge_gap_occurrences WHERE call_id = :c"),
                {"c": call_id},
            )
            return [str(row) for row in rows.scalars()]

    async with tenant_session(tenant_id) as session:
        for turn in transcript:
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted, created_at, updated_at) VALUES (:id, :t, :c, :i, :s, :x, :x, "
                    "now(), now())"
                ),
                {
                    "id": uuid.uuid4(),
                    "t": tenant_id,
                    "c": call_id,
                    "i": turn.idx,
                    "s": turn.speaker,
                    "x": turn.text,
                },
            )
    # Marked on the caller's line or on the agent's reply, it is the same question.
    assert await read(1, None) == ["లేడీ డాక్టర్ ఉన్నారా"]
    assert await read(2, None) == ["లేడీ డాక్టర్ ఉన్నారా"]
    # A hello is no question, and a reading of the steps has the last word.
    assert await read(3, None) == []
    assert await read(1, StepProgress(steps=())) == []


async def test_a_later_call_the_answer_did_not_cover_asks_again_and_a_dismissed_one_does_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    _model(monkeypatch, gap_topics, NAMED)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id))
    await _answer(tenant_id, "t_app_fee", REAL)

    # A call from before the answer, read late, is no sign the answer failed.
    early = datetime.now(UTC) - timedelta(hours=1)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id, at=early))
    assert "t_app_fee" not in await _keys(tenant_id)

    later = datetime.now(UTC) + timedelta(minutes=30)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id, at=later))
    again = next(q for q in await _items(tenant_id) if q.key == "t_app_fee")
    assert again.callers == 3

    async with tenant_session(tenant_id) as session:
        await questions.dismiss_question(
            session, tenant_id=tenant_id, key="t_app_fee", reason=None, client_user_id=None
        )
    last = later + timedelta(hours=1)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id, at=last))
    assert "t_app_fee" not in await _keys(tenant_id)


async def test_a_question_a_model_worded_badly_leaves_the_callers_own_words(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    bad = {"topics": [{**NAMED["topics"][0], "question": "Call 98765 43210 about the fee?"}]}
    _model(monkeypatch, gap_topics, bad)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id))
    asked = next(q for q in await _items(tenant_id) if q.key == "t_app_fee")
    assert asked.question == asked.example
    assert questions.plain_question("No question") is None


async def test_prices_are_still_asked_for_while_a_fact_only_promises_them() -> None:
    tenant_id, _ = await _tenant()
    pattern = test_conversations.PRICE_PATTERN()
    await _teach(tenant_id, "About the price, our team will explain.")
    async with tenant_session(tenant_id) as session:
        assert not await said_in_knowledge(session, pattern, scripts=True)
    await _teach(tenant_id, "The yearly plan is priced at Rs. 500.")
    async with tenant_session(tenant_id) as session:
        assert await said_in_knowledge(session, pattern, scripts=True)


def test_a_draft_that_only_promises_an_answer_is_no_draft() -> None:
    source = questions.Source("fact", "What you taught", HOLDING)
    assert draft_worker.parse_draft({"answer": HOLDING, "source": 1}, [source]).answer is None


async def test_pip_is_told_why_such_an_answer_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, agent_id = await _tenant()
    _model(monkeypatch, gap_topics, NAMED)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id))
    actor = cast(Any, type("A", (), {"tenant_id": tenant_id, "impersonating": False})())
    async with tenant_session(tenant_id) as session:
        with pytest.raises(question_actions.WriteRefusedError, match="real answer"):
            await question_actions._plan_settle(
                session,
                actor,
                {"question_key": "t_app_fee", "answer": HOLDING, "answers_question": True},
            )


async def test_an_answer_on_the_campaigns_own_list_closes_it_everywhere(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    _model(monkeypatch, gap_topics, NAMED)
    await _name(tenant_id, agent_id, await _finished_call(tenant_id, agent_id))
    async with tenant_session(tenant_id) as session:
        assert await questions.close_topic(session, label="App fee", answer=REAL, by=None) == 1
        assert await questions.close_topic(session, label="App fee", answer=REAL, by=None) == 0
    assert "t_app_fee" not in await _keys(tenant_id)


# --- asked before the script is live ----------------------------------------------------


def _script() -> CallScript:
    return CallScript(
        schema_version=2,
        goal="Help registered people start using the app.",
        opening_line="Hello, this is Asha from Field Notebook. Is now a good time?",
        stages=[
            ConversationStage(id="why", name="Why not yet", instruction="Ask what stopped them.")
        ],
    )


LIKELY: dict[str, Any] = {
    "questions": [
        {"key": None, "name": "App fee", "question": "Does the app cost anything to use?"},
        {"key": None, "name": "Data safety", "question": "Who can see what people write in it?"},
        {"key": None, "name": "App fee", "question": "Is there a fee?"},
        {"key": None, "name": "Plan 2", "question": "What is plan 2?"},
    ]
}


async def _campaign(
    tenant_id: uuid.UUID, agent_id: uuid.UUID, *, script: bool = False
) -> dict[str, Any]:
    """A draft campaign; its likely-questions job payload."""
    from apps.api.campaigns import workspace

    campaign_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status, "
                "goal, main_task) VALUES (:id, :t, :a, 'App set-up', 'service', 'draft', "
                "'They use the app', 'Find out why they have not started. Phone 98765 43210.')"
            ),
            {"id": campaign_id, "t": tenant_id, "a": agent_id},
        )
        if script:
            await workspace.save_script(session, campaign_id, _script(), author="owner")
    return {"tenant_id": str(tenant_id), "kind": "campaign", "holder_id": str(campaign_id)}


async def test_saving_a_script_asks_the_owner_for_what_its_callers_will_want(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    payload = await _campaign(tenant_id, agent_id, script=True)
    assert await _payloads(tenant_id, questions.LIKELY_JOB) == [payload]
    asked = _model(monkeypatch, likely_questions, LIKELY)
    assert await likely_questions.find_likely_questions({}, payload) == "found_2"
    # The whole call is read, without a number somebody could be phoned on.
    assert "Ask what stopped them." in asked[0] and "Find out why" in asked[0]
    assert "43210" not in asked[0]

    items = await _items(tenant_id)
    assert items[0].why == "likely"
    assert [(q.question, q.rank, q.draft) for q in items if q.why == "likely"] == [
        ("Does the app cost anything to use?", 1, None),
        ("Who can see what people write in it?", 2, None),
    ]

    await _answer(tenant_id, "t_app_fee", REAL)
    asked.clear()
    assert await likely_questions.find_likely_questions({}, payload) == "found_2"
    assert "Does the app cost anything to use?" in asked[0]
    # Answered stays answered, and the next reading of the script replaces this one.
    assert [q.key for q in await _items(tenant_id) if q.why == "likely"] == ["t_data_safety"]
    _model(monkeypatch, likely_questions, {"questions": []})
    assert await likely_questions.find_likely_questions({}, payload) == "found_0"
    assert "t_data_safety" not in await _keys(tenant_id)


async def test_a_finished_campaigns_likely_questions_leave_the_list() -> None:
    tenant_id, agent_id = await _tenant()
    payload = await _campaign(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await questions.store_likely(
            session,
            tenant_id=tenant_id,
            holder_id=uuid.UUID(payload["holder_id"]),
            found=[questions.Likely("t_app_fee", "App fee", "Does the app cost anything?")],
        )
    assert "t_app_fee" in await _keys(tenant_id)
    ours, _ = await _tenant()
    async with tenant_session(ours) as session:
        # A neighbour's row is nobody else's (hard rule 1).
        seen = await session.execute(text("SELECT count(*) FROM teach_questions"))
        assert seen.scalar() == 0
    # A campaign put away calls nobody, and brought back it asks again.
    for put_away, asked in (("now()", False), ("NULL", True)):
        async with tenant_session(tenant_id) as session:
            await session.execute(text(f"UPDATE campaigns SET archived_at = {put_away}"))
        assert ("t_app_fee" in await _keys(tenant_id)) is asked
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE campaigns SET status = 'cancelled'"))
    assert "t_app_fee" not in await _keys(tenant_id)


async def _no(*args: Any, **kwargs: Any) -> bool:
    return False


async def test_a_script_still_being_changed_is_read_once_it_stands(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF each of an owner's saves buys its own reading: every one is a request on the
    client's allowance, and all but the last are about a script already replaced."""
    from apps.api.campaigns import workspace

    tenant_id, agent_id = await _tenant()
    payload = await _campaign(tenant_id, agent_id, script=True)
    holder_id = uuid.UUID(payload["holder_id"])
    asked = _model(monkeypatch, likely_questions, LIKELY)
    tiers: list[Any] = []
    answers = likely_questions.ask_json

    async def _asking(*args: Any, **kwargs: Any) -> Any:
        tiers.append(kwargs["flex"])
        return await answers(*args, **kwargs)

    monkeypatch.setattr(likely_questions, "ask_json", _asking)
    waiting: dict[str, Any] = {}

    async def _enqueue(job: str, body: Any, *, job_id: str, _defer_until: Any) -> None:
        assert job == questions.LIKELY_JOB and body == payload
        waiting.setdefault(job_id, _defer_until)

    monkeypatch.setattr(likely_questions, "enqueue", _enqueue)
    find = likely_questions.find_likely_questions
    # A script just written is read at once: its owner is looking at it for the first time.
    assert await find({}, payload) == "found_2"

    for turn in range(5):
        changed = _script().model_copy(update={"goal": f"Help them start, version {turn}."})
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, holder_id, changed, author="owner")
    jobs = await _payloads(tenant_id, questions.LIKELY_JOB)
    assert len(jobs) == 6
    assert [await find({}, job) for job in jobs[1:]] == ["deferred"] * 5
    assert len(waiting) == 1 and len(asked) == 1

    # The one job left runs when the last save has stood for the whole wait.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE script_versions SET created_at = created_at - "
                "make_interval(secs => :s) WHERE campaign_id = :h"
            ),
            {"s": likely_questions.SETTLE_S, "h": holder_id},
        )
    assert await find({}, payload) == "found_2"
    assert len(asked) == 2 and "version 4" in asked[1]
    # Nobody waits on the second reading, so it asks on the half-price tier; the first does not.
    assert [tier is not None for tier in tiers] == [False, True]


async def _refused(*args: Any, **kwargs: Any) -> Any:
    raise ProblemError.conflict("assistant_unavailable", "No model.")


async def test_a_run_that_may_not_or_cannot_ask_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    empty = await _campaign(tenant_id, agent_id)
    payload = await _campaign(tenant_id, agent_id, script=True)
    asked = _model(monkeypatch, likely_questions, LIKELY)
    find = likely_questions.find_likely_questions
    assert await find({}, empty) == "no_script"
    assert await find({}, {**payload, "holder_id": str(uuid.uuid4())}) == "gone"
    assert asked == []
    monkeypatch.setattr(likely_questions, "ask_json", _refused)
    assert await find({}, payload) == "refused"
    no_leg = type("L", (), {"serves_dashboard": False})()
    monkeypatch.setattr(likely_questions, "google_assist_leg", lambda: no_leg)
    assert await find({}, payload) == "no_model"
    monkeypatch.setattr(likely_questions, "require_ai_assist", _refused)
    assert await find({}, payload) == "no_allowance"
    monkeypatch.setattr(likely_questions, "account_content_may_reach_models", _no)
    assert await find({}, payload) == "no_consent"
    assert [q for q in await _items(tenant_id) if q.why == "likely"] == []

    holder_id = uuid.UUID(payload["holder_id"])
    async with tenant_session(tenant_id) as session:
        assert not await questions.queue_likely(session, "campaign", holder_id, None)
        monkeypatch.setattr(questions, "account_content_may_reach_models", _no)
        assert not await questions.queue_likely(session, "campaign", holder_id, _script())


def test_pip_can_say_why_every_kind_of_question_is_asked() -> None:
    assert set(console_reads._WHY_WORDS) == set(get_args(questions.Why))


def test_an_answer_with_no_usable_question_is_asked_again() -> None:
    known = {"pricing": "Pricing"}
    assert likely_questions.parse_likely({"questions": "x"}, known) is None
    assert likely_questions.parse_likely({"questions": ["x"]}, known) is None
    kept = likely_questions.parse_likely(
        {"questions": [{"key": "pricing", "name": "", "question": "What does a visit cost?"}]},
        known,
    )
    assert kept == [questions.Likely("pricing", "Pricing", "What does a visit cost?")]
