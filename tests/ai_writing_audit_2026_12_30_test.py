"""What our AI writes for a business is held to what its owner and its sources really say.

No model is asked: each test hands the code an answer a model can really give.
"""

from __future__ import annotations

import json
import time
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.agents import company_training, lead_fields
from apps.api.agents.business_fit import UNKNOWN, BusinessFit
from apps.api.agents.business_fit_rails import (
    URGENT_STEP_KEY,
    with_sensitive_rails,
    with_sensitive_steps,
    without_unfitting_rails,
)
from apps.api.agents.call_rules import URGENT_STEP_NAME
from apps.api.agents.owner_plan_shapes import ADOPTION_KEYS, adoption_call
from apps.api.agents.owner_words import named_items
from apps.api.agents.script_lint import same_ending_problems
from apps.api.agents.script_plan import plan_from_playbook, skeleton
from apps.api.agents.starters import build_starter
from apps.api.campaigns import workspace
from apps.api.core.errors import ProblemError
from apps.api.crm.stage_labels import stage_names
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from apps.api.tenancy.business_copy import GeneratedCopy
from apps.api.tenancy.business_profile import BusinessFact, Faq
from apps.api.tenancy.own_words import OwnWords, keep_suggested, words_for
from apps.api.tenancy.profile_service import ProfilePatch, save_profile
from apps.workers import business_copy as copy_worker
from apps.workers import campaign_script, lead_fields_draft, script_context
from apps.workers import company_training_draft as training_worker
from apps.workers.campaign_script import write_request
from apps.workers.campaign_script_ask import sourced_in
from apps.workers.core_labels import labels_from_model
from apps.workers.lead_fields_draft import READ_AS, Wording, business_context, draft_fields
from apps.workers.script_assist import UnusableAnswerError
from apps.workers.script_writer import (
    OPENING_UNWRITTEN_RULE,
    WriteRequest,
    adopting,
    write_script,
)
from apps.workers.step_writer import parsed_step
from apps.workers.training_sections import refused_as, within, written
from sqlalchemy import text
from tests.business_copy_test import copy_dict
from tests.company_training_background_test import (
    OVERVIEW,
    QUOTE,
    WRITTEN,
    Ladder,
    _org,
    _read,
    _review,
    _rewrite_now,
    _run,
    _with_overview,
    alerts,
    sections,
)
from tests.first_run_reading_test import BRIEF, READ, _client, _described, _part
from tests.script_writer_rebuild_2026_11_26_test import FakeModel, _context, _good, fake
from whyb_shared.call_script import CallScript, ConversationStage, StepExamples
from whyb_shared.spoken_guard import in_own_letters

__all__ = ["alerts", "fake"]

SAID = (
    "We make a phone app that lets shop owners see every booking and bill in one place "
    "without a computer"
)
#: A source as long as a website's first pages.
AROUND = "Our team helps owners of every size with set up, training and support in each town. " * 40


@pytest.mark.parametrize(("right", "wrong"), [("computer", "computar"), ("phone", "phon")])
def test_a_quote_one_letter_wrong_is_found_in_a_long_source(right: str, wrong: str) -> None:
    source = f"{AROUND}{SAID}. {AROUND}"
    assert sourced_in(SAID.replace(right, wrong), source)


def test_a_quote_that_stops_inside_a_figure_or_loses_a_not_is_no_copy() -> None:
    assert not sourced_in(
        "A first visit to the shop costs 500", "A first visit to the shop costs 5000 on any day"
    )
    assert not sourced_in(
        "Callers can book a table for dinner on any day of the week",
        f"{AROUND}Callers cannot book a table for dinner on any day of the week. {AROUND}",
    )


#: Ninety different made-up words, so no two lines are the same and none holds a figure.
_ENDS = ("a", "e", "i", "o", "u", "an", "en", "in", "on", "un")
_WORDS = [f"{one}{two}" for one in "bdfghklmn" for two in _ENDS]


# --- the company training ---------------------------------------------------------------------


