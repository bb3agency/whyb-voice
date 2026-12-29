"""What each business calls its people and its bookings (D-1334).

What is under test:

1. **Chosen once.** The AI's words fill what is missing and never replace a word already kept;
   the owner's always win, and clearing one puts the suggested word back.
2. **Known early.** An account judged before the words were asked for reads the noun its
   stored copy carries, and a business judged to sell keeps "leads" until a run is asked.
3. **The stages.** A name written for the business stands where the owner gave none.
4. **The answer's checks.** A pair is whole, "lead" needs a business that sells, and the arrival
   verdict stands only on the owner's own words.
5. **Tenancy (hard rule 1).** One business's words never reach another.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from typing import Any, get_args

import pytest
from apps.api.copilot.context import live_state_block
from apps.api.copilot.help_library import passage
from apps.api.copilot.help_search import search
from apps.api.copilot.navigation import find_screen
from apps.api.copilot.screens import CLIENT_SCREENS, PEOPLE, where_is
from apps.api.core.errors import install_error_handlers
from apps.api.core.rbac import assert_policy_registry_complete
from apps.api.crm.lead_definition import STAGE_KEYS, STAGE_LABEL_MAX_CHARS
from apps.api.crm.stage_labels import stage_labels
from apps.api.crm.stage_routes import router as stages_router
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.follow_ups.runner import ensure_call_new_leads
from apps.api.tenancy.business_copy import (
    OWN_WORD_DRAFT_KEYS,
    STAGE_NAME_KEYS,
    GeneratedCopy,
    StageNamesDraft,
    explain_problem,
)
from apps.api.tenancy.own_words import (
    IN_USE,
    WORD_KEYS,
    OwnWords,
    capitalised,
    in_sentence,
    keep_suggested,
    with_article,
    word_problem,
    words_for,
)
from apps.api.tenancy.own_words_routes import router as own_words_router
from apps.workers import business_copy as worker
from apps.workers.account_words import erase_account_words
from apps.workers.script_assist import UnusableAnswerError
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.business_copy_test import V11_WORDS, _inputs, answer_dict, copy_dict
from tests.lead_fields_test import _agent_id, _tenant


def _app() -> FastAPI:
    application = FastAPI()
    install_error_handlers(application)
    application.include_router(own_words_router)
    application.include_router(stages_router)
    assert_policy_registry_complete(application)
    return application


async def _call(method: str, path: str, token: str, body: Any = None) -> tuple[int, Any]:
    async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://api") as http:
        response = await http.request(
            method, path, json=body, headers={"Authorization": f"Bearer {token}"}
        )
    return response.status_code, response.json()


def _copy(**over: Any) -> GeneratedCopy:
    return GeneratedCopy.model_validate({**copy_dict(), **over})


def _earlier(noun: str | None, *, sells: bool | None, health: bool = False) -> dict[str, Any]:
    """A copy stored before the words were asked for."""
    raw = {key: value for key, value in copy_dict().items() if key not in V11_WORDS}
    raw["caller_noun"] = noun
    raw["capabilities"]["sells"] = {"reason": "x" if sells is not None else "", "applies": sells}
    raw["capabilities"]["health_business"] = {"reason": "x", "applies": health}
    return raw


async def _store_copy(tenant_id: uuid.UUID, generated: dict[str, Any]) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO business_copies (id, tenant_id, generated) "
                "VALUES (:id, :tid, CAST(:g AS jsonb)) ON CONFLICT (tenant_id) DO UPDATE "
                "SET generated = EXCLUDED.generated"
            ),
            {"id": uuid7(), "tid": tenant_id, "g": json.dumps(generated)},
        )


async def _keep(tenant_id: uuid.UUID, copy: GeneratedCopy, earlier: Any = None) -> bool:
    async with tenant_session(tenant_id) as session:
        return await keep_suggested(
            session,
            tenant_id=tenant_id,
            copy=copy,
            earlier=GeneratedCopy.model_validate(earlier) if earlier else None,
        )


async def _words(tenant_id: uuid.UUID) -> OwnWords:
    async with tenant_session(tenant_id) as session:
        return await words_for(session, tenant_id)


# --- the forms --------------------------------------------------------------------------------


def test_a_word_takes_its_article_its_capital_and_its_count() -> None:
    assert [with_article(w) for w in ("patient", "appointment", "user", "hour", "uncle")] == [
        "a patient",
        "an appointment",
        "a user",
        "an hour",
        "an uncle",
    ]
    assert capitalised("site visits") == "Site visits"
    assert (in_sentence("  Site   Visit "), in_sentence("OPD Visit")) == ("site visit", "OPD visit")
    words = OwnWords(person="patient", people="patients")
    assert (words.person_count(1), words.person_count(12)) == ("1 patient", "12 patients")


def test_letters_said_one_by_one_take_the_article_they_are_heard_with() -> None:
    said = ("x-ray", "MRI scan", "OPD visit", "NRI guest", "MBBS student", "walk-in guest")
    assert [with_article(w) for w in said] == [
        "an x-ray",
        "an MRI scan",
        "an OPD visit",
        "an NRI guest",
        "an MBBS student",
        "a walk-in guest",
    ]
    assert [with_article(w) for w in ("NEET student", "UPSC aspirant", "CA student")] == [
        "a NEET student",
        "a UPSC aspirant",
        "a CA student",
    ]


def test_somebody_with_no_name_needs_attention_under_the_businesss_word() -> None:
    from apps.api.crm.attention import _who
    from apps.api.tenancy.caller_words import CallerWords

    assert _who(None, CallerWords(caller_noun="applicant")) == "An applicant"
    assert _who(" ", CallerWords(caller_noun="patient")) == "A patient"
    assert (_who(None, None), _who(" Ravi  K", None)) == ("A caller", "Ravi K")


@pytest.mark.parametrize(
    "word", ["9876543210", "guest 2", "*guest*", "a" * 40, "ring 98765 43210", "ravi@x.com"]
)
def test_what_is_not_a_word_is_refused(word: str) -> None:
    assert word_problem(word)


def test_a_word_in_the_owners_script_is_taken() -> None:
    assert word_problem("రోగి") is None
    assert word_problem("walk-in guest") is None


def test_the_run_is_asked_for_exactly_the_words_and_stages_there_are() -> None:
    assert OWN_WORD_DRAFT_KEYS == WORD_KEYS
    assert STAGE_NAME_KEYS == STAGE_KEYS == tuple(worker.STAGE_MEANINGS)
    longest = {**V11_WORDS["stage_names"], "won": "x" * STAGE_LABEL_MAX_CHARS}
    assert StageNamesDraft.model_validate(longest)
    with pytest.raises(ValueError):
        StageNamesDraft.model_validate({**longest, "won": "x" * (STAGE_LABEL_MAX_CHARS + 1)})


# --- the answer's checks ----------------------------------------------------------------------


def _refused(raw: dict[str, Any]) -> str:
    with pytest.raises(UnusableAnswerError) as unusable:
        worker.parse_answer(raw, inputs=_inputs())
    return str(unusable.value.problems)


def test_a_new_answer_carries_the_words_the_stages_and_the_verdict() -> None:
    for part in V11_WORDS:
        raw = answer_dict()
        del raw[part]
        assert f"{part}: missing" in _refused(raw)


def test_a_pair_is_whole_or_empty() -> None:
    raw = answer_dict()
    raw["own_words"] |= {"booking": "Pickup.", "bookings": ""}
    assert "own_words.booking: give booking and bookings, or neither" in _refused(raw)
    raw["own_words"] |= {"booking": "", "bookings": ""}
    words = worker.parse_answer(raw, inputs=_inputs()).own_words
    assert words is not None and words.booking is None and words.person == "customer"


def test_only_a_business_that_sells_has_leads() -> None:
    raw = answer_dict()
    raw["own_words"] |= {"person": "lead", "people": "leads"}
    assert worker.parse_answer(raw, inputs=_inputs()).own_words
    raw["capabilities"]["sells"] = {"evidence": "", "reason": "", "applies": None}
    assert "own_words.person" in _refused(raw)


def test_two_stages_with_one_name_are_sent_back() -> None:
    raw = answer_dict()
    raw["stage_names"]["won"] = raw["stage_names"]["hot"].lower()
    assert "stage_names: six different names" in _refused(raw)


def test_the_arrival_verdict_stands_only_on_the_owners_words() -> None:
    parsed = worker.parse_answer(answer_dict(), inputs=_inputs()).arrived_is_won
    assert parsed is not None and parsed.applies is True
    raw = answer_dict()
    raw["arrived_is_won"]["reason"] = ""
    assert "arrived_is_won.reason" in _refused(raw)
    for quote in ("", "words nobody wrote", "Business type: retail"):
        raw = answer_dict()
        raw["arrived_is_won"]["evidence"] = quote
        evidence = f"Business type: retail\n{_inputs().evidence}"
        grounded, unsupported = worker.ground_capabilities(raw, evidence)
        assert grounded["arrived_is_won"] == {"reason": "", "applies": None}, quote
        assert unsupported == [f"arrived_is_won.applies: {worker.UNGROUNDED_RULE}"]
    told = explain_problem(f"left out {unsupported[0]}")
    assert told == "Not known yet: whether coming is the whole aim"


# --- chosen once ------------------------------------------------------------------------------


@pytest.mark.rls
async def test_nothing_is_known_at_first_and_a_run_fills_it_for_good() -> None:
    tenant_id, _ = await _tenant("custom")
    assert await _words(tenant_id) == OwnWords()
    assert await _keep(tenant_id, _copy()) is True
    first = await _words(tenant_id)
    assert first == OwnWords("customer", "customers", "pickup", "pickups", arrived_is_won=True)

    other = {"person": "guest", "people": "guests", "booking": "table", "bookings": "tables"}
    later = _copy(
        own_words=other,
        stage_names={**V11_WORDS["stage_names"], "hot": "Reserved"},
        arrived_is_won={"reason": "No.", "applies": False},
    )
    assert await _keep(tenant_id, later) is False
    assert await _words(tenant_id) == first
    async with tenant_session(tenant_id) as session:
        assert (await stage_labels(session))["hot"] == "Ordered"


@pytest.mark.rls
async def test_a_run_that_could_not_tell_leaves_the_neutral_word_and_a_later_one_fills_it() -> None:
    tenant_id, _ = await _tenant("custom")
    empty = dict.fromkeys(WORD_KEYS)
    unknown = _copy(own_words=empty, arrived_is_won={"reason": "", "applies": None})
    await _keep(tenant_id, unknown)
    await _store_copy(tenant_id, unknown.model_dump(mode="json"))
    assert await _words(tenant_id) == OwnWords()
    await _keep(tenant_id, _copy())
    words = await _words(tenant_id)
    assert (words.people, words.arrived_is_won) == ("customers", True)


@pytest.mark.rls
@pytest.mark.parametrize(
    ("noun", "sells", "health", "people"),
    [
        ("farmer", False, False, "farmers"),
        ("farmer", None, False, "farmers"),
        ("buyer", True, False, "leads"),
        ("family", True, True, "families"),
        (None, None, False, "people"),
        (None, True, True, "leads"),
    ],
)
async def test_an_account_judged_earlier_reads_the_word_its_copy_carries(
    noun: str | None, sells: bool | None, health: bool, people: str
) -> None:
    tenant_id, _ = await _tenant("custom")
    await _store_copy(tenant_id, _earlier(noun, sells=sells, health=health))
    assert (await _words(tenant_id)).people == people


@pytest.mark.rls
async def test_the_word_its_owner_has_been_reading_is_the_one_kept() -> None:
    tenant_id, _ = await _tenant("custom")
    await _keep(tenant_id, _copy(), earlier=_earlier("farmer", sells=False))
    words = await _words(tenant_id)
    assert (words.person, words.people, words.booking) == ("farmer", "farmers", "pickup")

    # "Leads" was inferred from the business selling; the run that is asked decides.
    tenant_id, _ = await _tenant("custom")
    await _keep(tenant_id, _copy(), earlier=_earlier("buyer", sells=True))
    assert (await _words(tenant_id)).people == "customers"


@pytest.mark.rls
async def test_an_account_whose_agents_all_help_customers_has_no_leads() -> None:
    tenant_id, _ = await _tenant("custom")
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE agents SET purpose = 'support'"))
    leads = {**V11_WORDS["own_words"], "person": "lead", "people": "leads"}
    await _keep(tenant_id, _copy(own_words=leads))
    assert (await _words(tenant_id)).people == "customers"


# --- the stages -------------------------------------------------------------------------------


async def _name_stage(tenant_id: uuid.UUID, labels: dict[str, str]) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET lead_stage_labels = CAST(:l AS jsonb) WHERE id = :tid"),
            {"l": json.dumps(labels), "tid": tenant_id},
        )


@pytest.mark.rls
async def test_an_owners_stage_stays_and_the_others_are_filled_before_any_call() -> None:
    tenant_id, _ = await _tenant("custom")
    await _name_stage(tenant_id, {"interested": "Ordered"})
    await _keep(tenant_id, _copy())
    async with tenant_session(tenant_id) as session:
        labels = await stage_labels(session)
    # The AI's "Ordered" for the goal stage repeats the owner's, so that stage keeps ours.
    assert labels["interested"] == "Ordered"
    assert "hot" not in labels
    assert labels["won"] == "Collected"


@pytest.mark.rls
async def test_a_team_that_already_reads_its_owners_names_keeps_the_set() -> None:
    tenant_id, _ = await _tenant("custom")
    agent_id = await _agent_id(tenant_id)
    await _name_stage(tenant_id, {"hot": "App installed"})
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status) "
                "VALUES (:id, :tid, :aid, 'own-words-' || :id, 'inbound', 'completed')"
            ),
            {"id": uuid7(), "tid": tenant_id, "aid": agent_id},
        )
    await _keep(tenant_id, _copy())
    async with tenant_session(tenant_id) as session:
        assert await stage_labels(session) == {"hot": "App installed"}


@pytest.mark.rls
async def test_an_owner_may_take_the_usual_name_over_the_suggested_one_and_go_back() -> None:
    tenant_id, token = await _tenant("custom")
    await _keep(tenant_id, _copy())

    async def interested(labels: dict[str, str]) -> dict[str, Any]:
        code, body = await _call("PUT", "/v1/lead-stages", token, {"labels": labels})
        assert code == 200, body
        return next(s for s in body["stages"] if s["key"] == "interested")

    assert await interested({"interested": "Interested"}) == {
        "key": "interested",
        "label": "Interested",
        "default_label": "Wants oil",
        "named": True,
        "suggested": True,
    }
    assert (await interested({"interested": ""}))["label"] == "Wants oil"
    code, body = await _call("PUT", "/v1/lead-stages", token, {"labels": {"new": "Wants oil"}})
    assert code == 422, body


# --- Pip --------------------------------------------------------------------------------------


@pytest.fixture
def clinic() -> Iterator[None]:
    held = IN_USE.set(OwnWords("patient", "patients", "appointment", "appointments"))
    yield
    IN_USE.reset(held)


def test_pip_names_the_screens_as_this_accounts_menu_does(clinic: None) -> None:
    people = next(s for s in CLIENT_SCREENS if s.name == PEOPLE)
    assert where_is(people) == "Patients, in the left sidebar"
    assert find_screen("patients") is people and find_screen("leads") is people
    noted = next(s for s in CLIENT_SCREENS if s.name == "What is noted")
    assert where_is(noted) == "What is noted, under Patients in the left sidebar"


def test_the_help_articles_are_asked_for_and_read_in_the_accounts_words(clinic: None) -> None:
    [_score, article] = search("How do I find a patient?")[0]
    assert article.id == "find-a-lead"
    said = passage(article)
    assert "Find a patient" in said and "Patients" in said and "lead" not in said


@pytest.mark.rls
async def test_the_live_block_tells_pip_the_words() -> None:
    tenant_id, _ = await _tenant("custom")
    await _keep(tenant_id, _copy())
    block = await live_state_block(tenant_id)
    assert (
        '<words person="customer" people="customers" booking="pickup" bookings="pickups"/>' in block
    )


@pytest.mark.rls
async def test_the_one_follow_up_every_account_has_takes_the_word() -> None:
    tenant_id, token = await _tenant("custom")

    async def name() -> str:
        async with tenant_session(tenant_id) as session:
            await ensure_call_new_leads(session, tenant_id=tenant_id)
            return str(
                (
                    await session.execute(
                        text("SELECT name FROM follow_ups WHERE starter = 'call_new_leads'")
                    )
                ).scalar_one()
            )

    assert await name() == "Call new people"
    await _keep(tenant_id, _copy())
    assert await name() == "Call new customers"
    await _call("PUT", "/v1/own-words", token, {"people": "guests"})
    assert await name() == "Call new guests"
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE follow_ups SET name = 'My own name'"))
    await _call("PUT", "/v1/own-words", token, {"people": None})
    assert await name() == "My own name"


# --- the route --------------------------------------------------------------------------------


@pytest.mark.rls
async def test_the_owner_changes_a_word_and_puts_it_back() -> None:
    tenant_id, token = await _tenant("custom")
    await _keep(tenant_id, _copy())
    await _store_copy(tenant_id, copy_dict())
    code, body = await _call("GET", "/v1/own-words", token)
    assert code == 200, body
    assert (body["people"], body["owner_set"], body["takes_bookings"]) == ("customers", [], False)
    assert body["arrived_is_won"] is True
    assert body["stages"] == V11_WORDS["stage_names"]

    code, body = await _call(
        "PUT", "/v1/own-words", token, {"person": "Guest", "people": " Guests "}
    )
    assert code == 200, body
    assert (body["person"], body["people"], body["booking"]) == ("guest", "guests", "pickup")
    assert body["owner_set"] == ["person", "people"]
    assert body["suggested"]["people"] == "customers"
    # A later run touches neither the owner's words nor the one kept beneath them.
    await _keep(tenant_id, _copy())
    assert (await _words(tenant_id)).people == "guests"

    code, body = await _call("PUT", "/v1/own-words", token, {"people": None})
    assert (body["person"], body["people"], body["owner_set"]) == ("guest", "customers", ["person"])
    async with tenant_session(tenant_id) as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :tid "
                    "AND action = 'organization.own_words_set'"
                ),
                {"tid": tenant_id},
            )
        ).scalar_one()
    assert audited == 2


@pytest.mark.rls
async def test_a_refused_word_names_its_box_and_changes_nothing() -> None:
    tenant_id, token = await _tenant("custom")
    code, body = await _call("PUT", "/v1/own-words", token, {"people": "98765 43210"})
    assert code == 422, body
    assert body["fields"][0]["field"] == "people"
    assert "98765" not in json.dumps(body)
    assert await _words(tenant_id) == OwnWords()
    code, body = await _call("PUT", "/v1/own-words", token, {})
    assert code == 200, body


@pytest.mark.rls
async def test_one_businesss_words_never_reach_another() -> None:
    mine, token = await _tenant("custom")
    theirs, their_token = await _tenant("custom")
    await _keep(mine, _copy())
    code, body = await _call("PUT", "/v1/own-words", token, {"people": "guests"})
    assert code == 200, body
    code, body = await _call("GET", "/v1/own-words", their_token)
    assert (body["people"], body["stages"]["hot"]) == ("people", "Goal reached")
    async with tenant_session(theirs) as session:
        assert await words_for(session, mine) == OwnWords()


@pytest.mark.rls
async def test_closing_an_account_takes_its_words() -> None:
    tenant_id, token = await _tenant("custom")
    await _keep(tenant_id, _copy())
    await _call("PUT", "/v1/own-words", token, {"people": "guests"})
    async with tenant_session(tenant_id) as session:
        await erase_account_words(session, tenant_id=tenant_id)
        assert await words_for(session, tenant_id) == OwnWords()


def test_the_web_keeps_the_same_words_and_length() -> None:
    from pathlib import Path

    from apps.api.tenancy.own_words import OWN_WORD_MAX_CHARS

    web = Path("apps/web/src/lib/ownWords.ts").read_text(encoding="utf-8")
    assert f"OWN_WORD_MAX = {OWN_WORD_MAX_CHARS};" in web
    neutral = OwnWords()
    for key in WORD_KEYS:
        assert re.search(rf'get {key}\(\) .*"{getattr(neutral, key)}"', web), key


def test_every_word_key_is_a_field() -> None:
    from apps.api.tenancy.own_words import WordKey

    assert get_args(WordKey) == WORD_KEYS
    assert all(hasattr(OwnWords(), key) for key in WORD_KEYS)
