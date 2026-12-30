"""The founder's Hindi test call of 30 Dec 2026: a misheard scrap of Telugu turned the call Telugu,
and "do you want to know more?" came after every answer. Its lines run through what the loop runs,
and through what marks the call afterwards."""

from __future__ import annotations

from dataclasses import dataclass

import pytest
from apps.api.agents.call_mistakes import CallContext, call_context, mistakes_in
from apps.api.agents.repair_map import ready_rules
from apps.api.db.session import tenant_session
from apps.api.insights.detection import left_open
from apps.workers.moments import contradicted, stated_on
from sqlalchemy import text
from tests.spend_attribution_test import _metered_call, _tenant
from whyb_shared import turn_checks
from whyb_shared.asked_questions import asks_if_more
from whyb_shared.call_language import asks_for_language, call_language, call_languages
from whyb_shared.call_moments import will_call_us
from whyb_shared.said_aloud import Wording
from whyb_shared.speech_stops import SAY_AGAIN_MARK, SpeechRules, SpeechWatch, Spoken

HI, TE = "hi-IN", "te-IN"
OTHERS = ("en-IN", TE)
OPENING = "नमस्ते जी, हम Ziffy से बोल रहे हैं। अभी दो मिनट बात हो सकती है?"
MORE = "क्या आप इसके बारे में और जानकारी चाहते हैं?"
SCRAP = "1000000000 కదా?"
CAN_YOU_TELUGU = "మీరు తెలుగులో మాట్లాడగలరా?"
WE_DO = "हम क्लिनिक को ऑनलाइन कंसल्टेशन की टेक्नोलॉजी देते हैं।"


def watch() -> SpeechWatch:
    return SpeechWatch(SpeechRules(), language=HI, others=OTHERS, can_listen=True, placed=True)


def talk(*lines: str) -> list[Spoken]:
    """The agent's opening first, then the caller and the agent in turn."""
    return [Spoken("caller" if n % 2 else "agent", text) for n, text in enumerate(lines)]


@pytest.mark.parametrize(
    ("said", "speaks"),
    [
        ([SCRAP], HI),
        (["हाँ जी बोलो।", "అవును."], HI),
        ([CAN_YOU_TELUGU], TE),
        (["Telugu lo matladandi"], TE),
        (["तेलुगु में बोलिए"], TE),
        (["తెలుగు వద్దు, హిందీలో చెప్పండి"], HI),
        # One full sentence does not move it, and two running do, in one turn or in two.
        (["నాకు ఇప్పుడు టైమ్ లేదు."], HI),
        (["నాకు ఇప్పుడు టైమ్ లేదు. రేపు కాల్ చెయ్యండి మీరు."], TE),
        (["నాకు ఇప్పుడు టైమ్ లేదు.", "రేపు కాల్ చెయ్యండి మీరు."], TE),
        (["నాకు ఇప్పుడు టైమ్ లేదు.", "हाँ जी बोलिए आप।", "రేపు కాల్ చెయ్యండి మీరు."], HI),
        # They came back to Hindi in two sentences of one breath.
        ([CAN_YOU_TELUGU, "नहीं आप लोग क्या करते हैं? मतलब क्या बोला आपने?"], HI),
        (["okay tell me now please"], HI),
    ],
)
def test_the_language_a_call_is_in(said: list[str], speaks: str) -> None:
    assert call_language(said, HI, OTHERS) == speaks


def test_a_language_is_only_asked_for_by_name() -> None:
    assert asks_for_language("एक हंड्रेड रुपए", (HI, TE)) is None
    assert asks_for_language("I want hundred", (HI, TE)) is None
    assert asks_for_language("मुझे तेलुगु नहीं आती", (HI, TE)) is None


def test_a_scrap_in_another_language_is_answered_in_the_calls_own() -> None:
    lines = talk(OPENING, "हाँ जी बोलो।", WE_DO, SCRAP)
    note = watch().note(lines, HI)
    assert note is not None and "answer in Hindi" in note.text
    assert SAY_AGAIN_MARK in note.text and note.may_say_again
    gate = watch().reply(lines)
    assert gate.offer("మీరు చెప్పిన నంబర్ సరిగ్గా వినపడలేదు.") == []
    assert gate.needs_another and gate.held_kind == "wrong_language"
    assert watch().reply(lines).offer("जी, एक बार फिर बोलेंगे?") == ["जी, एक बार फिर बोलेंगे?"]


