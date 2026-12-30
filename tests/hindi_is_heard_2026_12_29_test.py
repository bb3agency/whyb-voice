"""A Hindi caller is heard as a Telugu one is, in Devanagari and in English letters.

Every list below is a scene of an ordinary call. FAILS IF: "do not call me" is missed or "call me
later" is taken for it; a wait, a goodbye, "are you there" or "I cannot hear you" is not heard; a
number, a time or a day said in Hindi is read wrong; or a claim, a promise or a question of the
agent goes unseen in Hindi.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from apps.api.compliance.call_purpose import first_finding
from apps.api.compliance.optout import detect_opt_out
from apps.api.insights.detection import RedactedTurn, detect_gaps
from apps.workers.after_call_callbacks import caller_will_call
from apps.workers.moments import contradicted
from apps.workers.redaction import redact, said_digits
from whyb_shared import call_moments, call_words, spoken_moves, turn_checks
from whyb_shared.announcements import is_announcement
from whyb_shared.call_clock import (
    asks_the_time,
    names_a_wait_or_day,
    only_tells_a_time,
    time_now,
)
from whyb_shared.devanagari import either_spelling, one_spelling
from whyb_shared.ends_call import asks_another_call, asks_to_end_call
from whyb_shared.events import TranscriptTurn
from whyb_shared.number_reading import read_number
from whyb_shared.opening_notices import denies_ai
from whyb_shared.said_aloud import Wording
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken

NOW = datetime(2026, 12, 29, 9, 14, tzinfo=UTC)
OPENING = "नमस्ते जी, मैं शर्मा डेंटल से प्रिया बोल रही हूँ। क्या अभी दो मिनट बात कर सकते हैं?"
POINT = "हमारी नई ब्रांच स्टेशन रोड पर खुल गई है।"


def _wrong(said: Iterable[str], hears: Callable[[str], Any], want: Any) -> list[tuple[str, Any]]:
    """Every line read some other way, so that one run shows them all."""
    return [(line, got) for line in said if (got := hears(line)) != want]


def _files(said: str) -> bool:
    turn = TranscriptTurn(call_id="c", idx=0, speaker="caller", text=said)
    return detect_opt_out([turn]) is not None


@pytest.mark.parametrize(
    "spellings",
    [
        ("ज़रूरत", "जरूरत", "\u095bरूरत"),
        ("हाँ", "हां"),
        ("नंबर", "नम्बर"),
        ("घंटे", "घण्टे", "घन्टे"),
        ("कीजिए", "कीजिये"),
        ("गई", "गयी"),
        ("बताएँ", "बताएं", "बतायें"),
    ],
)
def test_a_word_is_found_in_each_way_it_is_written(spellings: tuple[str, ...]) -> None:
    for written in spellings:
        pattern = call_words.compiled(written)
        assert all(pattern.fullmatch(other) for other in (*spellings, one_spelling(written)))
    assert len({one_spelling(written) for written in spellings}) == 1


def test_where_and_said_stay_two_words() -> None:
    assert one_spelling("कहाँ") != one_spelling("कहा")
    assert call_words.compiled("कहाँ").fullmatch("कहा") is None


def test_a_pattern_keeps_its_classes_and_look_behinds() -> None:
    for kept in ("[ऀ-ॿ]+", "(?<!आप )", r"\bcall\b", "కాల్"):
        assert either_spelling(kept) == kept


# --- never again, or another time ------------------------------------------------------------


NEVER = (
    "मुझे कॉल मत करना",
    "मुझे कॉल मत कीजिएगा",
    "मुझे फोन मत किया करो",
    "मुझे कॉल मत किया कीजिए",
    "दोबारा कॉल मत करना",
    "दुबारा फोन मत करिएगा",
    "आगे से कॉल मत करना",
    "अब कॉल मत करना",
    "अब कभी कॉल मत करना",
    "कृपया मुझे कॉल ना करें",
    "प्लीज मुझे फोन न करें",
    "मुझे कॉल नहीं करना",
    "मुझे कॉल मत करें",
    "मुझे कॉल मत लगाना",
    "फोन मत लगाओ",
    "आप लोग बार बार फोन मत करो",
    "बार-बार कॉल क्यों करते हो, मत करो कॉल",
    "कॉल करना बंद करो",
    "फोन करना बंद कर दीजिए",
    "कॉल करना छोड़ दो",
    "ये कॉल बंद करवाइए",
    "मुझे कॉल्स नहीं चाहिए",
    "मुझे आपके फोन नहीं चाहिए",
    "मुझे कोई कॉल नहीं चाहिए",
    "मेरा नंबर हटा दीजिए",
    "मेरा नंबर हटा दो अपनी लिस्ट से",
    "मेरा नम्बर लिस्ट से निकाल दो",
    "मेरा नंबर डिलीट कर दो",
    "मेरा नंबर डिलीट करो",
    "लिस्ट से मेरा नाम हटाओ",
    "मेरा नंबर काट दो लिस्ट से",
    "मुझे परेशान मत करो",
    "मुझे तंग मत करो",
    "परेशान करना बंद करो",
    "डिस्टर्ब मत करना मुझे",
    "मुझे दोबारा कॉल न आए",
    "इस नंबर पर कॉल मत करना",
    "इस नंबर पे दोबारा फोन मत करना",
    "मुझे कॉल करने की ज़रूरत नहीं है, दोबारा मत करना",
    "मैंने मना किया था, फिर भी कॉल कर रहे हो, मत करो कॉल",
    "डू नॉट कॉल मी",
    "डोंट कॉल मी अगेन",
    "स्टॉप कॉलिंग मी",
    "मुझे डीएनडी में डाल दो",
    "call mat karna",
    "mujhe call mat karo",
    "mujhe call mat kijiyega",
    "mujhe phone mat karna dobara",
    "dobara call mat karna",
    "dubara phone mat karo",
    "phir se call mat karna",
    "aage se call mat karna",
    "mujhe call mat kiya karo",
    "mujhe call na karein",
    "please call na kare",
    "mat karo call",
    "mujhe mat call karo",
    "mujhe calls nahi chahiye",
    "mujhe call nahi chahiye",
    "call karna band karo",
    "phone karna band kar do",
    "call karna band kijiye",
    "mera number hata do",
    "mera number hata dijiye list se",
    "mera number delete kar do",
    "mera number nikal do list se",
    "list se mera number hatao",
    "mujhe pareshan mat karo",
    "mujhe tang mat karo",
    "pareshan karna band karo",
    "kabhi call mat karna",
    "is number par call mat karna",
    "aaj ke baad call mat karna",
    "kal bhi bola tha call mat karo",
    "मुझे कॉल मत करना कभी भी",
    "मुझे फ़ोन मत करना",
    "मुझे कॉल मत कीजिये",
    "मुझे कभी फोन मत करना आज के बाद",
    "अब से मुझे कॉल मत करना",
    "नहीं चाहिए, दोबारा कॉल मत करना",
    "मुझे इंटरेस्ट नहीं है, दोबारा कॉल मत करना",
    "आप कॉल मत कीजिए, मुझे कुछ नहीं चाहिए",
    "रोज़ रोज़ फोन मत करो",
    "हमें कॉल मत करना",
    "हमको फोन मत करना",
    "कॉल नहीं करना है मुझे दोबारा",
    "आइंदा फोन मत करना",
    "aainda call mat karna",
    "मुझे अपनी लिस्ट से हटा दो",
    "mujhe list se hata do",
    "list se hata do",
    "अपनी लिस्ट से हटा दीजिए",
)

ANOTHER_TIME_OR_THING = (
    "बाद में कॉल करना",
    "बाद में फोन कीजिए",
    "अभी मैं ड्राइव कर रहा हूँ",
    "गाड़ी चला रहा हूँ, बाद में बात करते हैं",
    "गाड़ी चला रही हूं अभी",
    "अभी बिज़ी हूँ",
    "अभी मीटिंग में हूं, शाम को कॉल करना",
    "अभी कॉल मत करो, शाम को करना",
    "अभी फोन मत करना, मैं गाड़ी चला रहा हूँ",
    "अभी टाइम नहीं है",
    "अभी नहीं, कल कॉल करना",
    "कल सुबह फोन करना",
    "आज मत करना कल करना कॉल",
    "आज कॉल मत करना, कल सुबह करना",
    "थोड़ी देर बाद कॉल करना",
    "थोड़ी देर बाद फोन कीजिएगा",
    "आधे घंटे बाद कॉल कीजिए",
    "एक घंटे बाद फोन करना",
    "मुझे इंटरेस्ट नहीं है",
    "नहीं चाहिए",
    "मुझे ज़रूरत नहीं है",
    "फोन रख दो",
    "फोन काट दो",
    "कॉल काट दीजिए",
    "फोन बंद करो",
    "फोन बंद कर दो",
    "मेरा फोन बंद हो गया था",
    "नंबर नोट कर लो",
    "मेरा नंबर ले लो",
    "आप कॉल मत काटना",
    "फोन मत काटो",
    "फोन मत रखना अभी",
    "रात में कॉल मत करना",
    "रात को दस बजे के बाद फोन मत करना",
    "सुबह सुबह कॉल मत करना, दोपहर में करना",
    "दोपहर में सोता हूँ, तब कॉल मत करना",
    "ऑफिस टाइम में कॉल मत करना, शाम को करना",
    "मैं सो रहा हूँ, डिस्टर्ब मत करो",
    "अभी परेशान मत करो, बाद में बात करना",
    "चिंता मत करो, कॉल करना",
    "कॉल करना मत भूलना",
    "कॉल करना भूलना मत",
    "कल कॉल करना मत भूलिएगा",
    "मुझे कॉल करना है आपको",
    "मुझे कॉल नहीं आया",
    "मुझे कॉल नहीं मिला",
    "आपने कॉल नहीं किया",
    "आप कॉल क्यों नहीं करते",
    "कॉल नहीं लग रहा था",
    "परसों कॉल कीजिए",
    "अगले हफ्ते कॉल करना",
    "इतवार को फोन मत करना, सोमवार को करना",
    "baad mein call karna",
    "baad me phone kijiye",
    "abhi busy hoon",
    "abhi main drive kar raha hoon",
    "gaadi chala raha hu",
    "abhi call mat karo, shaam ko karna",
    "abhi mat karo call, baad mein karna",
    "abhi phone mat karna, meeting mein hu",
    "aaj mat karna call, kal karna",
    "kal subah call karna",
    "thodi der baad call karna",
    "raat ko phone mat karna",
    "phone rakh do",
    "phone kaat do",
    "interest nahi hai",
    "nahi chahiye",
    "call karna mat bhoolna",
    "sunday ko call mat karna, monday ko karna",
    "aadhe ghante baad call karo",
    "ek ghante tak call mat karna",
    "abhi pareshan mat karo, baad mein karna",
    "number note kar lo",
    "मेरा पुराना नंबर हटा कर नया डाल दो",
    "आपको परेशान नहीं करना चाहता",
    "मैं आपको परेशान मत करूँ क्या",
    "ऑर्डर कैंसिल मत करना, कॉल करना",
    "पैसे वापस मत करो, फोन करो",
    "मैं कॉल नहीं कर पाया",
    "main call nahi kar paya",
    "mujhe call nahi karna tha",
    "मेरा नाम लिस्ट में डाल दो",
    "grocery list se cheeni hata do",
    "लिस्ट से दूध हटा दो",
    "अपॉइंटमेंट से मेरा नाम हटा दो",
    "मेरा नंबर लिस्ट में है क्या",
    "aap phone na uthaye to",
    "आप फोन नहीं उठाते",
    "फोन क्यों नहीं करते",
    "फोन खराब है, बंद हो जाता है",
    "मुझे कोई दिक्कत नहीं, कॉल कीजिए",
    "कॉल करने में कोई परेशानी नहीं",
    "कोई बात नहीं, बाद में कॉल करना",
    "मना नहीं कर रहा, अभी बिजी हूँ",
    "कल मत करना, परसों करना कॉल",
    "शुक्रवार को कॉल मत करना",
    "दो दिन कॉल मत करना, मैं शादी में हूँ",
    "kuch din call mat karna",
    "kal call mat karna",
    "ऑफिस के टाइम फोन मत करना",
    "तुम फोन मत काटो, बात करो",
    "फोन मत रखिए",
    "phone mat rakhna",
    "फोन पर बात मत करो, व्हाट्सएप करो",
)


def test_never_call_me_is_filed_and_heard_in_the_call() -> None:
    assert _wrong(NEVER, _files, True) == []
    assert _wrong(NEVER, call_moments.no_more_calls, True) == []
    asks = _wrong(NEVER, lambda s: turn_checks.asks_our_call(call_moments.in_letters(s)), False)
    assert asks == [], "nor is it a call back asked for"


def test_another_time_or_another_thing_blocks_nobody() -> None:
    """A wrong one takes an interested person from the client for good."""
    assert _wrong(ANOTHER_TIME_OR_THING, _files, False) == []


# --- the call itself ---------------------------------------------------------------------------


MOMENTS: dict[str | None, tuple[str, ...]] = {
    "hold": (
        "एक मिनट",
        "एक मिनट रुकिए",
        "एक मिनट रुको",
        "एक मिनट होल्ड कीजिए",
        "एक मिनट जी",
        "एक मिनट हाँ",
        "हाँ एक मिनट",
        "ज़रा रुकिए",
        "जरा रुकिए",
        "थोड़ा रुकिए",
        "रुकिए ज़रा",
        "दो मिनट रुकिए",
        "दो मिनट",
        "एक सेकंड",
        "एक सेकेंड",
        "एक सेकंड रुकिए",
        "होल्ड करना",
        "होल्ड कीजिए",
        "होल्ड पर रहिए",
        "लाइन पर रहिए",
        "लाइन पे रहना",
        "वेट कीजिए",
        "वेट करो",
        "रुक जाइए",
        "रुको ज़रा",
        "ठहरिये",
        "ek minute",
        "ek minute rukiye",
        "ek min",
        "ek second",
        "do minute rukiye",
        "zara rukiye",
        "thoda rukiye",
        "ruk jaiye",
        "hold kijiye",
        "hold karo",
        "wait karo",
        "line pe rahiye",
        "rukiye zara",
        "हैलो एक मिनट",
        "एक मिनट सर",
        "एक मिनट मैडम",
    ),
    "there": (
        "हैलो आप हैं",
        "आप हैं क्या",
        "लाइन पर हैं",
        "आप लाइन पर हैं",
        "आप लाइन पर हैं क्या",
        "लाइन पे हो क्या",
        "आप वहाँ हैं",
        "हैलो हैलो कोई है",
        "कोई है",
        "कोई है क्या",
        "hello aap hain",
        "aap line par hain",
        "line pe ho",
        "koi hai",
        "aap hai kya",
    ),
    "hear_me": (
        "मेरी आवाज़ आ रही है",
        "मेरी आवाज़ आ रही है क्या",
        "हैलो मेरी आवाज़ आ रही है आपको",
        "आवाज़ आ रही है",
        "आवाज आ रही है मेरी",
        "आवाज़ आ रही है क्या",
        "आपको मेरी आवाज़ आ रही है",
        "क्या आपको मेरी आवाज़ आ रही है",
        "आप मुझे सुन पा रहे हैं",
        "मुझे सुन पा रहे हैं",
        "सुन पा रही हैं",
        "सुनाई दे रहा है",
        "सुनाई दे रहा है क्या",
        "सुनाई दे रही है मेरी आवाज़",
        "मेरी आवाज़ सुनाई दे रही है",
        "हैलो सुनाई दे रहा है",
        "meri awaaz aa rahi hai",
        "meri awaz aa rahi hai kya",
        "awaaz aa rahi hai",
        "hello awaz aa rahi hai",
        "sunai de raha hai",
        "sunai de raha hai kya",
        "aap mujhe sun pa rahe hain",
        "sun paa rahe ho",
    ),
    "listening": (
        "सुन रहे हैं",
        "सुन रहे हो",
        "आप सुन रहे हैं",
        "आप सुन रही हैं",
        "आप सुन रहे हैं क्या",
        "मेरी बात सुन रहे हैं",
        "सुन रहे हैं ना",
        "sun rahe ho",
        "aap sun rahe hain",
        "sun rahe hain kya",
    ),
    "back": (
        "हाँ बोलिए",
        "हाँ अब बोलिए",
        "हाँ जी बोलिए",
        "जी बोलिए",
        "हाँ बताइए",
        "अब बोलिए",
        "अब बताइए",
        "हाँ जी बताइए",
        "वापस आ गया",
        "हाँ मैं आ गया",
        "आ गई मैं",
        "haan boliye",
        "haan ji boliye",
        "ab boliye",
        "haan bataiye",
        "ji boliye",
    ),
    "let_me": (
        "सुनिए",
        "सुनो",
        "सुनिए तो",
        "मेरी बात सुनिए",
        "मेरी बात सुनो",
        "पहले मेरी बात सुनिए",
        "सुनिए मेरी बात",
        "बोलने दीजिए",
        "मुझे बोलने दीजिए",
        "मुझे बोलने दो",
        "पहले मुझे बोलने दीजिए",
        "एक बात सुनिए",
        "suniye",
        "suno",
        "meri baat suno",
        "meri baat suniye",
        "mujhe bolne do",
        "mujhe bolne dijiye",
    ),
    "hello": (
        "हैलो",
        "हेलो",
        "हैलो हैलो",
        "हलो",
        "हैल्लो",
        "हेलो जी",
        "हैलो सर",
        "हाय",
        "नमस्ते",
        "नमस्कार जी",
        "hello ji",
        "helo",
        "namaste",
    ),
    None: (
        "एक मिनट में बताइए",
        "दो मिनट लगेंगे",
        "मुझे एक मिनट दीजिए बताता हूँ क्या रेट है",
        "सुनिए रेट क्या है",
        "हाँ",
        "जी",
        "हाँ जी",
        "ठीक है",
        "कोई है जो हिंदी बोलता हो",
        "आप कौन हैं",
        "मैं घर पर हूँ",
        "वापस कब मिलेगा",
        "एक मिनट, फीस कितनी है",
    ),
}


@pytest.mark.parametrize("moment", MOMENTS)
def test_what_is_said_of_the_call_itself(moment: str | None) -> None:
    assert _wrong(MOMENTS[moment], call_moments.moment_of, moment) == []


CANNOT_HEAR = (
    "आपकी आवाज़ नहीं आ रही",
    "आवाज़ नहीं आ रही है",
    "आपकी आवाज़ नहीं आ रही है",
    "आपकी आवाज कट रही है",
    "आवाज़ कट रही है",
    "आवाज़ कट कट के आ रही है",
    "आपकी आवाज़ टूट रही है",
    "आवाज़ साफ नहीं आ रही",
    "आवाज़ बहुत धीमी आ रही है",
    "सुनाई नहीं दे रहा",
    "सुनाई नहीं दे रहा है",
    "कुछ सुनाई नहीं दे रहा",
    "मुझे सुनाई नहीं दे रहा",
    "मैं आपको सुन नहीं पा रहा",
    "सुन नहीं पा रही हूँ",
    "हैलो सुनाई नहीं दे रहा",
    "हैलो आवाज़ नहीं आ रही",
    "आपकी वॉइस नहीं आ रही",
    "आपकी वॉइस क्लियर नहीं है",
    "aapki awaaz nahi aa rahi",
    "awaz nahi aa rahi hai",
    "hello awaaz nahi aa rahi",
    "sunai nahi de raha",
    "kuch sunai nahi de raha",
    "awaaz kat rahi hai",
    "awaaz clear nahi hai",
    "main sun nahi pa raha",
    "aapki voice nahi aa rahi",
)
NOT_CANNOT_HEAR = (
    "टीवी में आवाज़ नहीं आ रही",
    "मेरे फोन के स्पीकर से आवाज़ नहीं आती",
    "मेरी आवाज़ आ रही है",
    "आवाज़ आ रही है",
    "अब सुनाई दे रहा है",
    "हाँ आ रही है आवाज़",
    "tv mein awaaz nahi aa rahi",
)


def test_a_line_on_which_they_cannot_hear() -> None:
    assert _wrong(CANNOT_HEAR, call_moments.cannot_hear, True) == []
    assert _wrong(NOT_CANNOT_HEAR, call_moments.cannot_hear, False) == []


CONFUSED = (
    "समझ नहीं आया",
    "समझ में नहीं आया",
    "मैं समझा नहीं",
    "मैं समझी नहीं",
    "समझा नहीं मैं",
    "नहीं समझा",
    "कुछ समझ नहीं आ रहा",
    "मुझे समझ नहीं आ रहा है",
    "samajh nahi aaya",
    "samajh mein nahi aaya",
    "main samjha nahi",
    "kuch samajh nahi aa raha",
    "क्या मतलब",
    "मतलब क्या है इसका",
    "पल्ले नहीं पड़ा",
)
NOT_CONFUSED = (
    "समझ आ गया",
    "हाँ समझ गया",
)


def test_not_understood() -> None:
    assert _wrong(CONFUSED, call_moments.is_confused, True) == []
    assert _wrong(NOT_CONFUSED, call_moments.is_confused, False) == []


SAY_IT_AGAIN = (
    "फिर से बोलिए",
    "फिर से बताइए",
    "दोबारा बोलिए",
    "दुबारा बताइए",
    "एक बार और बोलिए",
    "एक बार फिर बताइए",
    "वापस बोलिए",
    "क्या बोला",
    "क्या बोला आपने",
    "क्या कहा आपने",
    "क्या बोले",
    "क्या कहा",
    "सुना नहीं",
    "सुना नहीं मैंने",
    "मैंने सुना नहीं",
    "सुनाई नहीं दिया",
    "सॉरी क्या",
    "रिपीट कीजिए",
    "थोड़ा धीरे बोलिए",
    "धीरे बोलिए",
    "आराम से बोलिए",
    "phir se boliye",
    "phir se bataiye",
    "dobara boliye",
    "ek baar aur bataiye",
    "kya bola",
    "kya bola aapne",
    "kya kaha aapne",
    "suna nahi",
    "sunai nahi diya",
    "dheere boliye",
    "thoda dheere boliye",
    "repeat karo",
    "kya kaha",
)
NOT_SAY_IT_AGAIN = (
    "डॉक्टर ने क्या कहा",
    "हाँ सुना है मैंने",
)


def test_say_it_again() -> None:
    assert _wrong(SAY_IT_AGAIN, turn_checks.asks_to_repeat, True) == []
    assert _wrong(NOT_SAY_IT_AGAIN, turn_checks.asks_to_repeat, False) == []


WHO_OR_WHY = (
    "आप कौन",
    "आप कौन बोल रहे हैं",
    "कौन बोल रहा है",
    "कौन बोल रही हैं",
    "कौन है",
    "कौन हो आप",
    "आप कौन हैं",
    "आप कहाँ से बोल रहे हैं",
    "कहाँ से बोल रहे हो",
    "कहाँ से कॉल कर रहे हैं",
    "किस कंपनी से बोल रहे हैं",
    "कौन सी कंपनी से",
    "क्यों कॉल किया",
    "क्यों फोन किया",
    "कॉल क्यों किया",
    "फोन क्यों किया आपने",
    "किसलिए फोन किया",
    "किस लिए कॉल किया है",
    "किस बारे में कॉल है",
    "क्या काम है",
    "मेरा नंबर कहाँ से मिला",
    "मेरा नंबर किसने दिया",
    "आपको मेरा नंबर कैसे मिला",
    "नंबर कहाँ से मिला आपको",
    "aap kaun",
    "kaun bol raha hai",
    "aap kaun bol rahe hain",
    "kahan se bol rahe ho",
    "kahan se call kar rahe hain",
    "kis company se",
    "kyun call kiya",
    "kyu phone kiya",
    "call kyun kiya",
    "mera number kahan se mila",
    "mera number kisne diya",
    "kya kaam hai",
    "kis liye call kiya",
)
NOT_WHO_OR_WHY = (
    "कहाँ से ले सकते हैं",
    "दुकान कहाँ है",
    "क्यों नहीं मिलेगा डिस्काउंट",
    "कौन सी कंपनी का फोन है आपके पास",
    "मैं क्या करूँ",
    "डॉक्टर कौन है वहाँ",
    "कौन सा डॉक्टर आएगा",
)


def test_who_is_this_and_why_do_you_call() -> None:
    assert _wrong(WHO_OR_WHY, call_moments.asks_who_or_why, True) == []
    assert _wrong(NOT_WHO_OR_WHY, call_moments.asks_who_or_why, False) == []


# --- how a call ends ---------------------------------------------------------------------------


GOODBYE = (
    "बाय",
    "ओके बाय",
    "ठीक है बाय",
    "बाय बाय",
    "अच्छा बाय",
    "ठीक है रखता हूँ",
    "अच्छा रखता हूँ",
    "रखता हूँ",
    "ठीक है रखती हूँ",
    "चलो रखता हूँ",
    "चलिए रखता हूँ",
    "अलविदा",
    "नमस्ते",
    "ठीक है नमस्ते",
    "धन्यवाद नमस्ते",
    "नमस्कार",
    "अच्छा जी नमस्कार",
    "राम राम",
    "जय श्री राम",
    "खुदा हाफिज",
    "फिर मिलते हैं",
    "चलिए फिर बात करते हैं",
    "फिर बात करेंगे",
    "फिर बात करते हैं",
    "बाद में बात करते हैं",
    "अच्छा चलता हूँ",
    "चलता हूँ",
    "चलती हूँ",
    "ठीक है थैंक यू बाय",
    "गुड नाइट",
    "शुभ रात्रि",
    "bye",
    "ok bye",
    "theek hai bye",
    "theek hai rakhta hu",
    "accha rakhta hoon",
    "rakhti hu",
    "chalo rakhta hu",
    "namaste",
    "theek hai namaste",
    "chaliye phir baat karte hain",
    "phir milte hain",
    "chalta hu",
    "baad mein baat karte hain",
)

HANG_UP = (
    "फोन रख दो",
    "फोन रखो",
    "फोन रखिए",
    "फोन रख दीजिए",
    "फोन काट दो",
    "फोन काटो",
    "फोन काटिए",
    "कॉल काट दो",
    "कॉल काट दीजिए",
    "कॉल कट कर दो",
    "कॉल कट करो",
    "कॉल कट कीजिए",
    "फोन कट करो",
    "फोन बंद करो",
    "फोन बंद कर दीजिए",
    "कॉल बंद करो",
    "call काट दो",
    "phone रख दो",
    "कट करो",
    "कट कर दो",
    "काट दो",
    "बस रख दो फोन",
    "अब फोन रख दीजिए",
    "मैं फोन रख रहा हूँ",
    "मैं फोन रख रही हूँ",
    "मैं कॉल काट रहा हूँ",
    "phone rakh do",
    "phone rakho",
    "phone rakh dijiye",
    "phone kaat do",
    "phone kato",
    "call kaat do",
    "call cut karo",
    "call cut kar do",
    "call kat karo",
    "phone cut karo",
    "cut karo",
    "kaat do",
    "phone band karo",
    "main phone rakh raha hu",
    "main call kaat raha hu",
)

WILL_CALL = (
    "मैं कल कॉल करूँगा",
    "मैं कल फोन करूँगा",
    "मैं आपको कॉल करता हूँ",
    "मैं आपको कॉल करूँगी",
    "मैं खुद कॉल कर लूँगा",
    "मैं खुद कॉल करूँगा",
    "मैं ही कॉल कर लूंगा",
    "मैं बाद में कॉल करता हूँ",
    "मैं बाद में फोन कर लूंगी",
    "हम आपको कॉल करेंगे",
    "हम बाद में कॉल कर लेंगे",
    "मैं आपको कॉल बैक करता हूँ",
    "मैं आपको वापस कॉल करूँगा",
    "मैं शाम को फोन करूँगा आपको",
    "मैं आपको बाद में फोन लगाता हूँ",
    "मैं आपको कॉल कर दूंगा",
    "main kal call karunga",
    "main aapko call karta hu",
    "main aapko call karungi",
    "main khud call kar lunga",
    "main baad mein call karunga",
    "main baad mein phone kar lungi",
    "hum aapko call karenge",
    "main aapko call back karta hoon",
    "main aapko phone kar dunga",
)

NOT_GOING = (
    "फोन मत काटो",
    "फोन मत रखना",
    "कॉल मत काटिए",
    "कॉल क्यों कट गई",
    "कॉल कट गया था",
    "मेरा फोन कट गया",
    "फोन काटना मत",
    "पापा को फोन करूँगा",
    "मैं अपने पति को फोन करूँगी",
    "मैं भाई से पूछ कर बताता हूँ",
    "बाल कट करवाने हैं",
    "ठीक है",
    "धन्यवाद",
    "थैंक यू",
    "मैं दवा रखता हूँ घर में",
    "मैं घर पर रहूँगा",
    "बाय बाय, रेट क्या है",
    "नमस्ते, रेट क्या है",
    "phone mat kato",
    "phone mat rakhna",
    "call kat gaya tha",
    "thank you",
    "haan theek hai",
)

CALL_ME = (
    "कल कॉल करना",
    "कल फोन कीजिए",
    "कल कॉल कीजिएगा",
    "शाम को कॉल कर लीजिए",
    "बाद में कॉल करो",
    "बाद में कॉल करिएगा",
    "आप मुझे कल कॉल कीजिए",
    "आप कल फोन कर देना",
    "दोपहर में फोन करना",
    "पाँच बजे कॉल करना",
    "5 बजे कॉल करना",
    "दस मिनट बाद कॉल कीजिए",
    "दस मिनट में कॉल करो",
    "एक घंटे बाद फोन करना",
    "अभी बिज़ी हूँ बाद में कॉल करना",
    "अभी नहीं शाम को कीजिए कॉल",
    "वापस कॉल कीजिए",
    "कॉल बैक कीजिए",
    "मुझे कॉल बैक चाहिए",
    "क्या आप कल कॉल कर सकते हैं",
    "आप बाद में कॉल कर सकते हैं",
    "थोड़ी देर में फोन कीजिए",
    "फोन कर दीजिएगा शाम को",
    "किसी से कॉल करवा दीजिए",
    "मुझे कॉल करवाइए",
    "कॉल कर लेना कल",
    "कल सुबह ग्यारह बजे फोन लगाना",
    "आप फोन करेंगे कल",
    "kal call karna",
    "kal phone kijiye",
    "baad mein call karo",
    "baad me call karna",
    "sham ko call kar lijiye",
    "sham ko phone kar dena",
    "mujhe kal call kijiyega",
    "5 baje call karna",
    "das minute baad call karo",
    "abhi busy hu baad mein call karna",
    "call back karo",
    "aap kal call kar sakte hain",
    "thodi der mein phone kijiye",
    "mujhe call karwa dijiye",
)

NO_CALL_OF_OURS = (
    "आप कॉल मत कीजिए मैं कॉल करूँगा",
    "कॉल करने की ज़रूरत नहीं",
    "कॉल करने की कोई जरूरत नहीं है",
    "कॉल मत करना",
    "बार बार कॉल क्यों करते हो",
    "बार बार फोन क्यों कर रहे हैं",
    "रोज रोज क्यों फोन करते हो",
    "call karne ki zarurat nahi",
    "baar baar call kyun karte ho",
    "call mat karna",
    "कॉल करवाना मत",
)


def _leaves(said: str) -> str | None:
    return call_moments.leaving(said, previous=POINT, replies=3)


def test_a_caller_who_is_going_is_heard() -> None:
    assert _wrong(GOODBYE, _leaves, "goodbye") == []
    assert _wrong(HANG_UP, _leaves, "hang_up") == []
    assert _wrong(WILL_CALL, _leaves, "will_call") == []
    assert _wrong(NOT_GOING, _leaves, None) == []


def test_putting_the_phone_down_is_no_call_back() -> None:
    assert _wrong(HANG_UP, asks_another_call, False) == []
    assert _wrong(["फोन रख दो", "कट करो", "phone rakho", "cut karo"], asks_to_end_call, True) == []


def test_who_rings_whom_after_the_call() -> None:
    def theirs(said: str) -> bool:
        lines = (("agent", OPENING), ("caller", said))
        return caller_will_call(
            [
                TranscriptTurn(call_id="c", idx=n, speaker=who, text=text)  # type: ignore[arg-type]
                for n, (who, text) in enumerate(lines)
            ]
        )

    assert _wrong(WILL_CALL, theirs, True) == []
    assert _wrong(CALL_ME, theirs, False) == []


def test_call_me_later_asks_for_a_call() -> None:
    def asks(said: str) -> bool:
        return turn_checks.asks_our_call(call_moments.in_letters(said))

    def refuses(said: str) -> bool:
        return turn_checks.wants_no_call_of_ours(call_moments.in_letters(said))

    assert _wrong(CALL_ME, asks, True) == []
    assert _wrong(CALL_ME, call_moments.will_call_us, False) == []
    assert _wrong(NO_CALL_OF_OURS, asks, False) == []
    assert _wrong(NO_CALL_OF_OURS, refuses, True) == []


LETS_GO = (
    "मुझे इंटरेस्ट नहीं है",
    "इंटरेस्टेड नहीं हूँ",
    "मुझे कोई इंटरेस्ट नहीं",
    "नहीं चाहिए",
    "मुझे नहीं चाहिए",
    "कुछ नहीं चाहिए",
    "ज़रूरत नहीं है",
    "कोई ज़रूरत नहीं",
    "मुझे ज़रूरत नहीं है अभी",
    "दिलचस्पी नहीं है",
    "नहीं करना है",
    "मुझे नहीं करना",
    "नहीं लेना",
    "मुझे नहीं लेना है",
    "रहने दो",
    "रहने दीजिए",
    "छोड़िए",
    "interest nahi hai",
    "interested nahi hu",
    "nahi chahiye",
    "zarurat nahi hai",
    "jarurat nahi hai",
    "nahi lena hai",
    "nahi lena",
    "rehne do",
    "mujhe nahi chahiye",
)
NOT_LETS_GO = (
    "हाँ चाहिए",
    "मुझे कल चाहिए",
)


def test_not_interested() -> None:
    assert _wrong(LETS_GO, call_moments.lets_go, True) == []
    assert _wrong(NOT_LETS_GO, call_moments.lets_go, False) == []


NO = (
    "नहीं",
    "नहीं जी",
    "नही",
    "ना",
    "ना जी",
    "जी नहीं",
    "बिल्कुल नहीं",
    "मत कीजिए",
    "nahi",
    "nahin",
    "nahi ji",
    "ji nahi",
    "na",
)
NOT_NO = (
    "हाँ",
    "जी हाँ",
    "ठीक है",
    "नाम क्या है",
    "haan",
    "naam bataiye",
    "नया वाला",
)


def test_yes_no_and_neither() -> None:
    assert _wrong(NO, turn_checks.says_no, True) == []
    assert _wrong(NOT_NO, turn_checks.says_no, False) == []
    yes = ("हाँ", "हां जी", "जी", "ठीक है", "जी बिल्कुल", "haan ji", "theek hai")
    assert _wrong(yes, turn_checks.only_reaction, True) == []
    assert _wrong(("शायद", "देखते हैं", "पता नहीं"), turn_checks.only_reaction, False) == []


PUTS_OFF = (
    "गाड़ी चला रहा हूँ",
    "गाड़ी चला रही हूं",
    "मैं ड्राइव कर रहा हूँ",
    "ड्राइविंग कर रहा हूँ",
    "मैं मीटिंग में हूँ",
    "मीटिंग में हूं अभी",
    "बिज़ी हूँ",
    "अभी बिजी हूं",
    "अभी थोड़ा बिज़ी हूँ",
    "मैं ऑफिस में हूँ",
    "अस्पताल में हूँ",
    "अभी टाइम नहीं है",
    "अभी समय नहीं है",
    "सोचकर बताता हूँ",
    "सोच कर बताऊँगा",
    "सोच के बताऊंगी",
    "सोचेंगे",
    "देखते हैं",
    "देखता हूँ",
    "घर वालों से पूछ कर बताऊँगा",
    "पूछ कर बताता हूँ",
    "बाद में बताता हूँ",
    "बाद में बताऊंगा",
    "कल आऊँगा",
    "कल दुकान पर आता हूँ",
    "पहले से ले लिया है",
    "पहले ही ले लिया",
    "ले चुका हूँ",
    "अभी बाहर हूँ",
    "काम में हूँ",
    "काम कर रहा हूँ",
    "गलत नंबर है",
    "रॉन्ग नंबर",
    "गलत नंबर लग गया",
    "यहाँ इस नाम का कोई नहीं है",
    "गाड़ी चला रहा हूं बाद में",
    "gaadi chala raha hu",
    "drive kar raha hoon",
    "meeting mein hu",
    "busy hu",
    "abhi busy hoon",
    "abhi time nahi hai",
    "soch kar batata hu",
    "soch ke bataunga",
    "dekhte hain",
    "baad mein batata hu",
    "kal aaunga",
    "wrong number hai",
    "galat number hai",
    "is naam ka koi nahi hai",
)
NOT_PUTS_OFF = (
    "रेट क्या है",
    "कल आऊँगा, कितने बजे खुलता है?",
)


def test_busy_or_putting_it_off_may_be_let_go() -> None:
    assert _wrong(PUTS_OFF, turn_checks.may_end_on, True) == []
    assert _wrong(NOT_PUTS_OFF, turn_checks.may_end_on, False) == []


SIGNS_OFF = (
    "बस इतना ही",
    "बस इतना ही था",
    "बस",
    "और कुछ नहीं",
    "कुछ नहीं",
    "नहीं और कुछ नहीं",
    "बस यही था",
    "बस यही पूछना था",
    "हो गया बस",
    "ठीक है बस",
    "नहीं बस",
    "बाद में कॉल करता हूँ",
    "bas itna hi",
    "aur kuch nahi",
    "bas",
    "bas yahi tha",
    "kuch nahi",
)
NOT_SIGNS_OFF = (
    "कुछ नहीं हुआ",
    "बस स्टैंड कहाँ है",
    "और कुछ बताइए",
)


def test_that_is_all() -> None:
    assert _wrong(SIGNS_OFF, turn_checks.caller_signs_off, True) == []
    assert _wrong(NOT_SIGNS_OFF, turn_checks.caller_signs_off, False) == []


# --- questions, times and numbers ---------------------------------------------------------------


ASKS = (
    "रेट क्या है",
    "फीस कितनी है",
    "कब खुलता है",
    "कहाँ पर है आपकी दुकान",
    "डॉक्टर कब मिलेंगे",
    "कौन सा प्लान अच्छा है",
    "क्या पार्किंग है",
    "पार्किंग है क्या",
    "कार्ड चलता है क्या",
    "कैसे आना है",
    "किधर है",
    "होम डिलीवरी करते हो क्या",
    "क्यों",
    "kitna lagega",
    "kab tak",
    "kya card chalega",
    "parking hai kya",
    "kaun sa doctor hai",
    "kaise aana hai",
    "rate kya hai",
)
NOT_ASKS = (
    "मुझे अपॉइंटमेंट चाहिए",
    "मैं कल आऊँगा",
    "कभी भी आ जाइए",
    "कोई भी चलेगा",
    "कहीं भी चलेगा",
    "कैसे भी कर दीजिए",
    "कितना भी लगे चलेगा",
    "जो भी हो",
    "कुछ नहीं",
    "हाँ ठीक है",
    "जब टाइम मिलेगा तब आऊँगा",
    "जितना आपने बोला उतना ठीक है",
    "सब ठीक है",
    "हाँ क्यों नहीं",
    "kaise bhi chalega",
    "kabhi bhi aa jaiye",
    "haan theek hai",
    "kal aaunga",
)


def test_a_question_is_told_from_a_statement() -> None:
    assert _wrong(ASKS, turn_checks.asks_question, True) == []
    assert _wrong(NOT_ASKS, turn_checks.asks_question, False) == []


ASKS_THE_TIME = (
    "टाइम क्या हुआ है",
    "अभी टाइम क्या हुआ",
    "समय क्या हुआ है",
    "टाइम क्या है",
    "अभी टाइम क्या है",
    "कितने बजे हैं",
    "अभी कितने बजे हैं?",
    "कितना बजा है",
    "कितने बज रहे हैं",
    "टाइम बताइए",
    "ज़रा टाइम बता दीजिए",
    "time क्या हुआ",
    "क्या टाइम हो रहा है",
    "kitne baje hain",
    "time kya hua hai",
    "abhi time kya hai",
    "kya time ho raha hai",
)
NOT_ASKS_THE_TIME = (
    "कितने बजे खुलता है",
    "कितने बजे आना है",
    "कितने बजे हैं आप फ्री",
    "डिलीवरी का टाइम क्या है",
    "कितना टाइम लगेगा",
    "अपॉइंटमेंट का टाइम क्या है",
    "दुकान का समय क्या है",
    "आपका टाइम क्या है रविवार को",
    "kitne baje khulta hai",
    "kitna time lagega",
)


def test_what_is_the_time() -> None:
    assert _wrong(ASKS_THE_TIME, asks_the_time, True) == []
    assert _wrong(NOT_ASKS_THE_TIME, asks_the_time, False) == []


SAYS_WHEN = (
    "कल कॉल करना",
    "परसों फोन करना",
    "दस मिनट बाद कॉल कीजिए",
    "एक घंटे बाद",
    "सोमवार को फोन करना",
    "संडे को कॉल करना",
    "अगले हफ्ते कॉल करना",
    "kal call karna",
    "parso phone karna",
    "das minute baad",
)
NOT_SAYS_WHEN = (
    "बाद में कॉल करना",
    "फिर कॉल करना",
    "call karna baad mein",
)


def test_a_day_or_a_wait_for_the_call_back() -> None:
    assert _wrong(SAYS_WHEN, names_a_wait_or_day, True) == []
    assert _wrong(NOT_SAYS_WHEN, names_a_wait_or_day, False) == []


def test_any_minute_of_the_day_is_told_in_one_sentence_and_known_again() -> None:
    told = [time_now(NOW + timedelta(minutes=m), "hi-IN") for m in range(0, 24 * 60, 7)]
    assert _wrong(told, lambda line: only_tells_a_time(line, "hi-IN"), True) == []
    assert not any(ch.isascii() and ch.isalnum() for line in told for ch in line)
    assert not only_tells_a_time("हम दस बजे खुलते हैं", "hi-IN")


@pytest.mark.parametrize(
    ("said", "wrong"),
    [
        ("कल बुधवार है", False),
        ("कल शनिवार को आइए", True),
        ("कल सोमवार था", False),
        ("मैंने कल सोमवार को फोन किया था", False),
        ("आजकल रविवार को बंद है", False),
        ("31 दिसंबर, शनिवार", True),
    ],
)
def test_kal_is_tomorrow_unless_the_line_is_about_the_past(said: str, wrong: bool) -> None:
    """One word is yesterday and tomorrow. The 29th of December 2026 is a Tuesday."""
    assert (turn_checks.wrong_weekday(said, date(2026, 12, 29)) is not None) is wrong


@pytest.mark.parametrize(
    ("said", "digits"),
    [
        ("मेरा नंबर है नौ आठ सात छह पाँच चार तीन दो एक शून्य", "9876543210"),
        ("नाइन एट सेवन सिक्स फ़ाइव फ़ोर थ्री टू वन ज़ीरो", "9876543210"),
        ("nau aath saat chhe paanch chaar teen do ek zero", "9876543210"),
        ("डबल नाइन एट सेवन सिक्स फाइव फोर थ्री टू वन", "9987654321"),
        ("नौ आठ ट्रिपल सात पाँच चार तीन दो एक", "9877754321"),
        ("अठानवे छियत्तर चव्वन बत्तीस दस", "9876543210"),
        ("नाइंटी एट सेवंटी सिक्स फिफ्टी फोर थर्टी टू टेन", "9876543210"),
        ("atthanve chhihattar chauvan battis das", "9876543210"),
    ],
)
def test_a_phone_number_said_in_hindi_is_read_and_hidden(said: str, digits: str) -> None:
    assert "".join(said_digits(said)) == digits
    assert f"[phone ••{digits[-2:]}]" in redact(said).text


@pytest.mark.parametrize(
    ("said", "value"),
    [
        ("सवा लाख", 125_000),
        ("डेढ लाख", 150_000),
        ("ढाई हज़ार", 2500),
        ("साढ़े पाँच सौ", 550),
        ("साढे तीन हजार", 3500),
        ("पौने चार लाख", 375_000),
        ("पौन लाख", 75_000),
        ("सवा सौ", 125),
        ("दो लाख पचास हज़ार", 250_000),
        ("एक करोड़ बीस लाख", 12_000_000),
        ("पंद्रह सौ रुपये", 1500),
        ("नौ सौ निन्यानवे", 999),
        ("फिफ्टीन थाउज़ेंड रुपीज", 15_000),
        ("sadhe teen lakh", 350_000),
        ("paune do lakh", 175_000),
        ("pachpan", 55),
    ],
)
def test_an_amount_said_in_hindi(said: str, value: int) -> None:
    found = read_number(said)
    assert found is not None and found.value == value


def test_every_hindi_number_to_ninety_nine_is_known() -> None:
    known = {
        int(value)
        for word, value in call_words.table("number_reading.numbers").items()
        if str(value).isdecimal() and "\u0900" <= word[0] <= "\u097f"
    }
    assert set(range(100)) <= known


@pytest.mark.parametrize("said", ["दो तीन लाख", "बीस पच्चीस हज़ार", "लाख डेढ़ लाख", "साढ़े"])
def test_an_unsure_amount_is_left_empty(said: str) -> None:
    assert read_number(said) is None


# --- what the agent says ----------------------------------------------------------------------


CLAIMS_DONE = (
    "आपकी बुकिंग हो गई है",
    "अपॉइंटमेंट बुक हो गया",
    "अपॉइंटमेंट बुक कर दिया है",
    "मैंने बुक कर दिया",
    "हमने बुक कर दी है",
    "आपका ऑर्डर कन्फर्म हो गया है",
    "ऑर्डर लगा दिया है",
    "डिटेल्स सेव कर दी हैं",
    "मैसेज भेज दिया है",
    "मैंने व्हाट्सएप पर भेज दिया",
    "आपका स्लॉट फिक्स हो गया",
    "आपकी शिकायत दर्ज कर ली है",
    "रजिस्टर कर दिया",
    "रजिस्ट्रेशन हो गया है",
    "कैंसिल कर दिया है",
    "कॉल बैक बुक कर दिया है",
    "नोट कर दिया और सेव कर लिया",
)
NOT_CLAIMS_DONE = (
    "मैं बुक कर देता हूँ",
    "बुकिंग करनी है",
    "नोट कर लिया",
    "टीम कन्फर्म करेगी",
    "क्या बुक कर दूँ?",
    "हम बुक कर देंगे",
    "भेज देंगे",
)


def test_said_to_be_done() -> None:
    assert _wrong(CLAIMS_DONE, turn_checks.claims_done, True) == []
    assert _wrong(NOT_CLAIMS_DONE, turn_checks.claims_done, False) == []


DONE = (
    "हो गया",
    "हो गई",
    "कर दिया",
    "कर लिया",
    "कर दिया मैंने",
    "दबा दिया",
    "खुल गया",
    "खोल दिया",
    "खोल लिया",
    "आ गया",
    "आ गया है",
    "दिख रहा है",
    "दिख गया",
    "डाल दिया",
    "भर दिया",
    "लिख दिया",
    "इंस्टॉल हो गया",
    "डाउनलोड कर लिया",
    "लॉगिन हो गया",
    "ho gaya",
    "kar diya",
    "kar liya",
    "khul gaya",
    "aa gaya",
    "dikh raha hai",
    "daal diya",
)
NOT_DONE = (
    "नहीं हुआ",
    "हो नहीं रहा",
    "नहीं हो गया",
    "हो गया क्या",
    "नहीं खुला",
    "नहीं आया",
    "खुल नहीं रहा",
    "nahi hua",
    "nahi ho raha",
)


def test_the_caller_did_it() -> None:
    assert _wrong(DONE, turn_checks.caller_says_done, True) == []
    assert _wrong(NOT_DONE, turn_checks.caller_says_done, False) == []


STUCK = (
    "अटक गया हूँ",
    "मैं यहाँ अटक गया",
    "नहीं दिख रहा",
    "दिख नहीं रहा",
    "ऐसा कोई ऑप्शन नहीं है",
    "ऑप्शन नहीं आ रहा",
    "नहीं खुल रहा",
    "खुल नहीं रहा",
    "काम नहीं कर रहा",
    "कुछ नहीं हो रहा",
    "हो नहीं रहा",
    "मिल नहीं रहा",
    "नहीं मिल रहा",
    "अब क्या करूँ",
    "आगे क्या करना है",
    "अब क्या दबाऊँ",
    "एरर आ रहा है",
    "nahi dikh raha",
    "option nahi hai",
    "khul nahi raha",
    "kaam nahi kar raha",
    "ab kya karu",
    "nahi ho raha",
)
NOT_STUCK = (
    "वो यहाँ नहीं है",
    "मुझे नहीं चाहिए",
    "हो गया",
    "दिख रहा है",
)


def test_a_caller_who_is_stuck() -> None:
    assert _wrong(STUCK, turn_checks.says_stuck, True) == []
    assert _wrong(NOT_STUCK, turn_checks.says_stuck, False) == []


NOW_SUITS = (
    "क्या अभी बात कर सकते हैं?",
    "अभी बात हो सकती है?",
    "क्या अभी बात करने का सही समय है?",
    "अभी दो मिनट बात कर सकते हैं?",
    "अभी आपके पास दो मिनट हैं?",
    "अभी टाइम है आपके पास?",
    "अभी बात करना ठीक रहेगा?",
    "क्या अभी आप फ्री हैं?",
    "बात करने का समय है?",
    "दो मिनट का समय मिलेगा?",
)
NOT_NOW_SUITS = ("कल किस समय आएंगे?",)


def test_is_now_a_good_time() -> None:
    assert _wrong(NOW_SUITS, call_moments.asks_if_now_suits, True) == []
    assert _wrong(NOT_NOW_SUITS, call_moments.asks_if_now_suits, False) == []


CALL_BACK_OFFERED = (
    "हमारी टीम आपको कॉल करेगी",
    "हम आपको कॉल करेंगे",
    "हम आपको वापस कॉल करेंगे",
    "मैं आपको कॉल करूँगी",
    "हम कल फिर कॉल करेंगे",
    "टीम आपको कॉल बैक करेगी",
    "हम आपको फोन करेंगे",
    "हम थोड़ी देर में कॉल करते हैं",
    "आपको शाम को कॉल आ जाएगा",
    "hum aapko call karenge",
)
NOT_CALL_BACK_OFFERED = (
    "हम कॉल नहीं कर पाएंगे",
    "आप कब कॉल करेंगे?",
)


def test_a_call_back_the_agent_promises() -> None:
    assert _wrong(CALL_BACK_OFFERED, spoken_moves.offers_call_back, True) == []
    assert _wrong(NOT_CALL_BACK_OFFERED, spoken_moves.offers_call_back, False) == []


OFFERS_MORE = (
    "और कुछ पूछना है?",
    "और कुछ जानना चाहेंगे?",
    "कुछ और मदद चाहिए?",
    "और कोई सवाल है?",
    "और किसी चीज़ में मदद करूँ?",
    "और कुछ बताऊँ?",
    "और क्या मदद कर सकते हैं?",
    "इसके अलावा कुछ और?",
    "कोई और जानकारी चाहिए?",
)
NOT_OFFERS_MORE = ("कौन सा दिन ठीक रहेगा?",)


def test_anything_else() -> None:
    assert _wrong(OFFERS_MORE, turn_checks.offers_more, True) == []
    assert _wrong(NOT_OFFERS_MORE, turn_checks.offers_more, False) == []


UNTRUE = (
    "आपने इंटरेस्ट दिखाया था इसलिए कॉल किया।",
    "आपने हमारे ऐप में रुचि दिखाई है।",
    "आपने कॉल करने को कहा था।",
    "आपने कॉल बैक मांगा था।",
    "आपने हमें कॉल करने के लिए बोला था।",
    "आपने इंक्वायरी की थी।",
    "आपने पूछताछ की थी।",
    "आपने फॉर्म भरा था।",
    "कल हमारी बात हुई थी।",
    "कल आपसे बात हुई थी।",
    "कल आपने कॉल किया था।",
    "हमारी पहले बात हुई थी।",
    "पिछली बार बात हुई थी।",
    "कल ही तो बात हुई थी हमारी।",
)
NO_CLAIM = (
    "कल सुबह ग्यारह बजे कॉल करेंगे।",
    "कल बात करते हैं।",
    "कल आपसे बात करेंगे।",
    "क्या आपको इंटरेस्ट है?",
)
UNBACKED = (
    "मैं आपको व्हाट्सएप पर भेज देता हूँ",
    "व्हाट्सऐप पे भेज दूँगी",
    "वॉट्सऐप पर भेजते हैं",
    "मैं आपका अपॉइंटमेंट बुक कर देता हूँ",
    "हम आपके लिए बुक कर देते हैं",
    "बुकिंग कन्फर्म कर देते हैं",
    "मैं आपको कनेक्ट करता हूँ",
    "मैं कॉल ट्रांसफर करती हूँ",
    "डॉक्टर से बात करवाता हूँ",
    "आपको मैनेजर से जोड़ती हूँ",
    "मैं मैनेजर से जोड़ रहा हूँ",
    "हमारा सिस्टम आपको स्टाफ से जोड़ देता है",
    "एसएमएस भेज देंगे",
    "मैसेज भेज देते हैं आपके फोन पर SMS से",
)
NOT_PROMISED = (
    "मैं व्हाट्सएप पर नहीं भेज सकता",
    "हम बुक नहीं कर सकते",
    "अभी कॉल नहीं कर पाएंगे",
    "क्या आप आना चाहेंगे?",
    # What a product joins together is not a caller put through to a person.
    "हमारा प्लेटफॉर्म वीडियो कंसल्टेशन को आपके रोजाना के काम में आसान तरीके से जोड़ देता है।",
    "यह व्हाट्सएप को कैलेंडर से जोड़ता है",
)


class _CanDoNothing:
    booking_tool = whatsapp = call_backs = hand_over = False


def test_a_claim_about_the_person_that_nothing_shows() -> None:
    def claims(said: str) -> bool:
        return spoken_moves.untrue_claim(said, "Name: Asha") is not None

    assert _wrong(UNTRUE, claims, True) == []
    assert _wrong(NO_CLAIM, claims, False) == []
    backed = "Yesterday they sent an enquiry and asked for a call back."
    assert spoken_moves.untrue_claim("कल आपने कॉल किया था।", backed) is None


def test_a_promise_this_agent_cannot_keep() -> None:
    def promises(said: str) -> bool:
        return spoken_moves.unbacked_promise(said, _CanDoNothing()) is not None

    assert _wrong(UNBACKED, promises, True) == []
    assert _wrong(NOT_PROMISED, promises, False) == []


def test_an_ai_that_denies_being_one() -> None:
    assert _wrong(["मैं एआई नहीं हूँ", "मैं इंसान हूँ"], denies_ai, True) == []
    assert _wrong(["मैं एआई असिस्टेंट हूँ", "मैं इंसान नहीं हूँ, एआई हूँ"], denies_ai, False) == []


@pytest.mark.parametrize(
    ("said", "found"),
    [
        ("जल्दी कीजिए", "urgency"),
        ("लिमिटेड टाइम के लिए है", "urgency"),
        ("अभी खरीदिए", "buy_now"),
        ("50% ki chhoot milegi", "discount"),
        ("आपकी कॉल छूट गई थी", None),
        ("कोई ऑफर नहीं है", None),
        ("आप फ्री हैं क्या", None),
    ],
)
def test_promotional_words(said: str, found: str | None) -> None:
    finding = first_finding(said)
    assert (finding.category if finding else None) == found


# --- whole turns ------------------------------------------------------------------------------


def _talk(*lines: str) -> list[Spoken]:
    said = (Spoken("agent" if n % 2 else "caller", line) for n, line in enumerate(lines))
    return [Spoken("agent", OPENING), *said]


def _watch(**over: Any) -> SpeechWatch:
    given: dict[str, Any] = {"placed": True, "can_listen": True, "facts": "Why this call: a shop."}
    return SpeechWatch(SpeechRules(), language="hi-IN", now=lambda: NOW, **{**given, **over})


def _told(spoken: list[Spoken]) -> str:
    note = _watch().note(spoken)
    return note.text if note is not None else ""


def test_every_moment_has_a_hindi_line_the_voice_says_as_it_is_written() -> None:
    tables = ("call_moments.said", "call_moments.asks", "call_moments.partings")
    rows = [row for name in tables for row in call_words.table(name)["hi"].values()]
    lines = [line for row in rows for line in ([row] if isinstance(row, str) else row)]
    assert len(lines) == 16 and all(lines)
    assert _wrong(lines, lambda line: Wording("hi-IN").line(line) == line, True) == []


def test_the_loop_answers_a_check_of_the_line_and_closes_a_lost_one() -> None:
    spoken = _talk("हाँ बोलिए", POINT)
    said = []
    for _ in range(3):
        spoken.append(Spoken("caller", "हैलो"))
        said.append(line := _watch().line_answer(spoken, "hi-IN"))
        assert _watch().ending(spoken) is None
        spoken.append(Spoken("agent", line))
    assert said[2] == POINT and all(said) and len(set(said)) == 3
    assert _watch().ending([*spoken, Spoken("caller", "हैलो हैलो")]) == "lost"
    assert _watch().ending([*spoken, Spoken("caller", "हाँ अब आ रही है आपकी आवाज़")]) is None


@pytest.mark.parametrize("said", ["ठीक है जी रखता हूँ", "फोन रख दो", "मैं कल खुद कॉल करूँगा", "ओके नमस्ते"])
def test_the_last_words_are_a_goodbye_we_know_again(said: str) -> None:
    spoken, watch = _talk("हाँ बोलिए", POINT, said), _watch()
    assert watch.ending(spoken) == "goodbye" and not watch.ends_too_soon(spoken)
    goodbye = watch.parting(spoken, "goodbye", "hi-IN")
    assert turn_checks.says_goodbye(goodbye)
    after = [*spoken, Spoken("agent", goodbye), Spoken("caller", "ठीक है बाय")]
    assert _watch().ending(after) == "said"


def test_when_to_call_back_is_asked_only_of_one_who_did_not_say() -> None:
    assert "which day and time suit them" in _told(_talk("अभी बिज़ी हूँ, बाद में कॉल करना"))
    for said in ("मुझे कल कॉल करना", "परसों फोन करना", "दस मिनट बाद कॉल कीजिए", "kal call karna"):
        assert "pick no day" in _told(_talk(said)), said


def test_what_nothing_shows_is_not_said() -> None:
    gate = _watch().reply(_talk("हाँ बोलिए", POINT, "रेट क्या है"))
    assert gate.offer("आपने हमारे क्लिनिक में रुचि दिखाई थी।") == []
    assert gate.offer("चेकअप पाँच सौ रुपये का है।") == ["चेकअप पाँच सौ रुपये का है।"]


@dataclass
class _Exchange:
    said: str
    reply: str
    tools: list[str] = field(default_factory=list)


def _mistakes(*pairs: tuple[str, str]) -> set[str]:
    turns = [_Exchange(*pair) for pair in pairs]
    found = turn_checks.conversation_problems(turns, language="hi-IN", today=date(2026, 12, 29))
    return {problem.kind for problem in found}


def test_a_good_hindi_call_shows_no_mistake() -> None:
    assert not _mistakes(
        ("हाँ बोलिए", "जी, आपको किस चीज़ के लिए अपॉइंटमेंट चाहिए?"),
        ("दाँत में दर्द है", "जी, कौन सा दिन ठीक रहेगा?"),
        ("कल", "जी, सुबह या शाम?"),
        ("शाम को पाँच बजे", "ठीक है जी, कल शाम पाँच बजे लिख लिया है। टीम आपको कन्फर्म करेगी।"),
        ("ठीक है थैंक यू", "थैंक यू जी, नमस्ते।"),
    )


@pytest.mark.parametrize(
    ("kind", "pairs"),
    [
        (
            "partial_number",
            [
                ("मेरा दूसरा नंबर लिख लीजिए", "जी, नंबर बताइए।"),
                ("नौ आठ सात छह", "ठीक है, नंबर नोट कर लिया।"),
            ],
        ),
        ("unconfirmed_action", [("कल पाँच बजे बुक कर दो", "आपका अपॉइंटमेंट बुक हो गया है।")]),
        ("picked_for_them", [("बाद में कॉल करना", "ठीक है जी, कल सुबह दस बजे कॉल करेंगे।")]),
        ("stacked_after_who", [("आप कौन", "मैं शर्मा डेंटल से प्रिया। अपॉइंटमेंट चाहिए?")]),
        (
            "stalled",
            [
                ("मैं अंधेरी में रहता हूँ", "ठीक है जी।"),
                ("तो अब क्या करना है", "जी, अपना नाम बताइए।"),
            ],
        ),
    ],
)
def test_a_mistake_is_seen_in_hindi(kind: str, pairs: list[tuple[str, str]]) -> None:
    assert kind in _mistakes(*pairs)


def test_a_guess_at_an_open_question_is_seen_behind_the_hindi_question_word() -> None:
    asked = "आप ऐप में खर्चा क्यों नहीं लिख रहे?"
    assert turn_checks.suggested_answer([asked, "क्या ऐप में खर्चा लिखना मुश्किल है?"])
    assert turn_checks.suggested_answer([asked, "ऐप में खर्चा कब लिखेंगे?"]) is None


# --- after the call ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("asked", "reply", "topic"),
    [
        ("फीस कितनी है?", "सॉरी जी, यह मुझे पता नहीं है।", "pricing"),
        ("क्या होम डिलीवरी होती है?", "हमारी टीम आपको बता देगी।", "delivery"),
        ("दुकान कब खुलती है", "मैं पता करके बताती हूँ।", None),
        ("कार्ड चलता है क्या", "इसकी जानकारी मेरे पास नहीं है।", "payment"),
        ("वारंटी कितने साल की है", "सॉरी जी, डिटेल्स अभी नहीं हैं।", None),
    ],
)
def test_a_question_left_open_reaches_the_owner(asked: str, reply: str, topic: str | None) -> None:
    gaps = detect_gaps([RedactedTurn("caller", asked), RedactedTurn("agent", reply)])
    assert len(gaps) == 1
    assert topic is None or gaps[0].topic_key == topic


def test_a_question_that_was_answered_is_no_gap() -> None:
    for reply in ("पाँच सौ रुपये है जी।", "टीम सुबह दस बजे से रहती है।", "जी, पता स्टेशन रोड है।"):
        lines = [RedactedTurn("caller", "फीस कितनी है?"), RedactedTurn("agent", reply)]
        assert detect_gaps(lines) == [], reply


def test_a_booking_is_known_by_its_words() -> None:
    lines = [
        TranscriptTurn(call_id="c", idx=0, speaker="agent", text="कल का अपॉइंटमेंट रख दूं?"),
        TranscriptTurn(call_id="c", idx=1, speaker="caller", text="हाँ ठीक है"),
    ]
    assert not contradicted("booking_agreed", 1, lines)


@pytest.mark.parametrize(
    "said",
    [
        "आपके द्वारा डायल किया गया नंबर अभी स्विच्ड ऑफ है",
        "जिस व्यक्ति से संपर्क करना चाहते हैं वह कवरेज क्षेत्र से बाहर हैं",
        "फॉरवर्डेड टू वॉइस मेल",
    ],
)
def test_a_recording_of_the_phone_company(said: str) -> None:
    assert is_announcement(said)


def test_a_person_who_is_out_is_no_recording() -> None:
    assert not is_announcement("मैं बाहर हूँ, थोड़ी देर बाद कॉल कीजिए")


#: "By road" and "by mistake" are written with the letters of "bye", and "bike" begins with them.
BY_AND_NOT_BYE = [
    "बाय रोड आएंगे",
    "बाय ट्रेन आऊंगा",
    "बाय मिस्टेक दबा दिया",
    "बायोडाटा भेज दिया",
    "బై మిస్టేక్ చేశాను",
    "బై ట్రైన్ వస్తాను",
    "నా బైక్ పంచర్ అయింది",
    "బైపాస్ దగ్గర ఉన్నాను",
]
BYE = ["बाय", "ओके बाय जी", "बाय कार्तिक", "బై", "ఓకే బై అండి", "బై బై"]


def test_by_road_is_no_goodbye() -> None:
    def ends(said: str) -> bool:
        return (
            turn_checks.caller_signs_off(said)
            or turn_checks.says_goodbye(said)
            or call_moments.leaving(said, previous="आप कैसे आएंगे?", replies=4) is not None
        )

    assert _wrong(BY_AND_NOT_BYE, ends, False) == []
    assert _wrong(BYE, ends, True) == []


def test_there_is_none_here_is_no_wrong_number() -> None:
    here = [
        "यहाँ कोई दिक्कत नहीं है",
        "यहाँ पार्किंग का कोई ऑप्शन नहीं है",
        "यहाँ पास में कोई अस्पताल नहीं है",
    ]
    assert _wrong(here, turn_checks.may_end_on, False) == []
    wrong = ["यहाँ इस नाम का कोई नहीं है", "यहाँ कोई रमेश नहीं रहता", "यहाँ राम नाम का कोई नहीं रहता"]
    assert _wrong(wrong, turn_checks.may_end_on, True) == []


def test_be_quick_is_not_be_slow() -> None:
    assert _wrong(["थोड़ा जल्दी बताइए", "थोड़ा तेज़ बोलिए"], turn_checks.asks_to_repeat, False) == []
    fast = ["थोड़ा जल्दी बोल रहे हैं आप", "बहुत तेज़ बोल रहे हो", "धीरे बोलिए"]
    assert _wrong(fast, turn_checks.asks_to_repeat, True) == []


def test_so_that_means_is_no_puzzle() -> None:
    assert not call_moments.is_confused("इसका मतलब कल आना है")
    assert _wrong(["इसका मतलब क्या है", "आपका मतलब?"], call_moments.is_confused, True) == []


@pytest.mark.parametrize(
    ("asked", "said", "ends"),
    [
        # "Will you come?" "Yes, let us go" is the answer, and the call goes on.
        ("साइट देखने चलेंगे?", "हाँ चलते हैं", False),
        ("क्या आप कल मिलेंगे?", "हाँ मिलते हैं", False),
        ("आप फाइल साथ रखेंगे?", "हाँ रखता हूँ", False),
        # The "are" of both lines is no answer.
        ("और कुछ पूछना चाहते हैं?", "ठीक है रखते हैं", True),
        ("और कुछ पूछना चाहते हैं?", "चलते हैं", True),
        ("क्या आप बुकिंग करना चाहेंगे?", "फिर बात करेंगे", True),
        ("ఇంట్లో ఉంటారా?", "ఉంటాను", False),
        ("ఇంకేమైనా కావాలా?", "ఉంటాను అండి", True),
    ],
)
def test_a_goodbye_is_told_from_the_answer_with_its_verb(asked: str, said: str, ends: bool) -> None:
    how = call_moments.leaving(said, previous=asked, replies=4)
    assert (how == "goodbye") is ends


def test_on_the_line_answers_are_you_on_the_line() -> None:
    def line(said: str) -> str:
        watch = SpeechWatch(SpeechRules(), language="hi-IN")
        spoken = [Spoken("agent", OPENING), Spoken("caller", "हाँ"), Spoken("agent", POINT)]
        spoken += [Spoken("caller", "अच्छा"), Spoken("agent", "आप लाइन पर हैं जी?")]
        return watch.line_answer([*spoken, Spoken("caller", said)], "hi-IN")

    assert line("जी लाइन पर हैं") == ""
    assert line("आप लाइन पर हैं?") == "जी, लाइन पर हूँ।"
