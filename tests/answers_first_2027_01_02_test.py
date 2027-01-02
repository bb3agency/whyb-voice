"""The call of 2 Jan 2027, 5:59 pm (the business renamed), and the same call to a clinic and in
Hindi. The caller asked the rate four times and heard "which day suits you?" each time, twice with
nothing before it: our repeat check had taken the answer out and let the question through."""

from __future__ import annotations

import pytest
from whyb_shared.asked_questions import asked_too_often, same_question
from whyb_shared.speech_stops import ReplyGate, SpeechRules, SpeechWatch, Spoken
from whyb_shared.turn_checks import says_no

TEAM = "మా సేల్స్ టీమ్ మీకు సైట్ విజిట్ లో ప్రైస్ ఇంకా పేమెంట్ ప్లాన్ డీటెయిల్స్ చెప్తారు."
WHICH_DAY = "మీకు ఏ రోజు వీలుగా ఉంటుంది అండి?"
WHEN_COME = "మీరు ఏ రోజు సైట్ కి రాగలరు అండి?"
RATE = "వస్తాను, ఇప్పుడు square feet ఎంత cost పడుతుంది అది ఏమన్నా తెలిస్తే చెప్తారా?"
NOT_KNOWN = "అంటే మీకు తెలీదా ఇప్పుడు చెప్పడానికి?"
COST = "అది కాదండి. square feet cost అవన్నీ మీకు తెలీదా అండి ఇప్పుడు మీరు చెప్పడానికి?"

VILLAS = [
    ("agent", "నమస్కారం అండి. నేను Lakeside Homes నుంచి Asha ని. ఇప్పుడు మాట్లాడటానికి వీలుగా ఉందా?"),
    ("caller", "చెప్పండి."),
    ("agent", "మీ budget ఎంత అనుకుంటున్నారు?"),
    ("caller", "ఒక two CR వరకు, ఇంకా తక్కువైనా పర్లేదు."),
    ("agent", f"{TEAM} ఒకసారి సైట్ విజిట్ కి వస్తారా అండి? {WHICH_DAY}"),
    ("caller", RATE),
    ("agent", f"{TEAM} {WHICH_DAY}"),
]
CLINIC_TEAM = "Our clinic will tell you the cost when you come for the check-up."
CLINIC_DAY = "Which day suits you?"
CLINIC = [
    ("agent", "Hello, this is Asha from Smile Dental. Is now a good time?"),
    ("caller", "Yes, tell me."),
    ("agent", f"Your check-up is due this month. {CLINIC_DAY}"),
    ("caller", "How much does a root canal cost?"),
    ("agent", f"{CLINIC_TEAM} {CLINIC_DAY}"),
]
HINDI_TEAM = "हमारी टीम आपको विज़िट पर प्राइस की पूरी डिटेल बताएगी।"
HINDI_DAY = "आप किस दिन आ सकते हैं?"
HINDI = [
    ("agent", "नमस्ते जी, मैं Lakeside Homes से Asha बोल रही हूँ। क्या अभी बात कर सकते हैं?"),
    ("caller", "हाँ बोलिए।"),
    ("agent", f"आपका बजट कितना है? {HINDI_DAY}"),
    ("caller", "पहले रेट बताइए, कितना है?"),
    ("agent", f"{HINDI_TEAM} {HINDI_DAY}"),
]


def _gate(language: str, talk: list[tuple[str, str]], said: str) -> tuple[SpeechWatch, ReplyGate]:
    watch = SpeechWatch(SpeechRules(), language=language, given="")
    heard = [Spoken(who, text) for who, text in (*talk, ("caller", said))]  # type: ignore[arg-type]
    return watch, watch.reply(heard)


CALLS = [
    pytest.param("te-IN", VILLAS, NOT_KNOWN, TEAM, WHICH_DAY, id="villas"),
    pytest.param("te-IN", VILLAS, COST, TEAM, WHEN_COME, id="villas-other-words"),
    pytest.param(
        "en-IN", CLINIC, "But do you not know the cost?", CLINIC_TEAM, CLINIC_DAY, id="clinic"
    ),
    pytest.param("hi-IN", HINDI, "मतलब आपको नहीं पता?", HINDI_TEAM, HINDI_DAY, id="hindi"),
]


