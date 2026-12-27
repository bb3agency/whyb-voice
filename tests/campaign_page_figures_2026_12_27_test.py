"""What a campaign's page, its Improve tab and the Improve page say while things go wrong."""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from apps.api.agents.mistake_fixes import Holder
from apps.api.campaigns import account_improve, diagnose, estimate, learning, workspace
from apps.api.campaigns.scheduling import describe_recurrence
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.campaign_controls_test import _account, _campaign
from tests.campaign_controls_test import _call as _own_call
from tests.campaign_improve_test import _opening_trial, _with_test
from tests.campaign_wave_c2_2026_11_28_test import _calls
from tests.credit_lots_helpers import add_lot
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.inbound_today_test import _line
from tests.own_call_loop_test import carrier  # noqa: F401 - fixture
from tests.shared_lines_plivo_test import World, _business, _people_of, world  # noqa: F401
from whyb_shared.call_script import CallScript, ScriptStep
from whyb_shared.calling_window import IST

pytestmark = [pytest.mark.rls]


# --- what a campaign's page says ----------------------------------------------------------------


def _weekly(next_at: datetime, **more: Any) -> dict[str, Any]:
    return {
        "kind": "recurring",
        "start_at": next_at.isoformat(),
        "rule": {"days": [next_at.isoweekday()], "at": f"{next_at:%H:%M}"},
        **more,
    }


def test_a_run_that_goes_on_past_its_next_time_names_one_that_can_still_come() -> None:
    """A long list is still being called when the next run falls due; that run is given up when
    this one ends, and until then the page said "Next:" and a day that had gone by."""
    gone = (datetime.now(IST) - timedelta(days=2)).replace(second=0, microsecond=0)
    said = describe_recurrence(_weekly(gone))
    assert said is not None
    assert said["next_occurrence_at"] == gone + timedelta(days=7)
    assert describe_recurrence(_weekly(gone, until=datetime.now(IST).isoformat())) is None


def test_a_start_being_tried_again_keeps_its_own_time() -> None:
    due = (datetime.now(IST) - timedelta(minutes=30)).replace(second=0, microsecond=0)
    said = describe_recurrence(_weekly(due))
    assert said is not None and said["next_occurrence_at"] == due


async def test_dials_that_rang_nobody_do_not_change_what_a_list_will_cost() -> None:
    account = await _account()
    listed = await _campaign(account, contacts=10)
    await add_lot(account.tenant_id, credits_inr="500.00", rates=(Decimal("4.50"), Decimal("6.00")))
    await _calls(account, listed, [40] * 10 + [None] * 10)
    async with tenant_session(account.tenant_id) as session:
        before = await estimate.estimate_campaign_cost(session, listed)
    for _ in range(40):
        call = await _own_call(account, listed, status="failed", to="+919870000001")
        async with tenant_session(account.tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET not_placed_reason = 'refused' WHERE id = :c"), {"c": call}
            )
    async with tenant_session(account.tenant_id) as session:
        after = await estimate.estimate_campaign_cost(session, listed)
    assert before.low_inr is not None
    assert (after.low_inr, after.high_inr) == (before.low_inr, before.high_inr)


async def test_an_account_with_many_campaigns_can_still_start_from_a_lines_script() -> None:
    account = await _account()
    target = await _campaign(account)
    line = await _line(account.tenant_id, account.agent_id, "Front desk")
    script = CallScript(opening_line="Hello", steps=[ScriptStep(instruction="Ask why they rang.")])
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE inbound_lines SET script = CAST(:s AS jsonb) WHERE id = :l"),
            {"s": script.model_dump_json(), "l": line},
        )
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status, "
                "script) SELECT gen_random_uuid(), tenant_id, agent_id, 'Old ' || n, "
                "classification, 'draft', CAST(:s AS jsonb) FROM campaigns, "
                "generate_series(1, 60) n WHERE id = :c"
            ),
            {"s": script.model_dump_json(), "c": target},
        )
        found = await workspace.copy_sources(session, target)
    assert len(found) == workspace.COPY_SOURCES_MAX
    assert [s.name for s in found if s.kind == "inbound_line"] == ["Front desk"]


# --- calls a fault of ours ended ----------------------------------------------------------------

_CUT = '{"cut_short": true}'
_LOST_AT_THE_FIRST_STEP = (
    '{"steps": [{"step": 1, "name": "Greet", "state": "not_reached"}, '
    '{"step": 2, "name": "Ask", "state": "not_reached"}]}'
)
_WHOLE = _LOST_AT_THE_FIRST_STEP.replace("not_reached", "reached")


async def test_calls_we_cut_short_decide_nothing_about_an_opening() -> None:
    """They picked up and our own fault ended it: they did not walk away from the opening."""
    account = await _account()
    campaign = await _campaign(account)
    await _with_test(account, campaign)
    await _opening_trial(account, campaign, side="b", answered=4, stayed=4, first=0)
    await _opening_trial(account, campaign, side="b", answered=3, stayed=0, first=100)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE duration_s < 20"), {"e": _CUT}
        )
        second = (await learning.opening_results(session, campaign))[1]
    assert (second.people, second.answered, second.stayed) == (7, 4, 4)


async def test_the_improve_page_and_the_campaigns_own_tab_give_one_drop_off() -> None:
    account = await _account()
    campaign = await _campaign(account)
    for n in range(20):
        call = await _own_call(
            account, campaign, status="completed", to=f"+9198711{n:05d}", duration=60
        )
        async with tenant_session(account.tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE calls SET step_progress = CAST(:s AS jsonb), "
                    "ending = CAST(:e AS jsonb) WHERE id = :c"
                ),
                {
                    "c": call,
                    "s": _WHOLE if n < 10 else _LOST_AT_THE_FIRST_STEP,
                    "e": None if n < 10 else _CUT,
                },
            )
    async with tenant_session(account.tenant_id) as session:
        tab = await diagnose.drop_off(session, Holder("campaign", campaign))
        (page,) = (await account_improve.compare_holders(session, include_spend=False)).holders
    assert (tab.judged_calls, tab.worst_step) == (10, None)
    assert (page.judged, page.drop_off_share) == (10, 0.0)
