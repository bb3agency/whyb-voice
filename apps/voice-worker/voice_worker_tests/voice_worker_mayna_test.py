"""Plivo's Mayna hearing a whole call, against a double that follows Plivo's documented messages,
and Sarvam taking over in each of the ways it can fail. The doubles take their words from one list,
a phrase at a time, and put back one that no final covered: a phrase the loop did not send again
would be missing from the call, and one it sent though it was final would take the next one's
words."""

from __future__ import annotations

import asyncio
import json
import math
import time
from typing import Any, cast

import pytest
from pipecat.processors.aggregators.llm_context import LLMContext
from voice_worker import mayna as mayna_stage
from voice_worker.ledger import CallLedger
from voice_worker.mayna import Mayna
from voice_worker.providers import build_ears
from whyb_shared import mayna_hearing, voice_lines
from whyb_shared.voice_session import VoiceSession

from voice_worker_tests.conftest import Stand, report_of, said_by, worker_settings
from voice_worker_tests.doubles import CallWorld, Reply
from voice_worker_tests.fake_carrier import FakePhone


@pytest.fixture(autouse=True)
def _nothing_failed_lately() -> None:
    mayna_stage._LATELY.clear()


FIRST, SECOND = "We open at nine.", "Yes, on Sunday too."
HOURS, SUNDAY = "when are you open", "and on sunday please"
MAYNA = {"provider": "plivo", "model": "mayna-v1", "stand_in_model": "saaras:v4"}


async def heard_by_mayna(
    stand: Stand,
    *replies: Reply | str,
    words: tuple[str, ...] = (HOURS, SUNDAY),
    prepare: Any = None,
    hearing: dict[str, Any] | None = None,
    **session: Any,
) -> tuple[CallWorld, FakePhone]:
    key, call = stand.call(
        *(replies or (FIRST, SECOND)),
        words=words,
        hearing={**MAYNA, **(hearing or {})},
        **session,
    )
    if prepare is not None:
        prepare(call)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    return call, phone


async def ask(phone: FakePhone, seconds: float = 0.8) -> float:
    phone.say(seconds)
    began = time.monotonic()
    await phone.until_agent_speaks()
    took = time.monotonic() - began - seconds
    await phone.until_agent_stops()
    return took


async def over(call: CallWorld, phone: FakePhone) -> dict[str, Any]:
    await phone.hang_up()
    return await report_of(call)


def assert_heard_once(report: dict[str, Any], *said: str) -> None:
    assert said_by(report, "caller") == list(said)


# -- working -------------------------------------------------------------------------------------


async def test_mayna_hears_the_whole_call_and_sarvam_is_never_opened(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    await ask(phone)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS, SUNDAY)
    assert said_by(report, "agent")[1:] == [FIRST, SECOND]
    assert call.hearing_sockets == 0 and report["spend"]["heard_seconds"] == 0
    assert call.mayna_queries == [
        {
            "model": "mayna-v1",
            "language": "multi",
            "mayna_languages": "te,en",
            "encoding": "linear16",
            "sample_rate": "8000",
            "endpointing": "192",
            "interim_results": "true",
            "vad_events": "true",
            "mayna_punct_hold": "0",
        }
    ]
    assert call.mayna_faults == [], "each message holds 20 to 100 ms"
    (connected,) = call.mayna_connected_s
    assert report["spend"]["mayna_seconds"] in (math.ceil(connected), math.ceil(connected) + 1)
    assert report["hearing_stand_in_why"] == "" == report["failed_provider"]
    assert report["service_spend"]["heard_seconds"] == 0


async def test_a_pause_shorter_than_the_clients_wait_does_not_end_the_turn(stand: Stand) -> None:
    call, phone = await heard_by_mayna(
        stand, words=("i would like", "a visit on monday"), hearing={"silence_ms": 900}
    )
    phone.say(0.6)
    await asyncio.sleep(0.6 + 0.45)
    phone.say(0.6)
    await phone.until_agent_speaks()
    await phone.until_agent_stops()
    report = await over(call, phone)
    assert_heard_once(report, "i would like a visit on monday")
    assert len(call.asked) == 1 or said_by(report, "agent")[1:] == [FIRST]


async def test_a_phrase_mayna_cuts_for_its_length_is_one_turn(stand: Stand) -> None:
    def cut(call: CallWorld) -> None:
        call.mayna_cut_s = 1.0

    call, phone = await heard_by_mayna(
        stand, words=("first part of it", "second part of it"), prepare=cut
    )
    await ask(phone, 1.8)
    report = await over(call, phone)
    assert_heard_once(report, "first part of it second part of it")