def test_a_caller_who_asks_for_telugu_gets_it() -> None:
    lines = talk(OPENING, "हाँ जी बोलो।", WE_DO, CAN_YOU_TELUGU)
    reply = "తప్పకుండా అండి, నేను తెలుగులో మాట్లాడగలను."
    note = watch().note(lines, HI)
    assert note is None or "Hindi" not in note.text
    assert watch().reply(lines).offer(reply) == [reply]


def test_whether_it_is_an_ai_is_answered_in_the_language_it_is_asked_in() -> None:
    lines = talk(OPENING, "हाँ जी बोलो।", WE_DO, "మీరు AI నా?")
    note = watch().note(lines, HI)
    assert note is None or "answer in Hindi" not in note.text
    truth = "అవును, నేను AI అసిస్టెంట్‌ని."
    assert watch().reply(lines).offer(truth) == [truth]


HINDI_CLASS = "నాకు హిందీ క్లాస్ కావాలి"
IN_TELUGU = "క్లాసులు సాయంత్రం ఆరు గంటలకు ఉంటాయి."


def test_naming_a_language_is_no_mistake_of_the_reply_that_keeps_the_calls_own() -> None:
    kept = _turns("నమస్కారం, శ్రీ కోచింగ్.", HINDI_CLASS, IN_TELUGU, "ఫీజు ఎంత?", IN_TELUGU)
    assert "wrong_language" not in mistakes_in(kept, language=TE)  # type: ignore[arg-type]


IN_HINDI = "मुझे कल सुबह का समय चाहिए। डॉक्टर कब तक बैठते हैं?"


def test_an_agent_of_one_language_that_keeps_to_it_makes_no_mistake() -> None:
    """It is told it has only the one, so a caller's Hindi does not make its Telugu wrong."""
    call = _turns("నమస్కారం.", IN_HINDI, IN_TELUGU)
    one, two = CallContext(speaks=(TE,)), CallContext(speaks=(TE, HI))
    assert "wrong_language" not in mistakes_in(call, language=TE, context=one)  # type: ignore[arg-type]
    assert mistakes_in(call, language=TE, context=two)["wrong_language"] == 2  # type: ignore[arg-type]


async def test_a_calls_context_says_what_its_agent_speaks() -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _metered_call(tenant_id, agent_id, seconds=60, unit_cost="0.1")
    async with tenant_session(tenant_id) as session:
        for extra in ([], [HI]):
            await session.execute(
                text("UPDATE agents SET languages_extra = :extra WHERE id = :a"),
                {"a": agent_id, "extra": extra},
            )
            context = await call_context(session, call_id=call_id, agent_id=agent_id)
            assert context.speaks == (TE, *extra)


def test_no_repair_tells_an_agent_to_follow_the_last_line_heard() -> None:
    """One misheard line would move the call, which is the mistake being repaired."""
    assert not any("last line" in rule for rule in ready_rules("wrong_language"))


def test_a_caller_who_asked_for_telugu_and_speaks_it_is_kept_in_it() -> None:
    asked = ["तेलुगु में बोलिए", "సరే."]
    assert call_languages(asked[:1], HI, OTHERS) == (TE, HI)
    assert call_languages(asked, HI, OTHERS) == (TE,)


def test_an_agent_of_one_language_is_left_as_it_was() -> None:
    one = SpeechWatch(SpeechRules(), language=HI, can_listen=True)
    note = one.note(talk(OPENING, "हाँ जी बोलो।", WE_DO, SCRAP), HI)
    assert note is None or "answer in" not in note.text


def test_words_the_recogniser_was_unsure_of_may_be_asked_for_again() -> None:
    lines = talk(OPENING, "हाँ जी बोलो।", WE_DO, "रेसिपी टाइप क्या बोला आपने?")
    sure, unsure = watch().note(lines, HI), watch().note(lines, HI, unsure=True)
    assert sure is None or SAY_AGAIN_MARK not in sure.text
    assert unsure is not None and SAY_AGAIN_MARK in unsure.text and unsure.may_say_again


