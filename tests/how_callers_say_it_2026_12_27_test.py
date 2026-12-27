"""What callers say about the call itself, with "sir" or "andi" beside it, and the questions of two
words that carry no question mark.

"One minute, sir" was not taken for a wait, so the caller was asked if they were there. "Do you take
cards", which the recogniser writes without its mark, was not taken for a question, so an answer
given before was held back and the model was told that it might stay silent."""

from __future__ import annotations

import pytest
from whyb_shared.call_moments import (
    asks_who_or_why,
    cannot_hear,
    is_confused,
    leaving,
    moment_of,
    will_call_us,
)
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken, wants_it_again
from whyb_shared.turn_checks import caller_says_done

HELLO = "నమస్తే అండి, శ్రీ డెంటల్ నుంచి మాట్లాడుతున్నాను."
BOOKED = "మీ అపాయింట్‌మెంట్ రేపు పదకొండు గంటలకు బుక్ అయింది."


def a_call(previous: str, said: str, lang: str = "te") -> tuple[SpeechWatch, list[Spoken]]:
    watch = SpeechWatch(SpeechRules(), language=f"{lang}-IN", can_listen=True)
    return watch, [
        Spoken("agent", HELLO),
        Spoken("caller", "సరే చెప్పండి"),
        Spoken("agent", previous),
        Spoken("caller", said),
    ]


@pytest.mark.parametrize(
    ("told", "said"),
    [
        ("మా దగ్గర కార్డు కూడా తీసుకుంటాం అండి.", "కార్డు తీసుకుంటారా"),
        ("పార్కింగ్ బిల్డింగ్ వెనకాల ఉంది అండి.", "పార్కింగ్ ఉందా అండి"),
        ("డెలివరీ కూడా ఇస్తాం అండి మా ఊర్లో.", "డెలివరీ ఇస్తారా"),
    ],
)
def test_two_words_that_ask_get_their_answer_though_it_was_told_before(
    told: str, said: str
) -> None:
    watch, talk = a_call(told, said)
    assert watch.reply(talk).offer(told) == [told]
    note = watch.note(talk)
    assert note is None or not note.may_listen, "nobody is told that it may stay silent"


def test_what_was_told_before_is_still_held_where_nobody_asks() -> None:
    told = "డెలివరీ కూడా ఇస్తాం అండి మా ఊర్లో."
    watch, talk = a_call(told, "ఓకే అర్థమైంది")
    assert watch.reply(talk).offer(told) == []


def test_a_goodbye_with_a_question_behind_it_does_not_close_the_line() -> None:
    watch, talk = a_call(BOOKED, "సరే ఉంటాను అండి, పార్కింగ్ ఉందా")
    assert watch.ending(talk) is None


def test_okay_is_not_said_twice_in_one_breath() -> None:
    """A bare "okay" has the model asked again, and its second answer may be "okay" again."""
    watch, talk = a_call(BOOKED, "మా అబ్బాయి కోసం అండి")
    gate = watch.reply(talk)
    assert gate.offer("సరే.") == ["సరే."]
    again = gate.second()
    assert again.offer("సరే.") == []
    assert again.offer("మీ అబ్బాయి పేరు చెప్పండి.") == ["మీ అబ్బాయి పేరు చెప్పండి."]


# -- the moments about the call itself --------------------------------------------------


@pytest.mark.parametrize(
    ("said", "moment"),
    [
        ("one minute sir", "hold"),
        ("one minute please", "hold"),
        ("ఒక్క నిమిషం అండి", "hold"),
        ("एक मिनट जी", "hold"),
        ("can you hear me sir", "hear_me"),
        ("వినిపిస్తోందా అండి", "hear_me"),
        ("హలో వినిపిస్తోందా అండి", "hear_me"),
        ("లైన్ లో ఉన్నారా అండి", "there"),
        ("హలో సార్", "hello"),
        ("వినండి సార్", "let_me"),
        ("sir", None),
        ("అండి", None),
        ("okay sir", None),
        ("ఒక్క నిమిషం అండి, ఫీజు ఎంత", None),
    ],
)
def test_a_word_of_respect_changes_no_moment(said: str, moment: str | None) -> None:
    assert moment_of(said) == moment


@pytest.mark.parametrize(
    ("said", "how"),
    [
        ("bye sir", "goodbye"),
        ("ఉంటాను సార్", "goodbye"),
        ("కట్ చేయండి సార్", "hang_up"),
        ("రేపు నేనే కాల్ చేస్తాను సార్", "will_call"),
    ],
)
def test_nor_does_it_hide_that_they_are_going(said: str, how: str) -> None:
    assert leaving(said, previous=BOOKED, replies=2) == how


def test_a_caller_who_politely_asks_for_a_minute_is_on_hold() -> None:
    watch, talk = a_call(BOOKED, "ఒక్క నిమిషం అండి")
    assert watch.on_hold(talk)


