""" "Do not call me" is never heard as "call me" (D-1262).

In Telugu and Hindi the words for "do call" stand inside the words for "do not call", so a caller
who refused another call was taken to ask for one: the reading after the call kept a call back for
them, and in the call the agent was told to ask which day suits them. Both ways round, in each
language, against the one test the call loop, the booking tool and the after-call reading share."""

from __future__ import annotations

import pytest
from apps.api.compliance.optout import detect_opt_out
from apps.workers.after_call_callbacks import as_the_caller_said
from whyb_shared.call_moments import in_letters
from whyb_shared.ends_call import asks_another_call
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken
from whyb_shared.turn_checks import asks_our_call, says_they_will_call, wants_no_call_of_ours

DO_NOT = [
    "please do not call me again",
    "don't ever call me",
    "I told you not to call me",
    "I don't want you to call me",
    "stop calling me",
    "there is no need for you to call me",
    "why do you call me again and again",
    "కాల్ చేయకండి",
    "కాల్ చేయద్దండి",
    "మళ్ళీ కాల్ చేయొద్దండి",
    "నాకు మళ్ళీ call చేయొద్దు",
    "మళ్ళీ మళ్ళీ కాల్ చేయకూడదు",
    "కాల్ చేయడం ఆపండి",
    "మీరు కాల్ చేయాల్సిన అవసరం లేదు",
    "ఎందుకు మళ్ళీ మళ్ళీ కాల్ చేస్తారు",
    "malli call cheyyoddu",
    "मुझे कॉल मत करना",
    "फिर से फोन मत कीजिए",
    "मुझे मत कॉल करो",
    "कॉल करना बंद कीजिए",
    "वापस कॉल मत करना",
    "మళ్ళీ కాల్ చేయకండి, కాల్ కట్ చేయండి",
    "never call me again, cut the call",
]
DO = [
    "call me later",
    "I can't talk now, call me later",
    "I am not free now call me tomorrow",
    "don't call me now, call me in the evening",
    "do not call in the morning, call me at five",
    "why don't you call me tomorrow",
    "don't call me now, call at 5",
    "don't call me now call at five",
    "please don't call now, call in the evening",
    "తర్వాత కాల్ చేయండి",
    "ఇప్పుడు కుదరదు, రేపు కాల్ చేయండి",
    "ఇప్పుడు కాల్ చేయకండి, సాయంత్రం కాల్ చేయండి",
    "ఇప్పుడు కాల్ చేయకండి, 5 గంటలకు కాల్ చేయండి",
    "ఇప్పుడు call చేయకండి, సాయంత్రం చేయండి",
    "ఇప్పుడు కాల్ చేయొద్దు ఐదింటికి చెయ్యండి",
    "ippudu call cheyakandi, repu cheyandi",
    "మళ్ళీ call చేయండి",
    "కాల్ చేయడం మర్చిపోకండి రేపు",
    "repu call cheyandi",
    "बाद में कॉल कीजिए",
    "शाम को फोन कर लीजिएगा",
    "अभी कॉल मत करो, शाम को कॉल करना",
    "अभी समय नहीं है, कल फोन कीजिए",
    "अभी कॉल मत करो, पाँच बजे करना",
    "abhi call mat karo, shaam ko karna",
]
ASKED = ExtractionOutput(callback_requested=True)


def turns(*lines: tuple[str, str]) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=i, speaker=who, text=said)  # type: ignore[arg-type]
        for i, (who, said) in enumerate(lines)
    ]


def told(said: str) -> str:
    watch = SpeechWatch(SpeechRules(), language="te-IN", placed=True)
    talk = [Spoken("agent", "Hello, this is the shop."), Spoken("caller", "yes")]
    talk += [Spoken("agent", "We are on Station Road."), Spoken("caller", said)]
    note = watch.note(talk)
    return note.text if note is not None else ""


@pytest.mark.parametrize("said", DO_NOT)
def test_do_not_call_asks_for_no_call(said: str) -> None:
    text = in_letters(said)
    assert not asks_our_call(text) and not asks_another_call(said)
    assert wants_no_call_of_ours(text)
    assert not as_the_caller_said(ASKED, turns(("caller", said))).callback_requested
    assert "call back" not in told(said)


@pytest.mark.parametrize("said", DO)
def test_a_real_call_me_later_still_books(said: str) -> None:
    text = in_letters(said)
    assert asks_our_call(text) and asks_another_call(said)
    assert not wants_no_call_of_ours(text)
    assert as_the_caller_said(ASKED, turns(("caller", said))) is ASKED


def test_i_will_call_you_do_not_call_me_is_theirs_to_do() -> None:
    for said in ("నేనే కాల్ చేస్తాను, మీరు కాల్ చేయకండి", "मैं खुद कॉल करूँगा, आप कॉल मत कीजिए"):
        assert says_they_will_call(said), "the booking tool refuses to book it during the call"
        assert as_the_caller_said(ASKED, turns(("caller", said))).next_step_by == "caller"


def test_a_call_back_taken_after_a_do_not_call_stands() -> None:
    offer = ("agent", "Shall we call you back tomorrow?")
    kept = turns(("caller", "why do you call me again and again"), offer, ("caller", "okay"))
    assert as_the_caller_said(ASKED, kept) is ASKED
    putting_off = ExtractionOutput(callback_requested=True, refusal_reason="busy_now")
    assert as_the_caller_said(putting_off, turns(("caller", "ఇప్పుడు కాల్ చేయకండి"))) is putting_off


@pytest.mark.parametrize("said", ["మళ్ళీ కాల్ చేయకండి", "दोबारा कॉल मत करो", "never call me again"])
def test_the_do_not_call_list_reads_the_same_words_the_same_way(said: str) -> None:
    assert detect_opt_out(turns(("caller", said))) is not None
    assert not asks_our_call(in_letters(said))
