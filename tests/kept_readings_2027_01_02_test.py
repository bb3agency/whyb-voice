"""What Pip read of a goal and a script is kept with the campaign, and used where it is asked for.

Which step asks each detail to note is read once where no step's own words show it; the details no
part of the goal needs are offered to be dropped; and the ways a call can end are named by what the
campaign's calls can do. No model is asked: each test hands the reading an answer one could give.

FAILS IF: a detail is called unasked with no reading, or on a reading of other steps; the same
steps are read twice; a note is dropped without the owner; or a campaign that cannot book gets an
ending that says a visit is booked.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import field_suggestions as offers
from apps.api.agents.asked_details import (
    ASKED_KEY,
    JOB,
    UNNEEDED_KEY,
    AskedRead,
    goal_digest,
    keep_reading,
    unneeded_of,
)
from apps.api.agents.capability_manifest import CapabilityManifest
from apps.api.agents.script_lint import unasked_problems
from apps.api.campaigns import workspace
from apps.api.campaigns.job_ref import Job
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.workers import asked_details, business_outcomes_draft, step_outcomes
from apps.workers.extraction import AssistCapability
from apps.workers.field_suggestions import UNNEEDED_LABEL, offer_request_details
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError
from apps.workers.script_context import holder_context
from sqlalchemy import text
from tests.dispatch_budget_test import _tenant
from tests.step_outcomes_rules_test import _device_script, _holder, _row
from tests.step_outcomes_test import _campaign
from whyb_shared.call_script import CallScript, ConversationStage

pytestmark = pytest.mark.anyio

GOAL = "Call people who asked about our homes and ask when they plan to buy."
FIELDS = [
    {"key": "timeline", "label": "Timeline", "type": "text", "required": False},
    {"key": "parking", "label": "Parking spaces", "type": "text", "required": False},
]


def _script(asks: str = "Ask when they plan to buy.") -> CallScript:
    return CallScript(
        schema_version=2,
        stages=[
            ConversationStage(id="when", name="When they plan to buy", instruction=asks),
            ConversationStage(id="close", name="Close", instruction="Thank them."),
        ],
    )


async def _noting(script: CallScript | None = None) -> tuple[UUID, UUID, UUID]:
    """A campaign that notes `FIELDS`, with `script` saved by its owner."""
    tenant_id, agent_id = await _tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET extraction_fields = CAST(:f AS jsonb), main_task = :g "
                "WHERE id = :c"
            ),
            {"f": json.dumps(FIELDS), "g": GOAL, "c": campaign_id},
        )
        if script is not None:
            await workspace.save_script(session, campaign_id, script, author="owner")
    return tenant_id, agent_id, campaign_id


def _reader(monkeypatch: pytest.MonkeyPatch, raw: dict[str, Any] | None) -> list[str]:
    asked: list[str] = []

    async def ask(request: str, instruction: str, **kw: Any) -> JsonAnswer[Any]:
        assert instruction == asked_details.INSTRUCTION
        asked.append(request)
        if raw is None:
            raise ProblemError.business_rule("assist_unavailable", "No model answered.")
        return JsonAnswer(
            value=kw["parse"](raw), capability=AssistCapability(available=True), model="fake"
        )

    async def yes(*_a: Any, **_kw: Any) -> bool:
        return True

    async def no_meter(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(asked_details, "ask_json", ask)
    monkeypatch.setattr(asked_details, "account_content_may_reach_models", yes)
    monkeypatch.setattr("apps.workers.script_writer.meter", no_meter)
    return asked


def _payload(tenant_id: UUID, campaign_id: UUID) -> dict[str, str]:
    return {"tenant_id": str(tenant_id), "kind": "campaign", "holder_id": str(campaign_id)}


async def _unasked(tenant_id: UUID, campaign_id: UUID) -> list[str]:
    context = await holder_context(tenant_id, "campaign", campaign_id, asked=False)
    assert context.saved is not None
    lint = context.lint()
    return unasked_problems(context.saved, lint.collect, lint.call_back, lint.asked_read)


async def test_a_persons_step_is_read_by_its_meaning_once(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _agent, campaign_id = await _noting(_script())
    async with tenant_session(tenant_id) as session:
        queued = (
            await session.execute(
                text("SELECT payload FROM outbox_messages WHERE job = :j"), {"j": JOB}
            )
        ).scalars()
        payloads = [p if isinstance(p, dict) else json.loads(p) for p in queued]
    assert _payload(tenant_id, campaign_id) in payloads
    assert await _unasked(tenant_id, campaign_id) == [], "not read yet"

    # The third and fourth are the core's call-back details, which a close may ask.
    steps = {1: 1, 2: 0, 3: 2, 4: 2}
    found = {"found": [{"detail": d, "step": s} for d, s in steps.items()]}
    asked = _reader(monkeypatch, found)
    payload = _payload(tenant_id, campaign_id)
    assert await asked_details.read_asked_details({}, payload) == "read"
    assert "1. Timeline" in asked[0] and "Ask when they plan to buy." in asked[0]
    [missing] = await _unasked(tenant_id, campaign_id)
    assert "Parking spaces" in missing
    assert await asked_details.read_asked_details({}, payload) == "nothing_to_read"
    assert len(asked) == 1

    # Another step is another reading, and until it is made nothing is said.
    async with tenant_session(tenant_id) as session:
        await workspace.save_script(
            session, campaign_id, _script("Ask how soon they want it."), author="owner"
        )
    assert await _unasked(tenant_id, campaign_id) == []
    assert await asked_details.read_asked_details({}, payload) == "read"


async def test_a_reading_nobody_gave_says_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _agent, campaign_id = await _noting(_script())
    payload = _payload(tenant_id, campaign_id)
    _reader(monkeypatch, None)
    assert await asked_details.read_asked_details({}, payload) == "unread"
    assert await _unasked(tenant_id, campaign_id) == []
    _reader(monkeypatch, {"found": []})

    async def no(*_a: Any, **_kw: Any) -> bool:
        return False

    monkeypatch.setattr(asked_details, "account_content_may_reach_models", no)
    assert await asked_details.read_asked_details({}, payload) == "not_allowed"


@pytest.mark.parametrize(
    ("language", "asks"),
    [("te", "ఎప్పుడు కొంటారు అని అడగండి"), ("hi", "पूछो कि कब खरीदेंगे"), ("en", "Ask how soon.")],
)
def test_the_reading_answers_for_every_detail_in_any_language(language: str, asks: str) -> None:
    script = _script(asks)
    assert asks in asked_details.request_text(script, ["Timeline"]), language
    good = {"found": [{"detail": 1, "step": 1}, {"detail": 7, "step": 1}, "stray"]}
    assert asked_details.parsed(good, script, ["Timeline"]) == {"Timeline": True}
    with pytest.raises(UnusableAnswerError):
        asked_details.parsed(good, script, ["Timeline", "Parking spaces"])


def test_a_kept_reading_of_another_shape_is_none() -> None:
    assert AskedRead.read(None) == AskedRead.read({"asked": []}) == AskedRead()
    assert unneeded_of({"of": goal_digest("x"), "labels": "no"}, "x") == ()
    assert unneeded_of({"of": goal_digest("x"), "labels": ["A"]}, "y") == ()


async def test_a_note_the_goal_never_needs_is_offered_to_be_dropped() -> None:
    tenant_id, _agent, campaign_id = await _noting(_script())
    async with tenant_session(tenant_id) as session:
        held = {"of": goal_digest(GOAL), "labels": ["Parking spaces"]}
        await keep_reading(session, "campaign", campaign_id, UNNEEDED_KEY, held)
        assert await offer_request_details(session, "campaign", campaign_id)
        waiting = (await offers.read_state(session, "campaign", campaign_id)).suggestions
        fields = await offers.current_fields(session, "campaign", campaign_id)
    [gone] = [s for s in waiting if s.field_label == UNNEEDED_LABEL]
    assert gone.kind == "remove_fields" and gone.values == ["Parking spaces"]
    assert {"Timeline", "Parking spaces"} <= {f.label for f in fields}, "only the owner drops it"
    assert ASKED_KEY != UNNEEDED_KEY

    # A goal written again is another goal.
    async with tenant_session(tenant_id) as session:
        await workspace.save_main_task(session, campaign_id, f"{GOAL} Ask about parking.")
        await offer_request_details(session, "campaign", campaign_id)
        waiting = (await offers.read_state(session, "campaign", campaign_id)).suggestions
    assert not [s for s in waiting if s.field_label == UNNEEDED_LABEL]


async def test_an_ending_is_named_by_what_the_campaigns_calls_can_do(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, campaign_id = await _noting(_script())
    job = Job("campaign", campaign_id)
    assert await business_outcomes_draft._books(tenant_id, job) is False

    async def books(*_a: Any, **_kw: Any) -> CapabilityManifest:
        return CapabilityManifest(booking_tool=True)

    monkeypatch.setattr(business_outcomes_draft, "manifest_for", books)
    assert await business_outcomes_draft._books(tenant_id, job) is True
    assert await business_outcomes_draft._books(tenant_id, Job("campaign", tenant_id)) is None


@pytest.mark.parametrize(("books", "kept"), [(False, {1, 3}), (True, {1, 2, 3}), (None, {1, 2, 3})])
def test_a_steps_outcome_claims_a_booking_only_where_one_can_be_made(
    books: bool | None, kept: set[int]
) -> None:
    can = None if books is None else CapabilityManifest(booking_tool=books)
    request = step_outcomes.request_text(
        _holder(_device_script()), business="", documents="", can=can
    )
    assert ("WHAT THE AGENT CAN DO" in request.text) is (can is not None)
    raw = {
        "subject": "farmer",
        "alternatives": [],
        "outcomes": [
            _row(1, "The farmer says which phone they use.", "Ask which phone they use"),
            _row(2, "The farmer's visit is booked.", "install the app"),
            _row(3, "The farmer says their farm is added.", "add their farm"),
        ],
    }
    written, problems = step_outcomes.judged(raw, request)
    if books is False:
        assert any("nothing that books" in p for p in problems)
        assert 2 not in written.outcomes
    else:
        assert not any("nothing that books" in p for p in problems)
    assert set(written.outcomes) <= kept
