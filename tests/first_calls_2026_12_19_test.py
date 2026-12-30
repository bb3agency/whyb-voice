"""The first real calls on our own loop, 19 Dec 2026: what our API and workers made of them.

The calls themselves are replayed in `apps/voice-worker/voice_worker_tests/
voice_worker_first_calls_test.py`. Words are the redacted transcripts'."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.core import provider_health
from apps.api.core.redis import get_redis
from apps.api.crm.captured import with_list_columns
from apps.api.crm.schemas import CapturedFieldOut
from apps.api.crm.step_progress import StepProgress, StepReading
from apps.api.db.session import tenant_session
from apps.api.engine.pipecat import report_quality
from apps.api.engine.voice_parts import one_report
from apps.api.engine.voice_sessions import SessionCall, build_session
from apps.workers import (
    after_call_callbacks,
    call_language,
    call_translation,
    extraction_reread,
    pipeline,
    reading_truth,
    step_truth,
)
from apps.workers.after_call_callbacks import as_the_caller_said, caller_will_call
from apps.workers.extraction import KEY_REFUSED, SERVICE_AWAY, SarvamExtractor, extract_call
from sqlalchemy import text
from tests.call_page_truth_2026_11_28_test import _stage
from tests.extraction_reread_test import (
    _age,
    _failed_call,
    _payload,
    _row,
    _stalled,
    _stub_storage,
)
from tests.own_loop_speech_test import agent
from tests.postcall_crm_events_test import reads_as
from whyb_shared import spoken_lines
from whyb_shared.call_script import SCRIPT_SCHEMA_VERSION, CallScript
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput, ExtractionSchemaSpec
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken
from whyb_shared.voice_session import CallManners, CallReport

_stub_storage = _stub_storage

SEE_IT = spoken_lines.lines("still_there")["te-IN"]
ON_THE_LINE = spoken_lines.lines("on_the_line")["te-IN"]


# -- call A: what an unanswered opening is asked, and when ------------------------------------


def _manners(**over: Any) -> CallManners:
    call = SessionCall(ref="pipecat:t:c", direction="outbound", time_limit_s=600, values={})
    return build_session(agent(direction="outbound", **over), call).manners


def test_a_patient_agent_does_not_wait_minutes_for_an_unanswered_opening() -> None:
    patient = {
        "caller_has_screen": True,
        "nudge_after_seconds": 20,
        "nudge_count": 3,
        "nudge_phrase": SEE_IT,
        "end_after_silence_seconds": 120,
        "reask_after_ms": 0,
    }
    manners = _manners(**patient)
    assert (manners.nudge_after_s, manners.nudge_phrase) == (20, SEE_IT), "while they follow steps"
    assert (manners.unanswered_ask_s, manners.unanswered_asks) == (7, 2)
    assert manners.plain_nudge_phrase == ON_THE_LINE


def test_a_business_that_wrote_its_own_question_or_wants_none_is_followed() -> None:
    own = _manners(nudge_after_seconds=15, nudge_count=1, nudge_phrase="హలో, ఉన్నారా?")
    assert own.plain_nudge_phrase == "", "theirs is asked"
    assert _manners(nudge_after_seconds=5, nudge_count=1).unanswered_ask_s == 5, "never later"
    assert _manners(nudge_after_seconds=None, nudge_count=1).unanswered_ask_s is None


def test_the_opening_waits_two_seconds_for_a_hello() -> None:
    assert _manners(opening_waits_for_caller=True).wait_to_open_ms == 2000
    assert _manners(opening_waits_for_caller=True, opening_wait_ms=3000).wait_to_open_ms == 3000


def loop_report(**counts: int) -> CallReport:
    now = datetime.now(UTC)
    return CallReport(
        engine_call_id="pipecat:t:c",
        carrier_call_id="c",
        end_reason="silence",
        answered_at=now,
        ended_at=now,
        prompt_sha256="",
        **counts,  # type: ignore[arg-type]
    )


def test_what_tells_a_silent_line_from_an_unheard_person_is_kept() -> None:
    heard = loop_report(wordless_sounds=2, own_voice_heard=1, caller_loud_ms=2500)
    quality = report_quality(heard)
    assert quality is not None
    assert (quality.wordless_sounds, quality.own_voice_heard, quality.caller_loud_s) == (2, 1, 2.5)
    later = loop_report(wordless_sounds=1, own_voice_heard=0, caller_loud_ms=500)
    both = one_report([heard, later])
    assert (both.wordless_sounds, both.caller_loud_ms) == (3, 3000)
    older = report_quality(loop_report())
    assert older is None or older.wordless_sounds is None, "never a zero nobody counted"


def test_what_a_first_part_lost_and_broke_is_in_the_report_of_the_whole_call() -> None:
    after = loop_report()
    first = loop_report(stale_audio_ms=7000).model_copy(
        update={"broke": "RuntimeError", "ended_at": after.ended_at - timedelta(minutes=1)}
    )
    both = one_report([first, after])
    assert (both.stale_audio_ms, both.broke) == (7000, "RuntimeError")
    quality = report_quality(both)
    assert quality is not None and quality.stale_audio_s == 7.0


# -- call B: whose last words close a call ----------------------------------------------------


@pytest.mark.parametrize(
    ("said", "too_soon"),
    [
        ("దానికి ఏదో ఫీజు పెట్టారు కదండీ.", True),
        ("is it free", True),
        ("no, you charge for it", True),
        ("సరే అండి థాంక్స్", False),
        ("no thanks", False),
        ("not interested", False),
        ("that's all", False),
        ("bye", False),
        ("ఆ.", False),
    ],
)
def test_a_hang_up_is_thought_over_unless_the_caller_closed(said: str, too_soon: bool) -> None:
    watch = SpeechWatch(SpeechRules(), language="te-IN")
    spoken = [Spoken("agent", "నమస్తే, వీలుగా ఉందా?"), Spoken("caller", "అవును చెప్పండి")]
    spoken += [Spoken("agent", "మీరు యాప్ వాడుతున్నారా?"), Spoken("caller", said)]
    assert watch.ends_too_soon(spoken) is too_soon
    off = SpeechWatch(SpeechRules(guesses=False), language="te-IN")
    assert not off.ends_too_soon(spoken)


def test_a_no_to_anything_else_closes_the_call() -> None:
    watch = SpeechWatch(SpeechRules(), language="en-IN")
    spoken = [
        Spoken("agent", "Hello, this is the shop."),
        Spoken("caller", "I want to visit"),
        Spoken("agent", "You are booked for five. Is there anything else I can help you with?"),
        Spoken("caller", "I do not think there is at the moment"),
    ]
    assert not watch.ends_too_soon(spoken)


# -- the list's language column ---------------------------------------------------------------


def test_a_lists_language_column_is_not_what_they_spoke_on_the_call() -> None:
    def field(key: str, label: str) -> CapturedFieldOut:
        return CapturedFieldOut(
            key=key, label=label, type="text", core=True, current=True, value=None
        )

    language, village = with_list_columns(
        [field("language", "Language"), field("village", "Village")],
        columns={"Language": "en", "Village": "Tanuku"},
    )
    assert (language.value, language.source) == (None, "call")
    assert (village.value, village.source) == ("Tanuku", "list")


# -- a key of ours that is refused ------------------------------------------------------------


def _refused() -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://provider.invalid/v1/chat/completions")
    return httpx.HTTPStatusError("403", request=request, response=httpx.Response(403))


@pytest.fixture
async def _no_marks() -> Any:
    async def forget() -> None:
        redis = get_redis()
        async for key in redis.scan_iter(match=f"{provider_health.KEY_PREFIX}:*"):
            await redis.delete(key)

    await forget()
    yield
    await forget()


async def _refused_reading(*_args: Any, **_kw: Any) -> ExtractionOutput:
    return ExtractionOutput(valid=False, errors={"_model": KEY_REFUSED})


async def test_a_refused_key_raises_one_alarm_that_names_it(
    _no_marks: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    raised: list[dict[str, Any]] = []
    closed: list[str | None] = []
    monkeypatch.setattr(
        provider_health, "alert", lambda stage, code, **kw: raised.append({"code": code, **kw})
    )
    monkeypatch.setattr(
        provider_health, "resolve_alert", lambda stage, code, episode=None: closed.append(episode)
    )

    class Refusing:
        model_name = "sarvam-105b"
        last_usage = None

        async def run(self, *_args: Any, **_kw: Any) -> dict[str, Any]:
            raise _refused()

    output = await extract_call(
        ExtractionSchemaSpec(version=1, fields=[]),
        "caller: hello",
        extractor=Refusing(),  # type: ignore[arg-type]
    )
    assert output.errors == {"_model": KEY_REFUSED}

    async def refuse(*_args: Any, **_kw: Any) -> Any:
        raise _refused()

    monkeypatch.setattr(call_language, "ask", refuse)
    done = await call_language.run_language_pass(
        api_key="k", language="te-IN", turns=[(0, "హలో")], summary_en="", summary_local=""
    )
    assert done.failed and done.key_refused
    assert {alarm["episode"] for alarm in raised} == {"key:sarvam"}, "one condition, two legs"
    detail = raised[0]["detail"]
    assert "sarvam_api_key" in detail and "Credentials" in detail and "403" in detail
    assert "not sarvam_voice_api_key" in detail
    await provider_health.note_success("extraction", "sarvam")
    assert closed == ["key:sarvam"]


async def test_a_call_refused_for_our_key_is_read_once_the_key_works(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The three tries were spent in an hour and a half, and a key waits for a person."""
    tenant_id, call_id = await _failed_call("refused-key", monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE call_extractions SET errors = jsonb_build_object('_model', "
                "CAST(:why AS text)) WHERE call_id = :c"
            ),
            {"why": KEY_REFUSED, "c": call_id},
        )
    assert await _stalled(tenant_id) == 0, "the key has its own alarm"
    monkeypatch.setattr(pipeline, "extract_call", _refused_reading)
    ids = set()
    for hours in (1, 5, 20, 40, 60):
        await _age(tenant_id, call_id, minutes=hours * 60)
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE call_extractions SET reread_at = reread_at "
                    "- make_interval(mins => :m) WHERE call_id = :c"
                ),
                {"m": 30 + hours, "c": call_id},
            )
            (due,) = await extraction_reread.due_rereads(session, now=datetime.now(UTC))
        ids.add(extraction_reread.reread_job_id(tenant_id, call_id, due.attempts + 1, due.tried_at))
        payload = _payload(tenant_id, call_id)
        assert await extraction_reread.reread_call_extraction({}, payload) == "provider_away"
        assert (await _row(tenant_id, call_id))["attempts"] == 0
    assert len(ids) == 5, "each try is queued though none was spent"

    reads_as(monkeypatch, "ready_to_buy")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE call_extractions SET reread_at = NULL WHERE call_id = :c"),
            {"c": call_id},
        )
    assert await extraction_reread.reread_call_extraction({}, _payload(tenant_id, call_id)) == (
        "reread"
    )
    async with tenant_session(tenant_id) as session:
        summary, state = (
            await session.execute(
                text("SELECT summary, translation_state FROM calls WHERE id = :c"), {"c": call_id}
            )
        ).one()
    assert summary and state in ("pending", "ready", "not_needed")


