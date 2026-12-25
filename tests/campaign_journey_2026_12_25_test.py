"""A client makes a campaign and it calls people until it is done, walked end to end, and what
the walk found where one step promised something the next did not do."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
from apps.api.agents import lifecycle, prompts
from apps.api.campaigns import archive, controls, results, scheduling
from apps.api.campaigns import service as campaigns
from apps.api.compliance import dnc
from apps.api.compliance import service as compliance_service
from apps.api.compliance.optout import DETECTED_IN_CALL, OptOutSignal, record_call_optout
from apps.api.copilot import write_tools
from apps.api.copilot.actions import UndoRecord, UndoRefusedError
from apps.api.copilot.console_actions import CAMPAIGN_CREATE
from apps.api.copilot.diagnostics import diagnose_campaign
from apps.api.copilot.write_tools_test import _actor
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm.attention import attention_queue
from apps.api.db.session import tenant_session
from apps.api.healer import protection
from apps.api.ingest import lead_policy
from apps.api.ingest.lead_policy import LeadCallPlan
from apps.api.notifications import campaign_finished, sources
from apps.workers import campaign_dispatch
from apps.workers.campaign_dispatch import resolve_campaign_contact
from sqlalchemy import text
from tests.campaign_controls_test import Account, _account, _call, _campaign, _client, _one
from tests.conftest import verify_kyc_and_pledge_for_tests
from tests.healer_flow_test import _incident

pytestmark = [pytest.mark.rls]

#: 11:00 IST, a Friday.
ELEVEN_IST = datetime(2026, 12, 25, 11, 0, tzinfo=scheduling.IST)

_ACCOUNTS: list[uuid.UUID] = []


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compliance_service, "ist_now", lambda: ELEVEN_IST)
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 10_000)
    # D-1019's end state: only lines and campaigns hold a calling set-up.
    monkeypatch.setattr(get_settings(), "agents_hold_engine_agent", False)


@pytest.fixture(autouse=True)
async def _leave_the_platform_quiet() -> AsyncIterator[None]:
    yield
    for tenant_id in _ACCOUNTS:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE campaigns SET status = 'cancelled', schedule = NULL "
                    "WHERE status IN ('scheduled', 'running', 'paused')"
                )
            )
            await session.execute(text("UPDATE calls SET status = 'completed'"))
    _ACCOUNTS.clear()


async def _ready() -> Account:
    """An account that may call out, with one agent switched on by the owner's own button."""
    account = await _account()
    await verify_kyc_and_pledge_for_tests(account.tenant_id)
    _ACCOUNTS.append(account.tenant_id)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET status = 'draft' WHERE id = :a"), {"a": account.agent_id}
        )
        await prompts.write_prompt_version(
            session,
            tenant_id=account.tenant_id,
            agent_id=account.agent_id,
            body="[IDENTITY]\nYou call customers of Controls Motors.\n",
            notes=None,
            created_by=None,
        )
        await lifecycle.activate_agent(
            session, tenant_id=account.tenant_id, agent_id=account.agent_id
        )
    return account


async def _set(account: Account, campaign_id: uuid.UUID, sql: str, **params: Any) -> None:
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(f"UPDATE campaigns SET {sql} WHERE id = :c"), {**params, "c": campaign_id}
        )


async def _due(account: Account, campaign_id: uuid.UUID, *, ago: timedelta) -> None:
    """The planned start `ago` in the past, as the clock would have brought it."""
    await _set(
        account,
        campaign_id,
        "schedule = jsonb_set(schedule, '{start_at}', to_jsonb(CAST(:at AS text)))",
        at=(datetime.now(UTC) - ago).isoformat(),
    )


async def _fire(account: Account, campaign_id: uuid.UUID) -> str:
    """What the tick does with a start that has come due."""
    now = datetime.now(UTC)
    async with tenant_session(account.tenant_id) as session:
        (due,) = [
            d
            for d in await scheduling.due_schedules(session, now=now)
            if d.campaign_id == campaign_id
        ]
        return await scheduling.fire_schedule(
            session, tenant_id=account.tenant_id, due=due, now=now
        )


async def _plan_start(account: Account, campaign_id: uuid.UUID) -> None:
    async with tenant_session(account.tenant_id) as session:
        await scheduling.schedule_campaign(
            session,
            tenant_id=account.tenant_id,
            campaign_id=campaign_id,
            start_at=datetime.now(UTC) + timedelta(hours=1),
        )


