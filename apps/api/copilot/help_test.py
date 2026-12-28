"""`help_lookup` answers from the articles, says who may do it, and offers what comes next (D-1318).
Its glossary and its actions are covered in `coverage_actions_test.py`."""

from __future__ import annotations

from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.copilot import step_results
from apps.api.copilot.help import HELP_LOOKUP
from apps.api.copilot.help_library import by_id
from apps.api.copilot.tools import ToolContext

#: Help reads no database.
_NO_SESSION = cast(AsyncSession, None)


async def _ask(
    question: str, role: str = "owner", granted: frozenset[str] = frozenset()
) -> tuple[str, step_results.Offered]:
    context = ToolContext(tenant_id=None, role=role, granted=granted)
    with step_results.collecting() as offered:
        answer = await HELP_LOOKUP.run(_NO_SESSION, context, {"question": question})
    return answer, offered


async def test_a_how_to_is_answered_with_the_steps_and_the_buttons_as_written() -> None:
    answer, _offered = await _ask("campaign ela start cheyali. How do I start a campaign?")
    assert "## Start a campaign" in answer
    assert '3. Press "Start campaign".' in answer
    assert "Needed first: " in answer
    assert "Screen: Campaigns, in the left sidebar." in answer
    assert "[[" not in answer


async def test_the_panel_gets_the_links_the_screen_and_related_questions() -> None:
    _answer, offered = await _ask("How do I start a campaign?")
    results = offered.event()
    assert results is not None
    assert results.items[0].title == "Start a campaign"
    assert results.items[0].href == "/c/{slug}/campaigns"
    assert offered.next is not None
    assert offered.next[0].label == "Open Campaigns"
    related = {by_id()[other].questions[0] for other in by_id()["start-a-campaign"].related}
    assert {step.ask for step in offered.next[1:]} <= related
    assert 2 <= len(offered.next) <= 3


async def test_a_link_to_a_tab_reaches_the_panel() -> None:
    _answer, offered = await _ask("How do I add credit?")
    results = offered.event()
    assert results is not None
    assert results.items[0].href == "/c/{slug}/billing?tab=credits"


async def test_staff_are_told_who_can_and_offered_only_what_they_may_do() -> None:
    answer, offered = await _ask("How do I start a campaign?", role="staff")
    assert "This person's role cannot do it. The account owner can." in answer
    for step in offered.next or []:
        article = next((a for a in by_id().values() if a.questions[0] == step.ask), None)
        assert article is None or article.permission not in {"leads:dispatch", "org:manage"}


async def test_what_an_owner_may_hand_to_staff_is_not_called_impossible() -> None:
    answer, _offered = await _ask("How do I make a call to one person?", role="staff")
    assert "only if the account owner has allowed it" in answer
    allowed, _offered = await _ask(
        "How do I make a call to one person?", role="staff", granted=frozenset({"calls:place"})
    )
    assert "only if the account owner has allowed it" not in allowed.split("## ")[1]


async def test_nothing_that_fits_offers_nothing() -> None:
    answer, offered = await _ask("zzqx flurb")
    assert answer.startswith("No help entry matches")
    assert offered.event() is None and offered.next is None