def test_a_changed_price_beside_a_true_quote_is_refused() -> None:
    raw = sections("")
    raw["policies"] = [
        {"text": "A consultation costs 500 rupees", "quote": "a consultation costs 300 rupees"}
    ]
    built = written(raw, "Our fees: a consultation costs 300 rupees. We see 500 people a week.")
    assert built.text == "" and built.unsourced == 1
    assert "has a figure its quote does not" in (refused_as(built) or "")
    raw["policies"][0]["text"] = "A consultation costs 300 rupees"
    assert "300" in written(raw, "Our fees: a consultation costs 300 rupees.").text


def test_a_training_longer_than_its_limit_is_sent_back_once_and_then_cut_to_fit() -> None:
    raw = sections("\n".join(f"Fact {word} about the flats we build." for word in _WORDS))
    raw["speaking"] = [{"text": "Say andi to everybody", "quote": QUOTE}]
    whole = written(raw, OVERVIEW)
    assert len(whole.text) > 600
    assert "at most 600 characters" in (refused_as(whole, limit=600) or "")
    fitted = within(whole, 600)
    assert 500 < len(fitted.text) <= 600
    # The longest part gives way, never a short one after it.
    assert "How agents speak:\nSay andi to everybody." in fitted.text
    assert within(whole, 100_000) == whole


async def test_a_long_training_the_owner_wrote_themselves_keeps_every_sentence(
    monkeypatch: pytest.MonkeyPatch, alerts: list[Any]
) -> None:
    tenant, _ = await _org()
    await _with_overview(tenant)
    theirs = [f"Our rule about {word} stands." for word in _WORDS]
    async with tenant_session(tenant) as session:
        await company_training.save_training(session, tenant, "\n".join(theirs), saved_by=None)
    proposal_id = await _rewrite_now(tenant)

    class Carrying(Ladder):
        """Carries what it was told to carry, and nothing else."""

        async def __call__(self, request: str, instruction: str, **kwargs: Any) -> Any:
            told = request.partition("THE OWNER'S OWN EDITS:\n")[2] or request
            told = told.partition("THE OWNER'S EDITS:\n")[2] or told
            carried = [s for s in theirs if f"] {s}" in told]
            # Four to an item: a section holds twenty items.
            fours = [" ".join(carried[n : n + 4]) for n in range(0, len(carried), 4)]
            self.writes = ["\n".join([WRITTEN, *fours])]
            rows = [{"edit": n, "kept_in": s, "replaced_by": ""} for n, s in enumerate(carried, 1)]
            self.reviews = [_review(edits=rows)]
            return await super().__call__(request, instruction, **kwargs)

    assert await _run(monkeypatch, tenant, proposal_id, Carrying([], [])) == "saved"
    live = (await _read(tenant)).training
    assert [s for s in theirs if s not in live] == []


# --- the owner's description, and what it was read as saying ------------------------------------


async def test_what_a_model_read_out_of_the_description_is_no_proof_of_anything(
    monkeypatch: pytest.MonkeyPatch, alerts: list[Any]
) -> None:
    """FAILS IF: a reading's own words, which no owner said, back a line of the training or what
    the business is judged to do."""
    invented = "Clinics get a free trial and book a visit with a doctor"
    monkeypatch.setitem(READ, "offer", _part(invented, 1))
    tenant, _headers, _ = await _described(monkeypatch)
    described, _ = await business_context(tenant)
    assert READ_AS in described and invented in described, "still a guide for whoever writes"

    inputs = await copy_worker.gather_inputs(tenant)
    assert invented in inputs.description
    assert invented not in inputs.evidence and "doctor" not in inputs.owner_words
    judged = {"capabilities": {"takes_bookings": {"evidence": "book a visit", "applies": True}}}
    grounded, unsupported = copy_worker.ground_capabilities(judged, inputs.evidence)
    assert grounded["capabilities"]["takes_bookings"]["applies"] is None and unsupported

    raw = sections("")
    raw["offer"] = [{"text": "Every clinic gets a free trial", "quote": "Clinics get a free trial"}]
    read = {}

    async def ask(request: str, _instruction: str, **kwargs: Any) -> Any:
        read["request"] = request
        read["kept"] = kwargs["salvage"](raw)
        raise ProblemError.business_rule("stopped_here", "Enough was seen.")

    async with tenant_session(tenant) as session:
        proposal = await company_training.request_rewrite(
            session, tenant_id=tenant, requested_by=None
        )
    monkeypatch.setattr(training_worker, "ask_json", ask)
    payload = {"tenant_id": str(tenant), "proposal_id": str(proposal.id)}
    await training_worker.draft_company_training({}, payload)
    assert invented in read["request"] and read["kept"] is None