async def _repeat(account: Account, campaign_id: uuid.UUID) -> None:
    async with tenant_session(account.tenant_id) as session:
        await scheduling.schedule_recurrence(
            session,
            tenant_id=account.tenant_id,
            campaign_id=campaign_id,
            days=[1, 2, 3, 4, 5, 6, 7],
            at=time(10, 0),
        )


async def _stalled(account: Account) -> list[dict[str, Any]]:
    async with tenant_session(account.tenant_id) as session:
        queue = await attention_queue(session)
    found = [i for i in queue["items"] if i["kind"] == "campaign_stalled"]
    assert queue["counts"].get("campaign_stalled", 0) == len(found)
    return found


async def _bell(account: Account) -> list[sources.BellItem]:
    async with tenant_session(account.tenant_id) as session:
        return await sources.posted(session, limit=20)


async def _phones(account: Account, campaign_id: uuid.UUID) -> dict[str, uuid.UUID]:
    async with tenant_session(account.tenant_id) as session:
        rows = await session.execute(
            text("SELECT phone_e164, id FROM campaign_contacts WHERE campaign_id = :c"),
            {"c": campaign_id},
        )
        return {str(r[0]): r[1] for r in rows}


# --- the walk -----------------------------------------------------------------------------------


async def _tick(account: Account) -> list[tuple[uuid.UUID, str]]:
    """One tick, and the calls it left ringing: (call, number)."""
    await campaign_dispatch.dispatch_campaign_tick({})
    async with tenant_session(account.tenant_id) as session:
        rows = await session.execute(
            text("SELECT id, to_e164 FROM calls WHERE status = 'queued' ORDER BY to_e164")
        )
        return [(r[0], str(r[1])) for r in rows]


async def _ends(account: Account, call_id: uuid.UUID, status: str) -> None:
    """The call ends as the after-call job files it."""
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = :s, started_at = now(), ended_at = now(), "
                "duration_s = 60 WHERE id = :k"
            ),
            {"s": status, "k": call_id},
        )
        await resolve_campaign_contact(
            session, tenant_id=account.tenant_id, call_id=call_id, call_status=status
        )


