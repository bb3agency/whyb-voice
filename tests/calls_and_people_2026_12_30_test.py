"""Calls and the people on them, as the founder approved on 30 Dec 2026 (D-1359)."""

from __future__ import annotations

import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents.business_fit import business_fit
from apps.api.appointments import service as bookings
from apps.api.crm.attention import hot_leads
from apps.api.crm.caller_lookup import WHEN_TO_SAY_IT, caller_variables
from apps.api.crm.lead_definition import WAITING_FOR_US_SQL
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.healer import health, incidents
from apps.api.tenancy.own_words import save_own_words
from apps.workers import healer, healer_watch
from apps.workers.step_writer import frame_request, step_request
from sqlalchemy import text
from tests.business_fit_agents_test import _helpline_copy, _seed
from tests.dynamic_script_writer_2026_11_29_test import PLAN, _ask
from tests.healer_flow_test import _call, _org
from tests.one_caller_walk_2026_12_25_test import _our_loop_selected, place
from tests.own_call_loop_test import CALLER, Place, carrier, loop, rings
from whyb_shared.call_script import OUTBOUND_OPENING_HEADER
from whyb_shared.engine import (
    CALL_NUMBER_RULE,
    CONFIDENTIALITY_MARKER,
    TRUTHFUL_ANSWER_MARKER,
    WE_RANG_VARIABLE,
    WITHHELD_NUMBER_RULE,
    placed_call_first_words,
)
from whyb_shared.opening_notices import first_words_disclose

__all__ = ["_our_loop_selected", "carrier", "loop", "place"]

pytestmark = pytest.mark.rls

HIDDEN = "Caller number hidden: yes"


# --- 1. a caller who withheld their number ---------------------------------------------------


@pytest.mark.parametrize("shown", ["anonymous", "+266696687"])
async def test_an_agent_is_told_the_caller_withheld_their_number(
    place: Place, loop: httpx.AsyncClient, shown: str
) -> None:
    prompt = (await rings(loop, place.e164, caller=shown))["system_prompt"]
    assert WITHHELD_NUMBER_RULE in prompt
    # After the rule that says it has their number, and before the last word of the instructions.
    assert prompt.index(CALL_NUMBER_RULE) < prompt.index(WITHHELD_NUMBER_RULE)
    assert prompt.index(WITHHELD_NUMBER_RULE) < prompt.index(CONFIDENTIALITY_MARKER)
    assert prompt.index(TRUTHFUL_ANSWER_MARKER) < prompt.index(HIDDEN)
    assert "266696687" not in prompt


async def test_a_caller_whose_number_shows_reads_as_before(
    place: Place, loop: httpx.AsyncClient
) -> None:
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    assert WITHHELD_NUMBER_RULE not in prompt and "number hidden" not in prompt
    assert CALL_NUMBER_RULE in prompt


# --- 2. somebody rings back about a played message -------------------------------------------


MESSAGE = (
    "The clinic is closed on Friday for the festival. If your visit is on Friday, please come on "
    "Saturday at the same time instead. Our phone is answered from nine in the morning, and the "
    "chemist next door stays open."
)
MAIN_TASK = "Ask whether they still have the pain"


async def _played_to_the_caller(place: Place, *, status: str, words: str | None) -> None:
    """The last call this business made to `CALLER` played a campaign's message, or, with no
    `words`, one that is on file nowhere any more."""
    async with tenant_session(place.tenant) as session:
        campaign, message = uuid.uuid4(), uuid.uuid4() if words else None
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, purpose, "
                "plays_message, status, created_at, updated_at) VALUES (:c, :t, :a, 'Closed', "
                "'service', :task, true, 'running', now(), now())"
            ),
            {"c": campaign, "t": place.tenant, "a": place.agent, "task": MAIN_TASK},
        )
        if message:
            await session.execute(
                text(
                    "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source, state, "
                    "body, audio_key, seconds, created_at, updated_at) VALUES (:m, :t, :c, "
                    "'typed', 'ready', :words, 'k', 9, now(), now())"
                ),
                {"m": message, "t": place.tenant, "c": campaign, "words": words},
            )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "campaign_id, played_message_id, played_s, status, created_at, updated_at) VALUES "
                "(:i, :t, :a, 'x-' || :i, 'outbound', :p, :c, :m, 9, :s, "
                "now() - interval '1 hour', now())"
            ),
            {
                "i": uuid.uuid4(),
                "t": place.tenant,
                "a": place.agent,
                "p": CALLER,
                "c": campaign,
                "m": message,
                "s": status,
            },
        )