@pytest.mark.parametrize(("language", "talk", "said", "answer", "question"), CALLS)
def test_the_question_never_goes_out_without_the_answer(
    language: str, talk: list[tuple[str, str]], said: str, answer: str, question: str
) -> None:
    """FAILS IF: a caller who asked hears only the agent's own question, the model is not asked for
    a real answer, or a second poor answer ends in the push after all."""
    _, gate = _gate(language, talk, said)
    assert [*gate.offer(answer), *gate.offer(question)] == []
    assert gate.needs_another
    assert "you do not have it" in gate.again_note()

    again = gate.second()
    assert [*again.offer(answer), *again.offer(question)] == []
    assert question not in again.close()


@pytest.mark.parametrize(("language", "talk", "said", "answer", "question"), CALLS)
def test_a_caller_still_asking_is_told_plainly_and_asked_nothing(
    language: str, talk: list[tuple[str, str]], said: str, answer: str, question: str
) -> None:
    """FAILS IF: the model is not told that they are still asking, or an honest answer is followed
    by the goal question."""
    honest = {
        "te-IN": "ఆ rate నా దగ్గర లేదు అండి.",
        "en-IN": "I do not have that cost with me.",
        "hi-IN": "वो रेट मेरे पास नहीं है जी।",
    }[language]
    watch = SpeechWatch(SpeechRules(), language=language, given="")
    heard = [Spoken(who, text) for who, text in (*talk, ("caller", said))]  # type: ignore[arg-type]
    note = watch.note(heard)
    assert note is not None and "They are still asking" in note.text
    gate = watch.reply(heard)
    assert gate.offer(honest) == [honest]
    assert gate.offer(question) == [] and question not in gate.close()


def test_the_first_time_they_ask_the_agent_may_go_on() -> None:
    """FAILS IF: answering one question stops the agent from asking its next."""
    talk = [*VILLAS[:3], ("caller", "two crores")]
    talk = [*talk, ("agent", "సరే అండి. ఒకసారి సైట్ విజిట్ కి వస్తారా అండి?")]
    _, gate = _gate("te-IN", talk, "site ఎక్కడ ఉంది?")
    answer = "శంకర్పల్లి దగ్గర ఉంది అండి."
    assert gate.offer(answer) == [answer]
    assert gate.offer(WHICH_DAY) == [WHICH_DAY]


@pytest.mark.parametrize(
    ("first", "answer", "then"),
    [
        ("What time is the class?", "The maths class is at 6 in the evening.", "And which days?"),
        ("How much is a cleaning?", "A cleaning costs 800 rupees at our clinic.", "800, is it?"),
    ],
)
def test_a_fact_they_may_need_twice_is_not_held(first: str, answer: str, then: str) -> None:
    """FAILS IF: a price or a time is held back from a caller because it was said once."""
    talk = [("agent", "Hello, this is Asha."), ("caller", first), ("agent", answer)]
    _, gate = _gate("en-IN", talk, then)
    assert gate.offer(answer) == [answer]


@pytest.mark.parametrize(
    ("one", "other", "same"),
    [
        (WHICH_DAY, WHEN_COME, True),
        ("Which day suits you?", "What day would you like to visit us?", True),
        (HINDI_DAY, "कौन सा दिन ठीक रहेगा?", True),
        ("Which day suits you?", "What time suits you?", False),
        (WHICH_DAY, "మీ budget ఎంత అనుకుంటున్నారు?", False),
    ],
)
def test_one_question_in_other_words_is_one_question(one: str, other: str, same: bool) -> None:
    assert same_question(one, other) is same


def test_the_whole_call_is_reported_as_pushing() -> None:
    """FAILS IF: the call page cannot say that the day was asked too often."""
    lines = [
        *VILLAS,
        ("caller", NOT_KNOWN),
        ("agent", WHICH_DAY),
        ("caller", COST),
        ("agent", f"{TEAM} {WHEN_COME}"),
    ]
    assert asked_too_often(lines)


@pytest.mark.parametrize(
    ("said", "no"),
    [
        ("ఇంకా తక్కువైనా పర్లేదు", False),
        ("పర్వాలేదండి", False),
        ("No problem, go ahead.", False),
        ("कोई बात नहीं", False),
        ("అవసరం లేదు", True),
        ("No, not now.", True),
        ("నాకు వద్దు, పర్లేదు", True),
    ],
)
def test_it_is_all_right_is_no_refusal(said: str, no: bool) -> None:
    assert says_no(said) is no