async def test_a_campaign_from_its_first_name_to_its_last_call() -> None:
    account = await _ready()
    async with tenant_session(account.tenant_id) as session:
        await dnc.add_numbers(
            session,
            tenant_id=account.tenant_id,
            raw_numbers=["9876500005"],
            source="manual",
        )
    async with _client() as client:
        client.headers.update(account.headers)
        made = await client.post(
            "/v1/campaigns",
            json={
                "agent_id": str(account.agent_id),
                "name": "Service due",
                "classification": "service",
                "concurrency": 2,
                "retry_policy": {"max_attempts": 2, "gaps_minutes": [15]},
            },
        )
        assert made.status_code == 201, made.text
        campaign = f"/v1/campaigns/{made.json()['id']}"
        campaign_id = uuid.UUID(made.json()["id"])

        async def rules() -> set[str]:
            check = (await client.get(f"{campaign}/launch-check")).json()
            assert check["ready"] is (not check["blockers"])
            return {b["rule"] for b in check["blockers"]}

        assert await rules() == {"consent_provenance_missing", "no_contacts"}
        said = await client.post(
            f"{campaign}/consent-provenance",
            json={"source": "existing_customer", "collected_at": "2026-12-01T10:00:00+05:30"},
        )
        assert said.status_code == 204
        people = [
            *({"phone": f"987650000{n}", "name": f"Person {n}"} for n in range(6)),
            {"phone": "+91 98765 00000"},
            {"phone": "12345678"},
            {"phone": "+14155550100"},
        ]
        added = (await client.post(f"{campaign}/contacts", json={"contacts": people})).json()
        assert added == {"added": 6, "malformed": 1, "duplicate": 1, "foreign": 1}
        assert await rules() == set()

        left = await client.post(
            f"{campaign}/left-out", json={"phones": ["9876500003", "9876500099"]}
        )
        assert left.json() == {"left_out": 2, "already": 0, "malformed": 0}

        async def page() -> dict[str, Any]:
            one = (await client.get(campaign)).json()
            (row,) = (await client.get("/v1/campaigns/page")).json()["items"]
            # The list and the campaign's own page are two reads of one campaign.
            assert (row["status"], row["contacts"]) == (one["status"], one["total"])
            assert row["scheduled_start_at"] == one["scheduled_start_at"]
            return dict(one)

        assert (await page())["total"] == 5
        started = await client.post(f"{campaign}/launch")
        assert started.json() == {"status": "running", "dialable": 4, "dnc_scrubbed": 1}

        first = await _tick(account)
        assert [phone for _, phone in first] == ["+919876500000", "+919876500001"]
        assert await _stalled(account) == []
        await _ends(account, first[0][0], "completed")
        await _ends(account, first[1][0], "no_answer")

        assert (await client.post(f"{campaign}/pause")).status_code == 204
        assert await _tick(account) == []
        (stalled,) = await _stalled(account)
        assert stalled["detail"] == "Paused with 3 contacts still to call."
        assert (await page())["to_call"] == 3
        assert (await client.post(f"{campaign}/resume")).status_code == 204

        # Everybody left is on the line: it is making calls.
        second = await _tick(account)
        assert [phone for _, phone in second] == ["+919876500002", "+919876500004"]
        for call_id, _ in second:
            await _ends(account, call_id, "completed")

        # The one who did not answer is tried once more, at another time, and that is the last.
        waiting = await page()
        assert (waiting["retries_waiting"], waiting["to_call"]) == (1, 1)
        async with tenant_session(account.tenant_id) as session:
            await session.execute(text("UPDATE campaign_contacts SET next_attempt_at = now()"))
        ((last, phone),) = await _tick(account)
        assert phone == "+919876500001"
        assert await _stalled(account) == []
        await _ends(account, last, "no_answer")
        assert await _tick(account) == []

        done = await page()
        assert (done["status"], done["total"]) == ("completed", 5)
        assert done["contacts"] == {"connected": 3, "failed": 1, "dnc_blocked": 1}
        found = (await client.get(f"{campaign}/results")).json()
        assert (found["tried"], found["outcomes"]["connected"], found["calls"]) == (4, 3, 5)
        # The finished email's own figures.
        assert campaign_finished.figures(found)[0] == 4
        assert await _stalled(account) == []

        archived = await client.post(f"{campaign}/archive")
        assert archived.json() == {
            "changed": True,
            "status": "completed",
            "call_backs_called_off": 0,
        }
        assert (await client.get("/v1/campaigns/page")).json()["items"] == []
    row = await _one(
        account.tenant_id, "SELECT engine_agent_ref FROM campaigns WHERE id = :c", c=campaign_id
    )
    assert row[0] is None


# --- a planned start that is refused ------------------------------------------------------------


async def test_the_first_campaign_of_an_account_starts_when_it_was_planned_for() -> None:
    """Before its first campaign starts, an account has nothing on the calling platform."""
    account = await _ready()
    campaign_id = await _campaign(account, contacts=2)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(seconds=5))
    assert len(await _tick(account)) == 2
    row = await _one(account.tenant_id, "SELECT status FROM campaigns WHERE id = :c", c=campaign_id)
    assert row[0] == "running"


