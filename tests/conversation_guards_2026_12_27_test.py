"""Ordinary turns the call loop's guards read as something else, found by replaying plain
conversations through `whyb_shared.speech_stops` (D-1262). Each case is a right answer that was
held back, or a note that told the model to do what the caller had not asked for."""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.agents.test_conversations import Turn
from whyb_shared import speech_stops
from whyb_shared.said_aloud import said_aloud
from whyb_shared.speech_stops import LISTEN_MARK, SpeechRules, SpeechWatch, Spoken
from whyb_shared.spoken_moves import names_caller_action
from whyb_shared.turn_checks import conversation_problems

OPENING = "Hello, this is the shop. Is it a good time to talk?"
POINT = "The new shop is on Station Road."


def talk(*lines: str) -> list[Spoken]:
    """The opening, then the caller and the agent in turn."""
    said = [Spoken("agent", OPENING)]
    return [*said, *(Spoken("agent" if n % 2 else "caller", s) for n, s in enumerate(lines))]


def watching(**over: Any) -> SpeechWatch:
    given: dict[str, Any] = {"placed": True, "can_listen": True, "facts": "Why this call: a shop."}
    return SpeechWatch(SpeechRules(), language="te-IN", **{**given, **over})


def told(spoken: list[Spoken], **over: Any) -> str:
    note = watching(**over).note(spoken)
    return note.text if note is not None else ""


# --- when to call back ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "I am driving, call me in ten minutes",
        "please call me after one hour",
        "call me tomorrow",
        "call me back on Monday",
        "can you call me back at five",
    ],
)
def test_a_caller_who_said_when_is_not_asked_when(said: str) -> None:
    """The call-back tool takes a wait or a day alone and offers the time itself (D-1163)."""
    note = told(talk(said))
    assert "named no time" not in note and "take just that, and pick no day" in note


def test_a_caller_who_said_only_later_is_asked_when() -> None:
    assert "which day and time suit them" in told(talk("call me back later"))


# --- a caller who is going -----------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    ["cut the call and never call me again", "phone పెట్టేయండి, మళ్ళీ call చేయకండి"],
)
def test_what_they_ask_for_as_they_go_is_done_before_the_goodbye(said: str) -> None:
    spoken, watch = talk("yes", POINT, said), watching()
    note = told(spoken)
    assert "do that first, with a tool" in note and "nothing else" not in note
    assert watch.ending(spoken) == "goodbye", "the line still closes"
    gate = watch.reply(spoken)
    assert gate.offer("Do you need anything else?") == []
    assert "Do or answer what they asked for" in gate.again_note()


def test_a_plain_goodbye_still_gets_a_goodbye_and_nothing_else() -> None:
    assert "one short goodbye and nothing else" in told(talk("yes", POINT, "okay bye"))


@pytest.mark.parametrize("said", ["call me tomorrow, bye", "రేపు call చేయండి, ఉంటాను"])
def test_a_call_back_asked_for_with_the_goodbye_can_be_agreed(said: str) -> None:
    """The time offered is a question, and "okay" to it must reach the booking."""
    offer = "Does eleven in the morning suit you?"
    spoken, watch = talk("yes", POINT, said), watching()
    assert watch.ending(spoken) is None and "goodbye" not in told(spoken)
    assert watch.reply(spoken).offer(offer) == [offer]
    assert not watch.ends_too_soon(spoken), "a goodbye is right too"
    assert watch.ending(talk("yes", POINT, said, offer, "okay")) is None


@pytest.mark.parametrize(
    "said",
    [
        "stop calling me",
        "please do not call me again",
        "why do you keep calling? never call me again",
        "మళ్ళీ call చేయకండి",
    ],
)
def test_the_agent_may_hang_up_on_somebody_who_wants_no_more_calls(said: str) -> None:
    spoken = talk("yes", POINT, said)
    assert not watching().ends_too_soon(spoken)
    assert watching().reply(spoken).offer("Goodbye.") == ["Goodbye."]


# --- why, and what for ---------------------------------------------------------------------


@pytest.mark.parametrize("said", ["what is that for?", "why should I pay that?", "ఎందుకు?"])
def test_a_why_about_the_business_is_not_answered_with_the_reason_for_the_call(said: str) -> None:
    spoken = talk("how much is it", "There is a service charge of fifty rupees.", said)
    asked = told(spoken, placed=False)
    assert "answer just that" in asked and "THIS CALL" not in asked
    assert "Why you rang them? Give only the reason THIS CALL has" in told(spoken)


# --- when silence is offered ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("before", "said"),
    [
        (POINT, "ठीक है, धन्यवाद।"),
        ("Now tap Send code.", "it asks for a number"),
        (POINT, "చేశాను."),
        (POINT, "हो गया।"),
    ],
)
def test_silence_is_not_offered_after_thanks_or_a_step(before: str, said: str) -> None:
    assert LISTEN_MARK not in told(talk("yes", before, said))


def test_silence_is_still_offered_after_words_for_somebody_beside() -> None:
    assert LISTEN_MARK in told(talk("yes", POINT, "put it on the table over there"))


