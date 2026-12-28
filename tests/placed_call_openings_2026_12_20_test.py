"""A call we place never opens as one we answer, and it says why it rings (D-1170).

The founder's call back of 20 Dec 2026 was placed through an Inbound line whose voice otherwise
only places calls. It opened with the line's own greeting, "how can I help you?", and the person
answered "you rang me and you are asking me?".
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, get_args
from uuid import UUID

import pytest
from apps.api.agents import service as agents_service
from apps.api.agents.service import dial_first_words
from apps.api.callbacks import service as callbacks
from apps.api.crm import service as crm
from apps.api.crm.why_call import BROKE_OFF
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.api.follow_ups import runner
from apps.api.inbound import lines
from apps.api.inbound.publish import put_line_live
from apps.workers import opening_line
from apps.workers import opening_notices as weave_worker
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.call_notices_holders_test import _jobs, _script
from tests.callback_dispatch_test import _daytime as _daytime
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import _tick
from tests.follow_ups_support import publish
from whyb_shared.announcements import is_announcement, is_screening, recorded_lines
from whyb_shared.call_script import CallScript, compile_call_script
from whyb_shared.engine import (
    CALL_REASON_MAX,
    CALLER_LEADS,
    EARLIER_CALL_RULE,
    OPENING_CONTINUES_RULE,
    PLACED_CALL_HELLO_RULE,
    START_OF_CALL_HEADER,
    AgentConfig,
    CallContext,
    call_reason_value,
    engine_prompt_layers,
    with_why,
)
from whyb_shared.languages import LANGUAGES
from whyb_shared.opening_notices import NONE_SAID
from whyb_shared.spoken_style import (
    CallWhy,
    PublishedEntry,
    PublishedLanguage,
    install_published,
    opening_in,
    why_line_in,
)

pytestmark = pytest.mark.anyio

GREETING = "Hello, Pedal Works. How can I help you today?"
#: What an answered call's greeting asks, in none of the calls below.
ASKED_AS_ANSWERED = "How can I help"
SUMMARY = "They want the red cycle and asked if it comes in a small size."


def _row(direction: str, language: str = "en-IN", *, script: CallScript | None = None) -> Any:
    script = script or CallScript(opening_line=GREETING)
    return {
        "direction": direction,
        "name": "Asha",
        "language_primary": language,
        "business_name": "Pedal Works",
        "prompt": compile_call_script(script),
        "ai_disclosure_line": "I am an AI assistant.",
        "ai_disclosure_enabled": False,
        "recording_notice_line": "This call is recorded.",
        "recording_notice_enabled": False,
        "caller_memory_notice_line": "",
        "caller_memory_enabled": False,
    }


# --- which opening -------------------------------------------------------------------------


@pytest.mark.parametrize("language", list(LANGUAGES))
@pytest.mark.parametrize("direction", ["inbound", "outbound", "both"])
@pytest.mark.parametrize("lead_name", [None, "Ravi"])
def test_no_call_placed_through_an_inbound_line_opens_with_its_greeting(
    direction: str, language: str, lead_name: str | None
) -> None:
    said = dial_first_words(
        _row(direction, language),
        test_call=False,
        call_is_recorded=True,
        lead_name=lead_name,
        through_line=True,
    )
    assert said and ASKED_AS_ANSWERED not in said
    answered = opening_in(language, "inbound")
    assert answered is None or answered.split(",")[-1] not in said


@pytest.mark.parametrize("test_call", [False, True])
@pytest.mark.parametrize("language", ["en-IN", "te-IN", "ta-IN"])
def test_an_agent_that_only_answers_never_greets_the_person_it_rings(
    language: str, test_call: bool
) -> None:
    said = dial_first_words(_row("inbound", language), test_call=test_call, call_is_recorded=True)
    assert said and ASKED_AS_ANSWERED not in said


def test_a_line_opens_its_own_calls_with_its_own_line_and_the_notices() -> None:
    own = "Hi, this is Asha from Pedal Works. Is now a good time to talk?"
    row = _row("outbound", script=CallScript(opening_line=GREETING, outbound_opening_line=own)) | {
        "ai_disclosure_enabled": True,
        "recording_notice_enabled": True,
    }
    said = dial_first_words(row, test_call=False, call_is_recorded=True, through_line=True)
    assert said is not None and "Is now a good time to talk?" in said
    assert "I am an AI assistant." in said and "This call is recorded." in said
    assert ASKED_AS_ANSWERED not in said


OWN = "Hi, this is Asha from Pedal Works. Is now a good time to talk?"


@pytest.mark.parametrize("why", [None, "asked", "cut_short"])
@pytest.mark.parametrize(("ai", "recording"), [(0, 0), (0, 1), (1, 0), (1, 1)])
@pytest.mark.parametrize("own", ["", OWN])
@pytest.mark.parametrize("direction", ["inbound", "outbound", "both"])
@pytest.mark.parametrize("language", ["en-IN", "te-IN", "hi-IN"])
def test_each_notice_switched_on_is_said_once_and_no_other(
    language: str, direction: str, own: str, ai: int, recording: int, why: CallWhy | None
) -> None:
    """A call back through an inbound line, whatever its line has for an opening and its reason."""
    script = CallScript(opening_line=GREETING, outbound_opening_line=own)
    row = _row(direction, language, script=script) | {
        "ai_disclosure_enabled": bool(ai),
        "recording_notice_enabled": bool(recording),
    }
    words = dial_first_words(row, test_call=False, call_is_recorded=True, through_line=True)
    said = with_why(words or "", why_line_in(language, why))
    assert said.count("I am an AI assistant.") == ai
    assert said.count("This call is recorded.") == recording
    assert said and ASKED_AS_ANSWERED not in said


def test_an_agent_that_only_places_calls_keeps_its_own_opening() -> None:
    assert dial_first_words(_row("outbound"), test_call=False, call_is_recorded=True) is None


# --- why we ring ---------------------------------------------------------------------------


def test_the_reason_goes_before_the_question_and_touches_no_notice() -> None:
    words = "I am an AI assistant. Hi from Pedal Works. Good time? This call is recorded."
    why = "You asked us to call you back."
    assert with_why(words, why) == (
        "I am an AI assistant. Hi from Pedal Works. You asked us to call you back. Good time? "
        "This call is recorded."
    )
    assert with_why("Hi from Pedal Works.", why) == f"Hi from Pedal Works. {why}"
    assert with_why(words, "") == words
    assert with_why(f"{why} Good time?", why) == f"{why} Good time?", "said once"
    long = "word " * 58 + "Good time?"
    assert with_why(long, why) == long, "more than the dial can tell the model it said"


#: The founder's own lines, approved 20 Dec 2026, letter for letter.
TELUGU_WHY: dict[CallWhy, str] = {
    "asked": "మీరు తిరిగి కాల్ చేయమన్నారు కదా, అందుకే చేస్తున్నాను.",
    "missed": "మీరు మాకు కాల్ చేశారు, అప్పుడు తీయలేకపోయాము, sorry అండి.",
    "cut_short": "ఇందాక మన కాల్ మధ్యలో కట్ అయిపోయింది, sorry అండి.",
    "follow_up": "ఇంతకుముందు మనం మాట్లాడిన విషయం గురించి కాల్ చేస్తున్నాను.",
    "new_lead": "మీరు మాకు ఎంక్వైరీ పంపారు కదా, దాని గురించి కాల్ చేస్తున్నాను.",
}


def test_every_reason_speaks_the_founders_own_telugu_line() -> None:
    assert set(TELUGU_WHY) == set(get_args(CallWhy))
    opening = dial_first_words(
        _row("outbound", "te-IN"), test_call=False, call_is_recorded=True, through_line=True
    )
    assert opening is not None
    question = opening[opening.rindex("ఇప్పుడు") :]
    for why, line in TELUGU_WHY.items():
        assert why_line_in("te-IN", why) == line
        said = with_why(opening, line)
        assert said.endswith(f"{line} {question}"), "right before the question"


def test_english_keeps_its_reasons_and_no_other_language_says_one_nobody_wrote() -> None:
    for why in get_args(CallWhy):
        assert why_line_in("en-IN", why).endswith(".")
        for language in LANGUAGES.values():
            if language.bcp47 not in ("en-IN", "te-IN", "hi-IN"):
                assert why_line_in(language.bcp47, why) == ""
    assert why_line_in("en-IN", None) == ""


def test_what_was_said_before_reaches_the_model_whole() -> None:
    note = (
        f"This is the call-back they asked for. On that call: {'a word ' * 45}. Left to do: size."
    )
    assert call_reason_value(note).endswith("Left to do: size.")
    assert len(call_reason_value("word " * 400)) <= CALL_REASON_MAX


def _start(**over: Any) -> tuple[str, str]:
    cfg = AgentConfig(
        tenant_id="t",
        agent_id="a",
        name="Asha",
        business="Pedal Works",
        direction="inbound",
        language_primary="en-IN",
        system_prompt=compile_call_script(CallScript(opening_line=GREETING)),
        opening_line="",
        call_is_recorded=True,
        **over,
    )
    layers = dict(engine_prompt_layers(cfg))
    return layers["notices"], layers["how_to_speak"]


def test_a_placed_call_says_why_once_goes_on_and_lets_the_person_lead() -> None:
    start, how = _start(places_call_backs=True)
    assert start.startswith(START_OF_CALL_HEADER)
    assert PLACED_CALL_HELLO_RULE in start and "unless your first words did" in start
    assert EARLIER_CALL_RULE in start and OPENING_CONTINUES_RULE in start
    assert how.startswith(CALLER_LEADS)
    only_answers, _how = _start()
    assert EARLIER_CALL_RULE not in only_answers and PLACED_CALL_HELLO_RULE not in only_answers


# --- the calls themselves -------------------------------------------------------------------


@pytest.fixture
def dialled(monkeypatch: pytest.MonkeyPatch, _daytime: None) -> list[CallContext]:
    seen: list[CallContext] = []
    engine = get_engine()
    start = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext) -> Any:
        seen.append(ctx)
        return await start(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    return seen


async def _line_voiced_by_a_caller(language: str = "en-IN") -> tuple[UUID, UUID, UUID]:
    """A live Inbound line whose agent elsewhere only places calls, as on the founder's account."""
    tenant_id, agent_id = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE agents SET name = 'Asha', direction = 'outbound', "
                "language_primary = :lang, languages_extra = '{}' WHERE id = :a"
            ),
            {"a": agent_id, "lang": language},
        )
        line_id = await lines.create_line(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Front desk", created_by=None
        )
        await lines.save_script(session, line_id, CallScript(opening_line=GREETING), author="owner")
    await put_line_live(tenant_id=tenant_id, line_id=line_id)
    return tenant_id, agent_id, line_id