async def test_the_owner_is_told_when_a_planned_start_is_refused_and_when_it_is_given_up() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=2)
    await _set(account, campaign_id, "consent_source = NULL, consent_collected_at = NULL")
    await _plan_start(account, campaign_id)
    assert await _stalled(account) == []

    await _due(account, campaign_id, ago=timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "blocked"
    (told,) = await _stalled(account)
    assert told["title"].endswith("did not start")
    assert "fix what Checks lists. It then starts by itself, until " in told["detail"]
    assert told["href"] == f"/campaigns/{campaign_id}"

    # Doing what it says opens the gate.
    async with _client() as client:
        await client.post(
            f"/v1/campaigns/{campaign_id}/consent-provenance",
            headers=account.headers,
            json={"source": "existing_customer", "collected_at": "2026-12-01T10:00:00+05:30"},
        )
    assert await _fire(account, campaign_id) == "fired"
    assert await _stalled(account) == []
    assert await _bell(account) == []


async def test_a_start_given_up_after_a_day_is_on_the_bell() -> None:
    account = await _ready()
    campaign_id = await _campaign(account)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=scheduling.GRACE + timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "expired"
    assert await _stalled(account) == []
    (item,) = await _bell(account)
    assert "did not start on" in item.title
    assert "it is a draft again and calls nobody" in str(item.detail)
    assert item.href == f"/campaigns/{campaign_id}"


# --- a repeat's run that did not happen ---------------------------------------------------------


async def _skipped(account: Account, campaign_id: uuid.UUID) -> tuple[datetime, str]:
    async with tenant_session(account.tenant_id) as session:
        progress = await campaigns.campaign_progress(session, campaign_id)
    assert progress["status"] == "scheduled"
    repeat = progress["recurrence"]
    return datetime.fromisoformat(repeat["last_skipped_at"]), repeat["last_skipped_reason"]


@pytest.mark.parametrize(
    ("why", "bell", "alarm"),
    [
        ("missed", True, True),
        ("refused", True, True),
        ("nobody_to_call", False, False),
        ("still_running", False, True),
    ],
)
async def test_a_skipped_run_says_which_one_and_why(
    why: str, bell: bool, alarm: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    alarms: list[str] = []
    monkeypatch.setattr(scheduling, "alert", lambda _kind, code, **_: alarms.append(code))
    account = await _ready()
    campaign_id = await _campaign(account, contacts=0 if why == "nobody_to_call" else 1)
    await _repeat(account, campaign_id)
    if why == "refused":
        await _set(account, campaign_id, "consent_source = NULL, consent_collected_at = NULL")
    if why == "still_running":
        await _set(account, campaign_id, "status = 'running', launched_at = now()")
        await _due(account, campaign_id, ago=timedelta(days=2))
        async with tenant_session(account.tenant_id) as session:
            assert (
                await scheduling.complete_or_rearm(session, campaign_id=campaign_id) == "scheduled"
            )
    elif why != "missed":
        await _due(account, campaign_id, ago=timedelta(minutes=1))
        assert await _fire(account, campaign_id) == "blocked"
    ago = timedelta(days=2) if why == "still_running" else timedelta(hours=2)
    if why != "still_running":
        await _due(account, campaign_id, ago=ago)
    assert await _fire(account, campaign_id) == "skipped"

    at, reason = await _skipped(account, campaign_id)
    assert reason == why
    assert abs(datetime.now(UTC) - ago - at) < timedelta(minutes=2), "the run that was due"
    assert bool(await _bell(account)) is bell
    assert bool(alarms) is alarm
    assert await _stalled(account) == []


async def test_a_single_start_that_has_happened_is_no_start_to_cancel() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "fired"
    async with _client() as client:
        refused = await client.delete(
            f"/v1/campaigns/{campaign_id}/schedule", headers=account.headers
        )
    assert refused.status_code == 422, refused.text
    with pytest.raises(write_tools.WriteRefusedError):
        await _card(account, "campaign_unschedule", campaign_id)


# --- the "needs attention" list, and the count of people ----------------------------------------


async def test_a_campaign_put_away_does_not_need_attention() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1, status="running")
    async with _client() as client:
        await client.post(f"/v1/campaigns/{campaign_id}/archive", headers=account.headers)
        assert await _stalled(account) == []
        await client.post(f"/v1/campaigns/{campaign_id}/restore", headers=account.headers)
    assert len(await _stalled(account)) == 1


async def test_people_left_out_are_in_no_count_of_whom_it_calls() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=3, status="paused")
    phones = await _phones(account, campaign_id)
    async with tenant_session(account.tenant_id) as session:
        await controls.set_included(
            session,
            campaign_id=campaign_id,
            contact_ids=[phones["+919876500000"]],
            included=False,
        )
        await controls.leave_out(
            session, tenant_id=account.tenant_id, campaign_id=campaign_id, phones=["9876500077"]
        )
        progress = await campaigns.campaign_progress(session, campaign_id)
        (row,) = await campaigns.list_campaigns(session)
    assert (progress["total"], progress["to_call"], row["contacts"]) == (2, 2, 2)
    (stalled,) = await _stalled(account)
    assert stalled["detail"] == "Paused with 2 contacts still to call."
    assert "; 2 contact(s) are still waiting" in (
        await _card(account, "campaign_resume", campaign_id)
    )
    stop = await _card(account, "campaign_stop", campaign_id)
    assert "the 2 people not yet called" in stop
    await _set(account, campaign_id, "status = 'completed'")
    assert "2 contacts are waiting to be called" in (
        await _card(account, "campaign_launch", campaign_id)
    )
    async with tenant_session(account.tenant_id) as session:
        total = (
            await session.execute(campaign_dispatch._CAMPAIGN_COMPLETED_SQL, {"cid": campaign_id})
        ).one()[2]
    assert total == 2


