"""The caller leads: whole calls in two invented businesses, one of which we ring, with a model that
pushes as the one of 20 Dec 2026 did.

What is shown is what the loop does whatever the model writes. How often the real model now writes
something better is measured, not shown (`scripts/eval_off_script.py`)."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import pytest
from voice_worker.word_lists import use_lists_of
from whyb_shared import call_words
from whyb_shared.call_moments import MOMENTS
from whyb_shared.line_quality import CallerLine, LineNow
from whyb_shared.speech_stops import LISTEN_MARK, SAY_AGAIN_MARK
from whyb_shared.voice_session import VoiceSession

from voice_worker_tests.conftest import Stand, report_of, said_by, session_for
from voice_worker_tests.doubles import CallWorld, Reply
from voice_worker_tests.fake_carrier import FakePhone

ENGLISH: dict[str, Any] = {
    "speech": {"repeats": True, "steps": True, "wording": True, "guesses": True},
    "speaking": {"language": "en-IN"},
    "hearing": {"language": "en-IN"},
    "manners": {
        "filler_after_ms": 900,
        "filler_lines": ["One moment."],
        "nudge_after_s": 10,
        "nudge_count": 1,
        "nudge_phrase": "Are you there?",
    },
}
#: A cycle repair shop that people ring, and a tutor's office that rings parents.
SHOP = {
    "direction": "inbound",
    "first_words": "Hello, this is Asha from Pedal Works. How can I help you?",
}
TUTOR = {
    "direction": "outbound",
    "first_words": "Hello, this is Ravi from Bright Tutors. Can we talk now?",
}
BRAKE = "Do you want the brakes or the gears checked?"
BRAKE_AGAIN = "Is it the brakes or the gears you want checked?"
HEAR = "Yes, I can hear you."
#: The founder's lines for a check of the line in Telugu (20 Dec 2026).
FOUNDERS = ("హా ఉన్నానండి.", "చెప్పండి.")
WHY = "We are calling about the maths class your daughter joined."


async def _whole(
    stand: Stand, business: dict[str, Any], *turns: tuple[str, Reply | str], **over: Any
) -> tuple[FakePhone, CallWorld]:
    """A call in which the caller says each line once the agent is quiet."""
    key, call = stand.call(
        *(written for _, written in turns),
        words=tuple(said for said, _ in turns),
        **{**ENGLISH, **business, **over},
    )
    phone = await stand.phone(key)
    for _ in turns:
        await phone.until_agent_stops()
        phone.say(0.6)
    return phone, call


async def _heard(phone: FakePhone, call: CallWorld) -> list[str]:
    await phone.hang_up()
    return said_by(await report_of(call), "agent")


def _told(asked: dict[str, Any]) -> str:
    return str(asked["contents"][-1]["parts"][0]["text"])


async def test_a_question_passed_over_twice_is_let_be(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("it is an old one from my uncle", f"Old ones last. {BRAKE_AGAIN}"),
        ("he bought it in the city", f"That is a good one. {BRAKE}"),
        ("who are you people", f"We are a cycle repair shop. {BRAKE_AGAIN}"),
    )
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert heard[1:] == [
        BRAKE,
        f"Old ones last. {BRAKE_AGAIN}",
        "That is a good one.",
        "We are a cycle repair shop.",
    ]
    assert len(call.asked) == 4, "and nobody waited for a second request"


async def test_a_check_of_the_line_is_answered_and_nothing_is_asked(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("hello hello", f"{HEAR} {BRAKE}"),
        ("hello are you there", f"{HEAR} {BRAKE_AGAIN}"),
    )
    await phone.until_agent_stops()
    told = [_told(asked) for asked in call.asked]
    assert "you can hear them" in told[1] and "ask once if they can hear you" in told[2]
    assert (await _heard(phone, call))[1:] == [BRAKE, HEAR, HEAR]


async def test_the_founders_line_answers_it_with_no_model_asked(stand: Stand) -> None:
    none = {key: list[str]() for key in MOMENTS}
    said = {"en": {**none, "hello": [HEAR]}, "te": none, "hi": none}
    edited = {"call_moments.said": said}
    key, call = stand.call(
        BRAKE,
        "The brakes, then.",
        words=("my cycle makes a noise", "hello hello", "the brakes please"),
        edited_words=edited,
        **{**ENGLISH, **SHOP},
    )
    try:
        phone = await stand.phone(key)
        for _ in range(3):
            await phone.until_agent_stops()
            phone.say(0.6)
        await phone.until_agent_stops()
        heard = await _heard(phone, call)
    finally:
        call_words.install({})
        use_lists_of(VoiceSession(**session_for("x", "http://x", edited_words={})))
    assert heard[1:] == [BRAKE, HEAR, "The brakes, then."]
    assert len(call.asked) == 2
    history = str(call.asked[1]["contents"])
    assert HEAR in history and "hello hello" in history, "the model reads both"


@pytest.mark.parametrize("voice", ["sarvam", "cartesia"])
async def test_in_telugu_it_is_the_founders_lines_and_then_the_point_again(
    stand: Stand, voice: str
) -> None:
    _, go_on = FOUNDERS
    point = "మీకు బ్రేక్ చూడాలా లేక గేర్ చూడాలా?"
    key, call = stand.call(
        point,
        "తొమ్మిదికి తెరుస్తాం.",
        words=("సైకిల్ శబ్దం చేస్తోంది", "హలో హలో", "హలో", "ఉన్నారా", "హలో ధర ఎంత"),
        first_words="Pedal Works, నేను ఆశ. ఏం కావాలి?",
        speech=ENGLISH["speech"],
        voice=voice,
    )
    phone = await stand.phone(key)
    for _ in range(5):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert heard[2:5] == [go_on, "నా మాట వినిపిస్తోందా అండి?", point]
    assert len(heard) == 6 and len(call.asked) == 2, "with anything else the model answers"
    said = " ".join(str(line) for line in call.spoken)
    assert go_on in said, "the voice is sent the founder's words as they are"


async def test_a_hello_that_cut_the_opening_is_the_models_to_answer(stand: Stand) -> None:
    key, call = stand.call(
        "వినిపిస్తోంది అండి.",
        words=("హలో హలో",),
        first_words="Pedal Works, నేను ఆశ, ఏఐ అసిస్టెంట్. ఈ కాల్ రికార్డ్ అవుతుంది. మీకు ఏం కావాలి?",
        speech=ENGLISH["speech"],
    )
    phone = await stand.phone(key)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.5)
    phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    heard = await _heard(phone, call)
    assert len(call.asked) == 1 and not set(FOUNDERS) & set(heard)


async def test_asked_for_a_minute_the_agent_waits_it_out(stand: Stand) -> None:
    manners = {**ENGLISH["manners"], "nudge_after_s": 2, "end_after_silence_s": 4}
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("one minute please wait", f"Sure. {BRAKE_AGAIN}"),
        manners=manners,
    )
    await phone.until_agent_stops()
    quiet_from = phone.last_sound_at
    await asyncio.wait_for(phone.closed.wait(), 15)
    assert phone.last_sound_at - quiet_from > 1.5, "asked once if they are there"
    heard = said_by(await report_of(call), "agent")
    assert heard[1:4] == [BRAKE, "Sure.", "Are you there?"]
    assert asyncio.get_running_loop().time() and len(call.asked) == 2


async def test_after_an_explanation_to_a_lost_caller_it_asks_if_it_is_clear(stand: Stand) -> None:
    key, call = stand.call(
        "ఒక సారి కడితే చాలు.",
        "ఒకసారే డబ్బు, తర్వాత ఏమీ లేదు.",
        "మధ్యాహ్నం రావచ్చు.",
        words=("ధర ఎంత", "I did not understand that", "ఇప్పుడు తెలిసింది"),
        first_words="Pedal Works, నేను ఆశ. ఏం కావాలి?",
        speech=ENGLISH["speech"],
    )
    phone = await stand.phone(key)
    for _ in range(3):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert [line.endswith("ఇప్పుడు అర్థమైందా అండి?") for line in heard] == [False, False, True, False]
    assert len(call.asked) == 3


@pytest.mark.parametrize(
    ("now", "said"),
    [
        (LineNow("unknown", 0.0, may_say=False), "sorry అండి, మళ్ళీ చెప్తారా?"),
        (LineNow("good", 9.0, may_say=False), "sorry అండి, మళ్ళీ చెప్తారా?"),
        (LineNow("quiet", 9.0, may_say=False), "sorry అండి, మళ్ళీ చెప్తారా?"),
        (LineNow("broken", 9.0, may_say=False), "sorry అండి, మళ్ళీ చెప్తారా?"),
        (
            LineNow("broken", 9.0, may_say=True),
            "sorry అండి, మీ వాయిస్ కట్ అవుతోంది. మళ్ళీ చెప్తారా?",
        ),
    ],
    ids=["not measured", "good", "quiet", "broken and switched off", "broken"],
)
async def test_the_line_is_blamed_only_when_it_was_measured(
    stand: Stand, monkeypatch: pytest.MonkeyPatch, now: LineNow, said: str
) -> None:
    monkeypatch.setattr(CallerLine, "line_now", lambda _: now)
    key, call = stand.call(
        "మీకు బ్రేక్ చూడాలా లేక గేర్ చూడాలా?",
        SAY_AGAIN_MARK,
        words=("సైకిల్ శబ్దం చేస్తోంది", "అది ఒకటే దాని మీద అక్కడ"),
        first_words="Pedal Works, నేను ఆశ. ఏం కావాలి?",
        speech=ENGLISH["speech"],
    )
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops()
    assert len(call.asked) == 2 and SAY_AGAIN_MARK not in str(call.spoken)
    assert (await _heard(phone, call))[2:] == [said]


async def test_they_are_asked_if_they_are_there_only_in_real_silence(stand: Stand) -> None:
    key, call = stand.call(
        "మీకు బ్రేక్ చూడాలా లేక గేర్ చూడాలా?",
        words=("సైకిల్ శబ్దం చేస్తోంది", "", "", ""),
        first_words="Pedal Works, నేను ఆశ. ఏం కావాలి?",
        speech=ENGLISH["speech"],
        manners={**ENGLISH["manners"], "nudge_after_s": 30, "reask_after_ms": 2000},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    for _ in range(3):
        phone.say(0.5)
        await asyncio.sleep(1.4)
    assert "ఉన్నారా అండి?" not in str(call.spoken), "somebody is making a sound"
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert heard[-1] == "ఉన్నారా అండి?" and len(call.asked) == 1


async def test_side_talk_is_let_go_and_the_next_words_are_answered(stand: Stand) -> None:
    key, call = stand.call(
        BRAKE,
        LISTEN_MARK,
        "We open at nine.",
        words=("my cycle makes a noise", "put it on the table over there", "when do you open"),
        **{**ENGLISH, **SHOP},
    )
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    before = len(phone.received)
    await asyncio.sleep(2.5)
    assert len(phone.received) - before < 8000 or not any(phone.received[before:]), "no filler"
    assert len(call.asked) == 2, "and no second request"
    phone.say(0.6)
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert heard[1:] == [BRAKE, "We open at nine."]
    assert LISTEN_MARK in _told(call.asked[1]) and LISTEN_MARK not in str(call.spoken)
    assert LISTEN_MARK not in str(call.asked[2]), "nor offered to a question"


async def test_a_wrong_silence_is_answered_after_three_seconds_and_once(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("the sound comes from the back wheel", LISTEN_MARK),
    )
    quiet_from = time.monotonic() + 0.6
    call.replies.append(Reply(["Then bring it in and we look at the wheel."]))
    await phone.until_agent_speaks(6)
    assert 2.5 < time.monotonic() - quiet_from < 4.5
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert heard[1:] == [BRAKE, "Then bring it in and we look at the wheel."]
    assert len(call.asked) == 3, "asked once more and no oftener"
    last = str(call.asked[2]["contents"][-1])
    assert "last words were for you" in last and LISTEN_MARK not in last


async def test_while_the_side_talk_goes_on_it_keeps_listening(stand: Stand) -> None:
    key, call = stand.call(
        BRAKE,
        LISTEN_MARK,
        words=("my cycle makes a noise", "put it on the table over there", "", "", ""),
        **{**ENGLISH, **SHOP},
    )
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    for _ in range(3):
        await asyncio.sleep(1.8)
        phone.say(0.5)
    await asyncio.sleep(1.5)
    assert len(call.asked) == 2, "a voice every two seconds is somebody still talking"
    assert (await _heard(phone, call))[1:] == [BRAKE]


async def test_silence_is_refused_to_a_question_and_twice_running(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("what does it cost", LISTEN_MARK),
    )
    call.replies.append(Reply(["It is two hundred rupees."]))
    await phone.until_agent_stops()
    assert (await _heard(phone, call))[1:] == [BRAKE, "It is two hundred rupees."]


async def test_after_it_the_line_still_asks_if_they_are_there(stand: Stand) -> None:
    manners = {**ENGLISH["manners"], "nudge_after_s": 3, "reask_after_ms": 1000}
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("put it on the table over there", LISTEN_MARK),
        manners={**manners, "listen_answer_ms": 10_000},
    )
    await phone.until_agent_stops()
    assert (await _heard(phone, call))[1:] == [BRAKE, "Are you there?"]


async def test_the_model_is_told_what_was_heard_of_a_line_spoken_over(stand: Stand) -> None:
    key, call = stand.call(
        "We open at nine in the morning and we close at eight in the evening every single day.",
        "Yes, on Sundays too.",
        words=("tell me your hours", "and on sundays also you are open"),
        **{**ENGLISH, **SHOP},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.6)
    phone.say(0.8)
    await phone.until_agent_stops(quiet_s=1.0)
    await _heard(phone, call)
    note = _told(call.asked[-1])
    assert 'heard only "We open' in note and "every single day" not in note


async def test_a_call_we_place_still_says_why_it_rings(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        TUTOR,
        ("hello", f"{WHY} Does Tuesday suit her?"),
        ("what class is this", "It is the maths class on Tuesdays."),
        ("hello hello", f"{HEAR} Does Tuesday suit her?"),
        ("ok put her in then", "She is noted for Tuesday."),
    )
    await phone.until_agent_stops()
    assert "you can hear them" not in _told(call.asked[0]), "somebody picking up is owed the reason"
    assert (await _heard(phone, call))[1:] == [
        f"{WHY} Does Tuesday suit her?",
        "It is the maths class on Tuesdays.",
        HEAR,
        "She is noted for Tuesday.",
    ]


async def test_a_caller_in_a_hurry_is_not_held_up(stand: Stand) -> None:
    """Each answer leads to the next thing, no turn is idle and the model is asked once for each."""
    phone, call = await _whole(
        stand,
        SHOP,
        ("book my cycle in quickly please", "Which day suits you?"),
        ("tomorrow", "Morning or evening?"),
        ("morning", "What name shall I put?"),
        ("kiran", "Noted for the team to confirm, Kiran."),
    )
    await phone.until_agent_stops()
    heard = await _heard(phone, call)
    assert len(heard) == 5 and len(call.asked) == 4


async def test_a_third_asking_their_question_needs_is_let_through(stand: Stand) -> None:
    phone, call = await _whole(
        stand,
        SHOP,
        ("my cycle makes a noise", BRAKE),
        ("it is an old one from my uncle", BRAKE_AGAIN),
        ("which of the two costs less", BRAKE),
    )
    await phone.until_agent_stops()
    assert (await _heard(phone, call))[1:] == [BRAKE, BRAKE_AGAIN, BRAKE]


# --- the founder's call of 20 Dec 2026, 19:02 (D-1171) ------------------------------------

#: His lines as they were heard, and the two replies that pushed, as they were written then.
ABOUT_US = (
    "Rytu khata నుండి మాట్లాడుతున్నాను అండి, రైతులకు వారి ఖర్చులు మరియు అమ్మకాలను యాప్ ద్వారా నమోదు చేసుకోవడానికి help చేస్తాం."
)
WHICH_PHONE = "మీరు Android ఫోన్ వాడుతున్నారా లేక iPhone వాడుతున్నారా అండి?"
ITS_USE = "మీరు యాప్ లో ఖర్చులను నమోదు చేసుకోవడం ద్వారా మీ వ్యవసాయ లాభాలను సులభంగా తెలుసుకోవచ్చు అండి."
OPEN_IT = "ఇప్పుడు మీ ఫోన్ లో Rytu khata యాప్ ఓపెన్ చేసి, స్క్రీన్ లో కనిపించే ప్లస్ Add Expense బటన్ నొక్కండి."


async def test_the_call_of_19_02_is_answered_and_not_pushed(stand: Stand) -> None:
    key, call = stand.call(
        f"{ABOUT_US} {WHICH_PHONE}",
        f"{ITS_USE} {OPEN_IT}",
        Reply(["సరేనండి, thanks అండి. ఉంటానండి."], calls=[("end_call", {})]),
        words=(
            "ఆ. ఏంటి అసలు మీరు ఎవరు? నాకు ఫోన్ చేశారు, నేను కట్ చేశాను.",
            "నేనేం చేస్తాను, ఇంకెందుకండి?",
            "లేదు యాక్చువల్లీ నాకు ఇంట్రెస్ట్ లేదండి, నాకు అవసరం లేదు అది.",
        ),
        first_words="నమస్కారం, Rytu khata నుండి Varsha మాట్లాడుతున్నాను.",
        speech=ENGLISH["speech"],
    )
    phone = await stand.phone(key)
    for _ in range(3):
        await phone.until_agent_stops()
        phone.say(0.6)
    await asyncio.wait_for(phone.closed.wait(), 15)
    report = await report_of(call)
    heard = said_by(report, "agent")
    print("HEARD", heard)
    whole = " ".join(heard)
    assert "Android" not in whole and "Add Expense" not in whole, "neither question nor task"
    assert len(heard) == 4 and "help చేస్తాం" in heard[1] and "తెలుసుకోవచ్చు" in heard[2]
    assert report["end_reason"] == "agent_finished" and len(call.asked) == 3
    assert all("answer just that" in _told(asked) for asked in call.asked[:2])
    assert "answer just that" not in _told(call.asked[2])


async def test_one_who_rings_for_the_walk_through_gets_it_at_once(stand: Stand) -> None:
    """A clinic's booking page, in a second business: no permission asked, no turn lost."""
    phone, call = await _whole(
        stand,
        {
            "direction": "inbound",
            "first_words": "Hello, this is Mira from Lakeside Dental. How can I help you?",
        },
        ("I want to put your booking page on my phone, help me", "Open the Chrome browser."),
        ("it is open", "Now type lakeside dot com."),
        ("the page is there", "Tap Add to home screen."),
    )
    await phone.until_agent_stops()
    assert (await _heard(phone, call))[1:] == [
        "Open the Chrome browser.",
        "Now type lakeside dot com.",
        "Tap Add to home screen.",
    ]
    assert len(call.asked) == 3