async def _earlier_call(
    tenant_id: UUID, agent_id: UUID, line_id: UUID, phone: str, **over: Any
) -> UUID:
    call_id = uuid7()
    values = {
        "direction": "inbound",
        "status": "completed",
        "outcome": "answered",
        "summary": SUMMARY,
        "next_step": "Tell them if the small size is in stock.",
        "ending": None,
        "lead": None,
    } | over
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, inbound_line_id, lead_id, "
                "engine_call_id, direction, from_e164, to_e164, status, outcome_tag, summary, "
                "next_step, next_step_by, ending, created_at, updated_at) VALUES (:id, :t, :a, "
                ":l, :lead, :e, :direction, :p, '+914000000000', :status, :outcome, :summary, "
                ":next_step, 'business', CAST(:ending AS jsonb), now(), now())"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "l": line_id,
                "e": f"fake-{call_id}",
                "p": phone,
                **values,
            },
        )
    return call_id


def _phone() -> str:
    return f"+9198{uuid.uuid4().int % 10**8:08d}"


async def _book(
    tenant_id: UUID, agent_id: UUID, phone: str, *, source: UUID | None, key: str | None = None
) -> None:
    async with tenant_session(tenant_id) as session:
        await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=source,
            source_execution_id=key or f"exec_{uuid.uuid4().hex}",
            lead_id=None,
            phone_e164=phone,
            requested_at=datetime.now(UTC) - timedelta(minutes=1),
            booked_at=datetime.now(UTC),
            note="the small red cycle",
            language=None,
        )


