"""A detail the campaign's goal already settles is offered to be dropped, never dropped, and only
where the goal says it. Made-up businesses; the words of each call language are read from
`call_words.json`, so a language added there is covered here."""

from __future__ import annotations

import json
from typing import Any, Final

import pytest
from apps.api.agents.field_suggestions import applicable, apply
from apps.api.agents.settled_details import settled_by_goal
from apps.api.db.session import tenant_session
from apps.workers.field_suggestions import Inputs, shape_suggestions
from sqlalchemy import text
from tests.details_to_note_2026_11_29_test import _http, _old_campaign, _suggestions
from whyb_shared.call_words import say
from whyb_shared.extraction import ExtractionField


def _f(label: str, *choices: str) -> ExtractionField:
    key = "".join(c if c.isascii() and c.isalnum() else "_" for c in label.lower()).strip("_")
    return ExtractionField(
        key=f"d_{key}",
        label=label,
        type="enum" if choices else "text",
        enum_values=list(choices) or None,
    )


LOCATION: Final = _f("Location")
BHK: Final = _f("BHK", "1BHK", "2BHK", "3BHK", "4BHK", "5BHK+")
BUDGET: Final = _f("Budget (lakhs)")
TIMELINE: Final = _f("Timeline", "3 months", "6 months", "12 months")

ONE_PROJECT: Final = (
    "Call people who asked about our 3 BHK villas and book a site visit.\n"
    "Location: Green Park, Lakeside\n"
    "Price: from 90 lakhs"
)


def _offered(goal: str, *fields: ExtractionField, kind: Any = "campaign") -> list[tuple[str, ...]]:
    found = shape_suggestions(kind, Inputs(context="", fields=list(fields), goal=goal))
    return [(s.kind, s.field_label, *s.values) for s in found]


def test_a_goal_about_one_place_and_one_size_offers_to_stop_noting_both() -> None:
    """FAILS IF: every buyer of one 3 BHK project is still asked for a location and a size
    without the owner being shown that they could stop."""
    assert _offered(ONE_PROJECT, BUDGET, LOCATION, BHK, TIMELINE) == [
        ("remove_fields", "Your goal says \u201cGreen Park, Lakeside\u201d", "Location"),
        ("remove_fields", "Your goal says \u201c3 BHK\u201d", "BHK"),
    ]


def test_it_is_offered_and_each_one_stands_alone() -> None:
    fields = [BUDGET, LOCATION, BHK]
    place, size = shape_suggestions("campaign", Inputs(context="", fields=fields, goal=ONE_PROJECT))
    assert place.id != size.id
    after = apply(place, fields)
    assert [f.label for f in after] == ["Budget (lakhs)", "BHK"]
    assert applicable(size, after)


@pytest.mark.parametrize(
    "goal",
    [
        "Call people who asked about our villas and book a site visit.",
        "Call people in Lakeside who asked about our villas.",
        "Call people who asked about our 2 and 3 BHK villas.",
        "Call people who asked about our 2/3 BHK flats.",
        "Call about our 2 BHK flats. Some of them asked for a 3 BHK.",
        "Find out which size they want: 3 BHK or something else.",
        "Ask whether they would take a 3 BHK.",
        "We have no 3 BHK left.",
        "Location: ask which one they prefer",
        "Location: Green Park or Lake View",
        "Location: Green Park. Second list, location: Lake View.",
        "Size: 2 or 3 BHK",
        "They must decide within 3 months.",
        "Call 3 people about BHK.",
        "",
    ],
)
def test_a_goal_that_does_not_settle_it_offers_nothing(goal: str) -> None:
    assert _offered(goal, BUDGET, LOCATION, BHK, TIMELINE) == []


@pytest.mark.parametrize(
    "label", ["Pickup location", "Delivery location", "Home town", "Current city", "Their location"]
)
def test_a_place_of_the_persons_own_is_never_settled(label: str) -> None:
    goal = "Location: Green Park. City: Lakeside. Town: Lakeside."
    assert settled_by_goal(_f(label), goal) is None