async def test_a_campaign_pip_made_and_took_back_is_off_the_list() -> None:
    account = await _ready()
    actor = _actor(account.tenant_id, _user(account))
    made = {
        "name": "Diwali calls",
        "agent_id": str(account.agent_id),
        "classification": "service",
        "purpose": None,
        "goal": None,
    }
    async with tenant_session(account.tenant_id) as session:
        done = await CAMPAIGN_CREATE.execute(session, actor, made)
        assert done.object_id is not None and CAMPAIGN_CREATE.undo is not None
        after = await CAMPAIGN_CREATE.undo.capture(session, actor, {"campaign_id": done.object_id})
        assert after is not None
        record = UndoRecord(done.object_id, made, {"exists": False}, after)
        await CAMPAIGN_CREATE.undo.invert(session, actor, record)
        assert await campaigns.list_campaigns(session) == []
        (put_away,) = await campaigns.list_campaigns(session, archived=True)
        assert put_away["status"] == "draft"
        with pytest.raises(UndoRefusedError):
            await CAMPAIGN_CREATE.undo.invert(session, actor, record)


def _user(account: Account) -> uuid.UUID:
    return uuid.UUID(account.headers["Authorization"].rsplit(":", 1)[1])


async def _card(account: Account, name: str, campaign_id: uuid.UUID) -> str:
    """What Pip's card for this button says."""
    proposal = await write_tools.plan_write(
        name,
        json.dumps({"campaign_id": str(campaign_id)}),
        actor=_actor(account.tenant_id, _user(account)),
    )
    return str(proposal.summary)


# --- why it is not calling, asked of Pip --------------------------------------------------------


async def _why(account: Account, campaign_id: uuid.UUID) -> str:
    async with tenant_session(account.tenant_id) as session:
        found = await diagnose_campaign(session, account.tenant_id, campaign_id)
    return " ".join(c.detail for c in found.checks if c.status == "problem")


async def test_pip_knows_the_business_hours_holidays_and_whom_it_skips() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1, status="running")

    async def plan(**hours: Any) -> None:
        async with tenant_session(account.tenant_id) as session:
            await lead_policy.save_plan(
                session,
                tenant_id=account.tenant_id,
                plan=LeadCallPlan(**hours),
                user_id=None,
            )

    await plan(hours_start=time(14, 0), hours_end=time(18, 0))
    assert "14:00 to 18:00 IST" in await _why(account, campaign_id)
    await plan(holidays=(date(2026, 12, 25),))
    assert "one of the business's holidays" in await _why(account, campaign_id)
    await plan()
    assert "business's holidays" not in await _why(account, campaign_id)
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "to_e164, created_at, updated_at) VALUES (gen_random_uuid(), :t, :a, "
                "gen_random_uuid()::text, 'outbound', 'completed', '+919876500000', now(), now())"
            ),
            {"t": account.tenant_id, "a": account.agent_id},
        )
    assert "in the last 7 days" in await _why(account, campaign_id)


# --- where the list came from, once it has started ----------------------------------------------


async def test_a_message_about_consent_points_to_a_step_that_works() -> None:
    account = await _ready()
    never_started = await _campaign(account, contacts=1)
    started = await _campaign(account, contacts=1, status="running")
    for campaign_id in (never_started, started):
        await _set(account, campaign_id, "consent_source = NULL, consent_collected_at = NULL")
    await _set(account, never_started, "status = 'cancelled'")
    body = {"source": "existing_customer", "collected_at": "2026-12-01T10:00:00+05:30"}
    async with _client() as client:
        first = await client.post(
            f"/v1/campaigns/{never_started}/consent-provenance", headers=account.headers, json=body
        )
        second = await client.post(
            f"/v1/campaigns/{started}/consent-provenance", headers=account.headers, json=body
        )
    assert (first.status_code, second.status_code) == (204, 422)

    async def reason() -> str:
        async with tenant_session(account.tenant_id) as session:
            progress = await campaigns.campaign_progress(session, started)
        return str(progress["not_calling"][0]["reason"])

    assert "Make a copy of this campaign" in await reason()
    await _set(
        account,
        started,
        "consent_source = 'existing_customer', consent_collected_at = now() - interval '2 years'",
    )
    assert "confirm it on this campaign with the new date" in await reason()


