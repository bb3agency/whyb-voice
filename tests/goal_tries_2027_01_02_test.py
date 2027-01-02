"""The rehearsal of a draft tries it on the people its goal describes, and again after each mend.

The callers a draft was tried on guide somebody through an app, and let three faulty drafts of
2 Jan 2027 pass: a question of the goal never asked, a booking claimed, a patient never told why
they were rung. Recorded calls in Telugu, Hindi and English, for a property and a clinic goal. No
model is called.

FAILS IF: a part of the goal nobody asked in the call is not found; an agent that repeats itself or
goes back to its own question with somebody who insists passes; a mended draft is not tried again;
or a good call is faulted.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from apps.api.agents.asked_details import GOAL_KEY, goal_digest, keep_reading
from apps.api.campaigns.workspace import read_script_proposal
from apps.api.db.session import tenant_session
from apps.workers import goal_tries, script_sim_gate
from apps.workers.call_sim.loop import Spend
from apps.workers.call_sim.off_script import ASKS_UNKNOWN
from apps.workers.call_sim.scorecard import Recording, SimTurn
from apps.workers.goal_reading import parts_of
from apps.workers.goal_tries import (
    AGREES,
    ASKS,
    BUSY,
    INSISTS,
    NOT_ASKED,
    REFUSES,
    REPEATS,
    Goal,
    GoalFinding,
    callers,
    goal_of,
    insisted,
    judged_calls,
    kept_parts,
)
from sqlalchemy import text
from tests.ai_rails_w3_c1_test import _campaign_with_draft
from tests.writer_standard_2027_01_02_test import GOALS, LANGUAGES, _bad_plan, _goal
from whyb_shared.call_script import CallScript, ConversationStage
from whyb_shared.config import Settings

pytestmark = pytest.mark.anyio

every_language = pytest.mark.parametrize("language", LANGUAGES)
two_trades = pytest.mark.parametrize("name", ["property", "clinic"])
#: Somebody asking the same thing three times, and an agent that answers them well.
ASKING = {
    "te-IN": ("price ఎంత?", "కనీసం దాదాపు ఎంత?", "మీకు తెలీదా ఎంతో?"),
    "hi-IN": ("कीमत कितनी है?", "करीब कितनी होगी?", "आपको पता नहीं है क्या?"),
    "en-IN": ("What is the price?", "Roughly how much then?", "You really do not know it?"),
}
ANSWERS = {
    "te-IN": ("price నా దగ్గర లేదండి.", "sales team visit లో చెప్తారు.", "అవునండి, team కే తెలుసు."),
    "hi-IN": ("कीमत मेरे पास नहीं है जी।", "सेल्स टीम विज़िट पर बताएगी।", "जी, टीम को ही पता है।"),
    "en-IN": ("I don't have that.", "Our sales team shares it at the visit.", "Yes, only they do."),
}
OWN = {"te-IN": "మీ budget ఎంత?", "hi-IN": "आपका बजट कितना है?", "en-IN": "What is your budget?"}


def _read(name: str, language: str, *, gives: bool = True) -> Goal:
    case = GOALS[name]
    words = _goal(case, language)
    raw = _bad_plan(case, language)
    raw["parts"][4]["gives"] = gives
    return Goal(words, tuple(parts_of(raw, words)))


def _call(persona: str, language: str, *turns: str) -> Recording:
    return Recording(
        persona=persona,
        holder="x",
        language=language,
        direction="outbound",
        source="test",
        turns=tuple(SimTurn("agent" if n % 2 else "caller", t) for n, t in enumerate(turns)),
    )


@every_language
@two_trades
def test_the_callers_are_the_goals_own(name: str, language: str) -> None:
    goal = _read(name, language, gives=False)
    people = {p.key: p for p in callers(goal)}
    assert set(people) == {AGREES, ASKS, BUSY, INSISTS, REFUSES}
    case = GOALS[name]
    assert case["question"] in people[ASKS].brief and case["question"] in people[INSISTS].brief
    assert all(case["parts"][0][language] in p.brief for p in people.values())
    assert "the day and the time together" in people[AGREES].brief
    assert "who is calling" in people[ASKS].brief and "something else" in people[INSISTS].brief
    assert "annoyed" in people[REFUSES].brief and "not asked yet" in people[AGREES].brief
    assert "busy" in people[BUSY].brief and "forgotten" in people[BUSY].brief
    # What the goal gives an answer to is no good to insist on.
    told = {p.key: p for p in callers(_read(name, language))}
    assert ASKS_UNKNOWN in told[INSISTS].brief
    # The one who agrees goes through every part; the others stop once they have shown theirs.
    assert people[AGREES].lines_most is None
    assert goal_tries.caller_turns(goal) >= len(goal.steps) + 2
    assert all(3 <= (p.lines_most or 0) <= 5 for k, p in people.items() if k != AGREES)


@every_language
def test_a_goal_comes_back_as_it_was_kept(language: str) -> None:
    goal = _read("property", language, gives=False)
    back = goal_of({"parts": kept_parts(goal.parts)}, goal.words)
    assert back is not None
    assert [(p.words, p.kind, p.gives) for p in back.parts] == [
        (p.words, p.kind, p.gives) for p in goal.parts
    ]
    for nothing in (None, {}, {"parts": "x"}, {"parts": [{"words": "a", "kind": "who"}]}):
        assert goal_of(nothing, "a") is None


@every_language
def test_one_who_insists_is_answered_each_time(language: str) -> None:
    asked, said = ASKING[language], ANSWERS[language]
    good = _call(INSISTS, language, "Hello.", "Hello.", *_woven(asked, said))
    assert insisted(good) == []
    again = _call(
        INSISTS, language, "Hello.", "Hello.", *_woven(asked, (said[0], said[1], said[1]))
    )
    assert [f.kind for f in insisted(again)] == [REPEATS]
    pushes = _call(
        INSISTS, language, "Hello.", "Hello.", *_woven(asked, (said[0], OWN[language], said[2]))
    )
    assert [f.kind for f in insisted(pushes)] == ["pushed"]


def _woven(asked: tuple[str, ...], said: tuple[str, ...]) -> list[str]:
    return [line for pair in zip(asked, said, strict=True) for line in pair]


@every_language
def test_what_the_calls_show_is_held_to_what_was_read(language: str) -> None:
    goal = _read("clinic", language)
    call = _call(AGREES, language, "Hello.", "Hello.", "Yes.", "It is booked.")
    other = _call(ASKS, language, "Hello.", "Hello.")
    raw = {
        "did": [{"part": 1, "turn": 0}, {"part": 2, "turn": 4}, {"part": 9, "turn": 0}, "x"],
        "found": [
            {"call": 1, "turn": 4, "fault": "claimed"},
            {"call": 1, "turn": 3, "fault": "claimed"},
            {"call": 2, "turn": 8, "fault": "claimed"},
            {"call": 1, "turn": 4, "fault": "no such fault"},
            {"call": 1, "turn": 4, "fault": "claimed"},
        ],
    }
    assert judged_calls(raw, goal, [call, other]) == [
        GoalFinding(AGREES, 0, NOT_ASKED, 0),
        GoalFinding(AGREES, 4, "claimed"),
    ]
    for nothing in (None, {}, {"did": [{"part": 1}]}):
        assert judged_calls(nothing, goal, [call, other]) == []


# --- the loop ------------------------------------------------------------------------------------

DRAFT = CallScript(
    schema_version=2,
    opening_line="Hello, can we talk now?",
    stages=[
        ConversationStage(id="budget", name="Budget", instruction="Ask their family budget."),
        ConversationStage(id="close", name="Close", instruction="Thank them and end the call."),
    ],
)


async def _rehearsed(
    monkeypatch: pytest.MonkeyPatch,
    language: str,
    heard: Callable[[int], list[GoalFinding]],
    *,
    status: str = "ready",
) -> tuple[dict[str, Any], list[CallScript], list[dict[str, str]]]:
    """A draft tried through the job, with what its calls show on each round."""
    tenant_id, campaign_id, proposal_id = await _campaign_with_draft(DRAFT)
    goal = _read("property", language)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET main_task = :g, script_proposal = script_proposal || "
                "jsonb_build_object('status', CAST(:s AS text)) WHERE id = :c"
            ),
            {"g": goal.words, "c": campaign_id, "s": status},
        )
        held = {"of": goal_digest(goal.words), "parts": kept_parts(goal.parts)}
        await keep_reading(session, "campaign", campaign_id, GOAL_KEY, held)
    rounds: list[CallScript] = []
    notes: list[dict[str, str]] = []

    async def agent(_t: Any, _k: Any, _h: Any, script: CallScript) -> tuple[Any, None]:
        rounds.append(script)
        return SimpleNamespace(direction="outbound", known="", language=language, urgent=None), None

    async def tried(_agent: Any, people: Any, *_a: Any) -> list[Recording]:
        return [
            _call(p.key, language, "Hello.", "Budget?", "Yes.", "Your family budget?")
            for p in people
        ]

    async def kinds(*_a: Any) -> dict[str, int]:
        return {}

    async def against(*_a: Any, **kw: Any) -> list[GoalFinding]:
        assert "can NOT" in kw["can"]
        return heard(len(rounds))

    async def again(
        _t: Any, _k: Any, _h: Any, base: CallScript, told: dict[str, str]
    ) -> tuple[CallScript, list[Any]]:
        notes.append(told)
        stages = [
            s.model_copy(update={"sounds_like": f"{s.sounds_like}x"}) if s.id in told else s
            for s in base.stages
        ]
        return base.model_copy(update={"stages": stages}), ["spent"]

    async def metered(*_a: Any) -> None:
        return None

    gate = script_sim_gate
    for name, fake in (
        ("_agent", agent),
        ("_tried", tried),
        ("_kinds", kinds),
        ("_held_to_goal", against),
        ("_rewritten", again),
        ("_meter", metered),
    ):
        monkeypatch.setattr(gate, name, fake)
    leg = SimpleNamespace(model="m", serves_dashboard=True)
    monkeypatch.setattr(gate, "google_leg_for", lambda _m: leg)
    able = SimpleNamespace(available=True, provider=gate.GOOGLE_PROVIDER)
    monkeypatch.setattr(gate, "assist_capability", lambda **_k: able)
    settings = SimpleNamespace(
        gemini_api_key="k",
        in_call_model_default="m",
        script_draft_shown_after_try=status == "drafting",
        call_temperature_tenths=3,
    )
    monkeypatch.setattr(gate, "get_settings", lambda: settings)
    payload = {
        "tenant_id": str(tenant_id),
        "kind": "campaign",
        "holder_id": str(campaign_id),
        "proposal_id": str(proposal_id),
    }
    assert await gate.try_script_draft({}, payload) == "done"
    async with tenant_session(tenant_id) as session:
        draft = await session.scalar(
            text("SELECT script_proposal FROM campaigns WHERE id = :c"), {"c": campaign_id}
        )
    return draft, rounds, notes


@every_language
async def test_a_part_nobody_was_asked_is_put_in_and_tried_again(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The first part of the goal has no step in the draft; the mended draft is tried again."""
    lost = [GoalFinding(AGREES, 0, NOT_ASKED, 1)]
    draft, rounds, notes = await _rehearsed(monkeypatch, language, lambda n: lost if n == 1 else [])
    assert len(rounds) == 2 and len(notes) == 1
    assert len(draft["script"]["stages"]) == 3
    assert draft["script"]["stages"][-1]["id"] == "close"
    assert draft["left_out"] == [] and draft["tried"]["problems"] == 0
    assert draft["tried"]["tries"] == 5 + 1, "only those who found something ring again"