async def test_an_outage_spends_no_try_and_a_call_of_its_own_fault_still_does(
    _no_marks: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Three tries, half an hour apart, were spent inside a two-hour outage and the call kept no
    result for good."""
    request = httpx.Request("POST", "https://provider.example/v1")

    class Down(SarvamExtractor):
        async def run(self, *_a: Any, **_k: Any) -> dict[str, Any]:
            raise httpx.HTTPStatusError(
                "down", request=request, response=httpx.Response(503, request=request)
            )

    monkeypatch.setattr(provider_health, "alert", lambda *_a, **_k: None)
    spec = ExtractionSchemaSpec(version=1, fields=[])
    runner = Down("key")
    why = [
        (await extract_call(spec, "caller: hello", extractor=runner)).errors["_model"]
        for _ in range(4)
    ]
    assert why == ["HTTPStatusError", "HTTPStatusError", SERVICE_AWAY, SERVICE_AWAY]

    tenant_id, call_id = await _failed_call("outage", monkeypatch)

    async def away(*_a: Any, **_k: Any) -> ExtractionOutput:
        return ExtractionOutput(valid=False, errors={"_model": SERVICE_AWAY})

    monkeypatch.setattr(pipeline, "extract_call", away)
    await _age(tenant_id, call_id, minutes=60)
    payload = _payload(tenant_id, call_id)
    assert await extraction_reread.reread_call_extraction({}, payload) == "provider_away"
    assert (await _row(tenant_id, call_id))["attempts"] == 0
    assert await _stalled(tenant_id) == 0, "the provider has its own alarm"

    await _age(tenant_id, call_id, minutes=2 * 24 * 60)
    async with tenant_session(tenant_id) as session:
        later = datetime.now(UTC) + timedelta(minutes=31)
        assert len(await extraction_reread.due_rereads(session, now=later)) == 1
        closed = datetime.now(UTC) + timedelta(days=1, minutes=5)
        assert await extraction_reread.exhausted_rereads(session, now=closed) == [call_id]


async def test_a_provider_that_is_down_is_asked_a_few_at_a_time(
    _no_marks: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[int] = []

    async def queue(found: Any, *, most: int) -> tuple[int, int, int]:
        asked.append(most)
        return 0, 0, 0

    async def nobody() -> list[UUID]:
        return []

    monkeypatch.setattr(extraction_reread, "_queue", queue)
    monkeypatch.setattr(extraction_reread, "callable_tenants", nobody)
    monkeypatch.setattr(provider_health, "alert", lambda *_a, **_k: None)
    await extraction_reread.sweep_failed_extractions({})
    for _ in range(provider_health.FAILURE_THRESHOLD):
        await provider_health.note_failure("extraction", "sarvam", httpx.ReadTimeout("no"))
    await extraction_reread.sweep_failed_extractions({})
    assert asked == [extraction_reread.REREAD_PER_SWEEP, extraction_reread.REREAD_WHILE_AWAY]


async def test_a_call_too_old_for_the_news_in_it_is_left(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, call_id = await _failed_call("refused-old", monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE call_extractions SET errors = jsonb_build_object('_model', "
                "CAST(:why AS text)) WHERE call_id = :c"
            ),
            {"why": KEY_REFUSED, "c": call_id},
        )
    await _age(tenant_id, call_id, minutes=4 * 24 * 60)
    assert await extraction_reread.reread_call_extraction({}, _payload(tenant_id, call_id)) == (
        "not_due"
    )


async def test_the_english_is_tried_again_each_hour_while_the_key_is_refused(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    tenant_id, call_id = await _failed_call("refused-english", monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET translation_state = 'failed' WHERE id = :c"), {"c": call_id}
        )
    alarms: list[str] = []
    monkeypatch.setattr(call_translation, "alert", lambda _s, code, **_kw: alarms.append(code))

    async def refused(*_args: Any, **_kw: Any) -> str:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET translation_state = 'failed' WHERE id = :c"),
                {"c": call_id},
            )
        return call_translation.NO_TRY_STATE

    monkeypatch.setattr(call_translation, "translate_call", refused)
    job = {**_payload(tenant_id, call_id), "payer": "platform"}
    with caplog.at_level(logging.INFO):
        for _ in range(3):
            assert await call_translation.translate_call_job({"job_try": 1}, job) == "failed"
    assert not alarms


# -- "I will call you" ------------------------------------------------------------------------

I_WILL_CALL = "చేసా, యాక్చువల్లీ ఇంతవరకు చాల్లే, నేను మళ్ళీ ఫోన్ చేస్తాను మీకు కావాల్సినప్పుడు."


def _turns(*lines: tuple[str, str]) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=i, speaker=who, text=said)  # type: ignore[arg-type]
        for i, (who, said) in enumerate(lines)
    ]


@pytest.mark.parametrize(
    ("said", "theirs"),
    [
        (I_WILL_CALL, True),
        ("I'll call you when I need it", True),
        ("we will ring you back tomorrow", True),
        ("मैं बाद में कॉल करूंगा", True),
        ("நான் அப்புறம் கால் பண்றேன்", True),
        ("ನಾನು ಆಮೇಲೆ ಕಾಲ್ ಮಾಡ್ತೀನಿ", True),
        ("ഞാൻ പിന്നെ വിളിക്കാം", True),
        ("मी नंतर फोन करतो", True),
        ("రేపు కాల్ చేయండి", False),
        ("మీరు రేపు ఫోన్ చేస్తారా?", False),
        ("call me tomorrow at four", False),
        ("कल कॉल कीजिए", False),
        ("நாளைக்கு கால் பண்ணுங்க", False),
        ("ನಾಳೆ ಕಾಲ್ ಮಾಡಿ", False),
        ("നാളെ വിളിക്കാമോ", False),
        ("उद्या फोन करा", False),
        ("I am busy now", False),
    ],
)
def test_who_will_call_whom(said: str, theirs: bool) -> None:
    turns = _turns(("agent", "Shall we go on?"), ("caller", said), ("agent", "Sure."))
    assert caller_will_call(turns) is theirs


def test_the_last_word_on_it_stands() -> None:
    changed = _turns(("caller", "I'll call you later"), ("caller", "no, call me tomorrow"))
    assert not caller_will_call(changed)
    took_it = _turns(
        ("caller", "I'll call you later"),
        ("agent", "Shall we call you back at five instead?"),
        ("caller", "okay"),
    )
    assert not caller_will_call(took_it), "what the agent offered, and they took, is booked"


async def test_i_will_call_you_books_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    """The reading said a call back was asked for; the caller had said they would ring us."""
    tenant_id, call_id = await _failed_call("i-will-call", monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE transcript_turns SET text = :said, text_redacted = :said WHERE call_id = :c"
                " AND idx = (SELECT max(idx) FROM transcript_turns WHERE call_id = :c "
                "AND speaker = 'caller')"
            ),
            {"said": I_WILL_CALL, "c": call_id},
        )

    async def wrong(*_args: Any, **_kw: Any) -> ExtractionOutput:
        return ExtractionOutput(
            summary="The caller stopped the set-up midway.",
            outcome_tag="answered",
            callback_requested=True,
            next_step="Call them back",
            next_step_by="business",
        )

    asked: list[bool] = []
    real = pipeline.book_requested_callback

    async def book(session: Any, **kw: Any) -> Any:
        asked.append(kw["extraction"].callback_requested)
        return await real(session, **kw)

    monkeypatch.setattr(pipeline, "extract_call", wrong)
    monkeypatch.setattr(pipeline, "book_requested_callback", book)
    assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"
    assert True not in asked
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT callback_requested, outcome_tag, next_step, next_step_by, "
                    "(SELECT count(*) FROM scheduled_callbacks WHERE source_call_id = c.id) "
                    "FROM calls c WHERE id = :c"
                ),
                {"c": call_id},
            )
        ).one()
    assert row[0] is False and row[1] not in ("call_back_booked", "needs_you")
    assert (row[2], row[3], row[4]) == (after_call_callbacks.CALLER_WILL_CALL_STEP, "caller", 0)


def test_a_call_back_they_did_ask_for_is_left() -> None:
    asked = ExtractionOutput(callback_requested=True, next_step="Call them back")
    assert as_the_caller_said(asked, _turns(("caller", "call me tomorrow"))) is asked


# -- what is left of a sentence is a sentence -------------------------------------------------


@pytest.mark.parametrize(
    ("written", "false", "left"),
    [
        (
            "The agent checked they had finished it, and use the app and as the caller had "
            "forgotten it after registering. The agent walked them through it.",
            "finished",
            "The agent walked them through it.",
        ),
        (
            "The caller then finished the dashboard, stopped the process midway and would call "
            "back later.",
            "finished",
            "The caller stopped the process midway and would call back later.",
        ),
        (
            "The agent explained the app and the caller finished it and asked about the fee.",
            "finished",
            "The agent explained the app and the caller asked about the fee.",
        ),
        ("Finished the set-up, asked for a call back", "Finished", "Asked for a call back."),
        ("The caller finished it, as they had a minute.", "finished", ""),
    ],
)
def test_a_false_part_taken_out_leaves_whole_sentences(written: str, false: str, left: str) -> None:
    assert step_truth.without_clauses(written, lambda clause: false in clause) == left


def test_a_headline_cut_short_is_not_kept_for_its_tail() -> None:
    cut = "Finished the set-up, said they will call\u2026"
    assert step_truth.without_clauses(cut, lambda clause: "Finished" in clause) == ""
    assert step_truth.without_clauses(cut, lambda clause: False) == cut


@pytest.mark.usefixtures("_in_2026")
def test_only_a_purpose_follows_a_booked_call_back() -> None:
    at = datetime(2026, 12, 20, 10, 30, tzinfo=UTC)
    facts = reading_truth.BookedFacts(callback_at=at, callback_booked=True)
    plain = "Call back booked for Sun 20 Dec, 4:00 pm."
    said = reading_truth.checked_next_step("Call them back, will call again when needed.", facts)
    assert said == plain
    kept = reading_truth.checked_next_step("Call them back to finish the set-up.", facts)
    assert kept == f"{plain[:-1]}, to finish the set-up."


# -- five steps done is not "before its first step" -------------------------------------------


def test_steps_the_call_reached_are_steps_it_walked() -> None:
    """Every step but the last off the main path: the first step's Otherwise goes to the last, and
    it is named for an absence."""
    names = ["Not using it yet", "Phone kind", "Install", "Open it", "Sign in", "First entry"]
    stages = [_stage(f"s{n}", n, name) for n, name in enumerate([*names, "Dashboard"], 1)]
    stages[0] = stages[0].model_copy(update={"otherwise": "s7"})
    script = CallScript(schema_version=SCRIPT_SCHEMA_VERSION, stages=stages)
    states = {**dict.fromkeys(range(1, 6), "reached"), 6: "not_reached", 7: "not_reached"}
    progress = StepProgress(
        steps=tuple(
            StepReading(n, stage.name, states[n], turn_idx=n * 2)  # type: ignore[arg-type]
            for n, stage in enumerate(stages, 1)
        )
    )
    said = step_truth.where_it_got_to(step_truth.facts_of(script, progress, []))
    assert said == "The call got as far as step 5, Sign in."
