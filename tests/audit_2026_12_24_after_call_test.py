"""What is promised to a caller after a call, and what the owner is told when it is not kept.

A business that may not call out promises nobody a call (D-1181); a call-back that was promised
and never made comes back to the owner; the people a line owes a call can be called through it
(D-1019 D2); and a new lead we did not ring says what to do about it.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import script_builder
from apps.api.callbacks import service as callbacks
from apps.api.compliance import regulated_caller
from apps.api.core.errors import ProblemError
from apps.api.crm import attention, swipe
from apps.api.crm import service as crm
from apps.api.db.session import tenant_session
from apps.api.follow_ups import starters
from apps.api.forwarding import testing as forwarding
from apps.api.reliability import engine_actions
from apps.api.worker import in_call_tools as tools
from apps.workers.after_call_callbacks import book_requested_callback
from apps.workers.callbacks import dispatch_due_callbacks
from apps.workers.reading_truth import callback_words
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.callback_test import _finished_call
from tests.callback_test import _tenant as _calling_tenant
from tests.inbound_today_test import _can_call, _line
from tests.kyc_two_paths_test import confirmed
from whyb_shared.extraction import ExtractionOutput
from whyb_shared.worker_api import CallbackBookIn

pytestmark = pytest.mark.anyio

CALLER = "+919812345655"
RULE = regulated_caller.REGULATED_NUMBER_RULE


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "apps.api.compliance.service.ist_now", lambda: datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    )


async def _sql(tenant_id: UUID, statement: str, **params: Any) -> Any:
    async with tenant_session(tenant_id) as session:
        return await session.execute(text(statement), params)


async def _finance(tenant_id: UUID) -> None:
    await _sql(
        tenant_id,
        "UPDATE organizations SET vertical_template = 'insurance' WHERE id = :t",
        t=tenant_id,
    )


async def _call(tenant_id: UUID, agent_id: UUID, *, outcome: str = "needs_you") -> UUID:
    call_id = uuid.uuid4()
    await _sql(
        tenant_id,
        "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
        "outcome_tag, next_step, next_step_by, from_e164, to_e164, started_at, ended_at, "
        "created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', 'completed', :o, "
        ":step, 'business', :p, '+918000000001', :at, :at, :at, now())",
        id=call_id,
        t=tenant_id,
        a=agent_id,
        e=f"exec_{call_id.hex}",
        o=outcome,
        p=CALLER,
        step=f"{callback_words(_due())}." if outcome == "call_back_booked" else None,
        at=datetime.now(UTC) - timedelta(days=1),
    )
    return call_id


def _due() -> datetime:
    return datetime.now(UTC).replace(second=0, microsecond=0) - timedelta(minutes=5)


async def _promise(
    tenant_id: UUID, agent_id: UUID, call_id: UUID | None, *, at: datetime | None = None
) -> UUID:
    async with tenant_session(tenant_id) as session:
        booked = await callbacks.book(
            session,
            callback_id=uuid.uuid4(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=call_id,
            source_execution_id=f"exec-{uuid.uuid4().hex}",
            lead_id=None,
            phone_e164=CALLER,
            requested_at=at or _due(),
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    assert booked is not None
    return booked[0]


async def _says(tenant_id: UUID, call_id: UUID) -> tuple[str | None, str | None, str | None]:
    row = (
        await _sql(
            tenant_id,
            "SELECT outcome_tag, next_step, next_step_by FROM calls WHERE id = :c",
            c=call_id,
        )
    ).one()
    return (row[0], row[1], row[2])


# --- a business that may not call out promises nobody a call ---------------------------------


async def test_an_agent_of_a_finance_business_books_no_call_back_and_is_not_offered_one() -> None:
    tenant_id, agent_id = await _calling_tenant()
    ask = CallbackBookIn.model_validate(
        {"callback_date": "tomorrow", "callback_time": "11:00", "confirmed": True}
    )
    async with tenant_session(tenant_id) as session:
        assert await script_builder.call_backs_available(session, tenant_id)
    await _finance(tenant_id)

    out = await tools.callback_before_booking(tenant_id, ask)
    assert getattr(out, "status", None) == "not_booked"
    assert getattr(out, "reason", None) == RULE
    async with tenant_session(tenant_id) as session:
        assert not await script_builder.call_backs_available(session, tenant_id)
        assert not await engine_actions._call_backs_allowed(session, agent_id)
        assert (await _loaded(session, tenant_id, agent_id))["callbacks_offered"] is False


async def _loaded(session: Any, tenant_id: UUID, agent_id: UUID) -> Any:
    from apps.api.agents.service import _load_agent

    return await _load_agent(session, tenant_id, agent_id)


async def test_the_after_call_reading_books_none_for_a_finance_business() -> None:
    tenant_id, agent_id = await _calling_tenant()
    await _finance(tenant_id)
    call_id = await _call(tenant_id, agent_id)
    asked = ExtractionOutput(
        data={}, valid=True, errors={}, callback_requested=True, next_step_by="business"
    )
    async with tenant_session(tenant_id) as session:
        booked = await book_requested_callback(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            call_id=call_id,
            engine_call_id=None,
            phone_e164=CALLER,
            call_at=datetime.now(UTC) - timedelta(hours=1),
            extraction=asked,
            opted_out=False,
        )
    assert booked is None


async def test_a_call_for_later_is_refused_at_once_and_a_booked_one_ends_at_its_time() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    callback_id = await _promise(tenant_id, agent_id, None)
    await _finance(tenant_id)

    async with tenant_session(tenant_id) as session:
        refused = await swipe.standing_refusal(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            phone=CALLER,
            at=datetime.now(UTC) + timedelta(hours=1),
        )
    assert refused is not None and refused.rule == RULE

    await dispatch_due_callbacks(tenant_id, 5)
    row = (
        await _sql(
            tenant_id,
            "SELECT status, last_refusal_rule FROM scheduled_callbacks WHERE id = :c",
            c=callback_id,
        )
    ).one()
    assert tuple(row) == ("refused", RULE), "it does not read as waiting for two hours"


async def test_a_finance_businesss_line_does_not_say_missed_callers_are_rung_back() -> None:
    tenant_id, agent_id = await _calling_tenant()
    await _can_call(tenant_id, agent_id)
    line_id = await _line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        assert (await starters.line_call_back(session, line_id)).state == "on"
    await _finance(tenant_id)
    async with tenant_session(tenant_id) as session:
        assert (await starters.line_call_back(session, line_id)).state == "cannot"
        with pytest.raises(ProblemError) as refused:
            await starters.set_line_call_back(
                session, tenant_id=tenant_id, line_id=line_id, on=True, user_id=None
            )
    assert refused.value.code == RULE


async def test_lifting_the_block_brings_the_live_agents_to_it() -> None:
    from apps.api.main import app
    from httpx import ASGITransport, AsyncClient
    from tests.kyc_two_paths_test import _admin_headers

    tenant_id, _agent_id = await _calling_tenant()
    await _finance(tenant_id)
    admin = await _admin_headers()
    count = "SELECT count(*) FROM live_apply_runs WHERE tenant_id = :t AND reasons ? 'call_backs'"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        path = f"/v1/admin/tenants/{tenant_id}/regulated-caller"
        same = await http.post(path, headers=admin, json={"decision": True, "reason": "Licence"})
        assert same.status_code == 200, same.text
        assert (await _sql(tenant_id, count, t=tenant_id)).scalar_one() == 0
        lifted = await http.post(
            path,
            headers=confirmed(admin, f"lift_regulated_caller:{tenant_id}"),
            json={"decision": False, "reason": "No licence of its own"},
        )
        assert lifted.status_code == 200, lifted.text
    assert (await _sql(tenant_id, count, t=tenant_id)).scalar_one() == 1


# --- a promise we did not keep comes back to the owner ---------------------------------------


async def test_a_call_back_that_ran_out_of_time_needs_the_owner() -> None:
    tenant_id, agent_id = await _calling_tenant()
    call_id = await _call(tenant_id, agent_id, outcome="call_back_booked")
    due = _due() - timedelta(hours=5)
    await _promise(tenant_id, agent_id, call_id, at=due)
    async with tenant_session(tenant_id) as session:
        assert await callbacks.expire_stale(session) == 1
    outcome, step, by = await _says(tenant_id, call_id)
    when = callback_words(due).removeprefix("Call back booked for ")
    assert (outcome, step, by) == (
        "needs_you",
        f"Call them back (we missed {when}).",
        "business",
    )
    async with tenant_session(tenant_id) as session:
        listed = await attention.calls_needing_you(session)
    assert [item.id for item in listed.items] == [str(call_id)]


async def test_one_the_account_was_not_set_up_for_needs_the_owner_too() -> None:
    tenant_id, agent_id = await _calling_tenant()
    call_id = await _call(tenant_id, agent_id, outcome="call_back_booked")
    callback_id = await _promise(tenant_id, agent_id, call_id)
    async with tenant_session(tenant_id) as session:
        await callbacks.settle(session, callback_id, status="refused", rule=RULE, reason="No.")
    assert (await _says(tenant_id, call_id))[0] == "needs_you"


async def test_one_the_person_may_not_be_called_for_asks_nothing_of_the_owner() -> None:
    tenant_id, agent_id = await _calling_tenant()
    call_id = await _call(tenant_id, agent_id, outcome="call_back_booked")
    callback_id = await _promise(tenant_id, agent_id, call_id)
    async with tenant_session(tenant_id) as session:
        await callbacks.settle(session, callback_id, status="refused", rule="dnc", reason="No.")
    assert await _says(tenant_id, call_id) == ("answered", None, "nobody")


async def test_one_missed_after_they_were_spoken_to_asks_nothing_of_the_owner() -> None:
    tenant_id, agent_id = await _calling_tenant()
    call_id = await _call(tenant_id, agent_id, outcome="call_back_booked")
    await _promise(tenant_id, agent_id, call_id, at=_due() - timedelta(hours=5))
    later = await _call(tenant_id, agent_id, outcome="answered")
    await _sql(
        tenant_id, "UPDATE calls SET created_at = now(), started_at = now() WHERE id = :c", c=later
    )
    async with tenant_session(tenant_id) as session:
        await callbacks.expire_stale(session)
    assert await _says(tenant_id, call_id) == ("answered", None, "nobody")


# --- the people a line owes a call -----------------------------------------------------------


async def test_an_answering_agent_calls_back_through_its_live_line() -> None:
    tenant_id, agent_id = await _calling_tenant()
    call_id, _lead = await _finished_call(tenant_id, agent_id)
    await _sql(tenant_id, "UPDATE agents SET direction = 'inbound' WHERE id = :a", a=agent_id)
    line_id = await _line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await crm.plan_callback(session, call_id)
    assert refused.value.code == "callback_agent_inbound_only", "its line is not live yet"
    await _sql(
        tenant_id,
        "UPDATE inbound_lines SET published_at = now(), engine_agent_ref = :r WHERE id = :l",
        r=f"fake:{uuid.uuid4().hex}",
        l=line_id,
    )
    async with tenant_session(tenant_id) as session:
        plan = await crm.plan_callback(session, call_id)
    assert plan.agent_id == agent_id


# --- a new lead we did not ring --------------------------------------------------------------


@pytest.mark.parametrize(
    ("rule", "says"),
    [
        ("kyc_missing", "Verify it"),
        ("kyc_not_verified", "Verify your business"),
        ("outbound_pledge_missing", "pledge"),
        ("agreements_not_accepted", "agreements"),
        ("trial_live_outbound_unavailable", "add credit"),
        ("follow_up_off", "switched off"),
        ("no_consent_field_configured", "Add that question"),
        ("no_consent", "not agreed"),
        ("outside_transactional_window", "too long"),
    ],
)
def test_a_lead_we_did_not_call_says_what_to_do(rule: str, says: str) -> None:
    words = attention.block_remedy(rule)
    assert says in words
    assert "nothing for you to do" not in words


# --- the halt --------------------------------------------------------------------------------


async def test_a_forwarding_test_reads_the_halt_fresh(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[bool] = []

    class _Halted:
        outbound_halted = True
        accepting_new_work = True

    async def status(*, force_refresh: bool = False) -> _Halted:
        asked.append(force_refresh)
        return _Halted()

    monkeypatch.setattr(forwarding, "forwarding_calls_ready", lambda: True)
    monkeypatch.setattr(forwarding, "get_platform_status", status)
    tenant_id, _agent_id = await _calling_tenant()
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await forwarding._gate(session, tenant_id=tenant_id, now=datetime.now(UTC))
    assert refused.value.code == "forwarding_test_paused"
    assert asked == [True]


def test_a_hand_over_nobody_took_offers_a_call_back_only_to_an_agent_that_can_book_one() -> None:
    from apps.api.agents.handoff import HANDOFF_CAME_BACK_SAY, HANDOFF_DEGRADED_SAY

    for said in (HANDOFF_CAME_BACK_SAY, HANDOFF_DEGRADED_SAY):
        assert "only if you have a call-back tool" in said