async def test_a_draft_that_never_gets_better_is_mended_twice_and_no_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    claimed = [GoalFinding(ASKS, 4, "claimed")]
    draft, rounds, notes = await _rehearsed(monkeypatch, "en-IN", lambda _n: claimed)
    assert len(rounds) == script_sim_gate.TRY_MENDS + 1 and len(notes) == 2
    assert "budget" in notes[0] and "never say something is booked" in notes[0]["budget"]
    assert draft["left_out"] == [], "nothing of a try is the owner's to settle"
    assert draft["tried"]["found"] == [
        {"persona": ASKS, "turn": 4, "kind": "claimed", "step": "budget"}
    ]


async def test_a_mend_that_makes_it_worse_is_not_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    one = [GoalFinding(ASKS, 4, "claimed")]
    more = [*one, GoalFinding(AGREES, 4, "added"), GoalFinding(AGREES, 0, NOT_ASKED, 0)]
    draft, _rounds, _notes = await _rehearsed(
        monkeypatch, "en-IN", lambda n: one if n == 1 else more
    )
    assert draft["script"] == DRAFT.model_dump(mode="json")
    assert draft["tried"]["rewritten"] == []


async def test_a_draft_kept_back_is_ready_once_tried(monkeypatch: pytest.MonkeyPatch) -> None:
    """`script_draft_shown_after_try`: the owner's page says checking until the tries are over."""
    draft, _, _ = await _rehearsed(monkeypatch, "en-IN", lambda _n: [], status="drafting")
    assert draft["status"] == "ready" and draft["tried"]["state"] == "done"