@pytest.mark.parametrize(
    ("status", "why"),
    [("completed", "we played them a message"), ("no_answer", "to play them a message")],
)
async def test_an_agent_rung_back_about_a_message_knows_what_it_said(
    place: Place, loop: httpx.AsyncClient, status: str, why: str
) -> None:
    await _played_to_the_caller(place, status=status, words=MESSAGE)
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    [line] = [ln for ln in prompt.splitlines() if ln.startswith("We rang: ")]
    assert f'{why}. The message: "{MESSAGE}". {WHEN_TO_SAY_IT}' in line
    assert MAIN_TASK not in prompt


async def test_with_no_words_on_file_it_knows_only_that_a_message_was_played(
    place: Place, loop: httpx.AsyncClient
) -> None:
    await _played_to_the_caller(place, status="completed", words=None)
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    assert f"we played them a message. {WHEN_TO_SAY_IT}" in prompt
    assert MAIN_TASK not in prompt


async def test_a_call_the_agent_talked_on_is_still_told_by_its_task(place: Place) -> None:
    await _played_to_the_caller(place, status="completed", words=MESSAGE)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE calls SET played_s = NULL, played_message_id = NULL WHERE to_e164 = :p"),
            {"p": CALLER},
        )
        known = await caller_variables(session, agent_id=place.agent, phone_e164=CALLER)
    assert f"about: {MAIN_TASK}" in known[WE_RANG_VARIABLE]
    assert len(known[WE_RANG_VARIABLE]) <= 150


# --- 3. who is calling is said once ----------------------------------------------------------

BUSINESS = "शर्मा क्लिनिक"
AI_LINE = f"मैं {BUSINESS} से रिया, एआई असिस्टेंट, बात कर रही हूँ।"
RECORDED = "यह कॉल रिकॉर्ड हो रही है।"
QUESTION = "क्या अभी बात कर सकते हैं?"


def _placed(opening: str, *, ai: str = AI_LINE) -> str:
    said = placed_call_first_words(
        body=f"{OUTBOUND_OPENING_HEADER}\n{opening}\n",
        notices=f"{ai} {RECORDED}",
        ai_notice=ai,
        language="hi-IN",
        business=BUSINESS,
        agent_name="रिया",
    )
    assert first_words_disclose(said, ai_notice=ai, recording_notice=RECORDED)
    return said


def test_a_placed_call_names_the_business_once() -> None:
    said = _placed(f"नमस्ते जी, मैं {BUSINESS} से बोल रही हूँ। {QUESTION}")
    assert said == f"नमस्ते जी, {AI_LINE} {QUESTION} {RECORDED}"


def test_the_persons_name_in_that_sentence_is_still_said() -> None:
    said = _placed(f"{{{{lead_name}}}} जी, मैं {BUSINESS} से बोल रही हूँ। {QUESTION}")
    assert said.count(BUSINESS) == 1 and f"{{{{lead_name}}}} जी, {QUESTION}" in said


@pytest.mark.parametrize(
    "sentence",
    [
        # Why it calls, and a notice in the same sentence, are not said by the introduction.
        f"मैं {BUSINESS} से आपकी अपॉइंटमेंट के लिए बोल रही हूँ।",
        f"हम {BUSINESS} से बोल रहे हैं और यह कॉल रिकॉर्ड हो रही है।",
    ],
)
def test_a_sentence_that_says_more_than_the_business_stays(sentence: str) -> None:
    assert sentence in _placed(f"नमस्ते जी, {sentence} {QUESTION}")


def test_the_business_is_kept_where_the_introduction_does_not_say_it() -> None:
    sentence = f"मैं {BUSINESS} से बोल रही हूँ।"
    assert sentence in _placed(f"नमस्ते जी, {sentence} {QUESTION}", ai="मैं एक एआई असिस्टेंट हूँ।")