async def test_a_call_back_asked_for_on_a_lines_call_says_so_and_knows_what_was_said(
    dialled: list[CallContext],
) -> None:
    tenant_id, agent_id, line_id = await _line_voiced_by_a_caller()
    phone = _phone()
    source = await _earlier_call(tenant_id, agent_id, line_id, phone)
    await _book(tenant_id, agent_id, phone, source=source)

    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1

    ctx = dialled[0]
    assert ctx.opening is not None and ASKED_AS_ANSWERED not in ctx.opening
    assert "You asked us to call you back." in ctx.opening
    assert ctx.context_note is not None
    assert "the call-back they asked for" in ctx.context_note
    assert "the small red cycle" in ctx.context_note and SUMMARY in ctx.context_note
    assert "Left to do: Tell them if the small size is in stock." in ctx.context_note
    assert call_reason_value(ctx.context_note) == ctx.context_note, "none of it is cut"


@pytest.mark.parametrize("published", [False, True])
async def test_a_telugu_call_back_says_why_it_rings_in_the_founders_words(
    dialled: list[CallContext], published: bool
) -> None:
    """In the opening the dial is given, also where he has published words of his own for Telugu."""
    tenant_id, agent_id, line_id = await _line_voiced_by_a_caller("te-IN")
    phone = _phone()
    source = await _earlier_call(tenant_id, agent_id, line_id, phone)
    await _book(tenant_id, agent_id, phone, source=source)
    swap = {"formal": "zzqword", "spoken": "send", "in_prompt": False, "in_speech": True}
    mine = {("swap", "zzqword"): PublishedEntry(swap, approved=True)}
    try:
        if published:
            install_published({"te-IN": PublishedLanguage(entries=mine)})
        assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    finally:
        install_published(None)
    opening = dialled[0].opening
    assert opening is not None
    why = TELUGU_WHY["asked"]
    assert why in opening and opening.index(why) < opening.rindex("?")


