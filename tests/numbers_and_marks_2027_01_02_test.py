"""Three calls of 2 Jan 2027 (the business renamed): numbers half in Telugu and half in English, a
phone number read out in Telugu, marks on a call page for what did not happen, and a call that
"got as far as step 4 of 5" after its closing line."""

from __future__ import annotations

from dataclasses import dataclass
from types import SimpleNamespace

import pytest
from apps.api.insights.detection import left_open
from apps.workers.moments import contradicted
from apps.workers.step_truth import _said_the_close
from apps.workers.step_writer import everyday
from whyb_shared.english_figures import in_english_figures
from whyb_shared.said_aloud import said_aloud
from whyb_shared.speech_stops import Spoken
from whyb_shared.spoken_guard import spoken_swapped


@dataclass(frozen=True)
class _Line:
    speaker: str
    text: str


@pytest.mark.parametrize(
    ("written", "heard"),
    [
        ("ఇది 10 ఎకరాల గేటెడ్ కమ్యూనిటీ.", "ఇది ten acres గేటెడ్ కమ్యూనిటీ."),
        ("ఇది పది ఎకరాల్లో ఉంది.", "ఇది ten acres లో ఉంది."),
        ("నలభై వేల చదరపు అడుగుల clubhouse ఉంది.", "forty thousand square feet clubhouse ఉంది."),
        ("ఒక ఎకరం ఉంది.", "one acre ఉంది."),
        ("ఇరవై ఐదు శాతం advance.", "twenty five percent advance."),
        ("మా ఊరు 12 కిలోమీటర్ల దూరం.", "మా ఊరు twelve kilometres దూరం."),
    ],
)
def test_a_number_and_its_unit_are_in_one_language(written: str, heard: str) -> None:
    """FAILS IF: "10 ekaraalu" or "chadarapu adugulu" reaches the voice, on a call or in a line
    Pip writes."""
    assert said_aloud(written, "te-IN") == heard
    assert everyday(written, "te-IN") == heard


@pytest.mark.parametrize(
    "number",
    [
        "8000000059",
        "ఎనిమిది సున్నా సున్నా సున్నా సున్నా, సున్నా సున్నా సున్నా ఐదు తొమ్మిది",
    ],
)
def test_a_phone_number_is_read_in_english(number: str) -> None:
    """FAILS IF: a Telugu call reads a phone number out in Telugu, whichever way it was written."""
    heard = said_aloud(f"మీ ఫోన్ నంబర్ {number} కదా అండి?", "te-IN")
    assert heard == ("మీ ఫోన్ నంబర్ eight zero zero zero zero, zero zero zero five nine కదా అండి?")


@pytest.mark.parametrize(
    ("written", "heard"),
    [
        ("నలభై వేల square feetలు అండి.", "forty thousand square feet అండి."),
        ("పది acres లో ఉంది.", "ten acres లో ఉంది."),
        ("rate per square feet ఎంత?", "rate per square feet ఎంత?"),
    ],
)
def test_a_telugu_number_before_an_english_measure_is_said_in_english(
    written: str, heard: str
) -> None:
    """FAILS IF: "nalabhai vela square feet" is said half in each language (6:45 pm call)."""
    assert in_english_figures(written, "te-IN") == heard


def test_and_is_the_word_people_say() -> None:
    assert spoken_swapped("gym మరియు swimming pool", "te-IN") == "gym ఇంకా swimming pool"


def test_a_last_digit_keeps_what_was_joined_to_it() -> None:
    assert in_english_figures("ఒకటి రెండు మూడు నాలుగుకి call చేయండి", "te-IN") == (
        "one two three four కి call చేయండి"
    )


@pytest.mark.parametrize(
    "text",
    [
        "రెండు మూడు రోజుల్లో చెప్తాము.",
        "ఒకటి చెప్పండి.",
        "ఎకరాలు ఎన్ని కావాలి?",
        "మీకు ఎన్ని ఎకరాలు కావాలి?",
        "నాలుగు గంటలకు రండి.",
    ],
)
def test_small_counts_and_times_are_left_as_people_say_them(text: str) -> None:
    """FAILS IF: "two or three days", a unit with no number or an hour is turned into English."""
    assert in_english_figures(text, "te-IN") == text


