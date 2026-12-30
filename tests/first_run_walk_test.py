"""One owner through the first run, out of order and at once: what they said is what the agent,
its first work and its script end up holding, and nothing they gave is lost on the way."""

from __future__ import annotations

import json
import uuid
from typing import Any

import pytest
from apps.api.agents.lead_fields import starting_business_fields
from apps.api.campaigns import workspace
from apps.api.db.session import tenant_session
from apps.api.first_run import later_knowledge, service, work
from apps.api.first_run.later_knowledge import rewrite_first_work
from apps.api.first_run.models import MAX_QUESTION_RUNS
from apps.api.inbound import lines
from apps.api.teach import facts as fact_store
from apps.api.tenancy.business_profile import load_profile
from apps.workers import campaign_script, script_context
from apps.workers import first_run as worker
from sqlalchemy import text
from tests.first_run_reading_test import BRIEF, READ, _part, _question
from tests.first_run_test import _answer, _client, _no_meter, _owner, _run, _tenant
from tests.first_run_work_test import SCRIPT, _no_allowance, _no_voice  # noqa: F401
from whyb_shared.call_script import CallScript


class Writer:
    """The question writer's model: what it answers next, and what it was sent."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.reading: dict[str, Any] = READ
        self.questions: list[dict[str, Any]] = []
        self.sent: list[str] = []

        async def ask(request: str, _instruction: str, **kwargs: Any) -> Any:
            self.sent.append(request)
            return _answer(
                kwargs["parse"]({"reading": self.reading, "questions": list(self.questions)})
            )

        monkeypatch.setattr(worker, "ask_json", ask)
        monkeypatch.setattr(worker, "_meter", _no_meter)

    async def runs(self, tenant_id: uuid.UUID) -> str:
        run = await _run(tenant_id)
        return await worker.write_first_run_questions(
            {},
            {
                "tenant_id": str(tenant_id),
                "run_id": str(run.id),
                "brief_hash": run.questions_brief_hash,
            },
        )


async def _brief(headers: dict[str, str], words: str = BRIEF, job: str = "call_leads") -> Any:
    async with _client() as http:
        saved = await http.put(
            "/v1/first-run/brief", headers=headers, json={"brief": words, "job": job}
        )
    assert saved.status_code == 200, saved.text
    return saved.json()


async def _agent(headers: dict[str, str]) -> Any:
    async with _client() as http:
        made = await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
    assert made.status_code == 200, made.text
    return made.json()


async def _work(headers: dict[str, str], job: str = "call_leads") -> Any:
    async with _client() as http:
        out = await http.post("/v1/first-run/work", headers=headers, json={"job": job})
    assert out.status_code == 200, out.text
    return out.json()


async def _answers(headers: dict[str, str], *answers: dict[str, Any]) -> Any:
    async with _client() as http:
        out = await http.post(
            "/v1/first-run/answers", headers=headers, json={"answers": list(answers)}
        )
    assert out.status_code == 200, out.text
    return out.json()


async def _campaign(tenant_id: uuid.UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT id, main_task AS task, extraction_fields AS notes FROM campaigns")
            )
        ).one()


# ------------------------------------------------------------------ pressing on early


async def test_a_description_read_after_the_work_was_drafted_still_shapes_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an owner who skips the questions while a website is still being read keeps the
    whole description as the goal and a clinic patient's details to note."""
    writer = Writer(monkeypatch)
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await _agent(headers)
    await _work(headers)
    early = await _campaign(tenant_id)
    async with tenant_session(tenant_id) as session:
        standard = await starting_business_fields(session, tenant_id=tenant_id, vertical="clinic")
    assert early.task == BRIEF and len(early.notes) == len(standard) > 0

    assert await writer.runs(tenant_id) == "ready"
    late = await _campaign(tenant_id)
    assert late.task.startswith("Call clinic owners") and "I mean" not in late.task
    assert late.notes == [], "a clinic's patient is not who is called"


async def test_details_the_owner_chose_are_left_when_the_reading_lands(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writer = Writer(monkeypatch)
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await _agent(headers)
    await _work(headers)
    own = [(await _campaign(tenant_id)).notes[0]]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET extraction_fields = CAST(:f AS jsonb)"),
            {"f": json.dumps(own)},
        )
    await writer.runs(tenant_id)
    assert (await _campaign(tenant_id)).notes == own