def test_respect_after_a_way_of_closing_does_not_hide_it() -> None:
    watch, talk = a_call(BOOKED, "चलता हूँ सर", "hi")
    assert not watch.ends_too_soon(talk)


def test_done_and_not_understood_are_heard_when_said_politely() -> None:
    assert is_confused("నాకు అర్థం కాలేదండి")
    assert caller_says_done("చేశానండి")


# -- "what is the time?" --------------------------------------------------


@pytest.mark.parametrize(
    ("told", "asked", "answer", "lang"),
    [
        ("Your appointment is tomorrow at eleven.", "what is the time", "Eleven AM.", "en"),
        ("Your slot is at eleven.", "what is the time", "Eleven AM.", "en"),
        (BOOKED, "టైమ్ ఎంత", "పదకొండు గంటలకు.", "te"),
        ("డెలివరీ సోమవారం వస్తుంది.", "టైమ్ చెప్పండి", "పదకొండు గంటలకు.", "te"),
    ],
)
def test_the_time_of_what_was_just_said_is_not_the_clocks(
    told: str, asked: str, answer: str, lang: str
) -> None:
    """Told of an appointment and asked for its time, the agent read out the time of day, and put
    the clock's in the place of the right one the model gave."""
    watch, talk = a_call(told, asked, lang)
    assert watch.line_answer(talk, f"{lang}-IN") == ""
    note = watch.note(talk)
    assert note is not None and "of what you just said" in note.text
    assert watch.reply(talk).offer(answer) == [answer]


def test_with_no_time_spoken_of_the_clock_answers() -> None:
    watch, talk = a_call("We are on Main Road.", "what is the time", "en")
    assert watch.line_answer(talk, "en-IN").startswith("It is ")
    watch, talk = a_call("Your slot is at eleven.", "what is the time now", "en")
    assert watch.line_answer(talk, "en-IN").startswith("It is ")


@pytest.mark.parametrize("asked", ["what time is it open", "what time is it on Sunday"])
def test_when_something_is_is_no_question_about_the_clock(asked: str) -> None:
    watch, talk = a_call("We are on Main Road.", asked, "en")
    assert watch.line_answer(talk, "en-IN") == ""


# -- say it again, I did not understand, who is this --------------------------------------------


@pytest.mark.parametrize(
    "said",
    ["ఏమన్నారు అండి", "ఏం చెప్పారు", "सुनाई नहीं दिया", "क्या बोला आपने", "what did you say", "sorry what"],
)
def test_a_caller_who_missed_it_hears_it_again(said: str) -> None:
    told = "మా క్లినిక్ ఆదివారం కూడా తెరిచి ఉంటుంది."
    watch, talk = a_call(told, said)
    assert wants_it_again(said)
    assert watch.reply(talk).offer(told) == [told]


def test_what_somebody_else_said_is_no_such_question() -> None:
    assert not wants_it_again("డాక్టర్ గారు ఏం చెప్పారు నాకు ఫీజు గురించి")


@pytest.mark.parametrize("said", ["समझ नहीं आया", "मुझे समझ में नहीं आया", "what do you mean"])
def test_not_understood_is_heard_in_hindi_and_english(said: str) -> None:
    assert is_confused(said)
    assert not is_confused("समझ आ गया")


@pytest.mark.parametrize(
    ("said", "asks"),
    [
        ("ఎక్కడ నుంచి మాట్లాడుతున్నారు", True),
        ("దేనికి కాల్ చేశారు", True),
        ("ఏ కంపెనీ అండి", True),
        ("कहाँ से बोल रहे हैं", True),
        ("किस कंपनी से", True),
        ("where are you calling from", True),
        ("which company is this", True),
        ("ఏ కంపెనీ ఫోన్ ఉంది మీ దగ్గర", False),
        ("which company phone do you have", False),
        ("ఎక్కడ నుంచి రావాలి", False),
    ],
)
def test_who_is_ringing_and_why_is_answered_alone(said: str, asks: bool) -> None:
    assert asks_who_or_why(said) is asks


@pytest.mark.parametrize("said", ["మీ వాయిస్ బ్రేక్ అవుతుంది", "आवाज़ कट रही है"])
def test_a_voice_that_breaks_up_is_a_line_on_which_they_cannot_hear(said: str) -> None:
    assert cannot_hear(said)


@pytest.mark.parametrize(
    ("said", "ours"),
    [
        ("ఆ సరే నేనే రిసీవ్ చేస్తాను", True),
        ("నేనే లిఫ్ట్ చేస్తాను చేయండి", True),
        ("నేనే చేస్తానండి", False),
        ("నేనే తర్వాత కాల్ చేస్తాను", False),
    ],
)
def test_i_will_pick_it_up_is_no_i_will_call_myself(said: str, ours: bool) -> None:
    """Read as "I will call", the call back they had just agreed to was refused."""
    assert will_call_us(said, "రేపు పది గంటలకు కాల్ చేయనా?") is not ours
