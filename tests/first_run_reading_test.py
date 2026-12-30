"""The owner's description is read once, and everything written from it follows (D-1350)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.agents.business_fit import UNKNOWN, business_fit
from apps.api.db.session import tenant_session
from apps.api.first_run import work
from apps.api.first_run.questions import Given, QuestionWords
from apps.api.first_run.reading import NOTHING_READ, numbered, read_out, stored_reading
from apps.api.tenancy.business_profile import Profile
from apps.workers import first_run as worker
from apps.workers import script_context
from sqlalchemy import text
from tests.first_run_test import _answer, _client, _no_meter, _owner, _run, _tenant

#: Dictated: what it is, whom it serves and the job, in one breath.
BRIEF = (
    "Asha Tech is a health tech company which does all the tech for clinics. I mean consulting "
    "and all through video. But the task now is to market Asha Tech to clinic owners and get "
    "them to take a demo."
)


def _part(words: str, *lines: int) -> dict[str, Any]:
    return {"from": list(lines), "text": words}


READ = {
    "business": _part("A health technology company.", 1),
    "offer": _part("Video consulting software for clinics.", 1, 2),
    "buyers": _part("Clinics.", 1),
    "people": _part("clinic owners", 3),
    "task": _part("Call clinic owners about video consulting for their clinic.", 3),
    "outcome": _part("they agree to a demo", 3),
    "people_kind": "other_businesses",
}


def _question(prompt: str, why: str = "they will ask", slot: str | None = None) -> dict[str, Any]:
    return {
        "why": why,
        "prompt": prompt,
        "hint": "",
        "kind": "text",
        "options": [],
        "maps_to": "facts" if slot else None,
        "slot": slot,
    }


async def _described(
    monkeypatch: pytest.MonkeyPatch, *, vertical: str = "clinic", questions: Any = ()
) -> tuple[Any, dict[str, str], str]:
    """An owner who picked "Clinic or health", described themselves, and had it read."""
    tenant_id = await _tenant(vertical)
    headers = await _owner(tenant_id)
    asked: list[str] = []

    async def ask(request: str, _instruction: str, **kwargs: Any) -> SimpleNamespace:
        asked.append(request)
        return _answer(kwargs["parse"]({"reading": READ, "questions": list(questions)}))

    monkeypatch.setattr(worker, "ask_json", ask)
    monkeypatch.setattr(worker, "_meter", _no_meter)
    async with _client() as http:
        await http.put(
            "/v1/first-run/brief", headers=headers, json={"brief": BRIEF, "job": "call_leads"}
        )
    run = await _run(tenant_id)
    await worker.write_first_run_questions(
        {},
        {
            "tenant_id": str(tenant_id),
            "run_id": str(run.id),
            "brief_hash": run.questions_brief_hash,
        },
    )
    return tenant_id, headers, asked[0]


def test_a_part_stands_only_on_a_line_there_is() -> None:
    lines = numbered(BRIEF)
    assert len(lines) == 3
    read = read_out({**READ, "offer": _part("Made up.", 9), "buyers": _part("Nobody said.")}, lines)
    assert (read.offer, read.buyers) == ("", "")
    assert read.people == "clinic owners" and not read.calls_the_public
    assert stored_reading(read.stored()) == read


def test_a_figure_the_owner_never_said_is_not_what_the_calls_are_for() -> None:
    lines = ["We sell flats.", "Prices start at 45 lakh."]
    invented = {"task": {"text": "Offer them 20 percent off", "from": [1]}}
    said = {"task": {"text": "Tell them flats start at 45 lakh", "from": [1, 2]}}
    assert read_out(invented, lines).task == ""
    assert read_out(said, lines).task == "Tell them flats start at 45 lakh"


def test_who_is_called_is_unknown_until_a_line_names_them() -> None:
    """FAILS IF: a trade alone decides who is on the phone."""
    guessed = {"business": READ["business"], "people_kind": "other_businesses"}
    assert read_out(guessed, numbered(BRIEF)).calls_the_public
    assert read_out(None, []) == NOTHING_READ


def test_the_goal_is_what_the_calls_are_for_and_not_the_whole_description() -> None:
    row = SimpleNamespace(brief=BRIEF, reading=read_out(READ, numbered(BRIEF)).stored(), answers=[])
    goal = work.main_task_of(row, "call_leads")
    assert goal.startswith("Call clinic owners about video consulting")
    assert "they agree to a demo" in goal and "I mean" not in goal
    unread = SimpleNamespace(brief=BRIEF, reading={}, answers=[])
    assert work.main_task_of(unread, "call_leads") == BRIEF


async def test_questions_are_about_these_calls_and_not_the_trades_public(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a company selling to clinics is asked what patients ask a clinic."""
    questions = [
        _question("Which doctors do you have?", slot="doctors"),
        _question("When may the agent call people?"),
        _question("What does it cost?", why=""),
        _question("What does a clinic pay each month?"),
    ]
    tenant_id, headers, request = await _described(monkeypatch, questions=questions)
    assert request.rstrip().endswith("get them to take a demo.") and "[3] But the task" in request
    stored = (await _run(tenant_id)).questions
    assert [q["prompt"] for q in stored if q["id"] != "value"] == [
        "What does a clinic pay each month?"
    ]
    async with _client() as http:
        shown = (await http.get("/v1/first-run", headers=headers)).json()
    assert shown["understood"]["people"] == "clinic owners"
    assert shown["understood"]["task"].startswith("Call clinic owners")