# --- 4. a campaign's people who end the call at once -----------------------------------------


async def _campaign(tenant_id: UUID, agent_id: UUID) -> UUID:
    campaign_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status, "
                "created_at, updated_at) VALUES (:c, :t, :a, 'Reminders', 'service', 'running', "
                "now(), now())"
            ),
            {"c": campaign_id, "t": tenant_id, "a": agent_id},
        )
    return campaign_id


async def _hung_up(
    tenant_id: UUID, agent_id: UUID, campaign_id: UUID, *, at: datetime, calls: int = 6
) -> None:
    """The campaign rang `calls` people, and each ended the call after four seconds."""
    async with tenant_session(tenant_id) as session:
        for n in range(calls):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "to_e164, campaign_id, status, started_at, duration_s, created_at, updated_at) "
                    "VALUES (:i, :t, :a, 'hung-' || :i, 'outbound', '+919000000073', :c, "
                    "'completed', :at, 4, :at, now())"
                ),
                {
                    "i": uuid.uuid4(),
                    "t": tenant_id,
                    "a": agent_id,
                    "c": campaign_id,
                    "at": at + timedelta(seconds=n),
                },
            )


async def _statuses(tenant_id: UUID) -> dict[UUID, tuple[str, bool]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT id, status, paused_by_heal_id IS NOT NULL FROM campaigns")
        )
        return {r[0]: (r[1], r[2]) for r in rows}


async def _held(tenant_id: UUID, agent_id: UUID) -> str | None:
    async with tenant_session(tenant_id) as session:
        reason = await session.scalar(
            text("SELECT inbound_silence_reason FROM agents WHERE id = :a"), {"a": agent_id}
        )
    return None if reason is None else str(reason)


async def test_a_campaign_people_hang_up_on_says_nothing_of_the_line() -> None:
    tenant_id, agent_id, _ = await _org("hung")
    campaign_id = await _campaign(tenant_id, agent_id)
    start = health.window_start(datetime.now(UTC)) - health.WINDOW
    await _hung_up(tenant_id, agent_id, campaign_id, at=start + timedelta(minutes=1))
    async with tenant_session(tenant_id) as session:
        assert await health.count_window(session, start=start) == []
        assert await health.calls_since(session, agent_id=agent_id, since=start) == (0, 0)
        assert await health.calls_since(
            session, agent_id=agent_id, since=start, campaign_id=campaign_id
        ) == (6, 6)
        [found] = await health.campaigns_hung_up_on(session, start=start, end=start + health.WINDOW)
    assert (found.agent_id, found.campaign_id) == (agent_id, campaign_id)


async def test_a_call_a_fault_of_ours_ended_still_counts_against_the_line() -> None:
    tenant_id, agent_id, _ = await _org("ours")
    campaign_id = await _campaign(tenant_id, agent_id)
    start = health.window_start(datetime.now(UTC)) - health.WINDOW
    await _hung_up(tenant_id, agent_id, campaign_id, at=start + timedelta(minutes=1))
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE calls SET ending = '{\"cut_short\": true}'"))
        assert await health.calls_since(session, agent_id=agent_id, since=start) == (6, 6)
        assert (
            await health.campaigns_hung_up_on(session, start=start, end=start + health.WINDOW) == []
        )


async def test_callers_who_hang_up_on_the_line_itself_still_count_against_it() -> None:
    tenant_id, agent_id, _ = await _org("callers")
    start = health.window_start(datetime.now(UTC)) - health.WINDOW
    for minute in range(6):
        at = start + timedelta(minutes=minute)
        await _call(tenant_id, agent_id, at=at, status="completed", seconds=4)
    async with tenant_session(tenant_id) as session:
        [mine] = await health.count_window(session, start=start)
    assert (mine.calls, mine.short_calls) == (6, 6)


@pytest.fixture
def _agent_reads_back(monkeypatch: pytest.MonkeyPatch) -> None:
    async def live(*_: object) -> tuple[str, ...]:
        return ("fake",)

    async def no_keys(*_: object) -> bool:
        return False

    async def repaired(*_: object) -> str:
        return "ok"

    async def well(*_: object) -> bool:
        return True

    monkeypatch.setattr(healer, "_live_engines", live)
    monkeypatch.setattr(healer, "_waits_for_keys", no_keys)
    monkeypatch.setattr(healer, "repair_agent_plumbing", repaired)
    monkeypatch.setattr(healer, "_reads_back_well", well)