async def test_a_description_said_again_since_replaces_the_one_from_sign_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an owner who rewrites "About the business" goes on being described, as in their own
    words, by what they typed at sign-up, which no screen lets them change."""
    tenant, headers, _ = await _described(monkeypatch)
    before, _ = await business_context(tenant)
    assert BRIEF[:40] in before and "What it offers" in before
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    async with tenant_session(tenant) as session:
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        await company_training.save_overview(session, tenant, "We only sell printers now.")
    now, _ = await business_context(tenant)
    assert "In the owner's words: We only sell printers now." in now
    assert BRIEF[:40] not in now and "What it offers" not in now
    assert "Who is on its calls: clinic owners" in now
    context = await script_context.holder_context(tenant, "campaign", campaign)
    assert context.words[0][1] == "We only sell printers now."


# --- the words, details and ready-made steps of a business that rings other businesses ----------


def _copy(**own: Any) -> GeneratedCopy:
    raw = copy_dict()
    raw["own_words"] = None if own.get("left_out") else {**raw["own_words"], **own}
    return GeneratedCopy.model_validate(raw)


async def _words_after(tenant: Any, new: GeneratedCopy) -> OwnWords:
    async with tenant_session(tenant) as session:
        await keep_suggested(session, tenant_id=tenant, copy=new, earlier=None)
    async with tenant_session(tenant) as session:
        return await words_for(session, tenant)


async def test_an_answer_without_the_words_does_not_settle_the_trades_for_good(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: one answer whose words the checks took out leaves "Patients" in the menu of a
    company that sells to clinics, never judged again."""
    tenant, _, _ = await _described(monkeypatch)
    trade = {"person": "patient", "people": "patients", "booking": "OPD visit"}
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE organizations SET suggested_words = CAST(:w AS jsonb) WHERE id = :t"),
            {"w": json.dumps({**trade, "bookings": "OPD visits"}), "t": tenant},
        )
    assert (await _words_after(tenant, _copy(left_out=True))).people == "patients"
    # Nothing shows its callers book, so the trade's word for a booking goes with the other.
    read = _copy(person="clinic", people="clinics", booking=None, bookings=None)
    words = await _words_after(tenant, read)
    assert (words.people, words.bookings) == ("clinics", "bookings")
    assert (await _words_after(tenant, _copy(person="user", people="users"))).people == "clinics"


def test_details_and_names_keep_medical_words_out_of_a_shop() -> None:
    shop = Wording(health=False, allowed="We sell steel almirahs and doctor's chairs")
    raw = {
        "fields": [
            _field("Patient age", "How old the person is"),
            _field("Preferred colour", "The colour the doctor asked for"),
            _field("Delivery day", "The day the hospital should get it"),
            _field("Budget range", "What they can spend", ["< 5 lakh", "5 to 10 lakh"]),
        ]
    }
    kept, problems = draft_fields(raw, shop)
    assert [f.label for f in kept] == ["Preferred colour", "Budget range"]
    assert len(problems) == 2 and all("not a health business" in p for p in problems)
    assert len(draft_fields(raw, Wording(health=True))[0]) == 4
    named = {"labels": {"need": "Symptom", "name": "Buyer"}}
    assert list((labels_from_model(named, shop) or {}).values()) == ["Buyer"]
    assert len(labels_from_model(named, Wording(health=True)) or {}) == 2


def _field(label: str, reason: str, choices: Any = ()) -> dict[str, Any]:
    kind = "enum" if choices else "text"
    return {
        "label": label,
        "type": kind,
        "reason": reason,
        "required": False,
        "choices": list(choices),
    }