@pytest.mark.parametrize("label", ["Family size", "Team size", "Party size"])
def test_a_size_of_the_persons_own_is_never_settled(label: str) -> None:
    assert settled_by_goal(_f(label), "Size: 1200 sq ft") is None


def test_an_open_ended_choice_is_a_range_and_settles_nothing() -> None:
    assert settled_by_goal(BHK, "Call about our 5 BHK villas.") is None


def test_any_trade_and_any_unit() -> None:
    plot = _f("Plot size", "150 sq yards", "200 sq yards")
    assert settled_by_goal(plot, "Invite them to see our 200 sq yards plots.") == "200 sq yards"
    assert settled_by_goal(_f("City"), "- City: Lakeside\n- Course: evening batch") == "Lakeside"


def test_an_inbound_line_is_left_alone() -> None:
    """Anyone may ring a line, for anything the business has."""
    assert _offered(ONE_PROJECT, LOCATION, BHK, kind="line") == []


def _words(key: str) -> list[str]:
    """The plain words of an entry: its alternatives that are not patterns."""
    body = say(key).replace("(?<!\\w)(?:", "").replace(")(?!\\w)", "")
    return [word for word in body.split("|") if not set(word) & set("\\?*+[](){}")]


@pytest.mark.parametrize("name", _words("settled_details._PLACE_DETAIL"))
def test_the_place_is_read_under_its_name_in_every_language_listed(name: str) -> None:
    assert settled_by_goal(_f(name), f"{name}: Green Park") == "Green Park"


@pytest.mark.parametrize("join", _words("settled_details._JOINS"))
def test_two_sizes_are_two_in_every_language_listed(join: str) -> None:
    assert settled_by_goal(BHK, f"2 {join} 3 BHK") is None


@pytest.mark.parametrize("word", _words("settled_details._LEFT_OPEN"))
def test_a_size_left_open_is_open_in_every_language_listed(word: str) -> None:
    assert settled_by_goal(BHK, f"{word} 3 BHK") is None


@pytest.mark.parametrize(
    "script", ["\u0c05\u0c2e\u0c4d\u0c2e", "\u0918\u0930", "\u0bb5\u0bc0\u0b9f\u0bc1"]
)
def test_a_size_is_read_in_a_goal_of_any_letters(script: str) -> None:
    """Telugu, Hindi, and Tamil, which has no words in the lists: the number and the unit are
    the choices' own. A place under a name no list holds is left alone."""
    assert settled_by_goal(BHK, f"{script} 3 BHK {script}.") == "3 BHK"
    assert settled_by_goal(_f(script), f"{script}: Green Park") is None


async def test_saving_the_goal_offers_it_and_changes_nothing() -> None:
    """FAILS IF: the owner is told only after a model ran, or a note goes without their press."""
    tenant_id, _agent_id, campaign_id = await _old_campaign("settled-goal", request=None)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET extraction_fields = CAST(:f AS jsonb) WHERE id = :c"),
            {
                "f": json.dumps([f.model_dump(mode="json") for f in (BUDGET, LOCATION, BHK)]),
                "c": campaign_id,
            },
        )
    saved = await _http(
        tenant_id, "PUT", f"/v1/campaigns/{campaign_id}/main-task", {"main_task": ONE_PROJECT}
    )
    assert saved.status_code == 200, saved.text
    offered = await _suggestions(tenant_id, campaign_id)
    assert [s["values"] for s in offered] == [["Location"], ["BHK"]]
    async with tenant_session(tenant_id) as session:
        noted = (
            await session.execute(
                text("SELECT extraction_fields FROM campaigns WHERE id = :c"), {"c": campaign_id}
            )
        ).scalar_one()
    assert [f["label"] for f in noted] == ["Budget (lakhs)", "Location", "BHK"]

    saved = await _http(
        tenant_id, "PUT", f"/v1/campaigns/{campaign_id}/main-task", {"main_task": "Book visits."}
    )
    assert await _suggestions(tenant_id, campaign_id) == []