@pytest.mark.parametrize("language", ["hi-IN", "ta-IN", "en-IN"])
def test_a_language_with_no_such_rule_is_left_as_it_was(language: str) -> None:
    for text in ("दस एकड़", "आठ शून्य एक नौ आठ", "ten acres", "பத்து ஏக்கர்"):
        assert in_english_figures(text, language) == text


INVITE = "ఒకసారి సైట్ విజిట్ కి వస్తారా అండి? మీకు ఏ రోజు వీలుగా ఉంటుంది?"
REFUSES = "site visit ఏం కుదరదండి, site visit లేకుండా నాకు details call చేసి చెప్పలేరా?"
ANSWERS = "మా సేల్స్ టీమ్ మీకు కాల్ చేసి details చెప్తారు అండి."


def _call(said: str, reply: str = ANSWERS) -> list[_Line]:
    return [_Line("agent", INVITE), _Line("caller", said), _Line("agent", reply)]


@pytest.mark.parametrize(
    ("said", "wrong"),
    [
        (REFUSES, True),
        ("रविवार को नहीं आ पाऊँगा, visit नहीं चाहिए", True),
        ("I can't come for a visit.", True),
        ("వస్తాను, ఆదివారం వీలుగా ఉంటుంది అండి.", False),
        ("రేపు రాలేను, ఎల్లుండి వస్తాను.", False),
        ("I can't come on Saturday, I will come on Sunday.", False),
    ],
)
def test_a_visit_turned_down_is_no_booking_agreed(said: str, wrong: bool) -> None:
    """FAILS IF: a caller who will not come is marked as having agreed, on their line or on the
    agent's after it, or one who names another day loses the mark."""
    assert contradicted("booking_agreed", 1, _call(said)) is wrong
    assert contradicted("booking_agreed", 2, _call(said)) is wrong


def test_asking_to_be_told_by_phone_and_being_told_who_rings_is_answered() -> None:
    """FAILS IF: "Agent could not answer" stands where the agent gave what was asked for."""
    assert not left_open(_call(REFUSES), 2)
    assert left_open(_call("ధర ఎంత?", "నాకు తెలియదు అండి, మా టీమ్ కాల్ చేస్తారు."), 2)


@pytest.mark.parametrize(
    ("reached", "last", "closed"),
    [
        ({1, 2, 3, 4}, "మా టీమ్ కాల్ చేస్తారు. థాంక్యూ అండి. ఉంటాను అండి.", True),
        ({1, 2, 3, 4}, "ఏ రోజు వీలుగా ఉంటుంది అండి?", False),
        ({1, 2}, "సరే అండి, ఉంటాను.", False),
        ({1, 2, 3, 4, 5}, "సరే అండి, ఉంటాను.", False),
    ],
)
def test_a_goodbye_after_the_step_before_it_is_the_last_step(
    reached: set[int], last: str, closed: bool
) -> None:
    """FAILS IF: a closing line spoken word for word leaves the call a step short, or a call cut
    short with a goodbye reads as finished."""
    names = {n: f"Step {n}" for n in range(1, 6)}
    turns = [
        SimpleNamespace(speaker="agent", text=last),
        SimpleNamespace(speaker="caller", text=""),
    ]
    assert _said_the_close(names, set(), reached, turns) is closed  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("said", "marked"),
    [
        ("square feet rate ఎంత పడుతుంది?", False),
        ("What does a square foot cost?", False),
        ("एक स्क्वेयर फीट का रेट क्या है?", False),
        ("పేమెంట్ ఎలా చేయాలి?", True),
        ("Can I pay in instalments?", True),
        ("डिलीवरी कब होगी?", True),
        ("டெலிவரி எப்போது?", True),
    ],
)
def test_a_question_about_the_rate_is_not_one_about_delivery_or_payment(
    said: str, marked: bool
) -> None:
    lines = [Spoken("agent", "Tell me."), Spoken("caller", said)]
    assert contradicted("asked_delivery_or_payment", 1, lines) is not marked