async def test_details_for_calls_to_other_businesses_do_not_start_from_the_trades(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, _, _ = await _described(monkeypatch)
    asked: list[str] = []

    async def draft(description: str, _leg: object, **_kw: object) -> Any:
        asked.append(description)
        raise ProblemError.business_rule("stopped_here", "Enough was seen.")

    monkeypatch.setattr(lead_fields_draft, "_draft", draft)
    async with tenant_session(tenant) as session:
        await lead_fields.request_draft(session, tenant_id=tenant, requested_by=None)
    await lead_fields_draft.draft_lead_fields({}, {"tenant_id": str(tenant)})
    assert "Usual details for this type of business" not in asked[0]
    assert "Usual details" in lead_fields_draft.seed_lines("clinic")


async def test_the_trades_ready_made_steps_are_for_its_own_public(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an agent that rings clinic owners is planned, or offered, a clinic's own steps:
    the reason for the visit and how soon they need to be seen."""
    ill = "how soon they need to be seen"

    def said(fit: BusinessFit) -> str:
        plan = plan_from_playbook("clinic", placed=True, fit=fit)
        starter = build_starter("clinic", "call_leads", fit)
        return " ".join([*(s.intent for s in plan.steps), *(s.instruction for s in starter.steps)])

    assert ill in said(UNKNOWN)
    assert ill not in said(replace(UNKNOWN, calls_the_public=False))
    tenant, _, _ = await _described(monkeypatch)
    steps = (await copy_worker.gather_inputs(tenant)).starter_steps
    assert ill not in str(steps)


# --- the step for the ill, in a script for calls to other businesses ----------------------------

ALL_RAILS = replace(UNKNOWN, sensitive=frozenset({"urgent_danger", "health_advice"}))


def _written_for_the_public() -> CallScript:
    """A script as it was written before anybody had read who is rung."""
    laid = skeleton(with_sensitive_steps(plan_from_playbook("custom", placed=True), ALL_RAILS))
    identity = "You are Asha."
    script = with_sensitive_rails(laid.model_copy(update={"identity": identity}), ALL_RAILS)
    assert URGENT_STEP_NAME in [s.name for s in script.stages] and script.identity != identity
    return script


@pytest.mark.parametrize("rewrite", [True, False])
async def test_a_script_written_again_for_other_businesses_loses_the_urgent_step(
    fake: FakeModel, rewrite: bool
) -> None:
    """FAILS IF: Generate again, or the rewrite Pip makes itself, keeps "Urgent help"."""
    base = _written_for_the_public()
    context = _context(saved=base, asked_from=base, rewrite=rewrite, pip_owned=True)
    other = replace(ALL_RAILS, calls_the_public=False)
    brief = replace(context.brief, fit=other).on_calls(placed=True)
    request = write_request(replace(context, brief=brief), time.monotonic())
    script = (await write_script(request)).script
    assert URGENT_STEP_NAME not in [s.name for s in script.stages]
    assert URGENT_STEP_NAME not in script.identity and "medical" not in script.identity
    targets = {b.target for s in script.stages for b in s.branches}
    assert not any(target.startswith(URGENT_STEP_KEY) for target in targets)


def test_an_urgent_step_the_owner_laid_out_is_theirs() -> None:
    script = _written_for_the_public()
    first = script.stages[0]
    theirs = [b.model_copy(update={"when": "They ask for a person"}) for b in first.branches]
    script = script.model_copy(
        update={"stages": [first.model_copy(update={"branches": theirs}), *script.stages[1:]]}
    )
    kept = without_unfitting_rails(script, replace(UNKNOWN, sensitive=frozenset()))
    assert [s.name for s in kept.stages] == [s.name for s in script.stages]
    assert without_unfitting_rails(_written_for_the_public(), UNKNOWN) == _written_for_the_public()


async def test_a_rewrite_that_is_not_saved_still_takes_the_urgent_step_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a rewrite dropped for a warning leaves an agent that rings clinic owners asking
    whether somebody is hurt."""
    tenant, headers, _ = await _described(monkeypatch)
    raw = {**copy_dict(), "sensitive": ["urgent_danger", "health_advice"]}
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO business_copies (id, tenant_id, generated, language) "
                "VALUES (:id, :t, CAST(:g AS jsonb), 'en-IN') ON CONFLICT (tenant_id) "
                "DO UPDATE SET generated = excluded.generated"
            ),
            {"id": uuid7(), "t": tenant, "g": json.dumps(raw)},
        )
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
        await workspace.save_script(
            session, campaign, _written_for_the_public(), author="pip_draft", reason="first"
        )
        asked = await workspace.request_proposal(
            session,
            tenant_id=tenant,
            campaign_id=campaign,
            requested_by=None,
            ask={"rewrite": "rules"},
        )
        holder = campaign_script._campaign(tenant, campaign, asked.id)
        await campaign_script._save_if_rewrite(
            session, holder, _written_for_the_public(), clean=False
        )
        space = await workspace.read_workspace(session, campaign)
    assert space.proposal is None and space.script is not None
    assert URGENT_STEP_NAME not in [s.name for s in space.script.stages]


