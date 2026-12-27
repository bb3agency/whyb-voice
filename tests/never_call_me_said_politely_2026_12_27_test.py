""" "Never call me again" is heard however politely it is said.

Telugu says the polite form with an ending ("-andi") where the lists held the blunt one, and Hindi
with another verb. A caller who asked politely stayed on the list and was rung again, unless the
model itself asked for the do-not-call tool."""

from __future__ import annotations

import pytest
from apps.api.compliance.optout import detect_opt_out
from whyb_shared.call_moments import no_more_calls
from whyb_shared.events import TranscriptTurn

HELLO = "నమస్తే అండి, శ్రీ డెంటల్ నుంచి మాట్లాడుతున్నాను."


def _files(said: str) -> bool:
    turns = [
        TranscriptTurn(call_id="c", idx=0, speaker="agent", text=HELLO),
        TranscriptTurn(call_id="c", idx=1, speaker="caller", text=said),
    ]
    return detect_opt_out(turns) is not None


@pytest.mark.parametrize(
    "said",
    [
        "కాల్ చేయొద్దండి",
        "నాకు మళ్ళీ కాల్ చెయ్యొద్దండి",
        "ఇంకోసారి ఫోన్ చేయొద్దండి",
        "ఫోన్ చేయవద్దండి",
        "call చేయొద్దండి",
        "కాల్ చేయద్దండి",
        "కాల్స్ చేయకండి",
        "ఫోన్లు చేయకండి",
        "నా నంబర్ తీసెయ్యండి",
        "నా నంబర్ డిలీట్ చేయండి",
        "call cheyyoddandi",
        "कॉल ना करें",
        "कॉल करना बंद कीजिए",
        "कॉल मत किया करो",
        "आगे से कॉल नहीं करना",
        "मेरा नंबर डिलीट कर दीजिए",
        "never call this number",
        "I don't want any calls",
        "no more calls please",
        "take me off your list",
    ],
)
def test_never_call_me_is_heard_in_the_call_and_after_it(said: str) -> None:
    assert _files(said), "the number goes on the do-not-call list"
    assert no_more_calls(said), "and the agent may say goodbye and hang up"


@pytest.mark.parametrize(
    "said",
    [
        "ఇప్పుడు కాల్ చేయొద్దండి, సాయంత్రం చేయండి",
        "అభ్యంతరం లేదండి, కాల్ చేయండి",
        "నా నంబర్ డిలీట్ అయిపోయింది మీ దగ్గర",
        "అండి కాల్ చేయండి రేపు",
        "अभी कॉल ना करें, शाम को कीजिए",
        "मैंने वो नंबर डिलीट कर दिया था",
        "उसको लिस्ट से हटा दीजिए",
        "I don't want any calls now",
        "don't call at this time, call tomorrow",
        "don't call me now sir, call at 5",
        "don't call me at night",
        "ఈ టైంలో కాల్ చేయొద్దండి, రేపు కాల్ చేయండి",
        "ఈరోజు కాల్ చేయొద్దండి రేపు చేయండి",
        "ఇవాళ నాకు కాల్ చేయకండి, రేపు చేయండి",
        "ee roju call cheyyoddandi, repu cheyandi",
        "ఇప్పుడు కాల్ చేయకండి, 5 గంటలకు చేయండి",
        "इस समय कॉल मत कीजिए, कल कॉल कीजिए",
        "आज फोन मत करना जी, कल पांच बजे करना",
        "aaj call mat karna, kal karna",
        "డోంట్ కాల్ మీ నౌ సార్, రేపు కాల్ చేయండి",
        "డోంట్ కాల్ మీ టుడే, కాల్ టుమారో",
        "डोंट कॉल मी नाउ, कॉल मी टुमारो",
        "ఇప్పుడు కాల్ వద్దండి, రేపు చేయండి",
        "ఈరోజు కాల్స్ వద్దు రేపు చేయండి",
        "अभी कॉल नहीं चाहिए, कल कीजिए",
        "आज कॉल नहीं करना, कल करना",
        "I don't want calls at night",
    ],
)
def test_another_time_and_another_thing_are_not_never(said: str) -> None:
    assert not _files(said)


@pytest.mark.parametrize(
    "said",
    [
        "ఈరోజు నుంచి కాల్ చేయొద్దండి",
        "ఈరోజు కూడా కాల్ చేశారు, కాల్ చేయొద్దండి",
        "ఇవాళ మళ్ళీ చేశారు, ఇంక కాల్ చేయకండి",
        "आज से फोन मत करना",
        "आज फिर फोन किया, फोन मत करना",
        "aaj se call mat karna",
        "don't call me at this number",
        "don't call me at all",
        "నాకు కాల్స్ వద్దండి",
        "నాకు ఫోన్లు వద్దండి",
        "मुझे कॉल्स नहीं चाहिए",
        "no calls please",
    ],
)
def test_a_refusal_however_it_is_put_is_never(said: str) -> None:
    assert _files(said)