async def test_the_words_of_a_phrase_whose_final_never_comes_are_answered(stand: Stand) -> None:
    def mute(call: CallWorld) -> None:
        call.mayna_no_final = True

    call, phone = await heard_by_mayna(stand, prepare=mute)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert report["hearing_stand_in_why"] == ""


async def test_a_noise_without_words_is_no_turn(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand, words=("", HOURS))
    phone.say(0.5)
    await asyncio.sleep(1.5)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)


# -- failing -------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "code", "why", "tries"),
    [
        (401, "unauthorized", "key", 1),
        (403, "", "key", 1),
        (400, "insufficient_balance", "credit", 1),
        (403, "usage_limit_exceeded", "credit", 1),
        (429, "concurrency_limit", "busy", 1),
        (429, "", "busy", 1),
        (400, "invalid_request", "error", 1),
        (500, "internal_error", "error", 1),
        (503, "at_capacity", "refused", 2),
        (502, "", "refused", 2),
    ],
)
async def test_a_stream_refused_at_the_start_leaves_the_call_to_sarvam(
    stand: Stand, status: int, code: str, why: str, tries: int
) -> None:
    def refuse(call: CallWorld) -> None:
        call.mayna_refuses.extend([(status, code)] * 5)

    call, phone = await heard_by_mayna(stand, prepare=refuse)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert len(call.mayna_queries) == tries and call.hearing_sockets == 1
    assert report["hearing_stand_in_why"] == why
    assert report["spend"]["mayna_seconds"] == 0 < report["spend"]["heard_seconds"]
    assert report["failed_provider"] == "" and report["end_reason"] == "caller_hung_up"


async def test_a_stream_that_does_not_open_in_time_is_not_waited_for(stand: Stand) -> None:
    def slow(call: CallWorld) -> None:
        call.mayna_open_wait_s = 6

    call, phone = await heard_by_mayna(stand, prepare=slow)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert report["hearing_stand_in_why"] == "slow" and call.hearing_sockets == 1


async def test_a_passing_fault_in_the_middle_of_a_phrase_is_heard_on_a_new_stream(
    stand: Stand,
) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops.append((0.5, 1012, ""))
    await ask(phone)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS, SUNDAY)
    assert len(call.mayna_queries) == 2 and call.hearing_sockets == 0
    assert report["hearing_stand_in_why"] == ""
    assert report["spend"]["mayna_seconds"] >= sum(call.mayna_connected_s) - 0.2


@pytest.mark.parametrize(
    ("close", "code", "why"),
    [
        (1008, "insufficient_balance", "credit"),
        (1008, "", "lost"),
        (1011, "internal_error", "error"),
    ],
)
async def test_a_fault_that_stays_moves_the_phrase_being_said_to_sarvam(
    stand: Stand, close: int, code: str, why: str
) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops.append((0.5, close, code))
    await ask(phone)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS, SUNDAY)
    assert len(call.mayna_queries) == 1 and call.hearing_sockets == 1
    assert report["hearing_stand_in_why"] == why
    spend = report["spend"]
    assert spend["mayna_seconds"] > 0 and spend["heard_seconds"] > 0, "each is paid for its part"
    assert report["service_spend"]["heard_seconds"] == pytest.approx(
        spend["heard_seconds"], abs=0.2
    )


async def test_the_second_fault_of_a_call_moves_it_and_it_never_comes_back(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops_quiet.append((1012, ""))
    call.mayna_drops.append((0.5, 1011, "backend_error"))
    await asyncio.sleep(1.0)
    await ask(phone)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS, SUNDAY)
    assert len(call.mayna_queries) == 2 and call.hearing_sockets == 1
    assert report["hearing_stand_in_why"] == "refused"


async def test_a_new_stream_past_the_limit_is_not_asked_for_again(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops_quiet.append((1012, ""))
    call.mayna_refuses.extend([(429, "concurrency_limit")] * 3)
    await asyncio.sleep(1.0)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert len(call.mayna_queries) == 2 and call.hearing_sockets == 1
    assert report["hearing_stand_in_why"] == "busy"


async def test_when_other_calls_are_failing_too_no_new_stream_is_opened(stand: Stand) -> None:
    now = time.monotonic()
    mayna_stage._LATELY.extend([now - 60, now - 2, now - 1])
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops.append((0.5, 1012, ""))
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert len(call.mayna_queries) == 1 and call.hearing_sockets == 1


async def test_words_final_before_the_switch_are_joined_to_the_ones_after_it(stand: Stand) -> None:
    def cut(call: CallWorld) -> None:
        call.mayna_cut_s = 1.0
        call.mayna_drops.append((0.4, 1008, ""))

    call, phone = await heard_by_mayna(
        stand, words=("first part of it", "second part of it", SUNDAY)
    )
    cut(call)
    # The drop is met in the first phrase unless it waits for the second.
    call.mayna_drops.clear()
    phone.say(2.2)
    await asyncio.sleep(1.2)
    call.mayna_drops.append((0.3, 1008, ""))
    await phone.until_agent_speaks()
    await phone.until_agent_stops()
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, "first part of it second part of it", SUNDAY)
    assert call.hearing_sockets == 1