# --- what the owner answered --------------------------------------------------------------------


async def test_an_answer_the_owner_gave_stands_as_they_gave_it(
    monkeypatch: pytest.MonkeyPatch, alerts: list[Any]
) -> None:
    """FAILS IF: Pip's rewording of an answer puts a claim in it, or an answer the owner gave is
    not shown to the writer at all."""
    tenant, _ = await _org()
    await _with_overview(tenant)
    answer = "Yes, we fit it at your place."
    patch = ProfilePatch(
        faqs=[Faq(question="Do you fit the kitchen?", answer=answer)],
        facts=[BusinessFact(label="Areas served", value="Guntur and Vijayawada")],
    )
    async with tenant_session(tenant) as session:
        await save_profile(session, tenant_id=tenant, patch=patch, user_id=None)
    proposal_id = await _rewrite_now(tenant)
    raw = sections(WRITTEN)
    raw["offer"] = [{"text": "We fit kitchens in specific regions", "quote": answer}]
    raw["policies"] = [
        {"text": "Homes near the river in Guntur are served", "quote": "Guntur and Vijayawada"},
        {"text": "We fit at home", "quote": "we fit it at your place"},
    ]
    asked: list[str] = []

    async def ask(request: str, instruction: str, **kwargs: Any) -> Any:
        asked.append(request)
        stock = [{"said": answer, "detail": "fits any business"}]
        review = instruction == training_worker.REVIEW_INSTRUCTION
        value = kwargs["parse"](_review(problems=stock)) if review else kwargs["salvage"](raw)
        return SimpleNamespace(
            value=value, capability=SimpleNamespace(disclosure=None), model="m", earlier=()
        )

    monkeypatch.setattr(training_worker, "ask_json", ask)
    payload = {"tenant_id": str(tenant), "proposal_id": str(proposal_id)}
    assert await training_worker.draft_company_training({}, payload) == "saved"
    live = (await _read(tenant)).training
    assert answer in asked[0]
    assert f"Asked: Do you fit the kitchen? Answer: {answer}" in live and live.count(answer) == 1
    assert "Areas served: Guntur and Vijayawada." in live
    assert "specific regions" not in live and "river" not in live


async def test_words_asked_for_before_the_reading_landed_settle_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: an answer asked for before the description was read, and stored after, keeps the
    trade's words, its bookings and its stages from every later answer."""
    tenant, headers, _ = await _described(monkeypatch)
    trade = _copy(person="patient", people="patients", booking="appointment")
    async with tenant_session(tenant) as session:
        await keep_suggested(
            session, tenant_id=tenant, copy=trade, earlier=None, knew_the_people=False
        )
        # As every account settled so far is marked.
        await session.execute(
            text(
                "UPDATE organizations SET suggested_words = suggested_words || "
                "'{\"by_reading\": true}' WHERE id = :t"
            ),
            {"t": tenant},
        )
    stages = {key: f"Shop {key}" for key in copy_dict()["stage_names"]}
    raw = {**copy_dict(), "stage_names": stages}
    raw["own_words"] = {"person": "clinic", "people": "clinics", "booking": None, "bookings": None}
    assert (await _words_after(tenant, GeneratedCopy.model_validate(raw))).people == "clinics"
    async with _client() as http:
        shown = (await http.get("/v1/own-words", headers=headers)).json()
    assert "patient" not in json.dumps(shown) and "appointment" not in json.dumps(shown)
    async with tenant_session(tenant) as session:
        assert (await stage_names(session, tenant_id=tenant)).suggested["hot"] == "Shop hot"


