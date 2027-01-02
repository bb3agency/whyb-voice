"""The two test calls of 2 Jan 2027 (the business and the agent renamed), put through what our call
loop runs on a reply, and the same faults in other trades and languages."""

from __future__ import annotations

import pytest
from tests.speech_stops_replay import Call, replay
from whyb_shared.call_script import (
    CallScript,
    Objection,
    compile_call_script,
    compiled_answers,
)
from whyb_shared.their_times import gives_clock_time, in_their_words
from whyb_shared.turn_checks import (
    adds_nothing,
    asks_clock_time,
    invites_a_note,
    states_a_figure,
)

OPENING = (
    "నమస్కారం అండి, నేను Lakeside Homes నుండి Asha, ఏఐ అసిస్టెంట్ని మాట్లాడుతున్నాను అండి. "
    "మీరు మా villas గురించి enquire చేశారు కదా. ఇప్పుడు మాట్లాడటానికి మీకు వీలుగా ఉందా?"
)
LIVE_OR_INVEST = "ఇది మీరు ఉండటానికా అండి, లేదా investment కోసమా?"
WHAT_TIME = "ఏ time కి రాగలరు అండి?"
TEAM = "మా సేల్స్ టీమ్ మీకు కాల్ చేసి టైమ్ కన్ఫర్మ్ చేస్తారు."

GOOD_CALL = Call(
    name="2 Jan 2027, 3:51 pm",
    language="te-IN",
    turns=(
        ("agent", OPENING),
        ("caller", "చెప్పండి."),
        ("agent", f"ప్రాజెక్ట్ గురించి details చెప్పడానికి కాల్ చేశాను అండి. {LIVE_OR_INVEST}"),
        ("caller", "ఉండటానికి అండి."),
        ("agent", "ఎప్పుడు కొనాలనుకుంటున్నారు అండి?"),
        ("caller", "ఒక too 3 మంత్స్లో"),
        ("agent", "ఓకే అండి, మీ budget ఎంత అనుకుంటున్నారు?"),
        ("caller", "ఒక one point five నుంచి too crores అనుకుంటున్నాను అండి"),
        ("agent", "ఒకసారి సైట్ విజిట్ కి వస్తారా అండి? మీకు ఏ రోజు వీలుగా ఉంటుంది?"),
        ("caller", "వస్తాను నేను రేపు afternoon త్రీకి three థర్టీకి అట్టా వస్తానండి."),
        ("agent", WHAT_TIME),
        ("caller", "three three or three thirty PM."),
        ("agent", f"సరే అండి, {TEAM} థాంక్యూ అండి."),
        ("caller", "okay అండి. bye"),
        ("agent", "సరే అండి, ఉంటాను."),
    ),
)
BAD_CALL = Call(
    name="2 Jan 2027, 3:53 pm",
    language="te-IN",
    turns=(
        ("agent", OPENING),
        ("caller", "చెప్పండి చెప్పండి గుర్తొచ్చింది చెప్పండి ఇప్పుడు."),
        ("agent", LIVE_OR_INVEST),
        ("caller", "ఉండడానికా అండి?"),
        ("agent", "చాలా మంచిది అండి. మీరు ఎప్పుడు కొనాలనుకుంటున్నారు అండి?"),
        ("caller", "ఒక one one and half మంత్లో"),
        ("agent", "మంచిది అండి. మీ బడ్జెట్ ఎంత ప్లాన్ చేసుకున్నారు?"),
        ("caller", "ఒక one క్రోర్ అండి budget one or one point five"),
        ("agent", "ఒకసారి సైట్ విజిట్ కి వస్తారా అండి?"),
        ("caller", "వస్తాము."),
        ("agent", "ఏ రోజు మీకు వీలుగా ఉంటుంది అండి?"),
        ("caller", "Okay fourth అండి రేపు January fourth morning ten థర్టీకి లెవెన్కి అట్లా వస్తాను."),
        ("agent", WHAT_TIME),
        ("caller", "ten thirty eleven అట్లా."),
        ("agent", f"సరే అండి, పది ముప్పై నిమిషాలకు వస్తాను అని చెప్పారు కదా. {TEAM}"),
        ("caller", "okay okay అండి bye."),
        ("agent", "సరే అండి, ఉంటాను."),
    ),
)


