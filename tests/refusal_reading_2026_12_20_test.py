"""What a call in which the caller said no is read as, and what an agent rung back knows (D-1172).

The founder's call of 20 Dec 2026, 7:02 pm: he rang back a call of ours he had cut, asked who we
were, said he did not want it and said "cut the call". The call page read "Hung up early, before
saying what they wanted", "Asked to be called back" and "went through every step of the script".
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm import service as crm
from apps.api.crm.caller_lookup import WHEN_TO_SAY_IT, caller_variables
from apps.api.crm.outcomes import CallFacts, derive_outcome
from apps.api.crm.review_words import progress_sentence, summary_where
from apps.api.crm.step_progress import StepProgress, StepReading, StepState
from apps.api.db.session import tenant_session
from apps.api.inbound import today
from apps.api.ingest.lead_policy import retry_still_wanted
from apps.workers import extraction as extraction_module
from apps.workers.after_call_callbacks import as_the_caller_said
from apps.workers.moments import field_backed, model_moments
from apps.workers.redaction import redact
from sqlalchemy import text
from tests.after_call_quality_test import _Runner
from tests.agent_lifecycle_test import _tenant
from tests.follow_ups_runs_test import _call, _lead, _phone
from tests.inbound_today_test import _line
from tests.pipeline_audit_test import _completed_call, _run_pipeline
from tests.pipeline_audit_test import _stub_storage as _stub_storage
from whyb_shared.call_script import substitute_variables
from whyb_shared.ends_call import asks_another_call, asks_to_end_call
from whyb_shared.engine import (
    EARLIER_CALLS_VARIABLE,
    WE_RANG_LINE,
    WE_RANG_VARIABLE,
    AgentConfig,
    compose_engine_prompt,
)
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import (
    ExtractionOutput,
    MomentCandidate,
    RefusalReason,
    build_extraction_prompt,
    corrected_moment_kind,
)
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken

pytestmark = pytest.mark.anyio

WHO_ARE_YOU = "ఆ. ఏంటి అసలు మీరు ఎవరు? నాకు ఫోన్ చేశారు, నేను కట్ చేశాను."
NOT_INTERESTED = "లేదు యాక్చువల్లీ నాకు ఇంట్రెస్ట్ లేదండి, నాకు అవసరం లేదు అది."
CUT_IT = "కట్ చేయండి కాల్."


def _turns(*caller: str) -> list[TranscriptTurn]:
    out: list[TranscriptTurn] = []
    for line in caller:
        for speaker, said in (("agent", "Yes."), ("caller", line)):
            out.append(TranscriptTurn(call_id="c", idx=len(out), speaker=speaker, text=said))  # type: ignore[arg-type]
    return out


# --- "cut the call" is not "call me back" ---------------------------------------------------


@pytest.mark.parametrize(
    "said",
    [
        CUT_IT,
        "కాల్ కట్ చేసేయండి",
        "call cut cheyandi",
        "Cut the call.",
        "please hang up",
        "End this call now",
        "फ़ोन काट दो",
        "कॉल बंद कर दीजिए",
        "போன் கட் பண்ணுங்க",
        "ಫೋನ್ ಕಟ್ ಮಾಡಿ",
        "കോൾ കട്ട് ചെയ്യൂ",
        "फोन ठेवा",
    ],
)
def test_asking_for_the_call_to_end_asks_for_no_other(said: str) -> None:
    assert asks_to_end_call(said) and not asks_another_call(said)


@pytest.mark.parametrize(
    "said",
    [
        WHO_ARE_YOU,
        NOT_INTERESTED,
        "Don't cut the call",
        "The call got cut",
        "I will hang up",
        "కట్ చేయకండి",
        "Call me back tomorrow",
        "రేపు కాల్ చేయండి",
    ],
)
def test_telling_of_a_cut_call_or_asking_for_one_is_not_that(said: str) -> None:
    assert not asks_to_end_call(said)


def test_cut_it_now_and_call_me_tomorrow_still_asks() -> None:
    for said in ("Cut the call, call me tomorrow", "కట్ చేయండి, రేపు కాల్ చేయండి"):
        assert asks_to_end_call(said) and asks_another_call(said)


def _moment(said: str, label: str = "Caller asked to be called back") -> list[dict[str, Any]]:
    turns = _turns(said)
    return model_moments(
        [MomentCandidate(line=2, kind="callback_agreed", field=None, label=label, importance=2)],
        line_turns=turns,
        field_labels={},
        redact=lambda text: redact(text).text,
        captured=(),
    )


def test_the_call_page_marks_no_call_back_on_cut_the_call() -> None:
    assert _moment(CUT_IT) == []
    assert [m["kind"] for m in _moment("రేపు కాల్ చేయండి")] == ["callback_agreed"]


def test_a_mark_stored_before_is_not_shown_either() -> None:
    stored = [{"kind": "callback_agreed", "turn_idx": 1, "source": "model", "label": "x"}]
    shown = field_backed(stored, captured=(), caller_turns={1}, turn_texts={1: CUT_IT})
    assert shown == []
    asked = field_backed(stored, captured=(), caller_turns={1}, turn_texts={1: "call me later"})
    assert asked == stored


def test_a_label_that_says_the_call_was_to_end_is_not_a_call_back() -> None:
    assert corrected_moment_kind("callback_agreed", "Caller asked to end the call") is None
    assert corrected_moment_kind("callback_agreed", "Asked to hang up") is None
    for label in ("Asked to be called back", "Ends the call, wants to talk again later"):
        assert corrected_moment_kind("callback_agreed", label) == "callback_agreed"


def test_the_model_is_told_both() -> None:
    from whyb_shared.extraction import ExtractionSchemaSpec

    prompt = build_extraction_prompt(ExtractionSchemaSpec(fields=[]), "caller: hello")
    assert 'hang up THIS call ("cut the call")' in prompt
    assert "Never when the caller said no" in prompt


# --- a call back nobody asked for -----------------------------------------------------------


def _read(refusal: RefusalReason | None = None, **over: Any) -> ExtractionOutput:
    values: dict[str, Any] = {
        "summary": "s",
        "next_step": "Call them back",
        "next_step_by": "business",
        "callback_requested": True,
        "refusal_reason": refusal,
    }
    return ExtractionOutput(**{**values, **over})


def test_a_no_beats_a_vague_call_back_reading() -> None:
    out = as_the_caller_said(_read("not_interested"), _turns(WHO_ARE_YOU, NOT_INTERESTED, CUT_IT))
    assert not out.callback_requested
    assert (out.next_step, out.next_step_by) == ("", "nobody")
    # The reading missed the refusal: the words still ask for the end and for nothing else.
    assert not as_the_caller_said(_read(), _turns(CUT_IT)).callback_requested


def test_call_them_back_beside_a_no_is_nobodys_to_do() -> None:
    out = as_the_caller_said(
        _read("not_interested", callback_requested=False), _turns(NOT_INTERESTED)
    )
    assert (out.next_step, out.next_step_by) == ("", "nobody")
    kept = _read("not_interested", callback_requested=False, next_step="Send the refund")
    assert as_the_caller_said(kept, _turns(NOT_INTERESTED)) == kept


@pytest.mark.parametrize(
    ("reading", "said"),
    [
        (_read("busy_now"), "Not now, call me tomorrow"),
        (_read("not_interested"), "ఇప్పుడు వద్దు, రేపు కాల్ చేయండి"),
        (_read("busy_now"), "I am busy, cut the call"),
        (_read("price", requested_callback_date="2026-12-22"), "Too costly. Tuesday maybe."),
        (_read(), "I am driving"),
        (_read("wants_person"), "Let me talk to somebody"),
    ],
)
def test_a_call_back_they_did_ask_for_stands(reading: ExtractionOutput, said: str) -> None:
    assert as_the_caller_said(reading, _turns(said)) == reading


# --- what the call came to ------------------------------------------------------------------


def _facts(**over: Any) -> CallFacts:
    values: dict[str, Any] = {
        "status": "completed",
        "duration_s": 67,
        "caller_turns": 5,
        "callback_booked": False,
        "handoff_outcome": None,
        "hint": "hung_up_early",
        "callback_requested": False,
        "out_of_scope": False,
        "next_step_by": "nobody",
        "refused": True,
    }
    return CallFacts(**{**values, **over})


def test_a_caller_who_said_no_was_dealt_with() -> None:
    assert derive_outcome(_facts()) == "answered"
    assert derive_outcome(_facts(hint=None)) == "answered"
    assert derive_outcome(_facts(hint="needs_you")) == "answered"
    assert derive_outcome(_facts(duration_s=9, caller_turns=1)) == "answered"


def test_what_outranks_a_no() -> None:
    assert derive_outcome(_facts(callback_booked=True)) == "call_back_booked"
    assert derive_outcome(_facts(callback_requested=True)) == "needs_you"
    assert derive_outcome(_facts(status="no_answer")) == "missed"
    assert derive_outcome(_facts(handoff_outcome="connected")) == "transferred"
    step = {"next_step_due": True, "next_step_by": "business"}
    assert derive_outcome(_facts(**step)) == "needs_you", "a refund is still owed"


def test_a_real_hang_up_reads_as_before() -> None:
    assert derive_outcome(_facts(refused=False)) == "hung_up_early"
    assert derive_outcome(_facts(refused=False, duration_s=9, caller_turns=1)) == "hung_up_early"
    assert derive_outcome(_facts(caller_turns=0, duration_s=9)) == "hung_up_early"


async def test_the_whole_reading_files_a_no_as_dealt_with_and_books_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    runner = _Runner(
        {
            "summary": "They do not want the app.",
            "next_step": "Call them back",
            "next_step_by": "business",
            "outcome_tag": "hung_up_early",
            "callback_requested": True,
            "refusal_reason": "not_interested",
        }
    )
    monkeypatch.setattr(extraction_module, "get_extractor", lambda: runner)
    tenant_id, execution_id, call_id = await _completed_call("refused")
    await _run_pipeline(tenant_id, call_id, execution_id)
    async with tenant_session(tenant_id) as session:
        detail = await crm.get_call(session, call_id)
    assert detail.outcome_tag == "answered"
    assert detail.callback is None and not detail.callback_requested
    assert not detail.next_step


async def _ended(
    tenant_id: UUID, call_id: UUID, refusal: str | None, *, line_id: UUID | None = None
) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET refusal_reason = :r, inbound_line_id = :l, started_at = now() "
                "WHERE id = :c"
            ),
            {"r": refusal, "l": line_id, "c": call_id},
        )


@pytest.mark.parametrize(
    ("refusal", "rung"), [("not_interested", False), ("busy_now", True), (None, True)]
)
async def test_nobody_who_said_no_is_rung_again_on_a_call_read_before(
    refusal: str | None, rung: bool
) -> None:
    """A call stored as a hang-up beside its refusal: no reader that rings people takes it so."""
    tenant_id, agent_id, _token = await _tenant()
    line_id = await _line(tenant_id, agent_id)
    lead_id, phone = await _lead(tenant_id, agent_id)
    call_id = await _call(
        tenant_id, agent_id, lead_id=lead_id, phone=phone, outcome="hung_up_early"
    )
    await _ended(tenant_id, call_id, refusal, line_id=line_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET direction = 'both' WHERE id = :a"), {"a": agent_id}
        )
        owed = (await today.owed(session, line_id))[1]
        wanted = await retry_still_wanted(
            session,
            lead_id=lead_id,
            phone_e164=phone,
            booked_at=datetime.now(UTC) - timedelta(minutes=5),
        )
        if rung:
            assert (await crm.plan_callback(session, call_id)).phone_e164 == phone
        else:
            with pytest.raises(ProblemError) as refused:
                await crm.plan_callback(session, call_id)
            assert refused.value.code == "callback_not_needed"
    assert [row.call_id for row in owed] == ([call_id] if rung else [])
    assert wanted == ("dial" if rung else "answered")


# --- where the call got to ------------------------------------------------------------------


def _progress(*states: StepState) -> StepProgress:
    names = ("Identify Need", "Install App", "Closing")
    return StepProgress(
        steps=tuple(StepReading(n, names[n - 1], state) for n, state in enumerate(states, start=1))
    )


def test_the_sentence_and_the_step_list_agree() -> None:
    call = _progress("not_reached", "not_reached", "reached")
    said = "The call got as far as step 3 of 3, Closing, without steps 1 and 2."
    assert progress_sentence(call) == said
    stored = "They do not need the app. The call went through every step of the script."
    assert summary_where(stored, call) == f"They do not need the app. {said}"
    assert summary_where(f"They do not need the app. {said}", call) == (
        f"They do not need the app. {said}"
    )
    assert progress_sentence(_progress("not_reached", "reached", "reached")) == (
        "The call got as far as step 3 of 3, Closing, without step 1."
    )


def test_every_step_is_said_only_when_every_step_shows_done() -> None:
    every = "The call went through every step of the script."
    assert progress_sentence(_progress("reached", "reached", "reached")) == every
    assert progress_sentence(_progress("reached", "not_needed", "reached")) == every
    assert progress_sentence(_progress("reached", "unclear", "reached")) == (
        "The call got as far as step 3 of 3, Closing."
    )


# --- a person ringing back a call of ours ---------------------------------------------------


async def _known(tenant_id: UUID, agent_id: UUID, phone: str) -> dict[str, str]:
    async with tenant_session(tenant_id) as session:
        return await caller_variables(session, agent_id=agent_id, phone_e164=phone, recall=True)


async def test_the_agent_knows_we_rang_them_and_whether_they_took_it() -> None:
    tenant_id, agent_id, _token = await _tenant()
    phone = _phone()
    assert WE_RANG_VARIABLE not in await _known(tenant_id, agent_id, phone)
    call = {"lead_id": None, "phone": phone, "direction": "outbound"}
    await _call(tenant_id, agent_id, **call, status="completed")  # type: ignore[arg-type]
    assert "they answered" in (await _known(tenant_id, agent_id, phone))[WE_RANG_VARIABLE]
    await _call(tenant_id, agent_id, **call, status="no_answer")  # type: ignore[arg-type]
    known = await _known(tenant_id, agent_id, phone)
    told = known[WE_RANG_VARIABLE]
    assert "not answered" in told and told.endswith(WHEN_TO_SAY_IT)
    assert len(told) <= 150 and phone[-10:] not in told
    # Memory is off: what was said on a call is not told, only that we rang.
    assert EARLIER_CALLS_VARIABLE not in known

    other_tenant, other_agent, _token = await _tenant()
    assert WE_RANG_VARIABLE not in await _known(other_tenant, other_agent, phone)


async def test_it_is_told_why_and_only_for_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, agent_id, _token = await _tenant()
    phone = _phone()
    await _call(tenant_id, agent_id, lead_id=None, phone=phone, status="no_answer")
    ours = await _call(
        tenant_id, agent_id, lead_id=None, phone=phone, status="busy", direction="outbound"
    )

    async def booked(source: str) -> str:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE scheduled_callbacks SET last_call_id = NULL WHERE last_call_id = :c"),
                {"c": ours},
            )
            await session.execute(
                text(
                    "INSERT INTO scheduled_callbacks (id, tenant_id, agent_id, "
                    "source_execution_id, phone_e164, requested_at, booked_at, status, "
                    "last_call_id, settled_at, created_at, updated_at) VALUES (:i, :t, :a, :e, "
                    ":p, now(), now(), 'completed', :c, now(), now(), now())"
                ),
                {
                    "i": uuid.uuid4(),
                    "t": tenant_id,
                    "a": agent_id,
                    "e": source,
                    "p": phone,
                    "c": ours,
                },
            )
        return (await _known(tenant_id, agent_id, phone))[WE_RANG_VARIABLE]

    assert "because they had rung us" in await booked(f"follow-up:{uuid.uuid4()}:s1:0")
    assert "about the enquiry they sent" in await booked(f"lead-ingest:{uuid.uuid4()}")
    assert "as they had asked" in await booked(f"exec_{uuid.uuid4()}")

    monkeypatch.setattr(get_settings(), "caller_rang_recently_hours", 1)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET created_at = now() - interval '2 hours' WHERE id = :c"),
            {"c": ours},
        )
    assert WE_RANG_VARIABLE not in await _known(tenant_id, agent_id, phone)


@pytest.mark.parametrize(
    ("said", "yes", "pushes"),
    [
        (
            "Who are you? You rang me.",
            "This is Asha from Pedal Works, yes, we rang you about the enquiry you sent.",
            "Do you want the brakes or the gears checked?",
        ),
        (
            WHO_ARE_YOU,
            "Pedal Works నుండి Asha మాట్లాడుతున్నాను అండి, మీరు పంపిన enquiry గురించి కాల్ చేశాం.",
            "మీరు Android ఫోన్ వాడుతున్నారా లేక iPhone వాడుతున్నారా అండి?",
        ),
    ],
)
async def test_told_that_we_rang_it_says_so_and_puts_nothing_behind_it(
    said: str, yes: str, pushes: str
) -> None:
    """D-1171 and D-1172 on one call: the call's own line gives the agent the answer, and the turn
    still holds the answer alone."""
    tenant_id, agent_id, _token = await _tenant()
    phone = _phone()
    await _call(
        tenant_id, agent_id, lead_id=None, phone=phone, status="completed", direction="outbound"
    )
    known = await _known(tenant_id, agent_id, phone)
    cfg = AgentConfig(
        tenant_id=str(tenant_id),
        agent_id=str(agent_id),
        name="Asha",
        business="Pedal Works",
        direction="inbound",
        language_primary="en-IN",
        system_prompt="1. Install App: have them open the browser and tap Install.",
        opening_line="Hello, this is Asha from Pedal Works. How can I help you?",
    )
    prompt = substitute_variables(compose_engine_prompt(cfg), {**known})
    assert f"We rang: {known[WE_RANG_VARIABLE]}" in prompt
    assert "After who, why, what for or a doubt: no question or task." in prompt

    watch = SpeechWatch(SpeechRules(), language="en-IN")
    spoken = [Spoken("agent", cfg.opening_line), Spoken("caller", said)]
    note = watch.note(spoken)
    assert note is not None and "answer just that" in note.text
    gate = watch.reply(spoken)
    heard = [line for sentence in (yes, pushes) for line in gate.offer(sentence)]
    assert [*heard, *gate.close()] == [yes]


def test_the_label_names_the_value() -> None:
    assert WE_RANG_LINE == "We rang: {{rang}}"
