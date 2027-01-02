"""Words shown while the model writes them: what goes out at once, and what waits (D-1316)."""

from __future__ import annotations

from collections.abc import AsyncIterator, Sequence
from typing import Any

import pytest
from tests.gemini_serving import GEMINI_LEG

from apps.api.copilot import change_words, service, write_tools
from apps.api.copilot.live_answer import AnswerGate, next_piece
from apps.api.copilot.loop_test import (  # noqa: F401  (`gemini_only` is a fixture)
    TOOL_CONTEXT,
    _fake_tools,
    _tool_turn,
    gemini_only,
)
from apps.api.copilot.schemas import CopilotAskIn
from apps.api.copilot.written_calls import writes_a_call
from apps.workers import chat


def _ask(question: str) -> CopilotAskIn:
    return CopilotAskIn.model_validate(
        {
            "screen": {"route": "/c/x/leads", "title": "Leads", "realm": "client"},
            "question": question,
        }
    )


def _gate(**changes: Any) -> AnswerGate:
    settings: dict[str, Any] = {
        "live": True,
        "figures": lambda: frozenset({"12", "40"}),
        "refuse": writes_a_call,
    }
    return AnswerGate(**{**settings, **changes})


def _by_letter(gate: AnswerGate, text: str) -> list[str]:
    return [out for char in text if (out := gate.feed(char))]


# --- where a piece ends -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "piece"),
    [
        ("You have 12 leads. Two are hot.", "You have 12 leads. "),
        ("You spent Rs. 500 today. Good.", "You spent Rs. 500 today. "),
        ("Ask Dr. Rao first. Then call.", "Ask Dr. Rao first. "),
        ("It was 3.5 minutes long. Fine.", "It was 3.5 minutes long. "),
        ("1. Open Leads\n2. Pick one\n", "1. Open Leads\n"),
        ("**12 leads. Two are hot.** Next.", "**12 leads. Two are hot.** "),
        ("మీకు 12 లీడ్స్ ఉన్నాయి. రెండు హాట్.", "మీకు 12 లీడ్స్ ఉన్నాయి. "),
        ("आपके पास 12 लीड हैं। दो हॉट हैं।", "आपके पास 12 लीड हैं। "),
        ("| Day | Calls |\n|---|---|\n| Mon | 12 |\n\nThat is all.", None),
        ("Your leads", ""),
        ("Your leads.", ""),
        ("Rs. ", ""),
    ],
)
def test_a_piece_is_whole(text: str, piece: str | None) -> None:
    """FAILS IF: an answer is cut where the next words change how the last ones read."""
    if piece is None:
        assert text[: next_piece(text)] == "| Day | Calls |\n|---|---|\n| Mon | 12 |\n"
        assert next_piece("| Day | Calls |\n| Mon | 12 |\n") == 0
        return
    assert text[: next_piece(text)] == piece


def test_pieces_come_out_whole_and_in_order_however_the_stream_is_cut() -> None:
    answer = "You have 12 leads. Two are hot.\n\n- Ravi: 40 calls\n- Sita: 12 calls\nThat is all."
    for step in (1, 7, 1000):
        gate = _gate()
        shown = [gate.feed(answer[at : at + step]) for at in range(0, len(answer), step)]
        assert "".join(shown) + gate.rest() == answer
        assert gate.released[0] == "You have 12 leads. "


# --- what waits ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "sentence",
    [
        "I've updated the script. ",
        "I'll pause it for you. ",
        "I am opening Billing now. ",
        "Let me change that. ",
        "Your campaign has been paused. ",
        "స్క్రిప్ట్ మార్చాను. ",
        "मैंने स्क्रिप्ट बदल दी है। ",
        "Script marchanu. ",
        "Maine script badal di. ",
        "ನಿಮಗೆ ಲೀಡ್ ಇದೆ. ",
        "You have 77 leads. ",
        "<agent_action> x. ",
    ],
)
def test_a_sentence_that_could_turn_out_false_waits_with_everything_after_it(
    sentence: str,
) -> None:
    """FAILS IF: a claim of a change, in any language Pip answers in, an unproved figure or a
    call written as text is on the screen before the server knows (5 Nov 2026)."""
    gate = _gate()
    shown = _by_letter(gate, f"You have 12 leads. {sentence}Two are hot. ")
    assert shown == ["You have 12 leads. "]
    assert gate.rest() == f"{sentence}Two are hot. "


@pytest.mark.parametrize(
    "sentence",
    [
        "You have 12 leads. ",
        "I found 12 leads that asked about price. ",
        "Ravi called 12 times this week. ",
        "మీకు 12 లీడ్స్ ఉన్నాయి. ",
        "आपके पास 12 लीड हैं। ",
        "Meeku 12 leads unnayi. ",
    ],
)
def test_an_ordinary_sentence_is_shown_as_soon_as_it_is_whole(sentence: str) -> None:
    assert _by_letter(_gate(), sentence + "A") == [sentence]


@pytest.mark.parametrize(
    ("question", "asks"),
    [
        ("pause my campaign", True),
        ("can you rename this agent", True),
        ("how many leads are hot, and mark them contacted", True),
        ("open the billing page", True),
        ("స్క్రిప్ట్ మార్చు", True),
        ("इसे बंद कर दो", True),
        ("script marchandi", True),
        ("how many leads came in today?", False),
        ("why did my calls stop yesterday?", False),
        ("which campaign did best", False),
        ("ఈ రోజు ఎన్ని కాల్స్ వచ్చాయి?", False),
        ("आज कितने कॉल आए?", False),
    ],
)
def test_a_request_for_a_change_is_told_from_a_question(question: str, asks: bool) -> None:
    assert change_words.asks_for_an_act(question) is asks