@pytest.mark.parametrize(
    "question",
    [
        MORE,
        "क्या आप इसके बारे में और डिटेल्स जानना चाहेंगे?",
        "మీకు దీని గురించి ఇంకా ఏమి details కావాలి?",
        "Would you like to know more about it?",
        # The second call of that day named "one of our services" in each.
        "क्या आप हमारे किसी खास सर्विस के बारे में जानना चाहेंगे?",
    ],
)
def test_wanting_to_know_more_is_asked_once(question: str) -> None:
    assert asks_if_more(question)
    lines = talk(OPENING, "हाँ जी बोलो।", f"{WE_DO} {MORE}", "हाँ।")
    note = watch().note(lines, HI)
    assert note is not None and "do not ask it again" in note.text
    gate = watch().reply(lines)
    told = "डॉक्टर वीडियो कॉल पर मरीज से बात कर सकते हैं।"
    assert gate.offer(told) == [told]
    assert gate.offer(question) == []


@pytest.mark.parametrize(
    "question",
    [
        "आपके क्लिनिक में कितने डॉक्टर हैं?",
        "और आपका क्लिनिक कहाँ है?",
        "మీకు ఇంకా ఏమైనా సహాయం కావాలా?",
        "Would you like a demo tomorrow?",
    ],
)
def test_a_question_that_names_something_is_not_that_one(question: str) -> None:
    assert not asks_if_more(question)


def test_a_telugu_reply_with_english_names_is_not_english() -> None:
    reply = "తప్పకుండా అండి. మీకు Ziffy Tech గురించి ఇంకా ఏమి details కావాలి?"
    problems = turn_checks.turn_problems(reply, caller_said=CAN_YOU_TELUGU, language=HI)
    assert "wrong_language" not in [p.kind for p in problems]


@dataclass(frozen=True)
class Turn:
    idx: int
    speaker: str
    text: str
    start_ms: int = 0
    likely_cut_off: bool = False


def _turns(*lines: str) -> list[Turn]:
    return [
        Turn(n, "caller" if n % 2 else "agent", text, start_ms=n * 5000)
        for n, text in enumerate(lines)
    ]


def test_the_call_page_names_the_reply_that_left_the_language() -> None:
    asked = _turns(OPENING, CAN_YOU_TELUGU, "తప్పకుండా అండి, Ziffy Tech గురించి details చెప్తాను.")
    assert "wrong_language" not in mistakes_in(asked, language=HI)  # type: ignore[arg-type]
    left = _turns(OPENING, "हाँ जी बोलो।", WE_DO, SCRAP, "మీరు చెప్పిన నంబర్ మళ్ళీ చెప్తారా?")
    assert mistakes_in(left, language=HI).get("wrong_language") == 4  # type: ignore[arg-type]


def test_i_can_call_next_time_is_no_request_for_a_call() -> None:
    assert will_call_us("मैं अगले बार call कर सकता हूँ।")
    assert will_call_us("मैं कल फ़ोन कर लूंगा।")
    assert not will_call_us("आप मुझे कल call कर सकते हैं।")
    assert not will_call_us("क्या आप call कर सकते हैं?")


def test_a_question_whose_subject_the_reply_takes_up_was_answered() -> None:
    question = "क्या आपको कोई offline centers है और सिर्फ online में चलते हैं ये सब?"
    answered = _turns(OPENING, question, "हमारे ऑनलाइन और ई-क्लिनिक दोनों तरह के सेंटर हैं।")
    assert not left_open(answered, 1)  # type: ignore[arg-type]
    not_said = _turns(OPENING, question, "आपका क्लिनिक किस शहर में है?")
    assert left_open(not_said, 1)  # type: ignore[arg-type]


def test_asking_whether_we_speak_a_language_tells_nobody_theirs() -> None:
    assert not stated_on("Telugu", CAN_YOU_TELUGU)
    assert stated_on("Telugu", "తెలుగులో చెప్పండి.")


# -- the second call, 5:22 pm ------------------------------------------------------------------


def test_the_everyday_word_is_said_and_not_only_counted_afterwards() -> None:
    said = Wording(HI).reply("टेक्नोलॉजी के बारे में जानकारी देने के लिए कॉल कर रहे हैं।")
    assert "जानकारी" not in said and "डिटेल्स" in said
    assert "formal_words" not in [p.kind for p in turn_checks.turn_problems(said, language=HI)]
    # "For your information" is no "details".
    kept = "आपकी जानकारी के लिए, हम संडे को बंद रहते हैं।"
    assert Wording(HI).reply(kept) == kept