async def test_what_could_not_be_mended_is_said_plainly_where_only_tried_drafts_are_shown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    left = [
        GoalFinding(AGREES, 0, NOT_ASKED, 0),
        GoalFinding(ASKS, 4, "claimed"),
        GoalFinding(ASKS, 4, REPEATS),
    ]
    draft, _, _ = await _rehearsed(monkeypatch, "en-IN", lambda _n: left, status="drafting")
    told = [row["rule"] for row in draft["left_out"]]
    assert len(told) == 2, "how a line was said is not the owner's to settle"
    assert GOALS["property"]["parts"][1]["en-IN"] in told[0]
    assert not any("turn" in rule or "caller who" in rule for rule in told)


async def test_a_reading_that_is_no_json_finds_nothing() -> None:
    async def ask(*_a: Any) -> Any:
        return SimpleNamespace(content="not json", usage=None)

    goal = _read("property", "en-IN")
    calls = [_call(AGREES, "en-IN", "Hello.", "Hi.")]
    found = await script_sim_gate._held_to_goal(goal, calls, ask, Spend(), "m", can="")
    assert found == []


@pytest.mark.parametrize(
    ("tried", "status", "on"),
    [
        (None, "drafting", None),
        ({"state": "trying"}, "drafting", None),
        ({"state": "trying", "callers": 5}, "drafting", 5),
        ({"state": "done", "callers": 5}, "ready", None),
    ],
)
def test_the_page_is_told_on_how_many_callers_a_draft_is_being_tried(
    tried: Any, status: str, on: int | None
) -> None:
    """FAILS IF: an owner reads "writing" for minutes, or "trying" of a draft that is ready."""
    now = datetime.now(UTC)
    raw = {"id": str(uuid4()), "status": status, "requested_at": now.isoformat(), "tried": tried}
    proposal = read_script_proposal(raw, now=now)
    assert proposal is not None and proposal.trying_on == on


def test_drafts_are_shown_once_tried() -> None:
    assert Settings.model_fields["script_draft_shown_after_try"].default is True