async def test_a_description_changed_twice_reaches_the_work_both_times(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writer = Writer(monkeypatch)
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await writer.runs(tenant_id)
    await _agent(headers)
    await _work(headers)
    for said in ("Call clinic owners about billing.", "Call clinic owners about stock."):
        writer.reading = {**READ, "task": _part(said, 1)}
        await _brief(headers, f"{BRIEF} {said}")
        await writer.runs(tenant_id)
        assert (await _campaign(tenant_id)).task.startswith(said)


async def test_a_price_put_right_reaches_the_training_pip_wrote() -> None:
    from apps.api.agents import company_training

    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, "We run a hotel. AC room is 1800 a night.")
    await _agent(headers)

    async def training() -> company_training.Training:
        async with tenant_session(tenant_id) as session:
            return await company_training.read_training(session, tenant_id)

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE company_trainings SET training = 'AC room: 1800.', proposal = NULL, "
                "pip_training = 'AC room: 1800.', version = 1"
            )
        )
    await _brief(headers, "We run a hotel. AC room is 2000 a night.")
    now = await training()
    assert "2000" in now.overview and now.proposal is not None, "written again from the new words"

    async with tenant_session(tenant_id) as session:
        await company_training.save_overview(session, tenant_id, "The owner's own overview.")
    await _brief(headers, "We run a hotel. AC room is 2200 a night.")
    assert (await training()).overview == "The owner's own overview."


# ------------------------------------------------------------------ asked again


async def test_what_was_understood_stays_when_the_questions_cannot_be_written_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The description did not change, so what it said did not either."""
    writer = Writer(monkeypatch)
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await writer.runs(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE first_runs SET question_runs = :n"), {"n": MAX_QUESTION_RUNS}
        )
    # The job changed, so the questions are asked again, now the fixed ones.
    again = await _brief(headers, job="answer_calls")
    assert again["questions"]["status"] == "ready"
    assert again["understood"]["people"] == "clinic owners"


async def test_a_description_is_read_each_time_it_changes_up_to_ten_times() -> None:
    """The fourth change was never read, so what the calls asked for was the business type's own.
    The bound is on our cost: the same words are not read twice, and the eleventh change gets the
    fixed questions."""
    tenant_id = await _tenant("clinic")
    for change in range(1, 12):
        async with tenant_session(tenant_id) as session:
            words = f"We sell software to clinics. Ring clinic owners about version {change}."
            state = await service.save_brief(session, tenant_id=tenant_id, brief=words)
            assert (await service.save_brief(session, tenant_id=tenant_id, brief=words)) == state
        assert state.questions_status == ("writing" if change <= 10 else "ready"), change
    async with tenant_session(tenant_id) as session:
        runs = await session.scalar(text("SELECT question_runs FROM first_runs"))
        asked = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = :j AND payload->>'tenant_id' = :t"
            ),
            {"j": service.QUESTIONS_JOB, "t": str(tenant_id)},
        )
    assert (runs, asked) == (10, 10)


async def test_answers_are_kept_and_never_shown_under_a_new_question(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an answer given before a file was added is lost, or comes back as the answer to
    the new question that has its old id."""
    writer = Writer(monkeypatch)
    writer.questions = [_question("What must it never promise?")]
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    words = "Ring clinics about video consulting. Get them to take a demo. Ask what they use now."
    await _brief(headers, words)
    await writer.runs(tenant_id)
    await _answers(
        headers,
        {"id": "q1", "text": "Never promise a discount."},
        {"id": "value", "text": "We serve 40 clinics."},
    )

    writing = await _brief(headers, words, "answer_calls")
    assert writing["questions"]["status"] == "writing"
    assert writing["questions"]["answers"] == [], "the old answers have no question yet"
    async with _client() as http:
        polled = (await http.get("/v1/first-run", headers=headers)).json()["questions"]
        late = await http.post(
            "/v1/first-run/answers",
            headers=headers,
            json={"answers": [{"id": "q1", "text": "Never promise a discount."}]},
        )
    assert (polled["status"], polled["items"], polled["answers"]) == ("writing", [], [])
    assert late.status_code == 422, "an old id names no question while the new are written"
    writer.questions = [_question("What does a clinic pay each month?")]
    await writer.runs(tenant_id)
    async with _client() as http:
        shown = (await http.get("/v1/first-run", headers=headers)).json()["questions"]
    assert {a["id"]: (a["words"], a["earlier"]) for a in shown["answers"]} == {
        "value": ("We serve 40 clinics.", True)
    }

    await _answers(headers, {"id": "q1", "text": "Rs 900."})
    await _agent(headers)
    line_id = uuid.UUID((await _work(headers, "answer_calls"))["line_id"])
    async with tenant_session(tenant_id) as session:
        task = (await lines.read_line(session, line_id)).main_task
        pinned = "\n".join(f.text for f in await fact_store.list_facts(session, pinned=True))
    for said in ("Never promise a discount.", "We serve 40 clinics.", "Rs 900."):
        assert task.count(said) == 1, said
    assert "Never promise a discount." in pinned and "We serve 40 clinics." in pinned


# ------------------------------------------------------------------ knowledge