def test_the_good_call_loses_nothing_but_the_time_it_need_not_ask() -> None:
    """FAILS IF: a check written for the bad call cuts a line of the good one."""
    done = replay(GOOD_CALL)
    assert done.unsaid == []
    assert len(done.asked_again) == 1 and WHAT_TIME in str(done.asked_again)


def test_the_bad_call_is_without_its_praise_and_says_the_time_as_it_was_said() -> None:
    """FAILS IF: praise comes through behind an answer the recogniser wrote with a "?", or alone;
    the time just given is asked for; or "ten thirty" comes back in Telugu number words."""
    done = replay(BAD_CALL)
    said = " ".join(line.text for line in done.turns if line.speaker == "agent")
    assert "మంచిది" not in said
    assert "ఎప్పుడు కొనాలనుకుంటున్నారు" in said and "బడ్జెట్" in said
    assert WHAT_TIME in str(done.asked_again)
    assert "ముప్పై" not in said and "ten thirty కి" in said


@pytest.mark.parametrize(
    ("said", "asked", "allowed"),
    [
        ("ఉండడానికా అండి?", LIVE_OR_INVEST, False),
        ("For my son?", "Is it for you, or for your son?", False),
        ("Thank you so much", "Shall I send the address?", True),
        ("How much is the fee?", "Which class is it for?", True),
        ("मेरे लिए?", "ये आपके लिए है या बच्चे के लिए?", False),
        ("Is there parking?", "", True),
    ],
)
def test_a_question_mark_alone_is_no_question_after_ours(
    said: str, asked: str, allowed: bool
) -> None:
    assert invites_a_note(said, asked) is allowed


@pytest.mark.parametrize(
    "text",
    ["మంచిది అండి.", "బాగుంది అండి.", "Good.", "That's good.", "अच्छी बात है जी.", "बढ़िया है."],
)
def test_plain_praise_adds_nothing_either(text: str) -> None:
    assert adds_nothing(text)


@pytest.mark.parametrize("text", ["Good morning.", "ఈ location చాలా బాగుంది అండి.", "ఓకే అండి."])
def test_a_greeting_a_fact_and_an_okay_are_kept(text: str) -> None:
    assert not adds_nothing(text)


@pytest.mark.parametrize(
    ("said", "language", "given"),
    [
        ("వస్తాను నేను రేపు afternoon త్రీకి three థర్టీకి అట్టా వస్తానండి.", "te-IN", True),
        ("ఐదు గంటలకు వస్తాను", "te-IN", True),
        ("शाम पाँच बजे", "hi-IN", True),
        ("Tomorrow at 4 pm", "en-IN", True),
        ("five o'clock", "en-IN", True),
        ("రేపు మధ్యాహ్నం వస్తాను", "te-IN", False),
        ("Saturday evening", "en-IN", False),
        ("January 4 evening", "en-IN", False),
        ("రెండు నెలల్లో", "te-IN", False),
        ("2 BHK", "en-IN", False),
    ],
)
def test_an_hour_is_told_from_a_day_a_part_of_it_and_a_count(
    said: str, language: str, given: bool
) -> None:
    """FAILS IF: "tomorrow afternoon" stops the agent from asking what time."""
    assert gives_clock_time(said, language) is given


def test_asking_what_time_is_told_from_asking_the_day_or_offering_an_hour() -> None:
    assert asks_clock_time(WHAT_TIME)
    assert asks_clock_time("कितने बजे आएँगे?")
    assert asks_clock_time("What time suits you?")
    assert not asks_clock_time("ఏ రోజు మీకు వీలుగా ఉంటుంది అండి?")
    assert not asks_clock_time("Shall we say 5 pm?")