# --- what pauses it, and the way back -----------------------------------------------------------


async def test_a_campaign_paused_for_credit_and_archived_waits_for_its_owner() -> None:
    """Restore never starts a campaign (F-10), and nor does the next top-up after it."""
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1, status="paused")
    await _set(account, campaign_id, "auto_pause_reason = 'out_of_credit'")
    async with tenant_session(account.tenant_id) as session:
        await archive.archive_campaign(session, campaign_id=campaign_id, by=None, realm="client")
        await archive.restore_campaign(session, campaign_id=campaign_id)
        assert (
            await controls.resume_campaigns_after_credit(session, tenant_id=account.tenant_id) == []
        )
        progress = await campaigns.campaign_progress(session, campaign_id)
    assert (progress["status"], progress["pause_reason"]) == ("paused", "person")


async def test_a_rise_in_opt_outs_is_still_to_be_reviewed_after_an_archive() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1, status="paused")
    await _set(account, campaign_id, "auto_pause_reason = 'complaint_spike'")
    async with tenant_session(account.tenant_id) as session:
        await archive.archive_campaign(session, campaign_id=campaign_id, by=None, realm="client")
        await archive.restore_campaign(session, campaign_id=campaign_id)
        with pytest.raises(ProblemError) as refused:
            await controls.assert_resumable(
                session, tenant_id=account.tenant_id, campaign_id=campaign_id
            )
    assert refused.value.code == "complaint_review_required"


async def test_a_campaign_paused_for_other_calls_shows_whose_words_to_read() -> None:
    """The rise is counted over the whole account too, and the campaign it pauses may have none
    of the opt-outs itself: its owner was asked to review an empty list."""
    account = await _ready()
    first = await _campaign(account, contacts=1, status="running")
    second = await _campaign(account, contacts=1, status="running")
    call_id = await _call(account, first, status="completed", to="+919876500000")
    async with tenant_session(account.tenant_id) as session:
        await record_call_optout(
            session,
            tenant_id=account.tenant_id,
            call_id=call_id,
            raw_phone="+919876500000",
            detected_by=DETECTED_IN_CALL,
            signal=OptOutSignal(
                rule="engine_tool_call", language="en", turn_idx=None, matched="stop calling"
            ),
        )
        assert await results.opt_outs(session, campaign_id=second, limit=10) == []
        await campaigns.set_campaign_status(
            session,
            campaign_id=second,
            to_status="paused",
            from_statuses=("running",),
            auto_pause_reason="complaint_spike",
        )
        shown = await results.opt_outs(session, campaign_id=second, limit=10)
    assert [o["call_id"] for o in shown] == [call_id]


async def test_only_people_who_will_be_rung_again_are_promised_another_try() -> None:
    """A line given back told the owner how many failed calls "will be tried again", counting
    those of a campaign that had finished, which rings nobody."""
    account = await _ready()
    incident_id = await _incident(tenant_id=account.tenant_id, agent_id=account.agent_id)
    async with tenant_session(account.tenant_id) as session:
        await protection.client_incident(
            session,
            tenant_id=account.tenant_id,
            incident_id=incident_id,
            agent_id=account.agent_id,
            kind="line_protected",
        )
    going = await _campaign(account, contacts=1, status="paused")
    finished = await _campaign(account, contacts=1, status="completed")
    for campaign_id in (going, finished):
        call_id = await _call(account, campaign_id, status="failed", to="+919876500000")
        async with tenant_session(account.tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET status = 'failed', attempts = 1, "
                    "last_call_id = :k WHERE campaign_id = :c"
                ),
                {"k": call_id, "c": campaign_id},
            )
    async with tenant_session(account.tenant_id) as session:
        restored = await protection.restore_agent(
            session,
            tenant_id=account.tenant_id,
            incident_id=incident_id,
            agent_id=account.agent_id,
        )
        states = dict(
            (
                await session.execute(
                    text("SELECT campaign_id, status FROM campaign_contacts"),
                )
            )
            .tuples()
            .all()
        )
    assert restored.requeued == 1
    assert states == {going: "pending", finished: "failed"}