def test_a_sentence_already_read_is_not_said_again() -> None:
    gate = _gate(already_said=["You have 12 leads. "])
    assert gate.feed("You have 12 leads. Two are hot. S") == "Two are hot. "
    again = _gate(live=False, already_said=["You have 12 leads. "])
    again.feed("You have 12 leads. Two are hot.")
    assert again.rest() == "Two are hot."


# --- through the loop ---------------------------------------------------------------------

_Turn = tuple[Sequence[str], chat.ChatOutcome]


def _said(*fragments: str) -> _Turn:
    return fragments, chat.ChatOutcome(content="".join(fragments), finish_reason="stop")


def _record(monkeypatch: pytest.MonkeyPatch, turns: Sequence[_Turn], log: list[str]) -> None:
    """A model that writes `fragments` one after another, noting each as it leaves."""
    remaining = list(turns)

    def _stream(*args: Any, **kwargs: Any) -> AsyncIterator[chat.StreamEvent]:
        fragments, outcome = remaining.pop(0)

        async def _iterate() -> AsyncIterator[chat.StreamEvent]:
            for fragment in fragments:
                log.append(f"wrote {fragment!r}")
                yield chat.StreamEvent(text=fragment)
            log.append("ended")
            yield chat.StreamEvent(outcome=outcome)

        return _iterate()

    monkeypatch.setattr(chat, "stream", _stream)


async def _run(question: str, log: list[str]) -> list[service.CopilotEvent]:
    events = []
    async for event in service.run_copilot(
        _ask(question), tenant_leg=GEMINI_LEG, tool_context=TOOL_CONTEXT
    ):
        if event.text:
            log.append(f"shown {event.text!r}")
        events.append(event)
    return events


async def test_an_answer_is_on_the_screen_before_the_model_has_finished_it(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """THE POINT OF IT ALL. FAILS IF: text waits for the end of the turn, as it did."""
    log: list[str] = []
    _record(monkeypatch, [_said("Your leads are ", "on Leads. ", "Open one ", "to call.")], log)
    await _run("where are my leads?", log)
    # The space after the sentence waits for what follows it (`owner_egress`).
    assert log.index("shown 'Your leads are on Leads.'") < log.index("ended")
    assert [line for line in log if line.startswith("shown")][1:] == ["shown ' Open one to call.'"]


async def test_a_request_for_a_change_waits_for_what_the_server_says(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    log: list[str] = []
    _record(monkeypatch, [_said("Your campaign ", "is running. ", "Shall I go on?")], log)
    await _run("pause my campaign", log)
    assert min(at for at, line in enumerate(log) if line.startswith("shown")) > log.index("ended")


async def test_words_beside_a_plan_line_wait_for_the_call(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    log: list[str] = []
    _record(
        monkeypatch,
        [_said("<plan>Reading your leads.</plan>", "Your leads are there. ", "Yes.")],
        log,
    )
    await _run("where are my leads?", log)
    assert min(at for at, line in enumerate(log) if line.startswith("shown")) > log.index("ended")


async def test_a_wrong_figure_sends_the_model_on_from_what_was_read(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The good sentence stays, the bad one is never seen, and the good one is not said twice.
    FAILS IF: a correction repeats the answer's opening, or takes back what was shown."""
    sent: list[Any] = []
    _fake_tools(monkeypatch, {"leads_search": "12 leads, 40 calls"})
    turns = [
        _tool_turn(("leads_search", "{}")),
        [
            chat.StreamEvent(text="You have 12 leads. They made 99 calls."),
            chat.StreamEvent(
                outcome=chat.ChatOutcome(
                    content="You have 12 leads. They made 99 calls.", finish_reason="stop"
                )
            ),
        ],
        [
            chat.StreamEvent(text="You have 12 leads. They made 40 calls."),
            chat.StreamEvent(
                outcome=chat.ChatOutcome(
                    content="You have 12 leads. They made 40 calls.", finish_reason="stop"
                )
            ),
        ],
    ]

    def _stream(leg: Any, messages: Any, **kwargs: Any) -> AsyncIterator[chat.StreamEvent]:
        sent.append(messages)
        events = turns.pop(0)

        async def _iterate() -> AsyncIterator[chat.StreamEvent]:
            for event in events:
                yield event

        return _iterate()

    monkeypatch.setattr(chat, "stream", _stream)
    events = await _run("how many leads and calls?", [])
    assert "".join(e.text for e in events if e.text) == "You have 12 leads. They made 40 calls."
    told = sent[2][-1]["content"]
    assert "«You have 12 leads.»" in told and "99" in told
    assert "Nothing was shown" not in told


async def test_after_an_act_was_tried_the_rest_of_the_run_waits(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A model may act on a question that did not ask for it; from then on its words wait."""

    async def _plan(name: str, arguments: str, **kwargs: Any) -> Any:
        raise write_tools.WriteRefusedError("no", plain="It is not running.")

    monkeypatch.setattr(write_tools, "plan_write", _plan)
    log: list[str] = []
    refused = _tool_turn(("campaign_pause", "{}"))[-1].outcome
    assert refused is not None
    _record(monkeypatch, [((), refused), _said("It was not running. ", "Nothing to do.")], log)
    await _run("why is my campaign quiet?", log)
    ends = [at for at, line in enumerate(log) if line == "ended"]
    assert min(at for at, line in enumerate(log) if line.startswith("shown")) > ends[1]