async def test_a_typed_note_is_read_by_the_question_and_the_script_writer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writer = Writer(monkeypatch)
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    async with _client() as http:
        noted = await http.post(
            "/v1/kb/facts",
            headers=headers,
            json={
                "text": "Parking is free. Call 98480 22338.",
                "question": None,
                "pinned": False,
            },
        )
    assert noted.status_code in (200, 201), noted.text
    await _brief(headers)
    await writer.runs(tenant_id)
    assert "Parking is free." in writer.sent[0] and "98480 22338" not in writer.sent[0]
    await _agent(headers)
    campaign_id = uuid.UUID((await _work(headers))["campaign_id"])
    context = await script_context.holder_context(tenant_id, "campaign", campaign_id)
    assert "Parking is free." in context.grounding + " ".join(context.brief.facts)


async def test_a_rule_in_the_description_is_one_the_script_is_held_to() -> None:
    """FAILS IF: a pinned rule with no question is read as "None Never offer a discount"."""
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, "We sell flats in Kondapur. Never offer a discount.")
    await _agent(headers)
    campaign_id = uuid.UUID((await _work(headers))["campaign_id"])
    context = await script_context.holder_context(tenant_id, "campaign", campaign_id)
    assert not any(fact.startswith("None") for fact in context.brief.facts)
    assert [rule.kind for rule in context.lint().owner_rules] == ["discount"]