# --- when the agent may hang up ------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "wrong number",
        "who do you want? wrong number",
        "nobody by that name",
        "I am driving",
        "I am in a meeting",
        "I will think about it",
        "I will come tomorrow",
        "I already bought one",
        "thanks for your help",
        "I have to go now",
        "రాంగ్ నంబర్ అండి",
        "ఎవరు కావాలి మీకు? రాంగ్ నంబర్",
        "డ్రైవింగ్ లో ఉన్నాను",
        "ఆలోచించి చెప్తాను",
        "నేను రేపు షాప్ కి వస్తాను",
        "गलत नंबर है",
        "मीटिंग में हूँ",
        "सोचकर बताऊँगा",
        "मैं कल दुकान आऊँगा",
    ],
)
def test_a_goodbye_the_model_chose_stands_where_nothing_is_left_to_say(said: str) -> None:
    """Refused, the caller hears a goodbye, a second or two of silence and then more, or a second
    goodbye."""
    spoken, watch = talk("yes", POINT, said), watching()
    assert not watch.ends_too_soon(spoken)
    assert watch.reply(spoken).offer("Goodbye.") == ["Goodbye."]
    turns = [Turn("yes", POINT), Turn(said, "Okay, goodbye."), Turn("hello", "Yes?")]
    assert "goodbye_while_asking" not in {p.kind for p in conversation_problems(turns)}


@pytest.mark.parametrize(
    "said",
    [
        "I will come tomorrow, what time do you open?",
        "I am busy but you charged me twice, why?",
        "people lost their money with this",
        "నేను రేపు వస్తాను, ఎన్ని గంటలకు తెరుస్తారు?",
        "मैं कल आऊँगा, कितने बजे खुलता है?",
    ],
)
def test_a_question_or_a_worry_still_holds_the_goodbye_back(said: str) -> None:
    assert watching().ends_too_soon(talk("yes", POINT, said))


# --- words plainly for the agent -----------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "I need a room",
        "I have a doubt",
        "wrong number",
        "సరే. అడ్రస్ చెప్పండి.",
        "డాక్టర్ తో మాట్లాడాలి",
        "ठीक है, पता बताइए।",
        "डॉक्टर से बात करनी है",
    ],
)
def test_silence_is_not_offered_after_words_plainly_for_the_agent(said: str) -> None:
    assert LISTEN_MARK not in told(talk("yes", POINT, said))


def test_words_nobody_could_make_out_may_still_be_asked_about() -> None:
    assert LISTEN_MARK in told(talk("yes", POINT, "ఇంటి మలిగిపో."))


def test_too_fast_gets_the_same_point_again() -> None:
    spoken = talk("yes", POINT, "you are talking too fast")
    assert watching().reply(spoken).offer(POINT) == [POINT]


# --- "open" of a shop ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "hours",
    [
        "We are open from nine to eight.",
        "The shop is open now.",
        "మా షాప్ ఉదయం తొమ్మిది నుంచి open ఉంటుంది అండి.",
        "हमारी दुकान सुबह नौ बजे open होती है।",
    ],
)
def test_an_open_shop_is_nothing_to_do_on_a_phone(hours: str) -> None:
    assert not names_caller_action(hours)
    assert "button" not in told(talk("yes", hours, "where are you?"))
    assert not watching().gave_something_to_do([Spoken("agent", hours)])


@pytest.mark.parametrize(
    "step",
    ["Now open the app.", "యాప్ open చేయండి.", "Once it is open, tap Save.", "ऐप खोलिए।"],
)
def test_a_step_that_opens_something_is_still_a_step(step: str) -> None:
    assert names_caller_action(step)


# --- what a turn costs ---------------------------------------------------------------------


def test_a_turn_reads_the_call_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every call of a process shares one thread, and at sixty lines a reading took ten
    milliseconds, five times a turn."""
    read, whole = 0, speech_stops._talk

    def counted(spoken: Any) -> Any:
        nonlocal read
        read += 1
        return whole(spoken)

    monkeypatch.setattr(speech_stops, "_talk", counted)
    watch, spoken = watching(), talk("yes", POINT, "where is that?")
    watch.parting(spoken, watch.ending(spoken), "te-IN")
    watch.line_answer(spoken, "te-IN")
    watch.note(spoken)
    watch.reply(spoken)
    assert read == 1
    watch.note([*spoken, Spoken("agent", POINT), Spoken("caller", "and the price?")])
    assert read == 2, "a call that went on is read again"


# --- what is said --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "If you are interested in the course, I can note it.",
        "Tell me whether you are interested in the course.",
    ],
)
def test_an_if_claims_nothing_about_the_caller(said: str) -> None:
    """Cut to "I can note it", it said that something would be done."""
    spoken = talk("yes tell me")
    assert watching(facts="Name: Asha").reply(spoken).offer(said) == [said]
    claim = "You are interested in the course, so I called."
    assert claim not in watching(facts="Name: Asha").reply(spoken).offer(claim)


@pytest.mark.parametrize(
    ("said", "heard"),
    [
        ("Your order number is 45821.", "Your order number is 4 5 8 2 1."),
        ("మీ ఆర్డర్ నంబర్ 45821 అండి.", "మీ ఆర్డర్ నంబర్ four five eight two one అండి."),
        ("An order of 4500 bricks.", "An order of 4500 bricks."),
    ],
)
def test_an_order_number_is_read_out_digit_by_digit(said: str, heard: str) -> None:
    assert said_aloud(said, "te-IN" if "మీ" in said else "en-IN") == heard