@pytest.mark.parametrize(
    ("text", "said", "language", "back"),
    [
        ("పది ముప్పై నిమిషాలకు రండి.", "ten థర్టీకి", "te-IN", "ten thirty కి రండి."),
        ("పదిన్నరకి రండి.", "ten thirty", "te-IN", "ten thirty కి రండి."),
        ("10:30కి రండి.", "ten thirty", "te-IN", "ten thirty కి రండి."),
        ("साढ़े दस बजे आइए.", "ten thirty", "hi-IN", "ten thirty बजे आइए."),
        ("పదిన్నరకి రండి.", "పదిన్నరకి", "te-IN", "పదిన్నరకి రండి."),
        ("పదిన్నరకి రండి.", "eleven thirty", "te-IN", "పదిన్నరకి రండి."),
        ("పది గంటలకు రండి.", "ten thirty", "te-IN", "పది గంటలకు రండి."),
        (
            "రేపు మధ్యాహ్నం రెండు గంటలకు రావచ్చు అండి.",
            "రేపు afternoon టూకి",
            "te-IN",
            "రేపు afternoon two కి రావచ్చు అండి.",
        ),
        ("మధ్యాహ్నం రెండు గంటలకు రండి.", "మధ్యాహ్నం రెండు గంటలకు", "te-IN", "మధ్యాహ్నం రెండు గంటలకు రండి."),
        ("రెండు గంటలకు రండి.", "in two months", "te-IN", "రెండు గంటలకు రండి."),
        ("शाम पाँच बजे आइए.", "evening five", "hi-IN", "evening five बजे आइए."),
    ],
)
def test_a_time_goes_back_in_the_words_they_said_it_in(
    text: str, said: str, language: str, back: str
) -> None:
    """FAILS IF: "ten thirty" comes back in the call's number words, or a time they did not say, or
    said in their own language, is changed."""
    assert in_their_words(text, [said], language) == back


PRICE = "మా సేల్స్ టీమ్ మీకు సైట్ విజిట్ లో ప్రైస్ ఇంకా పేమెంట్ ప్లాన్ డీటెయిల్స్ చెప్తారు."
VISIT = "ఒకసారి సైట్ విజిట్ కి వస్తారా అండి?"
SCRIPT = (
    f"[OBJECTIONS] What to answer.\nQ: Price ఎంతో ఇప్పుడే చెప్పండి.\nA: {PRICE}\n\n[POLICIES]\n- None."
)
BUDGET = "మీ budget ఎంత అనుకుంటున్నారు?"


@pytest.mark.parametrize(
    ("said", "told"),
    [
        ("ఒక one one CR నుండి one point five CR వరకు అనుకుంటున్నామండి", False),
        ("sixty lakhs", False),
        ("మీ price ఎంత? మా budget one crore", True),
        ("మీ flats అక్కడ ఎంత price రేంజ్లో ఉన్నాయో చెప్తే.", True),
        ("ten minutes తర్వాత call చేయండి", True),
        ("budget లేదు అండి one rupee కూడా", True),
        ("నాకు తెలియదు అండి", True),
    ],
)
def test_the_price_answer_waits_until_they_ask_the_price(said: str, told: bool) -> None:
    """FAILS IF: naming a budget draws the script's answer to "tell me the price", or somebody who
    asks, puts it off, says no or does not know loses an answer meant for them."""
    call = Call(
        name="price",
        language="te-IN",
        turns=(
            ("agent", OPENING),
            ("caller", "చెప్పండి."),
            ("agent", BUDGET),
            ("caller", said),
            ("agent", f"{PRICE} {VISIT}"),
        ),
        known=SCRIPT,
    )
    reply = replay(call).turns[-1].text
    assert (PRICE in reply) is told and VISIT in reply


def test_the_scripts_answers_are_read_back_from_the_instructions() -> None:
    script = CallScript(
        schema_version=2,
        opening_line="Hello.",
        objections=[Objection(objection="Too costly.", response="It is free.")],
    )
    assert compiled_answers(compile_call_script(script)) == [("Too costly.", "It is free.")]
    assert compiled_answers("[POLICIES]\nQ: a\nA: b") == []


def test_telling_them_the_team_will_tell_the_price_tells_no_price() -> None:
    assert not states_a_figure(PRICE)
    assert states_a_figure("It is sixty lakhs.") and states_a_figure("₹4,500")
