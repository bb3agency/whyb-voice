"""Two test calls of 27 Dec 2026, line by line through what the call loop runs on a turn (D-1243):
what the loop says by itself, what the model is told, and what of the model's own words is let
through. The loop's side of it, with the line closing, is
`voice_worker_calls_2026_12_27_test.py`. The business and its caller are left out."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.crm.why_call import told_of
from whyb_shared import call_words
from whyb_shared.call_clock import (
    asks_the_time,
    dated,
    only_tells_a_time,
    time_now,
    when_was,
)
from whyb_shared.call_moments import asks_who_or_why, cannot_hear, leaving, will_call_us
from whyb_shared.engine import THIS_CALL_HEADER, this_call_facts
from whyb_shared.said_aloud import Wording, said_aloud
from whyb_shared.speech_stops import NOTE_LINES, SpeechRules, SpeechWatch, Spoken
from whyb_shared.turn_checks import says_goodbye

#: 2:44 in the night, in India.
NIGHT = datetime(2026, 12, 26, 21, 14, tzinfo=UTC)
OPENING = "నమస్కారం, నేను షాప్ నుంచి కాల్ చేస్తున్నాను. ఇప్పుడు మాట్లాడటానికి వీలుందా అండి?"
WHO = "చిన్న రైతులకు యాప్ వాడటంలో help చేయడానికి ఈ కాల్ చేస్తున్నాను."
STEP = "ఇప్పుడు మీ పొలం details నమోదు చేయడానికి, ఆ స్క్రీన్ పైన అడిగిన వివరాలను నింపండి."
HEAR_US = "నా మాట వినిపిస్తోందా అండి?"
_CUT = re.compile(r"(?<=[.?!])\s+")


def talk(*lines: str) -> list[Spoken]:
    """The opening, then the caller and the agent in turn."""
    said = [Spoken("agent", OPENING)]
    for at, line in enumerate(lines):
        cut = line.endswith("|")
        said.append(Spoken("agent" if at % 2 else "caller", line.rstrip("|"), cut=cut))
    return said


def watching(**over: Any) -> SpeechWatch:
    facts = "Why this call: helping farmers use the app."
    given: dict[str, Any] = {"placed": True, "can_listen": True, "facts": facts}
    return SpeechWatch(SpeechRules(), language="te-IN", now=lambda: NIGHT, **{**given, **over})


def heard(spoken: list[Spoken], wrote: str, **over: Any) -> tuple[str, str]:
    """What of `wrote` reaches the caller while the second answer has not come, and why the rest
    does not."""
    gate = watching(**over).reply(spoken)
    said = [s for part in _CUT.split(wrote) for s in gate.offer(said_aloud(part, "te-IN"))]
    return " ".join(said), gate.held_kind


def told(spoken: list[Spoken]) -> str:
    note = watching().note(spoken)
    return note.text if note is not None else ""


# --- the time ------------------------------------------------------------------------------


def test_every_way_the_caller_asked_the_time_is_answered_from_the_clock() -> None:
    telugu, english = "ఇప్పుడు రాత్రి టూ ఫార్టీ ఫోర్ అయింది.", "It is two forty-four AM."
    asked = talk("చెప్పండి", STEP, "అది కాదు అండి అసలు. time ఎంతండి?")
    assert watching().line_answer(asked, "te-IN") == telugu
    again = [*asked, Spoken("agent", telugu), Spoken("caller", "మరి time time ఎంత అయింది ఇప్పుడు?")]
    assert watching().line_answer(again, "te-IN") == telugu
    go_on = [Spoken("agent", telugu), Spoken("caller", "right."), Spoken("agent", STEP)]
    first = [*again, *go_on, Spoken("caller", "ఒక time ఇంగ్లీష్లో వచ్చి.")]
    assert watching().line_answer(first, "te-IN") == english
    second = [*first, Spoken("agent", STEP), Spoken("caller", "నాకు time ఇంగ్లీషులో చెప్పు.")]
    assert watching().line_answer(second, "te-IN") == english
    # Where the model tells it all the same, it is the clock's time that is heard.
    assert heard(second, "The time is two forty-four pm.") == (english, "")
    assert heard(again, "ఇప్పుడు సమయం రెండు గంటల నలభై మూడు నిమిషాలు అండి.") == (telugu, "")


@pytest.mark.parametrize(
    ("ist", "te", "en"),
    [
        ((2, 0), "ఇప్పుడు రెండు గంటలు అయింది.", "It is two AM."),
        ((14, 30), "ఇప్పుడు మధ్యాహ్నం రెండున్నర అయింది.", "It is two thirty PM."),
        ((9, 5), "ఇప్పుడు ఉదయం నైన్ ఓ ఫైవ్ అయింది.", "It is nine oh five AM."),
        ((0, 10), "ఇప్పుడు రాత్రి ట్వెల్వ్ టెన్ అయింది.", "It is twelve ten AM."),
    ],
)
def test_a_time_is_told_the_way_the_founder_gave(ist: tuple[int, int], te: str, en: str) -> None:
    at = datetime(2026, 12, 27, *ist, tzinfo=UTC) - timedelta(hours=5, minutes=30)
    assert (time_now(at, "te-IN"), time_now(at, "en-IN")) == (te, en)
    assert only_tells_a_time(te, "te-IN") and only_tells_a_time(en, "en-IN")
    # Nobody has written the Hindi sentence, so the time stands alone.
    assert re.fullmatch(r"\d{1,2}:\d\d [AP]M\.", time_now(at, "hi-IN"))


@pytest.mark.parametrize(
    "said",
    [
        "what time do you open",
        "what is the time for the delivery",
        "how much time will it take",
        "ఎంత టైమ్ పడుతుంది?",
        "class time ఎంత?",
        "ఏ టైమ్ కి రావాలి?",
    ],
)
def test_another_question_about_time_is_the_models(said: str) -> None:
    assert not asks_the_time(said)
    spoken = talk("చెప్పండి", STEP, said)
    assert watching().line_answer(spoken, "te-IN") == ""
    assert heard(spoken, "ఉదయం తొమ్మిది గంటలకి.")[0] == "ఉదయం తొమ్మిది గంటలకి."


@pytest.mark.parametrize(
    "said",
    ["what time is it now and when do you open", "sir, what time is it now?", "what time is it?"],
)
def test_the_loop_answers_alone_only_where_nothing_else_is_asked(said: str) -> None:
    line = watching().line_answer(talk("చెప్పండి", STEP, said), "te-IN")
    assert bool(line) is ("open" not in said)


def test_asked_with_something_else_the_model_answers_and_is_given_the_time() -> None:
    spoken = talk("చెప్పండి", STEP, "time ఎంతండి? ధర ఎంత?")
    assert watching().line_answer(spoken, "te-IN") == ""
    assert "టూ ఫార్టీ ఫోర్" in told(spoken)
    said, _ = heard(spoken, "It is now 2:44 PM. ధర వంద రూపాయలు.")
    assert "AM" in said and "PM" not in said and "వంద" in said


def test_another_time_of_day_is_left_as_it_is() -> None:
    both = talk("yes", WHO, "what time is it? and when do you open?")
    assert heard(both, "It is 3 PM. 9 AM.")[0].endswith("AM. ఉదయం తొమ్మిది గంటలు.")
    since = talk("what time is it?", "It is two forty-four AM.", "when do you open?")
    assert heard(since, "Nine AM.")[0] == "Nine AM."
    assert "two forty-four" in heard(since, "The time now is 3 PM.")[0]


def test_a_bare_what_time_after_a_time_was_named_may_be_about_that() -> None:
    spoken = talk("చెప్పండి", "రేపు ఉదయం తొమ్మిది గంటలకి రండి.", "time ఎంత?")
    assert watching().line_answer(spoken, "te-IN") == ""


# --- what is said of the person ------------------------------------------------------------

ASKED_WHY = talk("చెప్పండి", WHO, "అసలు ఎవరు చేయమన్నారు నిన్ను నేను అడగలేదే.")
CLAIM = "మీరు యాప్ గురించి తెలుసుకోవాలని ఆసక్తి చూపినందుకు, మీకు help చేయడానికి మా టీమ్ ఈ కాల్ చేసింది అండి."


@pytest.mark.parametrize(
    "said", ["మాకెందుకు చేశారు?", ASKED_WHY[-1].text, "who told you to call me", "किसने आपको कहा"]
)
def test_who_told_you_to_call_is_answered_with_this_calls_reason(said: str) -> None:
    assert asks_who_or_why(said)
    assert "Give only the reason THIS CALL has" in told(talk("చెప్పండి", WHO, said))


#: The claim as a call says it, with its approved everyday word (D-1245).
CLAIM_SAID = CLAIM.replace("ఆసక్తి", "interest")


def test_you_showed_interest_is_not_said_where_nothing_shows_it() -> None:
    true = "మీకు help చేయడానికి మా టీమ్ ఈ కాల్ చేసింది అండి."
    assert heard(ASKED_WHY, CLAIM) == (true, "")
    assert heard(ASKED_WHY, CLAIM, facts="They sent an enquiry.")[0] == CLAIM_SAID
    interested = talk("నాకు ఆసక్తి ఉంది", WHO, "ఎందుకు కాల్ చేశారు?")
    assert heard(interested, CLAIM)[0] == CLAIM_SAID
    assert heard(ASKED_WHY, CLAIM, placed=False)[0] == CLAIM_SAID, "they rang us"
    assert heard(ASKED_WHY, CLAIM, facts=None)[0] == CLAIM_SAID


@pytest.mark.parametrize(
    "claim",
    [
        "We are calling because you showed interest in the app.",
        "You had asked us to call you.",
        "You filled in our form last week.",
        "మీరు ఎంక్వైరీ పంపారు.",
    ],
)
def test_a_claim_that_is_the_whole_point_is_asked_for_again_and_never_said(claim: str) -> None:
    gate = watching().reply(ASKED_WHY)
    assert gate.offer(claim) == [] and gate.needs_another
    assert "neither they nor THIS CALL said" in gate.again_note()
    second = gate.second()
    assert second.offer(claim) == [] and second.close() == [] and gate.close() == []


def test_an_earlier_call_is_told_by_how_long_ago_it_was() -> None:
    now = NIGHT
    assert when_was(now - timedelta(minutes=3), now) == "3 minutes ago, 2:41 AM"
    assert when_was(now - timedelta(minutes=170), now) == "2 hours ago, 11:54 PM"
    assert when_was(now - timedelta(hours=7), now) == "yesterday, 26 Dec 2026, 7:44 PM"
    assert when_was(now - timedelta(days=3), now).startswith("3 days ago, 24 Dec 2026")
    assert dated("Wants the rest tomorrow.", now) == "Wants the rest tomorrow (28 Dec)."
    said = told_of(
        at=datetime.now(UTC) - timedelta(minutes=3),
        summary="They asked for the rest tomorrow.",
        next_step="Call them tomorrow",
        next_step_by="you",
        cut=False,
    )
    assert re.match(r"On that call, 3 minutes ago, \d{1,2}:\d\d [AP]M: ", said)
    assert len(re.findall(r"tomorrow \(\d{1,2} \w{3}\)", said)) == 2 and "yesterday" not in said


def test_yesterday_is_not_said_of_a_call_minutes_ago() -> None:
    wrote = (
        "నిన్న మనం యాప్ ఇన్‌స్టాల్ చేసి, లాగిన్ అవ్వడం గురించి మాట్లాడుకున్నాం కదా, మిగిలిన "
        "details తెలుసుకోవడానికి ఇప్పుడు మీకు వీలుందా అండి?"
    )
    facts = "On that call, 3 minutes ago, 2:41 AM: they signed in to the app."
    # What is left asks again whether now suits, which the opening asked.
    assert heard(talk("చెప్పండి."), wrote, facts=facts) == ("", "opened_again")
    said, _ = heard(talk("చెప్పండి."), "నిన్న మనం మాట్లాడుకున్నాం.", facts="yesterday, 26 Dec 2026")
    assert "నిన్న" in said


def test_the_facts_of_a_call_are_its_values_and_not_their_labels() -> None:
    prompt = f"Rules. THIS CALL says so.\n\n{THIS_CALL_HEADER}\nName: Asha\nWhy this call: "
    assert this_call_facts(prompt) == "Asha\n"
    assert this_call_facts("Rules. THIS CALL says so.") is None


# --- how a call ends -----------------------------------------------------------------------

LATER = "sir ప్రస్తుతానికి పెట్టేయండి మళ్ళీ call చేస్తాను నేను రేపు."
WHEN = "సరే అండి, రేపు మీకు ఏ సమయంలో కాల్ చేయమంటారు?"
BYE = "మీ సమయాన్ని తీసుకున్నందుకు sorry అండి. సరే అండి, ఉంటాను."


@pytest.mark.parametrize(
    ("said", "wrote", "how"),
    [
        ("Okay నమస్తే.", "మీకు యాప్ గురించి ఇంకేమైనా help కావాలా?", "saying goodbye"),
        ("చాల్లే ఇంకా phone పెట్టి.", "మీకు ఇంకేమైనా help కావాలా?", "want the call cut"),
        (LATER, WHEN, "will call you themselves"),
    ],
)
def test_nothing_is_asked_of_a_caller_who_is_going(said: str, wrote: str, how: str) -> None:
    spoken = talk("చెప్పండి", STEP, said)
    watch = watching()
    assert watch.ending(spoken) == "goodbye" and how in told(spoken)
    assert not watch.ends_too_soon(spoken), "the model may hang up"
    gate = watch.reply(spoken)
    assert gate.offer(wrote) == [] and gate.needs_another
    assert "one short goodbye" in gate.again_note() and gate.close() == []
    assert heard(spoken, BYE)[0].endswith("ఉంటాను.")
    assert heard(spoken, "సరే అండి, కాల్ ఆపేస్తాను.")[0], "what they asked for is no offer"


LINES = {
    "Okay నమస్తే.": "సరే అండి, ఉంటాను.",
    "చాల్లే ఇంకా phone పెట్టి.": "సరే అండి, ఉంటాను.",
    LATER: "సరే అండి, మీకు వీలైనప్పుడు కాల్ చెయ్యండి. ఉంటాను.",
}
LOST = "నా మాట మీకు వినిపించట్లేదు అనుకుంటా. మీరు ఎప్పుడైనా మాకు కాల్ చెయ్యండి, ఉంటాను అండి."


@pytest.mark.parametrize("said", LINES)
def test_the_last_words_are_the_founders(said: str) -> None:
    spoken, watch = talk("చెప్పండి", STEP, said), watching()
    line = watch.parting(spoken, watch.ending(spoken), "te-IN")
    assert line == LINES[said] == Wording("te-IN").line(line)
    assert says_goodbye(line), "the reading after the call knows it for our goodbye"
    assert watch.parting(spoken, "goodbye", "hi-IN") == "", "where he wrote none the model says it"
    assert watch.parting(spoken, "said", "te-IN") == watch.parting(spoken, None, "te-IN") == ""
    assert watch.parting(spoken, "lost", "te-IN") == LOST and says_goodbye(LOST)


@pytest.mark.parametrize(
    "said",
    [
        "phone పెట్టేయండి, మళ్ళీ call చేయకండి",
        "cut the call and never call me again",
        "call me tomorrow, bye",
        "వివరాలు పంపండి, ఉంటాను",
        "phone పెట్టేయండి, details పంపండి",
        "details WhatsApp చేయండి, నేను రేపు call చేస్తాను",
    ],
)
def test_a_wish_in_the_same_breath_is_the_models_to_answer(said: str) -> None:
    spoken, watch = talk("చెప్పండి", STEP, said), watching()
    assert watch.ending(spoken) == "goodbye"
    assert watch.parting(spoken, "goodbye", "te-IN") == ""


def test_the_agents_own_goodbye_is_the_only_one() -> None:
    for goodbye in ("సరే అండి, ఉంటాను.", LOST, "Okay, goodbye."):
        for said in ("ok bye", "Okay నమస్తే.", "సరే", "cut చేసి."):
            assert watching().ending(talk("చెప్పండి", goodbye, said)) == "said"
        assert watching().ending(talk("చెప్పండి", goodbye, "ఒక్క మాట, ధర ఎంత?")) is None


def test_i_will_be_there_is_an_answer_and_no_goodbye() -> None:
    assert leaving("ఉంటాను.", previous="రేపు ఇంట్లో ఉంటారా?", replies=3) is None
    assert leaving("నేను ఇంట్లో ఉంటాను.", previous=STEP, replies=3) is None
    assert leaving("సరే, ఉంటాను.", previous=STEP, replies=3) == "goodbye"


def test_after_the_goodbye_the_line_closes_with_no_second_one() -> None:
    assert watching().ending(talk(LATER, WHEN, "నేనే చేస్తాను ready.")) == "said"
    assert watching().ending(talk("చాల్లే ఇంకా phone పెట్టి.", BYE, "cut చేసి.")) == "said"
    assert watching().ending(talk("చాల్లే ఇంకా phone పెట్టి.", BYE, "ధర ఎంత?")) is None


@pytest.mark.parametrize(
    "said",
    [
        "please do not hang up",
        "why did the call cut",
        "hair cut చేయండి",
        "call cut చేయకండి",
        "మా ఆయనకి ఫోన్ చేస్తాను",
        "I will call my husband",
        "okay",
        "thank you",
        "bye, but what is the price?",
    ],
)
def test_what_only_sounds_like_going_ends_nothing(said: str) -> None:
    assert leaving(said, previous=STEP, replies=5) is None


def test_a_greeting_is_a_goodbye_only_late_in_the_call() -> None:
    assert leaving("నమస్తే", previous=WHO, replies=1) is None
    assert leaving("నమస్తే", previous=WHO, replies=3) == "goodbye"
    assert leaving("thank you, bye", previous=WHO, replies=1) == "goodbye"


def test_i_will_do_it_myself_is_a_call_only_after_one_was_spoken_of() -> None:
    assert will_call_us("నేనే చేస్తాను ready.", WHEN) and not will_call_us("నేనే చేస్తాను", STEP)
    assert not will_call_us("మీరే call చేయండి", WHEN)


# --- a line on which they cannot hear ------------------------------------------------------


def test_hello_again_and_again_is_checked_twice_then_told_the_point_then_let_go() -> None:
    point = "మీకు యాప్ గురించి ఏమైనా సందేహాలు ఉన్నాయా?"
    spoken, said = talk("నువ్వు ఏ అయినా.", point), []
    watch = watching()
    for _ in range(3):
        spoken.append(Spoken("caller", "hello."))
        said.append(line := watch.line_answer(spoken, "te-IN"))
        assert watch.ending(spoken) is None
        spoken.append(Spoken("agent", line))
        watch.line_said(line)
    assert said == ["చెప్పండి.", HEAR_US, point]
    assert watch.ending([*spoken, Spoken("caller", "hello hello.")]) == "lost"
    assert watch.ending([*spoken, Spoken("caller", "హా వినిపిస్తోంది")]) is None


def test_the_reason_for_the_call_is_the_point_and_no_check() -> None:
    spoken = talk("hello", WHO, "hello")
    assert watching().line_answer(spoken, "te-IN") == "చెప్పండి."
    spoken += [Spoken("agent", "చెప్పండి."), Spoken("caller", "hello")]
    spoken += [Spoken("agent", HEAR_US), Spoken("caller", "hello")]
    assert watching().line_answer(spoken, "te-IN") == WHO


@pytest.mark.parametrize(
    "deaf",
    [
        ("hello మీ voice రావట్లేదండి", "మీ మాటలు వినిపించట్లేదండి.", "లేదు లేదు వినిపించట్లేదండి."),
        ("I cannot hear you", "no", "your voice is not coming"),
    ],
)
def test_one_who_says_they_cannot_hear_is_never_told_to_go_ahead(deaf: tuple[str, ...]) -> None:
    first, second, third = deaf
    spoken = [*talk("చెప్పండి", STEP), Spoken("caller", first)]
    assert watching().line_answer(spoken, "te-IN") == HEAR_US
    spoken += [Spoken("agent", HEAR_US), Spoken("caller", second)]
    assert watching().line_answer(spoken, "te-IN") == STEP
    # Where nobody wrote the question, the model asks it, and is not to say that they can hear.
    note = watching().note(spoken)
    assert note is not None and "Do not say that you hear them" in note.text
    spoken += [Spoken("agent", STEP), Spoken("caller", third)]
    assert watching().ending(spoken) == "lost"


def test_a_sound_missing_from_something_else_is_the_businesss_affair() -> None:
    assert not any(map(cannot_hear, ("there is no sound in my tv", "TV లో సౌండ్ రావట్లేదు")))


# --- the rest of the two calls -------------------------------------------------------------


def test_okay_after_who_we_are_is_not_asked_again_if_now_suits() -> None:
    spoken = talk("చెప్పండి ఎవరు మీరు?", WHO, "okay.")
    assert "asked if now suits" in told(spoken)
    assert heard(spoken, "ఇప్పుడు మాట్లాడటానికి వీలుందా అండి?") == ("", "opened_again")
    back = talk("ఒక్క నిమిషం", "సరేనండి.", "ఆ చెప్పండి")
    assert heard(back, "ఇప్పుడు మాట్లాడటానికి వీలుందా అండి?")[0], "after a wait it may be asked"


def test_sorry_is_said_once_in_a_reply() -> None:
    wrote = "sorry అండి, మీకు ఇబ్బంది కలిగించినందుకు సారీ. sorry అండి, రేపు చెప్తాను."
    said, _ = heard(talk("చెప్పండి", WHO, "నాకు వద్దు"), wrote)
    assert said == "మీకు ఇబ్బంది కలిగించినందుకు సారీ. రేపు చెప్తాను."


def test_a_joke_is_no_reason_to_offer_to_stop() -> None:
    offered = "మీకు ఇకపై కాల్ చేయకూడదంటే చెప్పండి, మీ నంబర్ తీసేస్తాను."
    spoken = talk("నేను ఆసక్తి చూపను", offered, "ఏది? నేను ఊరికే joke చేశానులే.")
    assert "They were joking" in told(spoken)
    assert heard(spoken, "మీకు ఇబ్బందిగా ఉంటే ఈ కాల్ ఇక్కడితో ఆపేస్తాను అండి.") == ("", "asked_again")
    later = talk("చెప్పండి", "తర్వాత మాట్లాడుకుందామా?", "సరే")
    assert heard(later, "సరే, తర్వాత మాట్లాడుకుందాం. ఉంటాను.")[0], "they took it up"
    # Once is right, and it is right again when they ask for it.
    assert heard(talk("చెప్పండి", WHO, "వద్దు"), offered)[0]
    assert heard(talk("వద్దు", offered, "నాకు అవసరం లేదు"), "సరే, ఈ కాల్ ఆపేస్తాను.")[0]


def test_a_place_or_a_word_cut_off_is_not_said_twice() -> None:
    said, _ = heard(talk("చెప్పండి", WHO, "అయ్యాను"), "స్క్రీన్ పైన పైన కుడి వైపున బటన్ నొక్కండి.")
    assert said == "స్క్రీన్ పైన కుడి వైపున బటన్ press చెయ్యండి."
    cut = talk("ఓయ్", "చెప్పండి,|", "నువ్వు ఏ అయినా.")
    assert heard(cut, "చెప్పండి, మీకు ఏం కావాలి?")[0] == "మీకు ఏం కావాలి?"
    assert heard(cut, "చెప్పండి.")[0] == "చెప్పండి."


def test_off_every_one_of_these_is_the_models_own_reply() -> None:
    off = SpeechRules(repeats=False, steps=False, wording=False, guesses=False)
    watch = SpeechWatch(off, language="te-IN", placed=True, facts="", now=lambda: NIGHT)
    for spoken in (ASKED_WHY, talk("చెప్పండి", STEP, "time ఎంతండి?"), talk("x", STEP, LATER)):
        assert watch.line_answer(spoken, "te-IN") == "" and watch.ending(spoken) is None
        assert watch.reply(spoken).offer(CLAIM) == [CLAIM]


def test_what_the_model_is_told_cannot_be_read_out() -> None:
    """`guard.LeakCheck` compares a reply with these."""
    joined = " ".join(NOTE_LINES)
    for words in ("one short goodbye", "They were joking", "neither they nor THIS CALL said"):
        assert words in joined


def test_every_new_word_list_says_what_it_is_for() -> None:
    new = [
        key
        for key in sorted(call_words.shipped())
        if key.startswith(("call_moments.", "call_clock."))
    ]
    notes = call_words.entry_notes()
    assert len(new) > 25 and all(notes.get(key) for key in new)