async def test_a_turn_sarvam_hears_nothing_of_ends_with_what_mayna_had(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.refuse_hearing = True
    call.mayna_drops.append((0.6, 1008, ""))
    phone.say(0.7)
    await asyncio.wait_for(phone.closed.wait(), 40)
    report = await report_of(call)
    assert report["failed_provider"] == "hearing", "neither can hear, as when Sarvam alone fails"
    (heard,) = said_by(report, "caller")
    assert HOURS.startswith(heard)


async def test_more_than_a_new_stream_could_catch_up_with_goes_to_sarvam(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_drops.append((2.3, 1012, ""))
    await ask(phone, 2.6)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert len(call.mayna_queries) == 1 and call.hearing_sockets == 1
    assert report["hearing_stand_in_why"] == "lost"


async def test_words_mayna_had_are_kept_when_sarvam_makes_nothing_of_the_sound(
    stand: Stand,
) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_leaves = ""
    call.mayna_drops.append((1.6, 1008, ""))
    await ask(phone, 1.7)
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS, SUNDAY)


async def test_a_turn_sarvam_finds_no_speech_in_is_answered_with_maynas_words(
    stand: Stand,
) -> None:
    call, phone = await heard_by_mayna(stand)
    call.deaf = True
    call.mayna_drops.append((1.6, 1008, ""))
    phone.say(1.7)
    await phone.until_agent_speaks(15)
    await phone.until_agent_stops()
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert call.hearing_sockets == 1


async def test_an_answer_nobody_can_read_moves_the_call_to_sarvam(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_garbage.extend([b"\x00\x01", "{"])
    await ask(phone)
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert report["hearing_stand_in_why"] == "error" and call.hearing_sockets == 1


async def test_a_stream_that_stops_answering_is_found_out(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    call.mayna_dumb = True
    phone.say(6.0)
    await phone.until_agent_speaks(20)
    await phone.until_agent_stops()
    report = await over(call, phone)
    assert_heard_once(report, HOURS)
    assert "Finalize" in call.mayna_controls
    assert report["hearing_stand_in_why"] == "slow" and call.hearing_sockets == 1


async def test_a_line_that_sends_nothing_keeps_its_stream(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand)
    phone.stop_streaming()
    await asyncio.sleep(5)
    assert call.mayna_controls == ["KeepAlive"]
    await over(call, phone)


# -- who hears -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("hearing", "language", "first"),
    [({}, "te-IN", False), (MAYNA, "te-IN", True), (MAYNA, "ur-IN", False)],
)
async def test_mayna_is_there_only_when_asked_for_and_able(
    stand: Stand, hearing: dict[str, Any], language: str, first: bool
) -> None:
    _, call = stand.call(hearing=hearing, speaking={"language": language})
    session = VoiceSession.model_validate(call.session)
    mayna, sarvam = build_ears(worker_settings(stand.doubles), session, CallLedger(LLMContext()))
    assert (mayna is not None) is first
    model: Any = sarvam._settings.model
    assert model == "saaras:v4"


@pytest.mark.parametrize("missing", ["plivo_id", "plivo_token"])
async def test_mayna_without_its_account_is_refused_by_name(stand: Stand, missing: str) -> None:
    _, call = stand.call(hearing=MAYNA, keys={missing: None})
    session = VoiceSession.model_validate(call.session)
    with pytest.raises(ValueError, match="Plivo speech account"):
        build_ears(worker_settings(stand.doubles), session, CallLedger(LLMContext()))


def mayna_alone(*spoken: str) -> Mayna:
    return Mayna(
        CallLedger(LLMContext()), url="ws://none", headers={}, silence_ms=500, spoken=spoken
    )


@pytest.mark.parametrize(
    ("spoken", "words", "language"),
    [
        (("te-IN",), {"en": 6, "te": 1}, "te-IN"),
        (("te-IN", "hi-IN"), {"te": 1, "hi": 3, "en": 9}, "hi-IN"),
        (("te-IN",), {"en": 2}, "en-IN"),
        (("en-US",), {"en": 2}, "en-US"),
        (("te-IN", "hi-IN"), {}, "te-IN"),
        (("te-IN",), {"": 4}, "te-IN"),
        (("te-IN",), {"ta": 2}, None),
    ],
)
def test_the_turns_language_is_never_english_when_another_is_in_it(
    spoken: tuple[str, ...], words: dict[str, int], language: str | None
) -> None:
    mayna = mayna_alone(*spoken)
    mayna._languages.update(words)
    found = mayna._language()
    assert (found and str(found.value)) == language


class StuckSocket:
    """Takes nothing, as a line that has gone dead does."""

    def __init__(self) -> None:
        self.transport = self
        self.aborted = False

    def abort(self) -> None:
        self.aborted = True

    async def send(self, _: object) -> None:
        await asyncio.sleep(60)


async def test_a_stream_that_takes_no_sound_is_given_up_and_the_sound_is_kept(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("voice_worker.mayna._SEND_S", 0.05)
    mayna, socket = mayna_alone("te-IN"), StuckSocket()
    mayna._socket = cast(Any, socket)
    await mayna._take(b"\x01\x02" * 1600)
    assert socket.aborted and mayna._quit is not None and mayna._quit.why == "slow"
    assert len(mayna._kept) == 3200


async def test_what_is_kept_while_nothing_is_open_has_a_limit() -> None:
    mayna = mayna_alone("te-IN")
    for _ in range(32):
        await mayna._take(b"\0" * 16000)
    assert len(mayna._kept) == mayna._unsent == 30 * 16000


def test_the_quiet_asked_for_is_never_longer_than_the_clients() -> None:
    assert [mayna_hearing.quiet_ms(ms) for ms in (50, 100, 130, 191, 192, 3000)] == [
        96,
        96,
        128,
        160,
        192,
        192,
    ]


async def test_an_address_nobody_answers_at_may_be_tried_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def nobody(*_asked: object, **_more: object) -> None:
        raise ConnectionRefusedError

    monkeypatch.setattr(mayna_stage, "connect", nobody)
    stage = mayna_alone("te-IN")
    lost = await stage._stream()
    assert (lost.why, lost.passing) == ("refused", True)
    stage._break(lost)
    assert stage._quit is lost, "with no stream open there is nothing to end"


def _results(text: str, start: float, duration: float, **more: Any) -> dict[str, Any]:
    alternatives = [{"transcript": text, "words": []}]
    return {
        "type": "Results",
        "start": start,
        "duration": duration,
        "channel": {"alternatives": alternatives},
        **more,
    }


async def test_only_words_make_a_turn_and_none_is_answered_twice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stage, ends = mayna_alone("te-IN"), list[float]()

    async def nowhere(*_frame: Any) -> None:
        return None

    monkeypatch.setattr(stage, "push_frame", nowhere)
    stage._ends_in(1.0)
    assert stage._ending is None, "nobody was speaking"
    monkeypatch.setattr(stage, "_ends_in", ends.append)
    await stage._told({"type": "Metadata"})
    await stage._told(_results("", 0, 0.5, is_final=False))
    await stage._told(_results("", 0, 0.5, is_final=True, speech_final=False))
    assert not stage._turn and ends == []
    # Words with no start of speech before them: they end by themselves, should no more come.
    await stage._told(_results("namaskaram", 0, 1, is_final=False))
    assert stage._turn and len(ends) == 1
    stage._answered_to_s = 2.0
    await stage._told(_results("namaskaram", 0, 1.5, is_final=True, speech_final=True))
    assert stage._said == [] and len(ends) == 1


@pytest.mark.parametrize("words_ago_s", [0.0, 60.0])
async def test_the_end_of_a_turn_just_begun_is_not_lost_to_its_own_interruption(
    monkeypatch: pytest.MonkeyPatch, words_ago_s: float
) -> None:
    stage, told = mayna_alone("te-IN"), list[Any]()

    async def push(frame: Any) -> None:
        told.append(frame)

    monkeypatch.setattr(stage, "push_frame", push)
    stage._turn, stage._said = True, ["avunu"]
    stage._words_at = time.monotonic() - words_ago_s
    await stage._end_turn()
    assert [frame.interruptible for frame in told] == [words_ago_s > 0] * 2


def test_the_languages_asked_for_are_the_agents_and_english_where_there_is_room() -> None:
    asked = mayna_hearing.asked_languages
    assert asked(["te-IN"]) == {"language": "multi", "mayna_languages": "te,en"}
    assert asked(["en-IN"]) == {"language": "en"}
    four = asked(["te-IN", "hi-IN", "ta-IN", "kn-IN"])
    assert four == {"language": "multi", "mayna_languages": "te,hi,ta,kn"}
    assert asked(["te-IN", "hi-IN", "ta-IN", "kn-IN", "ml-IN"]) is None
    assert asked(["ur-IN"]) is None and asked([]) is None


# -- a scrap in another language, and speech with no words ------------------------------------

HINDI_AGENT = {"language": "hi-IN", "other_languages": ["te-IN", "en-IN"]}
HINDI_FIRST = "जी, बताइए।"
SCRAP, REALLY = "వంద కదా", "हाँ बोलिए"


async def after_a_scrap(
    stand: Stand, scrap: str = SCRAP, **world: Any
) -> tuple[CallWorld, dict[str, Any]]:
    def prepare(call: CallWorld) -> None:
        call.mayna_spoken, call.mayna_sure = ["te"], 0.4
        for name, value in world.items():
            setattr(call, name, value)

    call, phone = await heard_by_mayna(
        stand, HINDI_FIRST, words=(scrap,), prepare=prepare, speaking=HINDI_AGENT
    )
    await ask(phone)
    return call, await over(call, phone)


async def test_a_scrap_in_another_language_is_heard_again_in_the_calls_own(stand: Stand) -> None:
    call, report = await after_a_scrap(stand, mayna_once=(REALLY, 0.8))
    assert_heard_once(report, REALLY)
    (sent,) = call.mayna_sent_once
    assert 0.5 <= sent.pop("seconds") <= 1.5
    assert sent == {
        "model": "mayna-v1",
        "encoding": "linear16",
        "sample_rate": "8000",
        "language": "multi",
        "mayna_languages": "hi,en",
    }
    (connected,) = call.mayna_connected_s
    assert report["spend"]["mayna_seconds"] > math.ceil(connected), "what it costs is counted"


@pytest.mark.parametrize(
    "world",
    [
        {"mayna_once": ("वन कदा", 0.2)},
        {"mayna_once": ("", 0.0)},
        {"mayna_once": (REALLY, 0.8), "mayna_once_status": 503},
        {"mayna_once": (REALLY, 0.8), "mayna_once_wait_s": 3.0},
    ],
    ids=["less sure", "nothing", "refused", "late"],
)
async def test_the_first_hearing_stands_when_the_second_is_no_better(
    stand: Stand, world: dict[str, Any]
) -> None:
    call, report = await after_a_scrap(stand, **world)
    assert_heard_once(report, SCRAP)
    assert len(call.mayna_sent_once) == 1


@pytest.mark.parametrize("said", ["తెలుగులో చెప్పండి", "నాకు ఇప్పుడు టైమ్ లేదు"], ids=["asked", "sentence"])
async def test_a_caller_who_does_change_language_is_not_heard_twice(
    stand: Stand, said: str
) -> None:
    call, report = await after_a_scrap(stand, said, mayna_once=(REALLY, 0.99))
    assert_heard_once(report, said)
    assert call.mayna_sent_once == []


async def test_somebody_who_spoke_and_was_not_heard_is_asked_once_to_say_it_again(
    stand: Stand,
) -> None:
    call, phone = await heard_by_mayna(stand, FIRST, words=("", "", HOURS))
    phone.say(1.2)
    await phone.until_agent_stops()
    phone.say(1.2)
    await asyncio.sleep(2.0)
    await ask(phone)
    report = await over(call, phone)
    asked = voice_lines.said("say_again", "te-IN").text
    assert said_by(report, "agent")[1:] == [asked, FIRST]
    assert_heard_once(report, HOURS)


async def test_a_cough_is_asked_nothing(stand: Stand) -> None:
    call, phone = await heard_by_mayna(stand, FIRST, words=("", HOURS))
    phone.say(0.25)
    await asyncio.sleep(1.5)
    await ask(phone)
    assert said_by(await over(call, phone), "agent")[1:] == [FIRST]


async def test_what_mayna_was_unsure_of_says_nothing_of_the_words_sarvam_hears(
    stand: Stand,
) -> None:
    def unsure(call: object) -> None:
        call.mayna_sure = 0.3  # type: ignore[attr-defined]

    call, phone = await heard_by_mayna(
        stand,
        prepare=unsure,
        speech={"repeats": True, "steps": True, "wording": True, "guesses": True},
    )
    await ask(phone)
    call.mayna_drops.append((0.1, 1008, "insufficient_balance"))
    await ask(phone)
    await over(call, phone)
    assert call.hearing_sockets == 1, "the second turn is Sarvam's"
    said = [json.dumps(one, ensure_ascii=False) for one in call.asked]
    assert "misheard" not in said[-1]
