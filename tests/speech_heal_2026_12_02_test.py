"""The healer fixes an agent's speech habits in its own call rules (D-1089).

Founder, 2 Dec 2026, on an agent's "Mistakes on real calls": the habits stacked as "Our team
is fixing this" and nothing fixed them. These tests hold the loop that does: the words of
each habit read off the agent's own calls (English, Telugu and Hindi, invented businesses),
the block composed within its budget and carried last in the call rules, applied, watched,
kept or put back, and the words the owner reads at each step. The database tests mint their
own organisations and assert only on their own ids.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.agents import call_mistakes, speech_heal
from apps.api.agents.call_mistakes import StoredTurn
from apps.api.agents.service import _load_agent
from apps.api.agents.speech_habits import CallTurns, habits_in
from apps.api.agents.speech_heal import Habits, Phrase, Swap, Tally
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import speech_heal as worker
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from whyb_shared.engine import (
    AgentConfig,
    call_instructions,
)
from whyb_shared.spoken_style import style_for


def _call(*replies: str, names: Sequence[str] = ()) -> CallTurns:
    """A call whose agent opens, then answers each caller line with one of `replies`."""
    turns = [StoredTurn(0, "agent", "Welcome, this is the front desk.")]
    for reply in replies:
        turns.append(StoredTurn(len(turns), "caller", "Okay, go on."))
        turns.append(StoredTurn(len(turns), "agent", reply))
    return CallTurns(turns=turns, names=tuple(names))


ALL = speech_heal.HABIT_KINDS

# --- reading the words ---------------------------------------------------------------------


def test_english_habits_are_read_off_the_agents_own_calls() -> None:
    first = _call(
        "Sure, we can start next Monday, is that okay with you?",
        "Can our designer visit your home this week?",
        "Hello sir, open the Gallery (Photos) app on your phone now please.",
        "Sure, the paint samples come with the designer.",
        "Can our designer visit your home this week?",
        names=["Ravi Kumar"],
    )
    second = _call(
        "Sure, the first visit costs nothing at all, is that okay with you?",
        "Hello sir, tap the Gallery (Photos) app and pick the room please.",
        "Can our designer visit your home this week?",
        "Ravi, the colours are ready for your hall, is that okay with you?",
        names=["Asha"],
    )
    found = habits_in([first, second], language="en-IN", kinds=ALL)
    assert found.openers[0] == Phrase("sure", 3)
    assert Phrase("okay with you", 3) in found.closers
    assert found.lines == (Phrase("Can our designer visit your home this week", 1),)
    assert [p.text for p in found.brackets] == ["(Photos)"]
    assert found.greetings and found.greetings[0].text.lower().startswith("hello")
    # The name on a call's lead is never quoted, even as the words a reply opened with.
    assert all("ravi" not in p.text.lower() for p in (*found.openers, *found.lines))


def test_a_phrase_said_on_one_call_is_never_the_agents_habit() -> None:
    once = _call(
        "Sure, our designer can visit your home this week.",
        "Sure, our designer can visit your home this week.",
        "Sure, we start Monday.",
    )
    found = habits_in([once], language="en-IN", kinds=ALL)
    assert found.openers == () and found.lines == ()


def test_ai_recording_and_redacted_phrases_never_reach_the_block() -> None:
    calls = [
        _call(
            "I am an AI assistant from Bluebird Travels, here to help.",
            "This call is recorded so we can serve you better today.",
            "Your number [phone ••42] is noted with us for the booking.",
            "I am an AI assistant from Bluebird Travels, here to help.",
            "This call is recorded so we can serve you better today.",
            "Your number [phone ••42] is noted with us for the booking.",
        )
        for _ in range(2)
    ]
    found = habits_in(calls, language="en-IN", kinds=ALL)
    assert found.lines == ()


def test_telugu_openers_and_textbook_words() -> None:
    style = style_for("te-IN")
    assert style is not None and style.word_swaps, "the Telugu spoken-style list is empty"
    formal, spoken = style.word_swaps[0]
    calls = [
        _call(
            "సరే అండి, మీ ఇంటికి మా డిజైనర్ వస్తారు.",
            f"సరే అండి, {formal} చెప్పండి.",
            "సరే అండి, సోమవారం మొదలుపెడదాం.",
        ),
        _call("సరే అండి, ధర చెప్తాను.", f"{formal} ఇప్పుడు చెప్పండి."),
    ]
    found = habits_in(calls, language="te-IN", kinds=ALL)
    assert found.openers[0].text == "సరే అండి"
    assert Swap(formal, spoken, 2) in found.words


def test_hindi_openers_and_a_statement_said_twice() -> None:
    calls = [
        _call(
            "ठीक है जी, हमारे शिक्षक कल आएंगे।",
            "ठीक है जी, कक्षा सोमवार से शुरू होगी।",
            "हमारे शिक्षक कल आपके घर आएंगे।",
            "हमारे शिक्षक कल आपके घर आएंगे।",
        ),
        _call("ठीक है जी, फीस मैं बताता हूं।", "हमारे शिक्षक कल आपके घर आएंगे।"),
    ]
    found = habits_in(calls, language="hi-IN", kinds=ALL)
    assert found.openers[0] == Phrase("ठीक है जी", 3)
    # A statement is a fact of the business, which a rule would go on saying after it changed.
    assert found.lines == ()


def test_only_the_kinds_asked_for_are_read() -> None:
    calls = [_call("Sure, yes.", "Sure, fine.", "Sure, done."), _call("Sure, okay.")]
    found = habits_in(calls, language="en-IN", kinds={"brackets"})
    assert found == Habits()


# --- the rule from the agent's own words -------------------------------------------------------

HABITS = Habits(
    openers=(Phrase("sure", 9), Phrase("very good", 4), Phrase("okay sir", 2)),
    closers=(Phrase("okay with you", 5),),
    lines=(Phrase("Our designer can visit your home this week.", 3),),
    words=(Swap("kindly", "please", 2),),
    brackets=(Phrase("(Photos)", 2),),
    greetings=(Phrase("Hello sir", 2),),
)


def test_the_rule_names_each_habit_once_in_plain_words() -> None:
    rule, kept = speech_heal.words_rule(HABITS, 2000)
    assert kept == HABITS == Habits.from_json(HABITS.as_json())
    assert "Never start a reply with “sure”, “very good”, “okay sir”." in rule
    assert "“kindly” (say “please”)" in rule


def test_over_budget_the_least_used_words_go_first() -> None:
    full, _ = speech_heal.words_rule(HABITS, 2000)
    rule, kept = speech_heal.words_rule(HABITS, len(full) - 10)
    assert len(rule) <= len(full) - 10
    assert kept.openers == HABITS.openers[:2]
    tight, kept = speech_heal.words_rule(HABITS, 60)
    assert len(tight) <= 60 and tight
    assert speech_heal.words_rule(Habits()) == ("", Habits())


def test_the_rules_are_said_once_under_one_opening() -> None:
    block = speech_heal.compose(["Say less.", " Say less. ", "", "Ask once."])
    assert block == f"{speech_heal.BLOCK_LEAD} Say less. Ask once."
    assert speech_heal.compose([]) == ""


def _cfg(**kw: object) -> AgentConfig:
    return AgentConfig(
        tenant_id="t",
        agent_id="a",
        name="Front desk",
        direction="inbound",
        system_prompt="Help.",
        opening_line="",
        **kw,
    )  # type: ignore[arg-type]


def test_the_block_rides_last_in_the_call_rules_and_nowhere_else() -> None:
    plain = call_instructions(_cfg())
    block = speech_heal.compose([speech_heal.words_rule(HABITS)[0]])
    with_block = call_instructions(_cfg(speech_habits=block))
    assert with_block == f"{plain} {block}"
    assert "speech_habits" not in _cfg(speech_habits=block).model_dump()


# --- the watch -----------------------------------------------------------------------------


def test_tally_counts_calls_of_the_mistake_and_rows_no_rule_is_against() -> None:
    found = speech_heal.tally(
        [["same_opening", "stalled"], [], ["said_again", "same_opening"]],
        ["same_opening"],
        beside=["said_again"],
    )
    assert found == Tally(calls=3, kinds={"same_opening": 2}, other=1)


BEFORE = Tally(calls=8, kinds={"same_opening": 6}, other=4)


def _verdict(after: Tally, before: Tally = BEFORE) -> speech_heal.Verdict | None:
    return speech_heal.verdict(
        "same_opening",
        before,
        after,
        enough_calls=8,
        fixed_max_calls=1,
        worse_per_100_calls=50,
        chance_percent=10,
    )


def test_each_verdict() -> None:
    assert _verdict(Tally(calls=8, kinds={"same_opening": 1}, other=4)) == "fixed"
    # Back is back, however few calls have been counted.
    assert _verdict(Tally(calls=2, kinds={"same_opening": 2})) == "came_back"
    assert _verdict(Tally(calls=7, kinds={"same_opening": 1})) is None
    assert _verdict(Tally(calls=8, other=9)) == "worse"


def test_a_rule_is_not_harmful_because_the_one_call_before_it_was_clean() -> None:
    """One clean call, then eight with the agent's usual other mistakes: that says nothing of the
    rule, and taking it out brings back the mistake it repaired."""
    one_clean_call = Tally(calls=1, kinds={"same_opening": 1}, other=0)
    assert _verdict(Tally(calls=8, other=6), one_clean_call) == "fixed"
    assert _verdict(Tally(calls=8, other=20), one_clean_call) == "worse"
    assert _verdict(Tally(calls=8, other=20), Tally(kinds={"same_opening": 1})) == "fixed"


# --- against the database ------------------------------------------------------------------


@pytest.fixture
def _on(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "engine", "bolna")
    monkeypatch.setattr(settings, "healer_enabled", True)
    monkeypatch.setattr(settings, "healer_paused_playbooks", "")
    monkeypatch.setattr(settings, "healer_shadow_playbooks", "")
    monkeypatch.setattr(settings, "speech_heal_min_calls", 2)
    monkeypatch.setattr(settings, "speech_heal_watch_calls", 3)
    monkeypatch.setattr(settings, "speech_heal_fixed_max_calls", 0)
    monkeypatch.setattr(settings, "speech_heal_worse_per_100_calls", 50)
    monkeypatch.setattr(settings, "speech_heal_block_max_chars", 600)
    monkeypatch.setattr(settings, "speech_heal_calls_read", 20)


async def _agent() -> tuple[UUID, UUID]:
    created = await create_org_with_receptionist(
        name="Meghna Interiors",
        slug=f"speech-{uuid.uuid4().hex[:10]}",
        vertical_template="local_services",
        billing_email=None,
        language="en-IN",
        created_by=None,
    )
    return UUID(str(created["id"])), UUID(str(created["agent_id"]))


async def _real_call(
    tenant_id: UUID,
    agent_id: UUID,
    started: datetime,
    replies: Sequence[str],
    kinds: Sequence[str],
) -> UUID:
    call_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', "
                "'completed', :s, now(), now())"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "e": f"bolna:{call_id.hex}",
                "s": started,
            },
        )
        for turn in _call(*replies).turns:
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted, created_at, updated_at) VALUES (:id, :t, :c, :i, :sp, :x, "
                    ":x, now(), now())"
                ),
                {
                    "id": uuid7(),
                    "t": tenant_id,
                    "c": call_id,
                    "i": turn.idx,
                    "sp": turn.speaker,
                    "x": turn.text,
                },
            )
    await call_mistakes.record_call_mistakes(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        call_started_at=started,
        found=dict.fromkeys(kinds, 2),
    )
    return call_id


HABIT_REPLIES = (
    "Sure, our designer can visit your home this week.",
    "Sure, we can start next Monday at ten.",
    "Sure, the first visit costs nothing at all.",
)


async def _seed_habit(tenant_id: UUID, agent_id: UUID) -> None:
    now = datetime.now(UTC)
    for minutes in (40, 30):
        await _real_call(
            tenant_id, agent_id, now - timedelta(minutes=minutes), HABIT_REPLIES, ["same_opening"]
        )


async def _put_in(tenant_id: UUID, agent_id: UUID, kind: str = "same_opening") -> None:
    async with tenant_session(tenant_id) as session:
        assert await speech_heal.put_in(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            kind=kind,
            rule=speech_heal.Rule("Start with the point itself.", "ready", "ready:1"),
            engine="bolna",
            baseline=Tally(),
            proof=None,
        )


async def _due_agent() -> tuple[UUID, UUID]:
    tenant_id, agent_id = await _agent()
    await _seed_habit(tenant_id, agent_id)
    return tenant_id, agent_id


@pytest.mark.rls
async def test_the_sweep_queues_each_due_agent_once_an_hour(
    _on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(worker, "AGENTS_PER_TICK", 1_000_000)
    tenant_id, agent_id = await _agent()
    await _seed_habit(tenant_id, agent_id)
    now = datetime.now(UTC)
    await worker._sweep(now)
    await worker._sweep(now)
    async with tenant_session(tenant_id) as session:
        queued = (
            await session.execute(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = :j "
                    "AND payload->>'agent_id' = :a"
                ),
                {"j": worker.AGENT_JOB, "a": str(agent_id)},
            )
        ).scalar_one()
    assert queued == 1


@pytest.mark.rls
async def test_agents_past_the_most_a_sweep_queues_have_their_turn(
    _on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    agents = {str((await _due_agent())[1]) for _ in range(3)}
    now = datetime.now(UTC)
    everybody = int((await worker._sweep(now)).split()[0].removeprefix("due="))
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM outbox_messages WHERE job = :j"), {"j": worker.AGENT_JOB}
        )
    monkeypatch.setattr(worker, "AGENTS_PER_TICK", 1)
    for hour in range(1, everybody + 1):
        await worker._sweep(now + timedelta(hours=hour))
    async with untenanted_session() as session:
        queued = (
            await session.execute(
                text("SELECT DISTINCT payload->>'agent_id' FROM outbox_messages WHERE job = :j"),
                {"j": worker.AGENT_JOB},
            )
        ).scalars()
        assert agents <= set(queued)


@pytest.mark.rls
@pytest.mark.parametrize("engine", ["bolna", "pipecat"])
async def test_an_agent_on_our_call_rules_is_healed(
    _on: None, monkeypatch: pytest.MonkeyPatch, engine: str
) -> None:
    monkeypatch.setattr(get_settings(), "engine", engine)
    assert (await worker._sweep(datetime.now(UTC))).startswith("due=")


@pytest.mark.rls
async def test_off_on_an_engine_without_our_call_rules(
    _on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "engine", "fake")
    assert await worker._sweep(datetime.now(UTC)) == "skipped:call_rules_off"


@pytest.mark.rls
async def test_another_client_reads_no_rule(_on: None) -> None:
    tenant_id, agent_id = await _agent()
    other_tenant, _other_agent = await _agent()
    await _put_in(tenant_id, agent_id)
    async with tenant_session(other_tenant) as session:
        rows = (await session.execute(text("SELECT count(*) FROM agent_speech_heals"))).scalar_one()
        assert rows == 0
        assert await speech_heal.live_block(session, agent_id=agent_id) == ""
    async with tenant_session(tenant_id) as session:
        assert (
            await session.execute(text("SELECT count(*) FROM agent_speech_heals"))
        ).scalar_one() == 1
        loaded = await _load_agent(session, tenant_id, agent_id)
        assert loaded["speech_habits"] == await speech_heal.live_block(session, agent_id=agent_id)
        # One rule against one mistake at a time: the second finds the first and changes nothing.
        again = await speech_heal.put_in(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            kind="same_opening",
            rule=speech_heal.Rule("Open differently.", "ready", "ready:2"),
            engine="bolna",
            baseline=Tally(),
            proof=None,
        )
        assert again is None


@pytest.mark.rls
async def test_the_call_page_says_who_has_each_mistake(_on: None) -> None:
    from apps.api.crm import service as crm

    tenant_id, agent_id = await _agent()
    started = datetime.now(UTC) - timedelta(minutes=10)
    call_id = await _real_call(
        tenant_id, agent_id, started, HABIT_REPLIES, ["same_opening", "stalled"]
    )
    await _put_in(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        found, _script = await crm._call_mistakes_out(
            session,
            call_id,
            agent_id=agent_id,
            campaign_id=None,
            inbound_line_id=None,
            started_at=started,
        )
    assert {m.kind: m.fix for m in found} == {
        "same_opening": "watching",
        "stalled": "needs_pip",
    }