async def _pip_wrote(tenant_id: uuid.UUID, line_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        line = await lines.read_line(session, line_id)
        assert line.proposal is not None
        holder = campaign_script._line(tenant_id, line_id, line.proposal.id)
        await campaign_script._store(session, holder, {"status": "ready"})
        await campaign_script._save_if_asked(session, holder, SCRIPT)


async def test_knowledge_read_while_the_first_script_is_written_writes_it_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a file still being read when the owner presses on never reaches the script,
    because the script was already being written when the file was read."""
    Writer(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers, job="answer_calls")
    await _agent(headers)
    line_id = uuid.UUID((await _work(headers, "answer_calls"))["line_id"])
    async with tenant_session(tenant_id) as session:
        # Not started yet: it reads the new knowledge itself.
        assert not await rewrite_first_work(session, tenant_id=tenant_id)
    assert not await later_knowledge.rewrite_if_owed(tenant_id)
    async with tenant_session(tenant_id) as session:
        line = await lines.read_line(session, line_id)
        assert line.proposal is not None
    holder = campaign_script._line(tenant_id, line_id, line.proposal.id)
    assert await campaign_script._claim(holder, {})
    async with tenant_session(tenant_id) as session:
        assert not await rewrite_first_work(session, tenant_id=tenant_id)
    assert not await later_knowledge.rewrite_if_owed(tenant_id), "still being written"
    await _pip_wrote(tenant_id, line_id)

    assert await later_knowledge.rewrite_if_owed(tenant_id)
    async with tenant_session(tenant_id) as session:
        ask = await session.scalar(text("SELECT script_proposal->'ask' FROM inbound_lines"))
        assert "rewrite" in ask
        await session.execute(text("UPDATE inbound_lines SET script_proposal = NULL"))
    assert not await later_knowledge.rewrite_if_owed(tenant_id), "once"


async def test_work_taking_calls_is_left_alone_and_the_draft_beside_it_is_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    Writer(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers)
    await _agent(headers)
    campaign_id = uuid.UUID((await _work(headers))["campaign_id"])
    line_id = uuid.UUID((await _work(headers, "answer_calls"))["line_id"])
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
        script = CallScript(opening_line="Hello, this is Asha.")
        await workspace.save_script(session, campaign_id, script, author="pip_draft", reason="x")
        await session.execute(text("UPDATE campaigns SET status = 'running'"))
    await _pip_wrote(tenant_id, line_id)
    async with tenant_session(tenant_id) as session:
        assert await rewrite_first_work(session, tenant_id=tenant_id)
        assert (await session.scalar(text("SELECT script_proposal FROM campaigns"))) is None
        assert (await session.scalar(text("SELECT script_proposal FROM inbound_lines"))) is not None


# ------------------------------------------------------------------ closing the browser


async def test_the_job_picked_is_still_known_once_the_agent_is_made(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The browser closed between the agent and its work: the owner is not asked again."""
    Writer(monkeypatch)
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    await _brief(headers)
    assert (await _agent(headers))["jobs"] == ["call_leads"]


def test_a_long_description_cut_to_fit_is_still_the_first_runs() -> None:
    from types import SimpleNamespace

    from apps.api.first_run.changed_words import _task_now

    long = ("We sell flats in Kondapur and answer every call. " * 90)[:3999]
    said = [{"id": "value", "prompt": "One thing?", "text": "Open since 1998."}]
    before = SimpleNamespace(brief=long, reading={}, answers=said)
    held = work.main_task_of(before, "answer_calls")
    now = SimpleNamespace(brief="We sell plots now.", reading={}, answers=said)
    task = _task_now(held, before=before, now=now, job="answer_calls")
    assert task is not None and task.startswith("We sell plots now.") and "1998" in task


async def test_an_empty_description_saved_again_keeps_the_answers() -> None:
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        state = await service.save_brief(session, tenant_id=tenant_id, brief="")
        assert state.questions
        await service.answer_questions(
            session,
            tenant_id=tenant_id,
            answers=[service.GivenAnswer(id="value", text="Open since 1998.")],
            user_id=None,
        )
        again = await service.save_brief(session, tenant_id=tenant_id, brief="")
    assert [a["text"] for a in again.answers] == ["Open since 1998."]


# ------------------------------------------------------------------ changing their mind


async def _profile_faqs(tenant_id: uuid.UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        return [faq.answer for faq in (await load_profile(session, tenant_id=tenant_id)).faqs]


async def test_an_answer_taken_back_leaves_every_place_it_reached(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an owner goes back and skips, or empties, an answer they gave, and the agent
    goes on saying it: it stayed on the run, in the goal, among the pinned facts and in
    Business details, with no way on the screen to take it out."""
    writer = Writer(monkeypatch)
    writer.questions = [
        _question("How long is the free setup?"),
        _question("Do you deliver?") | {"maps_to": "facts"},
        _question("What must it never do?"),
    ]
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    assert await writer.runs(tenant_id) == "ready"
    async with _client() as http:
        run = (await http.get("/v1/first-run", headers=headers)).json()
    ids = {q["prompt"]: q["id"] for q in run["questions"]["items"]}
    setup, deliver, never = (ids[q["prompt"]] for q in writer.questions)
    await _answers(
        headers,
        {"id": setup, "text": "Three weeks."},
        {"id": deliver, "text": "Free in Kukatpally."},
        {"id": never, "text": "Never offer a discount."},
    )
    await _agent(headers)
    await _work(headers)
    assert "Three weeks." in (await _campaign(tenant_id)).task
    assert await _profile_faqs(tenant_id) == ["Free in Kukatpally."]

    async with _client() as http:
        out = await http.post(
            "/v1/first-run/answers",
            headers=headers,
            json={"answers": [], "taken_back": [setup, deliver, never]},
        )
    assert out.status_code == 200, out.text
    assert out.json()["questions"]["answers"] == []
    assert "Three weeks." not in (await _campaign(tenant_id)).task
    assert "discount" not in (await _campaign(tenant_id)).task
    assert await _profile_faqs(tenant_id) == []
    async with tenant_session(tenant_id) as session:
        pinned = [fact.text for fact in await fact_store.list_facts(session) if fact.pinned]
    assert not [fact for fact in pinned if "discount" in fact]


async def test_what_the_owner_has_said_another_way_since_is_not_taken_with_the_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writer = Writer(monkeypatch)
    writer.questions = [_question("Do you deliver?") | {"maps_to": "facts"}]
    tenant_id = await _tenant("retail")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await writer.runs(tenant_id)
    await _answers(headers, {"id": "q1", "text": "Free in Kukatpally."})
    async with _client() as http:
        await http.patch(
            "/v1/business-profile",
            headers=headers,
            json={"faqs": [{"question": "Do you deliver?", "answer": "Everywhere, Rs 60."}]},
        )
        await http.post(
            "/v1/first-run/answers", headers=headers, json={"answers": [], "taken_back": ["q1"]}
        )
    assert await _profile_faqs(tenant_id) == ["Everywhere, Rs 60."]


async def test_a_tab_left_open_cannot_answer_a_question_it_never_showed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """New questions take the old ones' ids, so an old tab's answer to "How long is the free
    setup?" would be filed under "Do you train the staff?" and said to callers as that."""
    writer = Writer(monkeypatch)
    writer.questions = [_question("Do you train the staff?")]
    tenant_id = await _tenant("clinic")
    headers = await _owner(tenant_id)
    await _brief(headers)
    await writer.runs(tenant_id)
    old = {"id": "q1", "prompt": "How long is the free setup?", "text": "Three weeks."}
    async with _client() as http:
        refused = await http.post("/v1/first-run/answers", headers=headers, json={"answers": [old]})
        assert refused.status_code == 422, refused.text
        assert refused.json()["type"].endswith("first_run_answer_mismatch")
        run = (await http.get("/v1/first-run", headers=headers)).json()
    assert run["questions"]["answers"] == []
    await _answers(headers, old | {"prompt": "Do you train the staff?", "text": "Yes, one hour."})