async def _next_step(key: str) -> Any:
    """One more look of the healer's at the check."""
    async with untenanted_session() as session:
        incident = await incidents.open_for(session, key)
    assert incident is not None
    await healer._line_protection(incident)
    async with untenanted_session() as session:
        after = await incidents.read_incident(session, incident.id)
    assert after is not None
    return after


async def test_only_the_campaign_they_were_on_is_held_back(
    _agent_reads_back: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, agent_id, _ = await _org("onlyit")
    hung, other = await _campaign(tenant_id, agent_id), await _campaign(tenant_id, agent_id)
    now = datetime.now(UTC)
    latest = health.window_start(now) - health.WINDOW
    await _hung_up(tenant_id, agent_id, hung, at=latest + timedelta(minutes=1))

    async def one_pass() -> Counter[str]:
        tally: Counter[str] = Counter()
        scored = await healer._score_tenant(tenant_id, latest=latest, now=now, tally=tally)
        for verdict in scored.verdicts:
            await healer._open_for_verdict(tenant_id, verdict, tally)
        await healer._act_on_calls(tenant_id, scored, tally)
        return tally

    tally = await one_pass()
    assert tally["opened_campaign_check"] == 1 and not tally["opened_line_protection"]
    assert not (await one_pass())["opened_campaign_check"], "one check of one campaign at a time"
    key = incidents.campaign_key(agent_id, hung)

    assert (await _next_step(key)).last_outcome == "repaired"
    await _hung_up(tenant_id, agent_id, hung, at=datetime.now(UTC) + timedelta(seconds=1))
    assert (await _next_step(key)).last_outcome == "campaign_held"
    assert await _statuses(tenant_id) == {hung: ("paused", True), other: ("running", False)}
    assert await _held(tenant_id, agent_id) is None, "the business's own callers are answered"

    # It is not started again before the shortest hold is over, and then it is.
    assert (await _next_step(key)).last_outcome == "campaign_held"
    monkeypatch.setattr(healer, "MIN_HOLD", timedelta(0))
    assert (await _next_step(key)).last_outcome == "campaign_probation"
    assert (await _statuses(tenant_id))[hung] == ("running", False)

    # Again: it waits for a person, whose word starts it.
    await _hung_up(tenant_id, agent_id, hung, at=datetime.now(UTC) + timedelta(seconds=1))
    again = await _next_step(key)
    assert (again.state, again.last_outcome) == ("escalated", "campaign_held_for_person")
    assert (await _statuses(tenant_id))[hung] == ("paused", True)
    await healer.restore_by_person(again, actor_type="admin", actor_id=None)
    assert (await _statuses(tenant_id))[hung] == ("running", False)
    assert await _held(tenant_id, agent_id) is None


async def test_a_campaign_its_owner_starts_again_is_left_to_them(_agent_reads_back: None) -> None:
    tenant_id, agent_id, _ = await _org("owner")
    hung = await _campaign(tenant_id, agent_id)
    found = health.HungUpOn(agent_id=agent_id, campaign_id=hung, last_at=datetime.now(UTC))
    await healer._open_campaign_check(tenant_id, found, Counter())
    key = incidents.campaign_key(agent_id, hung)
    await _next_step(key)
    await _hung_up(tenant_id, agent_id, hung, at=datetime.now(UTC) + timedelta(seconds=1))
    await _next_step(key)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET status = 'running', paused_by_heal_id = NULL")
        )
    closed = await _next_step(key)
    assert (closed.state, closed.closed_reason) == ("resolved", "cause_gone")
    assert (await _statuses(tenant_id))[hung] == ("running", False)


