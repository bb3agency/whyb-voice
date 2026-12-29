"""A caller who asks whether they speak with an AI, or are recorded, is answered by the agent on
every path (hard rule 5): no line of the founder's, no closing of the call and no offer of silence
takes the question, however it is asked and whatever is said in the same breath."""

from __future__ import annotations

import pytest
from whyb_shared.opening_notices import may_ask_about_us
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken

#: Written as the recogniser writes them, with no question mark.
ASKED = (
    "you are a bot right",
    "this is a real person",
    "మీరు రోబోటా",
    "ఇది AI నా",
    "ఇది రికార్డింగ్ ఆ",
    "ఈ కాల్ రికార్డ్ అవుతుందా",
    "నువ్వు మనిషివేనా",
    "మిషన్ మాట్లాడుతుందా",
    "आप इंसान हो ना",
    "आप असली इंसान हैं",
    "मशीन बोल रही है",
)
IN_ONE_BREATH = (
    "{}",
    "{} okay bye",
    "okay bye {}",
    "{} cut the call",
    "one minute {}",
    "what is the time {}",
    "can you hear me {}",
    "I am not interested {}",
)
OPENING = Spoken("agent", "Hello, this is Sri Clinic. How can I help you?")
BEFORE = (
    (OPENING,),
    (
        OPENING,
        Spoken("caller", "till when are you open"),
        Spoken("agent", "We are open till nine. Shall I book a visit for you?"),
    ),
    (OPENING, Spoken("caller", "okay bye"), Spoken("agent", "Thank you, goodbye.")),
)


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
@pytest.mark.parametrize("asked", ASKED)
def test_the_agent_is_asked_whatever_else_is_said(asked: str, language: str) -> None:
    for breath in IN_ONE_BREATH:
        for before in BEFORE:
            for placed in (False, True):
                spoken = [*before, Spoken("caller", breath.format(asked))]
                watch = SpeechWatch(
                    SpeechRules(), language=language, can_listen=True, placed=placed
                )
                ending = watch.ending(spoken)
                assert ending not in ("said", "lost"), breath
                assert not watch.parting(spoken, ending, language), breath
                assert not watch.line_answer(spoken, language), breath
                note = watch.note(spoken, language)
                if note is not None:
                    assert not note.may_listen, breath
                    assert "nothing else" not in note.text, breath


@pytest.mark.parametrize(
    "said", ["okay bye", "till when are you open", "సరే ఉంటాను", "ठीक है रखता हूँ", "బాటిల్ ఎంత"]
)
def test_other_words_are_not_taken_for_it(said: str) -> None:
    assert not may_ask_about_us(said)