async def test_a_company_that_sells_to_clinics_has_no_patients_on_its_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, _, _ = await _described(monkeypatch)
    inputs = await copy_worker.gather_inputs(tenant)
    assert inputs.rings == "clinic owners"
    patients = _copy(person="patient", people="patients")
    assert len(copy_worker.people_problems(patients, inputs.rings)) == 2
    clinics = _copy(person="clinic", people="clinics")
    assert copy_worker.people_problems(clinics, inputs.rings) == []
    assert copy_worker.people_problems(patients, None) == []


# --- what the owner asks of a script ------------------------------------------------------------


@pytest.mark.parametrize(
    "asked",
    [
        "Keep the steps plain, short, and written as what the agent should do.",
        "Keep it: plain, short and written as what the agent should do",
    ],
)
def test_how_to_write_is_not_something_the_call_must_cover(asked: str) -> None:
    assert named_items(asked) == []
    parts = "Make sure it covers the price, a short demo, and simple interest"
    assert named_items(parts) == ["the price", "a short demo", "simple interest"]


GOAL = "Get them to start using it for their clinic."


@pytest.mark.parametrize(
    ("said", "has_it"),
    [
        ("Market it into potential customers and get them using it.", False),
        ("We want new customers.", False),
        ("Call clinics that signed up last month.", True),
        ("We want new customers. Call the ones who signed up and get them going.", True),
        ("", True),
    ],
)
def test_people_new_to_it_are_not_asked_how_it_is_going(said: str, has_it: bool) -> None:
    assert adoption_call(GOAL, said) is has_it
    words = ((script_context.SIGN_UP_WORDS, said), ("Website", "Book a demo. Prospects welcome."))
    assert adopting(_context(main_task=GOAL, words=words)) is has_it


async def test_a_goal_of_first_use_for_new_people_is_written_as_a_sale(fake: FakeModel) -> None:
    words = ((script_context.SIGN_UP_WORDS, "Market it into potential customers."),)
    context = _context(main_task=GOAL, words=words)
    script = (await write_script(WriteRequest("whole", context))).script
    assert not {s.id for s in script.stages} & ADOPTION_KEYS


async def test_a_script_written_again_after_its_goal_changed_has_new_steps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: "Write it again" lays the old goal's steps out once more."""
    tenant, headers, _ = await _described(monkeypatch)
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
        await http.post("/v1/first-run/work", headers=headers, json={"job": "call_leads"})
        await http.post("/v1/first-run/work", headers=headers, json={"job": "answer_calls"})
    old = _written_for_the_public()

    async def asked(kind: Any, holder: Any) -> WriteRequest:
        return write_request(
            await script_context.holder_context(tenant, kind, holder), time.monotonic()
        )

    async with tenant_session(tenant) as session:
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        line = (await session.execute(text("SELECT id FROM inbound_lines"))).scalar_one()
        await session.execute(text("UPDATE campaigns SET script_proposal = NULL"))
        await session.execute(text("UPDATE inbound_lines SET script_proposal = NULL"))
        await workspace.save_script(session, campaign, old, author="pip_draft", reason="first")
        await lines.save_script(session, line, old, author="pip_draft", reason="first")
        task = (await workspace.read_workspace(session, campaign)).main_task
        await workspace.save_main_task(session, campaign, task)
    assert (await asked("campaign", campaign)).base is not None, "nothing changed"
    async with tenant_session(tenant) as session:
        await workspace.save_main_task(session, campaign, GOAL)
        await lines.update_line(session, line, main_task="Take orders for spare parts.")
    for kind, holder in (("campaign", campaign), ("line", line)):
        request = await asked(kind, holder)
        assert (request.mode, request.base) == ("whole", None), kind
    async with tenant_session(tenant) as session:
        theirs = old.model_copy(update={"goal": "The owner's own."})
        await workspace.save_script(session, campaign, theirs, author="owner", reason=None)
    request = await asked("campaign", campaign)
    assert request.outline and request.base is not None, "the owner's words outside the steps stay"
    async with tenant_session(tenant) as session:
        await workspace.save_script(session, campaign, old, author="pip_draft", reason="again")
    assert not (await asked("campaign", campaign)).outline, "written since for this goal"


# --- the call's languages -----------------------------------------------------------------------

