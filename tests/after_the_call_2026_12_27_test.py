"""What the call page says of two calls of 27 Dec 2026 (D-1244), replayed through the real
post-call pipeline with the model's answers as it gave them.

On the first the caller said they would ring again, and the page asked the owner to ring them. On
the second they told the agent to put the phone down, and the page read "Agreed a booking" and
"Hung up early". The words are the calls' own, shortened, with an invented business.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import call_mistakes
from apps.api.agents.call_mistakes import AgentMistake, mistake_statuses, mistakes_in
from apps.api.core.settings import get_settings
from apps.api.crm import service as crm
from apps.api.crm.outcomes import CallFacts, derive_outcome, talked_through
from apps.api.crm.schemas import CallDetailOut
from apps.api.db.session import tenant_session
from apps.api.engine import fake as fake_engine
from apps.api.insights.detection import RedactedTurn, about_the_line, detect_gaps, left_open
from apps.workers import extraction as extraction_module
from apps.workers.after_call_callbacks import as_the_caller_said, caller_will_call
from apps.workers.extraction import CallSetting
from apps.workers.moments import contradicted, field_backed
from apps.workers.pipeline import extractor_transcript
from tests.pipeline_audit_test import _completed_call, _run_pipeline, _scalar
from tests.pipeline_audit_test import _stub_storage as _stub_storage
from whyb_shared.announcements import recorded_lines, without_recordings
from whyb_shared.business_outcomes import BusinessOutcome
from whyb_shared.ends_call import asks_another_call, asks_to_end_call
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import (
    ExtractionOutput,
    ExtractionSchemaSpec,
    MomentCandidate,
    MomentsBrief,
    build_extraction_prompt,
)
from whyb_shared.turn_checks import asks_done_too_soon

pytestmark = pytest.mark.anyio

RECORDING = (
    "Being forwarded to voicemail. The person you're trying to reach is not available. At the "
    "tone, please record your message. When you have finished recording, you may hang up."
)
OPENING = "నమస్కారం, నేను సూర్య యాప్ నుంచి కాల్ చేస్తున్నాను. ఇప్పుడు మాట్లాడటానికి వీలుందా అండి?"

Lines = tuple[tuple[str, str], ...]

THEY_WILL_CALL: Lines = (
    ("caller", RECORDING),
    ("agent", OPENING),
    ("caller", "చెప్పండి ఎవరు మీరు?"),
    ("agent", "నేను సూర్య యాప్ నుంచి కాల్ చేస్తున్నాను అండి. ఖర్చులు రాసుకోవడంలో help చేయడానికి."),
    ("caller", "okay."),
    ("agent", "యాప్ ఓపెన్ చేసినప్పుడు మీకు లాగిన్ స్క్రీన్ కనిపిస్తుందా అండి?"),
    ("caller", "కనపడుతుంది."),
    ("agent", "ఆ బటన్ ప్రెస్ చేసి, మీ details నమోదు చెయ్యండి."),
    ("caller", "sir ప్రస్తుతానికి పెట్టేయండి మళ్ళీ call చేస్తాను నేను రేపు."),
    ("agent", "సరే అండి, రేపు మీకు ఏ సమయంలో కాల్ చేయమంటారు?"),
    ("caller", "నేనే చేస్తాను ready."),
    ("agent", "సరే అండి, రేపు మీరు ready గా ఉన్నప్పుడు కాల్ చెయ్యండి."),
)

PUT_IT_DOWN: Lines = (
    ("caller", RECORDING),
    ("caller", "hello"),
    ("agent", OPENING),
    ("caller", "చెప్పండి."),
    ("agent", "ఇప్పుడు మీ details నమోదు చేయడానికి, ఆ స్క్రీన్ పైన అడిగిన వివరాలను నింపండి."),
    ("caller", "అది కాదు అండి అసలు. time ఎంతండి?"),
    ("agent", "sorry అండి, మీకు స్క్రీన్ మీద ఏమి కనిపిస్తుందో చెప్తారా?"),
    ("caller", "మరి time time ఎంత అయింది ఇప్పుడు?"),
    ("agent", "ఇప్పుడు సమయం రెండు గంటల నలభై మూడు నిమిషాలు అండి."),
    ("caller", "apps అన్న తర్వాత అసలు. ఎవరు మీరు?"),
    ("agent", "నేను సూర్య యాప్ నుంచి మాట్లాడుతున్నాను, యాప్ వాడకంలో help చేయడానికి ఈ కాల్ చేస్తున్నాను."),
    ("caller", "ఎందుకని సంస్కృతం మాట్లాడే మనిషిలా మాట్లాడుతున్నారు?"),
    ("agent", "సరే అండి, ఇకపై మామూలుగానే మాట్లాడుతాను."),
    ("caller", "hello."),
    ("agent", "నా మాట వినిపిస్తోందా అండి?"),
    ("caller", "hello మీ voice రావట్లేదండి"),
    ("agent", "చెప్పండి, నేను వింటున్నాను."),
    ("caller", "hello."),
    ("agent", "హా ఉన్నానండి."),
    ("caller", "చాల్లే ఇంకా phone పెట్టి."),
    ("agent", "సరే అండి, ఉంటాను."),
    ("caller", "cut చేసి."),
    ("agent", "ఉంటాను."),
)


def _turns(lines: Lines) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=n, speaker=speaker, text=said)  # type: ignore[arg-type]
        for n, (speaker, said) in enumerate(lines)
    ]


def _at(lines: Lines, said: str) -> int:
    return next(n for n, (_speaker, text) in enumerate(lines) if text == said)


class _Model:
    """The extraction model, answering as it did. Moments are given by the words they sit on, and
    numbered as the prompt numbered them."""

    model_name = "fake-model"
    reads_moments = True
    reads_setting = True
    reads_outcomes = True
    reads_goal = True

    def __init__(self, answer: dict[str, Any], moments: Sequence[tuple[str, str]]) -> None:
        self.answer, self.moments = answer, moments
        self.read = ""
        self.setting: CallSetting | None = None

    async def run(
        self,
        spec: ExtractionSchemaSpec,
        transcript: str,
        *,
        moments: MomentsBrief | None = None,
        outcomes: Sequence[BusinessOutcome] = (),
        goal: str | None = None,
        setting: CallSetting | None = None,
    ) -> dict[str, Any]:
        self.read, self.setting = transcript, setting
        lines = transcript.split("\n")
        return {
            **self.answer,
            "moments": [
                {
                    "line": 1 + next(n for n, line in enumerate(lines) if line.endswith(said)),
                    "kind": kind,
                    "label": "",
                    "importance": 3,
                }
                for kind, said in self.moments
            ],
        }


async def _page(
    monkeypatch: pytest.MonkeyPatch, lines: Lines, model: _Model
) -> tuple[UUID, UUID, CallDetailOut]:
    monkeypatch.setattr(fake_engine, "SAMPLE_TURNS", lines)
    monkeypatch.setattr(extraction_module, "get_extractor", lambda: model)
    tenant_id, execution_id, call_id = await _completed_call("after27")
    await _run_pipeline(tenant_id, call_id, execution_id)
    async with tenant_session(tenant_id) as session:
        return tenant_id, call_id, await crm.get_call(session, call_id)


async def test_a_caller_who_will_ring_us_is_not_rung(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAILS IF: "I will call again tomorrow", then "I will do it myself", is a call back asked
    for: "Needs you", the mark in the call, a step for the owner, or a call booked to them."""
    will_call = "sir ప్రస్తుతానికి పెట్టేయండి మళ్ళీ call చేస్తాను నేను రేపు."
    model = _Model(
        {
            "summary": "The caller asked to go on tomorrow.",
            "next_step": "Call them back tomorrow when they are ready.",
            "next_step_by": "business",
            "outcome_tag": "needs_you",
            "callback_requested": True,
            "requested_callback_date": datetime.now(UTC).date().isoformat(),
        },
        [("callback_agreed", will_call)],
    )
    tenant_id, call_id, page = await _page(monkeypatch, THEY_WILL_CALL, model)
    assert page.outcome_tag == "answered"
    assert page.callback is None and not page.callback_requested
    assert (page.next_step, page.next_step_by) == ("They will call when they need to.", "caller")
    assert page.moments == []
    booked = await _scalar(
        tenant_id, "SELECT count(*) FROM scheduled_callbacks WHERE source_call_id = :c", c=call_id
    )
    assert booked == 0
    # The reading is told, so its summary need not guess.
    assert model.setting is not None and model.setting.caller_will_call