def test_nothing_worth_asking_is_an_answer() -> None:
    parse = worker._questions_parser(
        Profile(tenant_id=__import__("uuid").uuid4()), QuestionWords(), Given(), numbered(BRIEF)
    )
    found = parse({"reading": READ, "questions": []})
    assert found is not None and found.questions == [] and found.reading.said
    assert parse({"reading": None, "questions": []}) is None


async def test_the_first_campaign_notes_nothing_a_clinics_patient_would_be_asked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, headers, _ = await _described(monkeypatch)
    async with _client() as http:
        made = await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        assert made.status_code == 200, made.text
        started = await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    assert started.status_code == 200, started.text
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT id, extraction_fields, main_task AS task FROM campaigns")
            )
        ).one()
    assert row.extraction_fields == [] and row.task.startswith("Call clinic owners")
    context = await script_context.holder_context(tenant_id, "campaign", row.id)
    assert context.words[0][1] == BRIEF, "the rest of what the owner said still reaches the writer"


def test_calls_to_other_businesses_carry_no_step_for_the_ill() -> None:
    from dataclasses import replace

    fit = replace(UNKNOWN, sensitive=frozenset({"urgent_danger", "health_advice", "legal_advice"}))
    selling = replace(fit, calls_the_public=False)
    assert selling.on_calls(placed=True).sensitive == frozenset({"legal_advice"})
    # Anybody may ring in, and a clinic's own calls are to its patients.
    assert selling.on_calls(placed=False).sensitive == fit.sensitive
    assert fit.on_calls(placed=True).sensitive == fit.sensitive


async def test_knowledge_added_later_writes_the_first_script_again_while_it_is_pips(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.campaigns import workspace
    from apps.api.first_run.later_knowledge import REWRITES_MAX, rewrite_first_work

    tenant_id, headers, _ = await _described(monkeypatch)
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    async with tenant_session(tenant_id) as session:
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
        # Nothing to write again before there is a script.
        assert not await rewrite_first_work(session, tenant_id=tenant_id)
        await work.save_ready_made(session, tenant_id=tenant_id, campaign_id=campaign)
        assert not await rewrite_first_work(session, tenant_id=tenant_id), "not Pip's own"
        script = (await workspace.read_workspace(session, campaign)).script
        assert script is not None
        pips = script.model_copy(update={"goal": "Offer a demo."})
        await workspace.save_script(session, campaign, pips, author="pip_draft", reason="first")
        for _ in range(REWRITES_MAX):
            assert await rewrite_first_work(session, tenant_id=tenant_id)
            asked = await session.scalar(text("SELECT script_proposal->'ask' FROM campaigns"))
            assert "rewrite" in asked
            assert not await rewrite_first_work(session, tenant_id=tenant_id), "being written"
            await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
        assert not await rewrite_first_work(session, tenant_id=tenant_id), "enough"
        await session.execute(text("UPDATE first_runs SET build_steps = '{}'::jsonb"))
        theirs = script.model_copy(update={"goal": "The owner's own goal."})
        await workspace.save_script(session, campaign, theirs, author="owner", reason=None)
        assert not await rewrite_first_work(session, tenant_id=tenant_id), "the owner's now"


async def test_a_later_campaign_starts_from_what_the_first_one_notes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.agents.lead_fields import starting_business_fields

    tenant_id, _, _ = await _described(monkeypatch)
    async with tenant_session(tenant_id) as session:
        assert (await business_fit(session, tenant_id)).calls_the_public is False
        assert await starting_business_fields(session, tenant_id=tenant_id, vertical="clinic") == []
    untold = await _tenant("clinic")
    async with tenant_session(untold) as session:
        assert (await business_fit(session, untold)).calls_the_public
        assert await starting_business_fields(session, tenant_id=untold, vertical="clinic")


async def test_the_words_chosen_from_the_trade_are_judged_once_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.tenancy.business_copy import GeneratedCopy
    from apps.api.tenancy.own_words import keep_suggested, words_for
    from tests.business_copy_test import copy_dict

    def copy(one: str, many: str) -> GeneratedCopy:
        raw = copy_dict()
        raw["own_words"] = {**raw["own_words"], "person": one, "people": many}
        return GeneratedCopy.model_validate(raw)

    async def keep(tenant_id: Any, new: GeneratedCopy, old: GeneratedCopy | None) -> str:
        async with tenant_session(tenant_id) as session:
            await keep_suggested(session, tenant_id=tenant_id, copy=new, earlier=old)
        async with tenant_session(tenant_id) as session:
            return (await words_for(session, tenant_id)).people

    tenant_id, _, _ = await _described(monkeypatch)
    trade, read = copy("patient", "patients"), copy("clinic", "clinics")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE organizations SET suggested_words = "
                '\'{"person": "patient", "people": "patients"}\'::jsonb WHERE id = :t'
            ),
            {"t": tenant_id},
        )
    assert await keep(tenant_id, read, trade) == "clinics"
    assert await keep(tenant_id, trade, read) == "clinics", "judged once, then kept"