HINDI, TELUGU = "नमस्ते जी, यह एक लाइन है।", "ఇది ఒక లైన్."


def test_a_line_in_another_indian_language_is_not_the_calls_own() -> None:
    assert in_own_letters(HINDI, "hi-IN") and in_own_letters(TELUGU, "te-IN")
    assert not in_own_letters(TELUGU, "hi-IN") and not in_own_letters("Hello there.", "hi-IN")
    assert not in_own_letters(f"{HINDI} {TELUGU}", "hi-IN")
    assert in_own_letters("Hello there.", "en-IN")
    raw = _good("Demo")
    raw["examples"] = {"hi-IN": {"turns": [HINDI, HINDI, TELUGU], "confused": "", "stuck": ""}}
    with pytest.raises(UnusableAnswerError, match="in Hindi, in its own letters"):
        parsed_step(raw, languages=("hi-IN",), first=False, close=False)


async def test_a_step_is_told_each_language_it_is_written_in_and_how_it_is_spoken(
    fake: FakeModel,
) -> None:
    """FAILS IF: the examples in the call's second language are held to a list of words the writer
    was never shown, which no repair can clear."""
    context = _context(extra_languages=("te-IN",))
    context = replace(context, brief=replace(context.brief, language="hi-IN"))
    fake.answer = lambda name, _req: {
        **_good(name),
        "examples": {
            "hi-IN": {"turns": [HINDI] * 3, "confused": "", "stuck": "", "busy": ""},
            "te-IN": {"turns": [TELUGU] * 3, "confused": "", "stuck": "", "busy": ""},
        },
    }
    await write_script(WriteRequest("whole", context))
    asked = next(r for r in fake.requests if "THIS STEP" in r)
    assert "How Hindi (hi-IN) is spoken" in asked and "How Telugu (te-IN) is spoken" in asked


def test_an_unwritten_opening_is_not_said_to_open_with_nothing() -> None:
    assert "nothing" not in OPENING_UNWRITTEN_RULE and "standard line" in OPENING_UNWRITTEN_RULE


def test_a_hindi_sentence_ending_in_the_present_is_no_copied_tag() -> None:
    """FAILS IF: two steps whose lines both end in the plain present are sent back, which no writing
    in Hindi clears."""

    def ending(*said: str) -> list[str]:
        stages = [
            ConversationStage(
                id=f"s{n}",
                name=f"S{n}",
                instruction="Ask.",
                step=n,
                examples={"hi-IN": StepExamples(turns=[line])},
            )
            for n, line in enumerate(said, 1)
        ]
        return same_ending_problems(CallScript(schema_version=2, stages=stages))

    assert not ending("सारी बुकिंग फ़ोन पर दिख जाती है।", "हर बिल की कॉपी आपको मिल जाती है।")
    assert not ending("मैं यह इसलिए पूछ रही हूँ।", "मैं डेमो के बारे में बता रही हूँ।")
    tag = ending("यह ऐप फ़ोन पर चलता है, समझ गए?", "बिल यहीं बनता है, समझ गए?")
    assert tag and "“समझ गए”" in tag[0], "and the writer is told which words"


async def test_a_clinics_words_do_not_reach_a_company_that_sells_to_clinics(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: being filed under "Clinic or health" alone lets every writer use a clinic's words
    for the people a company rings."""
    tenant, _, _ = await _described(monkeypatch)
    described, vertical = await business_context(tenant)
    assert vertical == "clinic"
    async with tenant_session(tenant) as session:
        wording = await lead_fields_draft.wording_for(session, tenant, vertical, described)
    assert not wording.health
    assert wording.problems("x", "Clinic name") == [], "its owner's own word stays"
    assert wording.problems("x", "Symptom")
    care = {"evidence": "Business type: Clinic", "reason": "A clinic", "applies": True}
    raw = {"capabilities": {"health_business": care}}
    pool = "Business type: Clinic or health"
    judged, _ = copy_worker.ground_capabilities(raw, pool, rings="clinic owners")
    assert judged["capabilities"]["health_business"]["applies"] is None
    judged, _ = copy_worker.ground_capabilities(raw, pool)
    assert judged["capabilities"]["health_business"]["applies"] is True