async def test_enough_put_the_phone_down_is_no_booking(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAILS IF: the second call reads as it did: a booking agreed, questions unanswered on a
    "hello" and on "who are you?", a caller who hung up early, or a call the owner owes them."""
    asked_time = "అది కాదు అండి అసలు. time ఎంతండి?"
    model = _Model(
        {
            "summary": "The agent called to help with the app. The caller ended the call.",
            "next_step": "Call them back to check if they need more help with the app.",
            "next_step_by": "business",
            "outcome_tag": "hung_up_early",
            "callback_requested": False,
        },
        [
            ("could_not_answer", asked_time),
            ("could_not_answer", "apps అన్న తర్వాత అసలు. ఎవరు మీరు?"),
            ("could_not_answer", "hello."),
            ("booking_agreed", "చాల్లే ఇంకా phone పెట్టి."),
        ],
    )
    _tenant_id, _call_id, page = await _page(monkeypatch, PUT_IT_DOWN, model)
    # The time they asked for was not told in the next line: that one is true.
    assert [(m.kind, m.turn_idx) for m in page.moments] == [
        ("could_not_answer", _at(PUT_IT_DOWN, asked_time))
    ]
    assert page.outcome_tag == "answered"
    assert (page.next_step, page.next_step_by) == (None, "nobody")


async def test_the_phone_companys_message_is_shown_as_theirs_and_read_by_nobody(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = _Model({"summary": "s", "outcome_tag": "answered"}, [])
    _tenant_id, _call_id, page = await _page(monkeypatch, PUT_IT_DOWN, model)
    assert "voicemail" not in model.read and model.read.startswith("caller: hello")
    assert [t.phone_company for t in page.transcript] == [True] + [False] * (len(PUT_IT_DOWN) - 1)
    assert page.transcript[0].text.startswith("Being forwarded"), "kept, never dropped"
    assert page.status == "completed"


# --- the phone company's message -------------------------------------------------------------


def test_only_what_comes_before_a_person_is_the_recording() -> None:
    split = (
        ("caller", "Being forwarded to voicemail."),
        ("agent", "Hello, this is Asha."),
        ("caller", "When you have finished recording, you may hang up."),
        ("caller", "Hello?"),
        ("caller", "Please record your message, I am driving."),
    )
    lines = [(n, speaker, said) for n, (speaker, said) in enumerate(split)]
    assert recorded_lines(lines) == {0, 2}
    assert [t.idx for t in without_recordings(_turns(split))] == [1, 3, 4]
    assert extractor_transcript(_turns(split[:1])) == ""


def test_the_recordings_own_hang_up_is_not_the_callers() -> None:
    """The recording says "you may hang up", which undid a call back the person then asked for."""
    asked = _turns((("caller", RECORDING), ("agent", OPENING), ("caller", "I am driving")))
    reading = ExtractionOutput(
        callback_requested=True, next_step="Call them back", next_step_by="business"
    )
    assert as_the_caller_said(reading, asked) == reading


# --- who rings whom --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "మళ్ళీ call చేస్తాను",
        "నేను తర్వాత phone చేస్తాను",
        "मैं बाद में call करूंगा",
        "நான் அப்புறம் call பண்றேன்",
        "I will call you tomorrow",
    ],
)
def test_the_english_word_in_a_sentence_of_another_language_is_heard(said: str) -> None:
    assert caller_will_call(_turns((("agent", OPENING), ("caller", said))))


@pytest.mark.parametrize(
    ("answer", "theirs"),
    [("నేనే చేస్తాను", True), ("I will do it myself", True), ("ఐదు గంటలకు", False), ("సరే", False)],
)
def test_what_time_shall_i_call_is_our_offer(answer: str, theirs: bool) -> None:
    lines = (
        ("caller", "మళ్ళీ call చేస్తాను"),
        ("agent", "రేపు ఏ సమయంలో కాల్ చేయమంటారు?"),
        ("caller", answer),
    )
    assert caller_will_call(_turns(lines)) is theirs


def test_i_will_do_it_myself_is_about_a_call_only_after_our_offer() -> None:
    lines = (("agent", "ఆ బటన్ ప్రెస్ చెయ్యండి."), ("caller", "నేనే చేస్తాను"))
    assert not caller_will_call(_turns(lines))


@pytest.mark.parametrize(
    "said",
    ["phone పెట్టేయండి", "చాల్లే ఇంకా phone పెట్టి.", "cut చేసి.", "call cut చేయండి", "call बंद कर दो"],
)
def test_put_the_phone_down_is_heard_in_mixed_letters(said: str) -> None:
    assert asks_to_end_call(said) and not asks_another_call(said)


@pytest.mark.parametrize("said", ["phone పెట్టి వస్తాను", "phone లో ఉన్నాను"])
def test_what_the_caller_does_with_a_phone_is_no_order(said: str) -> None:
    assert not asks_to_end_call(said)


def _owed(**over: Any) -> ExtractionOutput:
    values: dict[str, Any] = {"next_step": "Call them back.", "next_step_by": "business"}
    return ExtractionOutput(**{**values, **over})


def test_a_call_back_the_business_does_owe_stands() -> None:
    """FAILS IF: ending the call takes away what the agent promised or left unanswered."""
    promised = _turns((("agent", "We will call you back with it."), ("caller", "Cut the call.")))
    assert as_the_caller_said(_owed(), promised) == _owed()
    missed = (
        ("caller", "What does it cost?"),
        ("agent", "I don't know."),
        ("caller", "Cut the call."),
    )
    assert as_the_caller_said(_owed(), _turns(missed)) == _owed()
    rings_too = (*missed[:2], ("caller", "I will call you if I need it."))
    assert as_the_caller_said(_owed(), _turns(rings_too)) == _owed(), "the price is still owed"
    nothing = _turns((("agent", "Is the app open?"), ("caller", "Cut the call.")))
    assert as_the_caller_said(_owed(), nothing).next_step_by == "nobody"
    other = _owed(next_step="Send the refund.")
    assert as_the_caller_said(other, nothing) == other


def test_a_call_back_taken_out_takes_its_mark_with_it() -> None:
    marks = [
        MomentCandidate(line=1, kind="callback_agreed"),
        MomentCandidate(line=2, kind="complaint"),
    ]
    out = as_the_caller_said(_owed(callback_requested=True, moments=marks), _turns(THEY_WILL_CALL))
    assert [m.kind for m in out.moments] == ["complaint"]


# --- marks the words contradict --------------------------------------------------------------


@pytest.mark.parametrize(
    ("before", "said"),
    [
        ("Shall I book it for tomorrow at five?", "Yes, do that."),
        ("రేపు పది గంటలకు బుక్ చేయమంటారా?", "సరే అండి"),
        ("क्या कल का अपॉइंटमेंट कर दूं?", "हाँ ठीक है"),
        ("Your table is for 7:30, all right?", "ok"),
        # Letters of a language the list has no words of: nothing is told from them.
        ("আমি কি এটা করে দেব?", "হ্যাঁ"),
    ],
)
def test_a_booking_somebody_spoke_of_keeps_its_mark(before: str, said: str) -> None:
    lines = _turns((("agent", before), ("caller", said)))
    assert not contradicted("booking_agreed", 1, lines)


def test_a_booking_nobody_spoke_of_does_not() -> None:
    lines = _turns((("agent", "Can you hear me?"), ("caller", "Yes yes.")))
    assert contradicted("booking_agreed", 1, lines)


def test_a_mark_stored_before_is_judged_when_it_is_shown() -> None:
    lines = PUT_IT_DOWN
    stored = [
        {"kind": kind, "turn_idx": _at(lines, said), "source": "model", "label": "x"}
        for kind, said in (
            ("booking_agreed", "చాల్లే ఇంకా phone పెట్టి."),
            ("could_not_answer", "అది కాదు అండి అసలు. time ఎంతండి?"),
            ("complaint", RECORDING),
        )
    ]
    shown = field_backed(
        stored,
        captured=(),
        caller_turns={n for n, (speaker, _said) in enumerate(lines) if speaker == "caller"},
        turn_texts={n: said for n, (_speaker, said) in enumerate(lines)},
    )
    assert [m["kind"] for m in shown] == ["could_not_answer"]


# --- questions left open ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        "hello.",
        "hello hello",
        "hello మీ voice రావట్లేదండి",
        "లేదు లేదు వినిపించట్లేదండి.",
        "hello నా voice వినబడుతుందా",
        "I can't hear you",
        "Hello, can you hear me?",
        "आवाज़ नहीं आ रही",
    ],
)
def test_a_word_about_the_line_asks_nothing_of_the_business(said: str) -> None:
    assert about_the_line(said)
    lines = [RedactedTurn("caller", said), RedactedTurn("agent", "Yes, go on.")]
    assert detect_gaps(lines, unanswered=[(0, 1)]) == []


@pytest.mark.parametrize(
    "said",
    [
        "I can't hear you. What does it cost?",
        "Hello, I need an appointment.",
        "hello, price ఎంత?",
        "Is there a voice option?",
        "okay",
    ],
)
def test_anything_beside_it_is_said_to_the_business(said: str) -> None:
    assert not about_the_line(said)


def test_who_is_this_is_answered_by_who_it_is_and_by_nothing_else() -> None:
    opening = "Hi, this is Asha calling from Kiran Traders. Is it a good time?"
    for reply, still_open in (
        ("I am Asha, from Kiran Traders.", False),
        ("Is the app open on your phone?", True),
        ("I don't know, this is Asha from Kiran Traders.", True),
    ):
        lines = _turns((("agent", opening), ("caller", "Who are you?"), ("agent", reply)))
        assert left_open(lines, 1) is still_open, reply
        assert left_open(lines, 2) is still_open, "named by the agent's line"


# --- what the call came to -------------------------------------------------------------------


def _facts(**over: Any) -> CallFacts:
    values: dict[str, Any] = {
        "status": "completed",
        "duration_s": 310,
        "caller_turns": 20,
        "callback_booked": False,
        "handoff_outcome": None,
        "hint": "hung_up_early",
        "callback_requested": False,
        "out_of_scope": False,
        "next_step_by": "nobody",
        "talked": True,
    }
    return CallFacts(**{**values, **over})


def test_a_long_talk_is_never_hung_up_early() -> None:
    assert derive_outcome(_facts()) == "answered"
    assert derive_outcome(_facts(next_step_due=True, next_step_by="business")) == "needs_you"
    assert derive_outcome(_facts(talked=False)) == "hung_up_early"


def test_hellos_are_no_talk(monkeypatch: pytest.MonkeyPatch) -> None:
    said = ["hello", "Who is this?", "hello?", "I can't hear you", "Wrong number", "No"]
    assert not talked_through(said)
    monkeypatch.setattr(get_settings(), "hung_up_early_max_answers", 2)
    assert talked_through(said)


# --- the mistakes and their state ------------------------------------------------------------

POINT = "Press the green button at the top and fill in your details."


def _deaf(*after: tuple[str, str]) -> Lines:
    return (
        ("agent", "Hello, this is Asha."),
        ("caller", "Tell me."),
        ("agent", POINT),
        ("caller", "hello?"),
        ("agent", "Can you hear me?"),
        ("caller", "I can't hear you."),
        *after,
    )


def test_the_last_point_told_again_to_somebody_who_cannot_hear_is_right() -> None:
    """FAILS IF: what the call loop does on purpose, its last point once more and then a goodbye,
    is counted as the same line said again or a goodbye to somebody still asking."""
    lines = _deaf(
        ("agent", POINT),
        ("caller", "hello?"),
        ("agent", "I will let you go. Bye."),
        ("caller", "hello"),
    )
    found = mistakes_in(_turns(lines), language="en-IN")
    assert not {"said_again", "goodbye_while_asking"} & found.keys()


def test_said_a_third_time_or_to_somebody_who_hears_it_is_still_a_mistake() -> None:
    thrice = (
        *_deaf()[:5],
        *(("caller", "hello?"), ("agent", POINT), ("caller", "hello?"), ("agent", POINT)),
    )
    assert mistakes_in(_turns(thrice), language="en-IN")["said_again"] == 8
    heard = (*_deaf()[:3], ("caller", "Okay."), ("agent", POINT))
    assert mistakes_in(_turns(heard), language="en-IN")["said_again"] == 4
    rounds = [t for _ in range(3) for t in (("caller", "hello."), ("agent", "నా మాట వినిపిస్తోందా అండి?"))]
    assert "said_again" in mistakes_in(_turns((*_deaf()[:3], *rounds)), language="te-IN")


def test_ok_before_a_question_is_nothing_to_do() -> None:
    """FAILS IF: "OK. When you open the app, do you see the login?" counts as a step and "is it
    done?" in one turn, which both calls were shown for."""
    ok = "మంచిది అండి. యాప్ ఓపెన్ చేసినప్పుడు మీకు లాగిన్ స్క్రీన్ కనిపిస్తుందా అండి?"
    assert asks_done_too_soon(ok) is None
    assert asks_done_too_soon("యాప్ ఓపెన్ చేయండి. ఓపెన్ అయ్యిందా?") is not None
    assert "asked_done_too_soon" not in mistakes_in(_turns(THEY_WILL_CALL), language="te-IN")


@pytest.mark.parametrize(
    ("state", "since", "shown"),
    [
        ("agent_watching", 0, "watching"),
        ("agent_fixed", 0, "agent_repaired"),
        ("agent_fixed", 1, "watching"),
        ("agent_unseen", 1, "unseen"),
    ],
)
async def test_nothing_is_called_fixed_before_calls_show_it(
    monkeypatch: pytest.MonkeyPatch, state: str, since: int, shown: str
) -> None:
    """FAILS IF: a rule that has only just gone in, or one a call has shown the mistake after,
    reads "Fixed in your agent"."""

    async def listed(_session: Any, _agent_id: UUID) -> list[AgentMistake]:
        now = datetime.now(UTC)
        return [
            AgentMistake(
                kind="said_again",
                label="l",
                instead="i",
                calls=2,
                calls_since_fix=since,
                last_seen_at=now,
                last_call_id=None,
                fixed_at=now,
                state=state,  # type: ignore[arg-type]
                clean_calls=0,
                can_undo=False,
                found_in_script=False,
                fix_holder=None,
                fix_holder_name=None,
                fix_waiting=False,
            )
        ]

    monkeypatch.setattr(call_mistakes, "agent_mistakes", listed)
    assert await mistake_statuses(None, UUID(int=1)) == {"said_again": shown}  # type: ignore[arg-type]


# --- what the reading is asked ---------------------------------------------------------------


def test_the_reading_is_told_who_will_call_and_only_then() -> None:
    spec = ExtractionSchemaSpec(fields=[])
    plain = build_extraction_prompt(spec, "caller: hello")
    told = build_extraction_prompt(spec, "caller: hello", caller_will_call=True)
    assert "they said THEY will call" in told and "they said THEY will call" not in plain
    marked = build_extraction_prompt(spec, "caller: hello", moments=MomentsBrief())
    assert "Never for saying THEY will" in marked and "said to talk again later" not in marked