async def test_somebody_ringing_back_after_ending_a_campaign_call_checks_no_line() -> None:
    tenant_id, agent_id, _ = await _org("ringback")
    campaign_id = await _campaign(tenant_id, agent_id)
    now = datetime.now(UTC)
    await _hung_up(tenant_id, agent_id, campaign_id, at=now - timedelta(minutes=5), calls=1)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, from_e164, "
                "status, started_at, duration_s, created_at, updated_at) VALUES (:i, :t, :a, "
                "'back-' || :i, 'inbound', '+919000000073', 'completed', :at, 60, :at, now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "a": agent_id, "at": now - timedelta(minutes=2)},
        )
        assert await healer_watch.repeat_callers(session) == {}
        # The same after a short call that was no campaign's: the line is looked at.
        await session.execute(text("UPDATE calls SET campaign_id = NULL"))
        assert (await healer_watch.repeat_callers(session))[agent_id].calls == 1


# --- 5. a script says the owner's own word for a caller --------------------------------------


async def test_scripts_are_written_with_the_word_the_owner_chose() -> None:
    tenant_id, _agent, _slug = await _org("guest")
    copied = _helpline_copy()
    await _seed(tenant_id, copied.model_dump(mode="json"))
    async with tenant_session(tenant_id) as session:
        before = await business_fit(session, tenant_id)
        assert (before.caller_noun, before.noun_is_owners) == (copied.caller_noun, False)
        await save_own_words(
            session, tenant_id=tenant_id, words={"person": "Guest", "people": "Guests"}
        )
        for fit in (await business_fit(session, tenant_id), await business_fit(session)):
            assert (fit.caller_noun, fit.noun_is_owners) == ("guest", True)
    ask = _ask(fit=fit)
    for request in (step_request(ask), frame_request(ask.brief, PLAN, "", "")):
        assert "It calls the people on its calls: guest. That is the owner's own word" in request
        assert f"calls: {copied.caller_noun}" not in request


async def test_a_word_for_a_list_is_never_said_to_a_caller() -> None:
    """ "Lead" names a row on the owner's screen; nobody is called one to their face."""
    tenant_id, _agent, _slug = await _org("lead")
    copied = _helpline_copy()
    await _seed(tenant_id, copied.model_dump(mode="json"))
    async with tenant_session(tenant_id) as session:
        await save_own_words(
            session, tenant_id=tenant_id, words={"person": "lead", "people": "leads"}
        )
        fit = await business_fit(session, tenant_id)
    assert (fit.caller_noun, fit.noun_is_owners) == (copied.caller_noun, False)


# --- 6. a cancelled booking hides nobody -----------------------------------------------------


async def test_somebody_whose_booking_is_cancelled_waits_again() -> None:
    tenant_id, agent_id, _ = await _org("cancelled")
    lead_id, phone = uuid.uuid4(), f"+9198{uuid.uuid4().int % 10**8:08d}"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "status_set_at, created_at, updated_at) VALUES (:l, :t, :a, :p, 'Ravi', "
                "'inbound_call', 'hot', now() - interval '1 hour', now(), now())"
            ),
            {"l": lead_id, "t": tenant_id, "a": agent_id, "p": phone},
        )

    async def waiting() -> tuple[int, int]:
        async with tenant_session(tenant_id) as session:
            counted = await session.scalar(text(f"SELECT count(*) FROM {WAITING_FOR_US_SQL} AS w"))
            return int(counted or 0), (await hot_leads(session)).total

    async def booked(days: int) -> UUID:
        starts = datetime.now(UTC) + timedelta(days=days)
        async with tenant_session(tenant_id) as session:
            row, new = await bookings.create(
                session,
                bookings.New(
                    name="Ravi",
                    phone_e164=phone,
                    starts_at=starts,
                    ends_at=starts + timedelta(minutes=30),
                    source="typed",
                ),
                tenant_id=tenant_id,
                by=bookings.SYSTEM,
            )
        assert new and row.lead_id == lead_id
        return row.id

    async def cancelled(booking: UUID) -> None:
        async with tenant_session(tenant_id) as session:
            row = await bookings.get(session, booking, lock=True)
            await bookings.cancel(session, row, tenant_id=tenant_id, by=bookings.SYSTEM)

    assert await waiting() == (1, 1)
    first, second = await booked(2), await booked(3)
    assert await waiting() == (0, 0), "the desk answered them"
    await cancelled(first)
    assert await waiting() == (0, 0), "another booking of theirs still stands"
    await cancelled(second)
    assert await waiting() == (1, 1)