@pytest.mark.parametrize(
    ("gender", "written", "said"),
    [
        ("male", "मैं आपको कॉल करती हूँ।", "मैं आपको कॉल करता हूँ।"),
        ("male", "मैं बता रही हूँ, कल भेजूँगी।", "मैं बता रहा हूँ, कल भेजूँगा।"),
        ("female", "मैं आपको कॉल करता हूँ।", "मैं आपको कॉल करती हूँ।"),
        ("male", "क्या आप कॉल करती हैं?", "क्या आप कॉल करती हैं?"),
        (None, "मैं आपको कॉल करती हूँ।", "मैं आपको कॉल करती हूँ।"),
    ],
)
def test_a_voice_speaks_of_itself_as_its_own(gender: str | None, written: str, said: str) -> None:
    assert Wording(HI, gender=gender).reply(written) == said


def test_a_telugu_line_has_no_such_ending() -> None:
    line = "నేను మీకు కాల్ చేస్తాను."
    assert Wording(TE, gender="male").reply(line) == Wording(TE).reply(line)


def test_a_call_from_us_is_not_offered_where_none_can_be_booked() -> None:
    lines = talk(OPENING, "हाँ जी बोलो।", WE_DO, "हाँ ठीक है बाद में 10 minute के बाद call करो।")
    offer = "ठीक है जी, मैं आपको दस मिनट बाद कॉल करता हूँ।"
    cannot = SpeechWatch(SpeechRules(), language=HI, others=OTHERS, can_call_back=False)
    gate = cannot.reply(lines)
    assert gate.offer(offer) == [] and gate.held_kind == "unbacked_claim"
    assert "cannot be arranged" in gate.again_note()
    assert watch().reply(lines).offer(offer) == [offer]


@pytest.mark.parametrize(
    "asked",
    [
        "वैसे तो पहले मेरा number कैसे मिला?",
        "आपको मेरा नंबर कहाँ से मिला?",
        "నా నంబర్ మీకు ఎక్కడ దొరికింది?",
        "How did you get my number?",
    ],
)
def test_where_the_number_came_from_is_not_made_up(asked: str) -> None:
    note = watch().note(talk(OPENING, "हाँ जी बोलो।", WE_DO, asked), HI)
    assert note is not None and "never a source" in note.text


def test_asking_for_our_number_is_another_question() -> None:
    note = watch().note(talk(OPENING, "हाँ जी बोलो।", WE_DO, "आपका नंबर क्या है?"), HI)
    assert note is None or "never a source" not in note.text


def test_a_voice_that_breaks_up_is_no_upset_caller() -> None:
    line = "नहीं आपका आवाज़ ना बहुत बहुत cut cut के आ रहा है। आपका side से कोई problem होगा।"
    lines = _turns(OPENING, line)
    assert contradicted("frustrated", 1, lines)  # type: ignore[arg-type]
    angry = _turns(OPENING, "कितनी बार फ़ोन करोगे, परेशान मत करो!")
    assert not contradicted("frustrated", 1, angry)  # type: ignore[arg-type]


HINDI_CLASS = "నాకు హిందీ క్లాస్ కావాలి"
IN_TELUGU = "క్లాసులు సాయంత్రం ఆరు గంటలకు ఉంటాయి."


@pytest.mark.parametrize(
    "then", [(), (IN_TELUGU, "ఫీజు ఎంత?"), (IN_TELUGU, "ఫీజు ఎంత అవుతుంది మొత్తం?")]
)
def test_a_caller_who_wants_a_hindi_class_is_still_answered_in_telugu(
    then: tuple[str, ...],
) -> None:
    lines = talk("నమస్కారం, శ్రీ కోచింగ్.", HINDI_CLASS, *then)
    telugu = SpeechWatch(SpeechRules(), language=TE, others=(HI, "en-IN"), can_listen=True)
    note = telugu.note(lines, TE)
    assert note is None or "answer in" not in note.text
    assert telugu.reply(lines).offer(IN_TELUGU) == [IN_TELUGU]


@pytest.mark.parametrize("no", ["नहीं।", "अभी नहीं", "no thanks"])
def test_somebody_who_does_not_want_to_know_more_is_not_told_more(no: str) -> None:
    note = watch().note(talk(OPENING, "हाँ जी बोलो।", f"{WE_DO} {MORE}", no), HI)
    assert note is not None and "do not ask it again" in note.text
    assert "Tell them something new" not in note.text