async def test_a_call_back_the_business_arranged_claims_nothing_about_the_person(
    dialled: list[CallContext],
) -> None:
    tenant_id, agent_id, _line_id = await _line_voiced_by_a_caller()
    key = f"{callbacks.CLIENT_SCHEDULE_PREFIX}{uuid7()}"
    await _book(tenant_id, agent_id, _phone(), source=None, key=key)

    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1

    ctx = dialled[0]
    assert ctx.opening and ASKED_AS_ANSWERED not in ctx.opening
    assert "asked" not in ctx.opening and "The business arranged" in (ctx.context_note or "")


@pytest.mark.parametrize(
    ("ended", "said", "told"),
    [
        (
            {"status": "no_answer", "outcome": "missed", "summary": None, "next_step": None},
            "You called us and we could not take your call.",
            "They rang us and we did not take their call.",
        ),
        ({}, "This is about our last call with you.", SUMMARY),
        (
            {"outcome": "hung_up_early", "ending": '{"cut_short": true}'},
            "Our last call broke off before we finished.",
            BROKE_OFF,
        ),
    ],
)
async def test_a_follow_up_of_a_call_says_what_became_of_that_call(
    dialled: list[CallContext], ended: dict[str, Any], said: str, told: str
) -> None:
    tenant_id, agent_id, line_id = await _line_voiced_by_a_caller()
    phone = _phone()
    await publish(
        tenant_id,
        name="Call them back",
        trigger={"kind": "call_ended"},
        steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id), "retries": 0}],
    )
    call_id = await _earlier_call(tenant_id, agent_id, line_id, phone, **ended)
    async with tenant_session(tenant_id) as session:
        started = await runner.start_for_call(session, tenant_id=tenant_id, call_id=call_id)
        assert started
    for run_id in started:
        await runner.drive(tenant_id, run_id)

    assert (await _tick(tenant_id))["dialled"] == 1

    ctx = dialled[0]
    assert ctx.opening and said in ctx.opening and ASKED_AS_ANSWERED not in ctx.opening
    assert ctx.context_note and told in ctx.context_note
    assert "asked for" not in ctx.context_note, "a missed caller asked for nothing"


async def test_call_again_after_our_fault_says_the_last_call_broke_off() -> None:
    tenant_id, agent_id, line_id = await _line_voiced_by_a_caller()
    phone, lead_id = _phone(), uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, "
                "created_at, updated_at) VALUES (:i, :t, :a, :p, 'webhook', 'new', now(), now())"
            ),
            {"i": lead_id, "t": tenant_id, "a": agent_id, "p": phone},
        )
    over = {"outcome": "needs_you", "ending": '{"cut_short": true}', "lead": lead_id}
    call_id = await _earlier_call(tenant_id, agent_id, line_id, phone, **over)
    async with tenant_session(tenant_id) as session:
        plan = await crm.plan_callback(session, call_id)
    assert plan.why == "cut_short"
    assert plan.context_note.startswith("Our fault cut") and SUMMARY in plan.context_note
    assert "Left to do:" in plan.context_note


