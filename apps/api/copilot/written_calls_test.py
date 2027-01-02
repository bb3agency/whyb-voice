"""Machine text never reaches a person: a call the model wrote out instead of making it."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from tests.api_security_test import _make_tenant

from apps.api.copilot import service
from apps.api.copilot.id_kinds_test import (
    _agent_of,
    _ask,
    _campaign,
    _draft_call,
    _run,
    _said,
    _scripted,
    _turn,
)
from apps.api.copilot.id_kinds_test import gemini_only as gemini_only
from apps.api.copilot.schemas import CopilotTurn
from apps.api.copilot.written_calls import NOT_SHOWN, clean_answer, tool_names, writes_a_call

#: What an owner read on 2 Jan 2027 in place of their new script, shortened.
SEEN = (
    '<call:default_api:agents_do action="script draft" args={{because:Please correct the script '
    "of this campaign.,,instruction:1) Step 1 asks only if the villa is to live in or to invest. "
    "2) In the opening line, start with 'namaskaram andi'.}}/>"
)


@pytest.mark.parametrize(
    "text",
    [
        SEEN,
        "<agent_action>\n  <action>script_draft</action>\n</agent_action>",
        "<tool_call>{}</tool_call>",
        "<function_calls>",
        "```tool_code\nprint(default_api.agents_do())\n```",
        'agents_do(action="script_draft")',
        "Calling agents_do now.",
        "I used `leads_find` to look it up.",
        "call: script_draft {instruction: shorter}",
        '{"tool_name": "x", "args": {}}',
        "print(api.run())",
        "<|tool_call_begin|>",
        "<invoke name='x'>",
    ],
)
def test_a_written_call_is_known_however_it_is_spelled(text: str) -> None:
    assert writes_a_call(text)
    assert writes_a_call(f"I will start on it now.\n\n{text}")


def test_every_tool_of_ours_is_known_by_its_name() -> None:
    """FAILS IF: a tool added tomorrow can be written out in a shape nobody listed."""
    names = [name for name in tool_names() if "_" in name]
    assert len(names) > 50
    assert [name for name in names if not writes_a_call(f"~~{name} now~~")] == []


@pytest.mark.parametrize(
    "text",
    [
        "I can draft the script for the campaign now.",
        "Call Ravi at 4:30 PM. Your script says <name> where the person's name goes.",
        "1) Ask if the villa is to live in or to invest. 2) Offer 11 in the morning or 4.",
        "Your website should send `phone` and `name` in the form.",
        "A call costs \u20b94.50 a minute (x < 3 and y > 2).",
        "| Lead | Calls |\n|---|---|\n| Ravi | 3 |",
        "Send it to owner_name@example.com, or open example.com/leads_find.",
    ],
)
def test_an_ordinary_answer_is_never_taken_for_one(text: str) -> None:
    assert not writes_a_call(text)
    assert clean_answer(text) == text


def test_nothing_our_own_help_says_is_taken_for_one() -> None:
    """Every sentence of every help article, which Pip answers from in its words."""
    said: list[str] = []

    def walk(value: Any) -> None:
        if isinstance(value, str):
            said.append(value)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    for path in (Path(__file__).parent / "help_library").glob("*.json"):
        article = json.loads(path.read_text(encoding="utf-8"))
        for part in ("title", "answer", "questions", "also", "steps", "needs", "notes"):
            walk(article.get(part))
    assert len(said) > 500
    assert [line for line in said if writes_a_call(line)] == []


async def test_what_the_owner_saw_is_now_the_real_call(
    gemini_only: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the owner reads the markup, or gets no draft to approve."""
    tenant_id, _slug, token = await _make_tenant()
    campaign_id = await _campaign(tenant_id, await _agent_of(tenant_id))
    sent = _scripted(
        monkeypatch,
        [
            _turn(content=SEEN),
            _turn(content="<call:agents_do>"),
            _draft_call(2, holder_id=str(campaign_id)),
        ],
    )
    events = await _run(tenant_id, token)
    assert not writes_a_call(_said(events)) and "default_api" not in _said(events)
    assert [messages[-1]["content"] for messages in sent[1:3]] == [service.WRITTEN_CALL_NOTE] * 2
    (proposal,) = [e.proposal for e in events if e.proposal is not None]
    assert proposal.tool == "script_draft"


async def test_a_model_that_goes_on_writing_it_ends_in_a_plain_line(
    gemini_only: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    _scripted(monkeypatch, [_turn(content=f"Starting now. {SEEN}")] * 6)
    said = _said(await _run(tenant_id, token))
    assert service.WRITTEN_CALL_FAILED in said and not writes_a_call(said)


def test_the_last_door_lets_none_through() -> None:
    """FAILS IF: an exit of the loop that forgot to look can still show one."""
    speech = service._Speech()
    assert speech.add(SEEN).text == service.WRITTEN_CALL_FAILED
    assert speech.add(SEEN).text == ""
    assert speech.add("Done.").text == "Done."


def test_an_old_one_is_neither_read_again_nor_shown_to_the_model() -> None:
    assert clean_answer(SEEN) == NOT_SHOWN
    assert clean_answer(f"Your script is long.\n\n{SEEN}") == f"Your script is long.\n\n{NOT_SHOWN}"
    asked = _ask().model_copy(
        update={
            "history": [
                CopilotTurn(role="user", content="Correct the script with agents_do"),
                CopilotTurn(role="assistant", content=SEEN),
            ]
        }
    )
    sent = service.build_messages(asked, "", "client")
    assert sent[1]["content"] == "Correct the script with agents_do", "a person's own words stay"
    assert sent[2]["content"] == NOT_SHOWN
