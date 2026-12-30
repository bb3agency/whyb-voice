"""What our AI writes for a business is held to what its owner and its sources really say.

No model is asked: each test hands the code an answer a model can really give.
"""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.agents import company_training
from apps.api.db.session import tenant_session
from apps.workers.campaign_script_ask import sourced_in
from apps.workers.training_sections import refused_as, within, written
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
