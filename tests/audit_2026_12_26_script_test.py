"""Wave 5 of the backend audit, lane `script`: a draft of Pip's as its owner keeps it, and what
its writing is recorded to have cost."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Callable
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.agents import script_edits, script_lint
from apps.api.db.session import tenant_session
from apps.workers import campaign_script, script_assist, script_writer
from apps.workers import script_sim_gate as gate
from apps.workers.call_sim.scorecard import Recording
from apps.workers.chat import TokenUsage
from apps.workers.extraction import GOOGLE_PROVIDER, AssistCapability, TenantModelLeg
from apps.workers.script_assist import _RawJson
from sqlalchemy import text
from tests.ai_rails_w3_c1_test import (
    _Ask,
    _campaign_with_draft,
    _draft_script,
    _evidence,
    _labels,
)
from tests.first_run_test import _client, _owner
from tests.gemini_serving import record_gemini_prices
from whyb_shared.call_script import END_OF_CALL, CallScript, stage_steps
from whyb_shared.engine import COPILOT_FAST_MODEL_DEFAULT

PRICED = COPILOT_FAST_MODEL_DEFAULT


@pytest.fixture(autouse=True)
def _our_models_are_priced(monkeypatch: pytest.MonkeyPatch) -> None:
    record_gemini_prices(monkeypatch)


def _leg() -> TenantModelLeg:
    return TenantModelLeg(
        model=PRICED,
        provider=GOOGLE_PROVIDER,
        serves_dashboard=True,
        blocked_reason=None,
    )


@pytest.fixture
def tried(monkeypatch: pytest.MonkeyPatch) -> None:
    """A try whose three calls are the recorded one, with a faulty turn of the first step."""
    import apps.workers.call_sim.simulate as simulate

    recordings = [
        replace(_evidence(), persona=key) for key in ("cooperative", "stuck", "stops_early")
    ]

    async def agent(*_a: Any) -> tuple[Any, None]:
        return SimpleNamespace(direction="outbound", known="", language="te-IN", urgent=None), None

    async def calls(*_a: Any) -> list[Recording]:
        return recordings

    monkeypatch.setattr(gate, "_agent", agent)
    monkeypatch.setattr(gate, "_tried", calls)
    monkeypatch.setattr(gate, "google_leg_for", lambda _m: _leg())
    monkeypatch.setattr(
        gate,
        "assist_capability",
        lambda **_k: AssistCapability(available=True, provider=GOOGLE_PROVIDER),
    )
    monkeypatch.setattr(
        gate,
        "get_settings",
        lambda: SimpleNamespace(gemini_api_key="k", in_call_model_default=PRICED),
    )
    monkeypatch.setattr(simulate, "google_ask", lambda *_a, **_k: _Ask(_labels()))


def _payload(
    tenant_id: uuid.UUID, campaign_id: uuid.UUID, proposal_id: uuid.UUID
) -> dict[str, str]:
    return {
        "tenant_id": str(tenant_id),
        "kind": "campaign",
        "holder_id": str(campaign_id),
        "campaign_id": str(campaign_id),
        "proposal_id": str(proposal_id),
    }


async def _draft(tenant_id: uuid.UUID, campaign_id: uuid.UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        found: dict[str, Any] = await session.scalar(
            text("SELECT script_proposal FROM campaigns WHERE id = :c"), {"c": campaign_id}
        )
    return found


async def _dated(tenant_id: uuid.UUID, campaign_id: uuid.UUID, **more: Any) -> None:
    """The stored draft as `request_proposal` makes it: with when it was asked for."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET main_task = 'Help them set up the app.', "
                "script_proposal = script_proposal || jsonb_build_object("
                "'requested_at', to_jsonb(now())) || CAST(:m AS jsonb) WHERE id = :c"
            ),
            {"c": campaign_id, "m": json.dumps(more)},
        )


async def _spent(tenant_id: uuid.UUID) -> dict[str, int]:
    """The tokens on the client's ledger, by what they were for."""
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT COALESCE(meta->>'unused_for', 'used') AS f, sum(qty) * 1000 "
                "FROM usage_events WHERE tenant_id = :t AND unit_type LIKE 'ai_assist_ktok%' "
                "GROUP BY 1"
            ),
            {"t": tenant_id},
        )
    return {str(f): int(q) for f, q in rows}


