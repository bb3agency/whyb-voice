"""What our AI writes for a business is held to what its owner and its sources really say.

No model is asked: each test hands the code an answer a model can really give.
"""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.agents import company_training
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.workers import business_copy as copy_worker
from apps.workers import company_training_draft as training_worker
from apps.workers import script_context
from apps.workers.campaign_script_ask import sourced_in
from apps.workers.lead_fields_draft import READ_AS, business_context
from apps.workers.training_sections import refused_as, within, written
from sqlalchemy import text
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

__all__ = ["alerts"]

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


async def test_a_description_put_right_at_sign_up_reaches_a_training_already_written(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, headers, _ = await _described(monkeypatch)
    async with _client() as http:
        await http.put(
            "/v1/first-run/agent",
            headers=headers,
            json={"name": "Asha", "language_primary": "en-IN", "languages_extra": []},
        )
    async with tenant_session(tenant) as session:
        await company_training.save_written(
            session, tenant, training=WRITTEN, base_version=0, owner_edits={}, last_write={}
        )
        await session.execute(text("UPDATE company_trainings SET proposal = NULL"))
    right = "We sell cloth to boutiques in Guntur and Vijayawada, never to shoppers."
    async with _client() as http:
        await http.put("/v1/first-run/brief", headers=headers, json={"brief": right})
    read = await _read(tenant)
    assert read.overview == right
    assert read.proposal is not None and read.proposal.reasons == ("owner_words",)
