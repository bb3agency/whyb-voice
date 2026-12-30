"""A caller who asks whether they speak with an AI, or are recorded, is answered by the agent on
every path (hard rule 5): no line of the founder's, no closing of the call and no offer of silence
takes the question, however it is asked and whatever is said in the same breath."""

from __future__ import annotations

import pytest
from whyb_shared.opening_notices import (
    WovenNotices,
    may_ask_about_us,
    says_ai,
    says_recorded,
    woven_notice_problems,
)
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


#: What callers say every day that only looks like the question: "admission", "permission",
#: "which item", "I came for ...".
EVERYDAY = (
    "I want admission for my son",
    "please send your live location",
    "there are two persons in my family",
    "email me the brochure",
    "the air conditioner is not cooling",
    "he said he will come tomorrow",
    "I am in a meeting call me later",
    "said bye to him",
    "which item is cheaper",
    "I will ask my husband and tell you",
    "what is the fee for ICU",
    "is the doctor a real good one",
    "मैं एडमिशन के लिए आई थी",
    "बेटी के लिए आईफोन लेना है",
    "दो लोग आएंगे",
    "परमिशन मिल गई क्या",
    "मैं कल इसलिए आई नहीं",
    "कमीशन कितना लगेगा",
    "पापा गए आई नहीं मम्मी",
    "सीए आईटीआर भरते हैं क्या",
    "इंसानियत के नाते बता दीजिए",
    "हमारे यहाँ तीन आदमी हैं",
    "मुझे रिपोर्ट चाहिए",
    "ब्लड रिपोर्ट कब मिलेगी",
    "दुकान कब तक खुली है",
    "डॉक्टर साहब हैं क्या",
    "आप कब आएंगे",
    "అడ్మిషన్ కావాలి",
    "మా అబ్బాయికి అడ్మిషన్ ఎప్పుడు",
    "పర్మిషన్ తీసుకోవాలి",
    "కమిషన్ ఎంత తీసుకుంటారు",
    "ఏ ఐటమ్ బాగుంటుంది",
    "ఏ ఐడీ ప్రూఫ్ కావాలి",
    "రిపోర్ట్ ఎప్పుడు వస్తుంది",
    "డాక్టర్ గారు ఉన్నారా",
    "ఎంత అవుతుంది",
    "ట్రాన్స్‌మిషన్ ప్రాబ్లం ఉంది కారులో",
    "రేపు పొద్దున్న రమ్మంటారా",
    "my mail id is on your records",
    "should I bring my medical records",
    "I need the land records of my village",
    "give me my medical record",
    "మెడికల్ రికార్డులు తీసుకురావాలా",
    "భూమి రికార్డులు ఉన్నాయి",
    "ల్యాండ్ రికార్డ్స్ ఆఫీస్ ఇదేనా",
    "मेडिकल रिकॉर्ड्स लाने हैं क्या",
)
#: Everyday lines about somebody else or a machine of their own. They may be taken for the question,
#: which costs them nothing: they are answered by the model as any other words.
OF_SOMETHING_ELSE = (
    "my washing machine is not working",
    "the computer course fees please",
    "do you do human resources training",
    "do you have a computer science branch",
    "I came for the machine repair",
    "the lift machine is broken",
    "I need a sewing machine service",
    "वॉशिंग मशीन खराब है",
    "कंप्यूटर कोर्स की फीस कितनी है",
    "एक्सरे मशीन है क्या आपके पास",
    "सिलाई मशीन ठीक करते हैं",
    "वो अच्छे इंसान हैं",
    "ఇద్దరు మనుషులు వస్తారు",
    "మా మనిషిని పంపిస్తాను",
    "వాషింగ్ మిషన్ పని చేయట్లేదు",
    "కంప్యూటర్ కోర్సు ఫీజు ఎంత",
    "కుట్టు మిషన్ రిపేర్ చేస్తారా",
    "రేపు ఒక మనిషి వస్తాడు",
    "మనిషికి ఎంత పడుతుంది",
)


@pytest.mark.parametrize("said", EVERYDAY)
def test_everyday_words_are_not_the_question(said: str) -> None:
    assert not may_ask_about_us(said)


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
@pytest.mark.parametrize("said", OF_SOMETHING_ELSE)
def test_words_about_something_else_are_answered_as_any_other(said: str, language: str) -> None:
    for before in BEFORE:
        spoken = [*before, Spoken("caller", said)]
        watch = SpeechWatch(SpeechRules(), language=language, can_listen=True)
        assert watch.ending(spoken) is None
        assert not watch.line_answer(spoken, language)


@pytest.mark.parametrize(
    "said", ["मैं एआई हूँ", "ए आई हो क्या", "ए.आई. है", "एआईसे बात", "మీరు ఏఐనా", "ఏ ఐ నా", "ఇది ఏ ఐ"]
)
def test_ai_is_still_heard_however_it_is_written(said: str) -> None:
    assert says_ai(said)


@pytest.mark.parametrize("said", ["మీరు robotఆ", "మీరు AIనా", "ఇది machineఆ", "आप robotहो क्या"])
def test_an_english_word_with_an_ending_joined_on_is_still_the_question(said: str) -> None:
    assert may_ask_about_us(said)


@pytest.mark.parametrize("said", ["ఈ call recordచేస్తారు", "यह call recordहो रही है"])
def test_a_notice_with_an_ending_joined_on_still_says_it_is_recorded(said: str) -> None:
    """Not heard, the opening is taken for one that leaves the notice out and says it twice."""
    assert says_recorded(said)


@pytest.mark.parametrize(
    "said",
    [
        "do you record this call",
        "are you recording me",
        "is it recorded",
        "who records the calls",
        "does it record",
        "is this on record",
        "do you keep call records",
        "who records what I say",
        "I sent my medical records, is this call recorded",
        "కాల్ రికార్డులు ఉంచుతారా",
        "కాల్ రికార్డ్స్ ఉంటాయా",
        "మీరు రికార్డు చేస్తున్నారా",
        "మెడికల్ రికార్డులు పంపాను, ఈ కాల్ రికార్డ్ అవుతుందా",
        "कॉल रिकॉर्ड्स रखते हो क्या",
        "ये कॉल रिकॉर्ड हो रही है क्या",
        "मेडिकल रिकॉर्ड्स भेजे, आप रिकॉर्ड कर रहे हो",
    ],
)
def test_a_question_about_recording_is_always_heard(said: str) -> None:
    assert says_recorded(said) and may_ask_about_us(said)


def test_a_business_that_keeps_records_may_say_so_in_its_opening() -> None:
    """The writer of a script is sent back only for a line that says the CALL is recorded."""
    off = WovenNotices(ai=False, recording=False)
    named = "Hello, Village Land Records office. How can I help you?"
    assert woven_notice_problems("opening_line", named, off) == []
    assert woven_notice_problems("opening_line", "This call is recorded. How can I help?", off)
    on = WovenNotices(ai=False, recording=True)
    assert woven_notice_problems("opening_line", named, on)