@pytest.mark.usefixtures("tried")
async def test_words_the_try_changed_are_never_kept_unseen(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The review shows a draft the moment it is ready; the try writes a step of it again a
    minute later. Keep on the first words saved the second ones, which callers then heard."""
    script = _draft_script()
    tenant_id, campaign_id, shown_id = await _campaign_with_draft(script)
    await _dated(tenant_id, campaign_id)
    headers = await _owner(tenant_id)

    async def rewritten(_t: Any, _k: Any, _h: Any, base: CallScript, _n: Any) -> Any:
        stage = base.stages[0].model_copy(update={"sounds_like": "బ్రౌజర్ తెరవండి."})
        return base.model_copy(update={"stages": [stage, *base.stages[1:]]}), [], []

    monkeypatch.setattr(gate, "_rewritten", rewritten)
    assert await gate.try_script_draft({}, _payload(tenant_id, campaign_id, shown_id)) == "done"

    base = f"/v1/campaigns/{campaign_id}"
    async with _client() as http:
        kept = await http.post(f"{base}/script-draft/{shown_id}/keep-live", headers=headers)
        assert kept.status_code == 409, kept.text
        assert kept.json()["type"].endswith("/script_draft_stale")
        page = (await http.get(f"{base}/workspace", headers=headers)).json()
        assert page["script"] is None and page["proposal"]["id"] != str(shown_id)
        assert page["proposal"]["script"]["stages"][0]["sounds_like"] == "బ్రౌజర్ తెరవండి."
        assert page["proposal"]["left_out"], "what the try found is shown with the new words"
        seen = page["proposal"]["id"]
        kept = await http.post(f"{base}/script-draft/{seen}/keep-live", headers=headers)
    assert kept.status_code == 200, kept.text
    assert kept.json()["script"]["stages"][0]["sounds_like"] == "బ్రౌజర్ తెరవండి."
    assert kept.json()["proposal"] is None


@pytest.mark.usefixtures("tried")
async def test_a_draft_edited_on_the_page_while_it_was_tried_is_still_settled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The page's own Save sends the words on the screen, so the try changes nothing for it."""
    script = _draft_script()
    tenant_id, campaign_id, shown_id = await _campaign_with_draft(script)
    await _dated(tenant_id, campaign_id)

    async def rewritten(_t: Any, _k: Any, _h: Any, base: CallScript, _n: Any) -> Any:
        stage = base.stages[0].model_copy(update={"sounds_like": "Open the browser."})
        return base.model_copy(update={"stages": [stage, *base.stages[1:]]}), [], []

    monkeypatch.setattr(gate, "_rewritten", rewritten)
    assert await gate.try_script_draft({}, _payload(tenant_id, campaign_id, shown_id)) == "done"
    headers = await _owner(tenant_id)
    async with _client() as http:
        gone = await http.delete(
            f"/v1/campaigns/{campaign_id}/script/proposal/{shown_id}", headers=headers
        )
    assert gone.status_code == 204, gone.text
    assert await _draft(tenant_id, campaign_id) is None


class _Answers:
    """The paid leg: its first answer comes back, costs tokens and is no step; the next ones
    never come."""

    def __init__(self, then: str) -> None:
        self.then = then
        self.asked = 0
        #: Ends the job's own time at the moment the second answer is waited for.
        self.time_is_up: Callable[[], None] = lambda: None

    async def __call__(self, *_a: Any, **_k: Any) -> _RawJson:
        self.asked += 1
        if self.asked > 1:
            if self.then == "hangs":
                self.time_is_up()
                await asyncio.sleep(30)
            raise RuntimeError("the process ran into a fault")
        return _RawJson(data={"instruction": ""}, usage=TokenUsage(700, 40))


def _paid_leg(monkeypatch: pytest.MonkeyPatch, then: str) -> _Answers:
    leg = _Answers(then)
    monkeypatch.setattr(script_assist, "_json_via_google", leg)
    monkeypatch.setattr(
        script_assist,
        "assist_capability",
        lambda **_k: AssistCapability(available=True, provider=GOOGLE_PROVIDER),
    )

    async def account_leg(_s: Any) -> TenantModelLeg:
        return _leg()

    monkeypatch.setattr("apps.workers.script_context.google_assist_leg", account_leg)
    return leg


@pytest.mark.usefixtures("tried")
async def test_a_try_stopped_while_it_rewrites_records_that_cost_and_keeps_what_it_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    script = _draft_script()
    tenant_id, campaign_id, proposal_id = await _campaign_with_draft(script)
    await _dated(tenant_id, campaign_id)
    leg = _paid_leg(monkeypatch, "hangs")
    real = asyncio.timeout

    def timed(seconds: float | None) -> asyncio.Timeout:
        limit = real(seconds)
        if seconds == gate.TRY_BUDGET_S:
            leg.time_is_up = lambda: limit.reschedule(asyncio.get_running_loop().time())
        return limit

    monkeypatch.setattr(asyncio, "timeout", timed)

    async with real(60):
        assert await gate.try_script_draft({}, _payload(tenant_id, campaign_id, proposal_id)) == (
            "done"
        )
    assert leg.asked == 2
    assert (await _spent(tenant_id))["script_draft"] == 740
    draft = await _draft(tenant_id, campaign_id)
    assert draft["tried"]["state"] == "done" and draft["tried"]["rewritten"] == []
    assert draft["left_out"][0]["rule"].startswith("Tried it 3 ways:")
    assert all("wrote this step again" not in part["rule"] for part in draft["left_out"])
    assert draft["id"] == str(proposal_id) and draft["script"] == script.model_dump(mode="json")


async def test_a_draft_that_breaks_while_it_is_written_records_what_it_cost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    script = _draft_script()
    tenant_id, campaign_id, proposal_id = await _campaign_with_draft(script)
    await _dated(
        tenant_id,
        campaign_id,
        status="drafting",
        base_script=script.model_dump(mode="json"),
        focus={"part": "Install"},
    )
    leg = _paid_leg(monkeypatch, "breaks")
    monkeypatch.setattr(
        campaign_script,
        "write_request",
        lambda context, started: script_writer.WriteRequest(
            "steps", context, started, base=script, step_ids=("install",)
        ),
    )
    payload = _payload(tenant_id, campaign_id, proposal_id)
    assert await campaign_script.draft_campaign_script({}, payload) == "failed"
    assert leg.asked == 2
    assert await _spent(tenant_id) == {"script_draft": 740}
    assert (await _draft(tenant_id, campaign_id))["reason"] == "crashed"


# --- what the script checks call wrong ------------------------------------------------------


def test_a_two_word_agent_may_say_its_name() -> None:
    """The name was read one word long, so "This is Lakshmi Devi" was called another agent's
    name and Pip rewrote a right opening."""
    line = "Hello, this is Lakshmi Devi from Sai Clinic."
    names = {"agent_name": "Lakshmi Devi", "business_name": "Sai Clinic"}
    assert script_lint.other_persona(line, **names) is None
    assert script_lint.other_persona("My name is Ravi.", **names) == "Ravi"


@pytest.mark.parametrize(
    ("facts", "said"),
    [
        ("Call us on 98765 43210.", "Our number is 9876543210."),
        ("Call us on 9876543210.", "Our number is 98765-43210."),
        ("We are in Hyderabad 500 034.", "The PIN code is 500034."),
        ("Open 10.30 to 6.", "We open at 10:30 and close at 6."),
        ("We open at 10 am.", "We open at 10:00."),
        ("A cleaning is Rs. 500.00.", "A cleaning is ₹500."),
        ("ధర ౫౦౦ రూపాయలు.", "It is 500 rupees."),
    ],
)
def test_the_owners_figure_written_another_way_is_not_an_unknown_one(facts: str, said: str) -> None:
    assert script_lint.unknown_figure(said, facts) is None


@pytest.mark.parametrize(
    ("facts", "said"),
    [
        ("Call us on 98765 43210.", "Our number is 9876543211."),
        ("Open 10.30 to 6.", "We open at 10:45."),
        ("A cleaning is Rs. 500.00.", "A cleaning is ₹50000."),
        ("Half plate 120, full plate 200.", "A plate is 120200."),
        ("Plates at 60 and 80.", "They are 60-85 rupees."),
        ("We open at 9 am.", "We open at 10:00."),
    ],
)
def test_a_figure_the_owner_never_gave_is_still_one(facts: str, said: str) -> None:
    assert script_lint.unknown_figure(said, facts)


def _call(*numbers: int | None) -> CallScript:
    names = ("Ask", "Install", "Close")
    return CallScript.model_validate(
        {
            "schema_version": 2,
            "stages": [
                {
                    "id": name.lower(),
                    "name": name,
                    "instruction": f"{name} it with them.",
                    "step": number,
                    "otherwise": {"Ask": "install", "Install": "close", "Close": END_OF_CALL}[name],
                }
                for name, number in zip(names, numbers, strict=True)
            ],
            "step_outcomes": [
                {"step": 1, "outcome": "They said if they have the app."},
                {"step": 2, "outcome": "The app is installed."},
                {"step": 3, "outcome": "They were thanked."},
            ],
        }
    )


@pytest.mark.parametrize("numbers", [(None, None, None), (1, 2, 3)])
def test_a_step_a_practice_fix_adds_is_reached_and_keeps_each_steps_outcome(
    numbers: tuple[int | None, ...],
) -> None:
    """The new step was never reached, since the step before it still led past it, and every
    outcome behind it stayed at its old number: the new step had to reach "installed"."""
    edit = script_edits.ScriptEdit(
        id="e", op="add_step", step_id="ask", name="Phone", text="Ask which phone they have."
    )
    fixed = script_edits.apply_edit(_call(*numbers), edit)
    assert [s.name for s in fixed.stages] == ["Ask", "Phone", "Install", "Close"]
    assert script_lint.unreached_steps(fixed) == []
    assert [s.otherwise for s in fixed.stages] == ["s4", "install", "close", END_OF_CALL]
    names = dict(zip(stage_steps(fixed.stages), [s.name for s in fixed.stages], strict=True))
    assert {names[o.step]: o.outcome for o in fixed.step_outcomes} == {
        "Ask": "They said if they have the app.",
        "Install": "The app is installed.",
        "Close": "They were thanked.",
    }
    assert not script_lint.step_numbers_broken(fixed)


# --- a script that saves can be read ---------------------------------------------------------


@pytest.mark.parametrize(
    ("changed", "left"),
    [
        ({"stages": [{"procedure": [{"action": " "}, {"action": "Tap Save"}]}]}, "Tap Save"),
        ({"step_outcomes": [{"step": 1, "outcome": "\n"}]}, None),
        ({"end_call_extra_rules": ["\n".join(f"Rule {n}" for n in range(120))]}, None),
    ],
)
async def test_a_script_the_page_saves_can_be_opened_again(
    changed: dict[str, Any], left: str | None
) -> None:
    """A small step or an outcome of only spaces, or one rule holding 120 lines, was saved and
    could then never be read: the page answered with an error for good."""
    script = _draft_script()
    tenant_id, campaign_id, _proposal_id = await _campaign_with_draft(script)
    await _dated(tenant_id, campaign_id)
    body = script.model_dump(mode="json")
    if "stages" in changed:
        body["stages"][0] |= changed["stages"][0]
    else:
        body |= changed
    headers = await _owner(tenant_id)
    async with _client() as http:
        opened = await http.get(f"/v1/campaigns/{campaign_id}/workspace", headers=headers)
        digest = opened.json()["script_digest"]
        saved = await http.put(
            f"/v1/campaigns/{campaign_id}/script",
            headers=headers,
            json={"script": body, "expected_digest": digest},
        )
        page = await http.get(f"/v1/campaigns/{campaign_id}/workspace", headers=headers)
    assert page.status_code == 200, page.text
    if len(body["end_call_extra_rules"]) and saved.status_code != 200:
        assert saved.status_code == 422, saved.text
        return
    assert saved.status_code == 200, saved.text
    steps = page.json()["script"]["stages"][0]["procedure"]
    assert [s["action"] for s in steps] == ([left] if left else [])


def test_a_stored_script_with_an_empty_small_step_is_read_without_it() -> None:
    stored = _draft_script().model_dump(mode="json")
    stored["stages"][0]["procedure"] = [{"action": "", "wait_for": ""}]
    stored["step_outcomes"] = [{"step": 1, "outcome": ""}]
    read = CallScript.model_validate(stored)
    assert (read.stages[0].procedure, read.step_outcomes) == ([], [])