async def test_a_campaign_opening_also_says_they_asked(dialled: list[CallContext]) -> None:
    """The holder's own opening, an agent's that only places calls, with the reason in it."""
    tenant_id, agent_id, _line_id = await _line_voiced_by_a_caller()
    async with tenant_session(tenant_id) as session:
        await agents_service.dispatch_call(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            lead_id=None,
            phone_e164=_phone(),
            opening_line="Hi, Asha from Pedal Works about your service. Good time to talk?",
            why="asked",
        )
    assert dialled[0].opening is not None
    assert "You asked us to call you back. Good time to talk?" in dialled[0].opening


# --- a line's own opening for the calls it places --------------------------------------------


async def test_a_live_line_has_its_placed_opening_written_once_and_saved(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, line_id = await _line_voiced_by_a_caller()
    jobs = [job for job in await _jobs(tenant_id) if job["holder_id"] == str(line_id)]
    assert len(jobs) == 1 and jobs[0]["only_missing"] is True
    asked: list[str] = []

    async def answers(request: str, _instruction: str, *, parse: Any, **_kw: Any) -> Any:
        asked.append(request)
        line = {
            "opening_line": f"{{{{lead_name}}}}, this is {name} from {business}. Can we talk now?"
        }
        written = parse(line)
        assert written is not None
        return SimpleNamespace(value=written, capability=None, earlier=(), model=None)

    async def no_meter(_tenant_id: UUID, _spends: Any) -> None:
        return None

    async with tenant_session(tenant_id) as session:
        name, business = (
            await session.execute(
                text(
                    "SELECT a.name, o.name FROM agents a JOIN organizations o "
                    "ON o.id = a.tenant_id WHERE a.id = :a"
                ),
                {"a": agent_id},
            )
        ).one()
    monkeypatch.setattr(opening_line, "ask_json", answers)
    monkeypatch.setattr(weave_worker, "_meter", no_meter)

    assert await weave_worker.weave_holder_opening_notices({}, jobs[0]) == "woven"

    assert len(asked) == 1 and opening_line.LINE_PLACED_TASK in asked[0]
    script = await _script(tenant_id, "inbound_lines", line_id)
    assert (
        script.outbound_opening_line
        == f"{{{{lead_name}}}}, this is {name} from {business}. Can we talk now?"
    )
    assert script.opening_line == GREETING, "its greeting is not touched"
    assert script.opening_notices.before == "" and NONE_SAID.ai == script.opening_notices.ai
    assert await weave_worker.weave_holder_opening_notices({}, jobs[0]) == "stale"
    later = [job for job in await _jobs(tenant_id) if job["holder_id"] == str(line_id)]
    assert later == jobs, "putting it live asks for nothing more"


# --- recordings ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("heard", "recording"),
    [
        ("కాల్ హస్ బీన్ ఫార్వర్డెడ్ టు వాయిస్ మెయిల్.", True),
        ("Your call has been forwarded to voice mail.", True),
        ("The person you\N{RIGHT SINGLE QUOTATION MARK}re trying to reach is not available.", True),
        ("Hello?", False),
        ("హలో.", False),
        ("Can you leave me your number?", False),
        ("", False),
    ],
)
def test_a_phone_companys_recording_is_told_from_a_person(heard: str, recording: bool) -> None:
    assert is_announcement(heard) is recording


@pytest.mark.parametrize(
    ("heard", "screening"),
    [
        ("Hi, if you record your name and reason for calling, I'll see.", True),
        ("I\N{RIGHT SINGLE QUOTATION MARK}ll see if this person is available.", True),
        ("Who is calling? What is your name?", False),
        ("Why are you calling me?", False),
        ("Please record your message after the tone.", False),
        ("Hello?", False),
    ],
)
def test_a_phone_that_screens_its_calls_is_told_from_a_person(heard: str, screening: bool) -> None:
    assert is_screening(heard) is screening
    assert not (screening and is_announcement(heard)), "its owner may still come on"
    assert recorded_lines([(0, "caller", heard), (1, "caller", "Yes?")]) == (
        {0} if screening or is_announcement(heard) else set()
    )
