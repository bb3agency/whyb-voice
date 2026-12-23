"""A finance business starts calls only from a 1600 number (D-1181).

Pinned here: the business type gives the starting answer and an operator's checked answer
wins both ways; every outgoing voice path of a covered client is refused by one rule name
unless the number it shows is in the series; answering, WhatsApp and the owner's test call
to their own phone are untouched; the operator's write is audited, tenant-scoped, and takes
a code whenever it can lift the block.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from apps.api.admin.health import Account, tenant_health
from apps.api.agents import service as agents_service
from apps.api.campaigns import service as campaigns
from apps.api.compliance import regulated_caller as rule
from apps.api.compliance.service import DispatchDecision, check_dispatch
from apps.api.copilot.diagnostics import account_outbound
from apps.api.core.errors import ProblemError
from apps.api.core.loadshed import get_platform_status
from apps.api.crm.attention import stalled_campaigns
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.legal.readiness import readiness_rows
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.kyc_two_paths_test import _admin_headers, confirmed
from tests.outbound_consent_policy_test import _fresh_phone, _tenant
from whyb_shared import verticals

pytestmark = pytest.mark.rls

RULE = rule.REGULATED_NUMBER_RULE


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    """11:00 IST, so calling hours are never what refuses."""
    monkeypatch.setattr(
        "apps.api.compliance.service.ist_now", lambda: datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    )


async def _client_of(vertical: str | None, slug: str) -> tuple[uuid.UUID, uuid.UUID]:
    tenant_id, agent_id = await _tenant(slug)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET vertical_template = :v WHERE id = :t"),
            {"v": vertical, "t": tenant_id},
        )
    return tenant_id, agent_id


async def _gate(tenant_id: uuid.UUID, agent_id: uuid.UUID, **kwargs: Any) -> DispatchDecision:
    async with tenant_session(tenant_id) as session:
        return await check_dispatch(
            session, tenant_id=tenant_id, agent_id=agent_id, phone_e164=_fresh_phone(), **kwargs
        )


async def _answer(tenant_id: uuid.UUID, decision: bool | None, reason: str | None) -> None:
    async with tenant_session(tenant_id) as session:
        await rule.set_regulated_caller(
            session, tenant_id=tenant_id, decision=decision, reason=reason
        )


async def _renumber(tenant_id: uuid.UUID, prefix: str) -> uuid.UUID:
    """Every number of the client's becomes one in `prefix`; returns one of them."""
    async with tenant_session(tenant_id) as session:
        ids = (
            (await session.execute(text("SELECT id FROM phone_numbers WHERE released_at IS NULL")))
            .scalars()
            .all()
        )
        assert ids, "the fixture binds one number to the agent"
        for number_id in ids:
            await session.execute(
                text("UPDATE phone_numbers SET e164 = :e WHERE id = :id"),
                {"e": f"{prefix}{uuid.uuid4().int % 1000000:06d}", "id": number_id},
            )
    return uuid.UUID(str(ids[0]))


async def _campaign(
    tenant_id: uuid.UUID, agent_id: uuid.UUID, *, status: str = "draft", people: int = 0
) -> uuid.UUID:
    campaign_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, status, classification, "
                "created_at, updated_at) VALUES (:id, :t, :a, 'Renewals', :s, 'service', now(), "
                "now())"
            ),
            {"id": campaign_id, "t": tenant_id, "a": agent_id, "s": status},
        )
        for _ in range(people):
            await session.execute(
                text(
                    "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, "
                    "status, created_at, updated_at) VALUES (gen_random_uuid(), :t, :c, :p, "
                    "'pending', now(), now())"
                ),
                {"t": tenant_id, "c": campaign_id, "p": _fresh_phone()},
            )
    return campaign_id


# --- who is covered --------------------------------------------------------------------------


def test_the_data_file_marks_the_finance_trades_and_no_other() -> None:
    assert {v.key for v in verticals.all_types() if v.regulated_finance} == {"insurance", "finance"}


@pytest.mark.parametrize("vertical", ["insurance", "finance"])
async def test_a_finance_business_is_refused_every_outgoing_call(vertical: str) -> None:
    tenant_id, agent_id = await _client_of(vertical, f"reg-{vertical}")
    decision = await _gate(tenant_id, agent_id)
    assert (decision.allowed, decision.rule) == (False, RULE)
    assert decision.reason == rule.REGULATED_NUMBER_REASON


@pytest.mark.parametrize("vertical", ["retail", "custom", None])
async def test_any_other_business_calls_as_before(vertical: str | None) -> None:
    tenant_id, agent_id = await _client_of(vertical, "reg-other")
    decision = await _gate(tenant_id, agent_id)
    assert decision.allowed, decision.rule


async def test_an_operators_answer_wins_both_ways_and_can_be_cleared() -> None:
    agency, agency_agent = await _client_of("insurance", "reg-agency")
    await _answer(agency, False, "One person, sells for an insurer, no licence")
    assert (await _gate(agency, agency_agent)).allowed
    await _answer(agency, None, None)
    assert (await _gate(agency, agency_agent)).rule == RULE

    bank, bank_agent = await _client_of("custom", "reg-bank")
    await _answer(bank, True, "Co-operative bank, RBI licence seen")
    assert (await _gate(bank, bank_agent)).rule == RULE


async def test_an_answer_needs_a_reason_and_the_database_agrees() -> None:
    tenant_id, _ = await _client_of("insurance", "reg-reason")
    with pytest.raises(ProblemError) as refused:
        await _answer(tenant_id, False, "   ")
    assert refused.value.code == "regulated_caller_reason_required"
    with pytest.raises(IntegrityError):
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE organizations SET calls_from_1600_only = false WHERE id = :t"),
                {"t": tenant_id},
            )


async def test_a_client_that_does_not_exist_is_not_found() -> None:
    absent = uuid.uuid4()
    with pytest.raises(ProblemError) as missing:
        async with tenant_session(absent) as session:
            await rule.read_regulated_caller(session, tenant_id=absent)
    assert missing.value.kind == "not_found"
    # The dial gate names a gone account itself, so the rule must not raise in front of it.
    async with tenant_session(absent) as session:
        assert await rule.account_regulated_blocker(session, tenant_id=absent) is None
        decision = await check_dispatch(
            session, tenant_id=absent, agent_id=uuid.uuid4(), phone_e164=_fresh_phone()
        )
    assert not decision.allowed and decision.rule != RULE


# --- which number --------------------------------------------------------------------------------


async def test_a_1600_number_opens_calling_and_a_1601_does_not() -> None:
    """1601 is the prefix for listed sectors outside finance."""
    tenant_id, agent_id = await _client_of("insurance", "reg-series")
    await _renumber(tenant_id, "+911601")
    assert (await _gate(tenant_id, agent_id)).rule == RULE
    await _renumber(tenant_id, "+911600")
    assert (await _gate(tenant_id, agent_id)).rule != RULE


async def test_a_campaign_on_an_ordinary_number_is_refused_beside_a_1600_one() -> None:
    tenant_id, agent_id = await _client_of("finance", "reg-mixed")
    await _renumber(tenant_id, "+911600")
    ordinary = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, e164, series, created_at, updated_at) "
                "VALUES (:id, :t, :e, 'standard', now(), now())"
            ),
            {
                "id": ordinary,
                "t": tenant_id,
                "e": f"+9180{uuid.uuid4().int % 100000000:08d}",
            },
        )
        assert await rule.account_regulated_blocker(session, tenant_id=tenant_id) is None
    assert (await _gate(tenant_id, agent_id, number_id=ordinary)).rule == RULE
    campaign_id = await _campaign(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET number_id = :n WHERE id = :c"),
            {"n": ordinary, "c": campaign_id},
        )
        blockers = await campaigns.launch_blockers(
            session, tenant_id=tenant_id, campaign_id=campaign_id
        )
    assert [b.rule for b in blockers].count(RULE) == 1


async def test_the_dial_itself_refuses_before_any_call_is_written() -> None:
    tenant_id, agent_id = await _client_of("insurance", "reg-dial")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE agents SET engine_agent_ref = COALESCE(engine_agent_ref, 'reg-ref') "
                "WHERE id = :a"
            ),
            {"a": agent_id},
        )
    with pytest.raises(ProblemError) as refused:
        async with tenant_session(tenant_id) as session:
            await agents_service.dispatch_call(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                lead_id=None,
                phone_e164=_fresh_phone(),
            )
    assert refused.value.code == RULE
    assert agents_service.dial_was_not_placed(refused.value)
    async with tenant_session(tenant_id) as session:
        assert (await session.execute(text("SELECT count(*) FROM calls"))).scalar_one() == 0
        # A number in the series passes the same check.
        await rule.refuse_number_outside_series(
            session, tenant_id=tenant_id, presented=["+911600123456"]
        )


# --- what is never touched ---------------------------------------------------------------------


async def test_whatsapp_and_the_owners_own_test_call_are_not_asked() -> None:
    tenant_id, agent_id = await _client_of("insurance", "reg-free")
    assert (await _gate(tenant_id, agent_id, places_call=False)).rule != RULE
    async with tenant_session(tenant_id) as session:

        async def ask(own: bool) -> tuple[str, str] | None:
            return await rule.regulated_dial_blocker(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                trial_call=True,
                own_number_attested=own,
            )

        assert await ask(True) is None
        refused = await ask(False)
    assert refused is not None and refused[0] == RULE


# --- what each screen says -----------------------------------------------------------------------


async def test_the_launch_screen_names_it_and_does_not_sell_a_number_that_cannot_help() -> None:
    tenant_id, agent_id = await _client_of("insurance", "reg-launch")
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE phone_numbers SET released_at = now()"))
    campaign_id = await _campaign(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        launch = [
            b.rule
            for b in await campaigns.launch_blockers(
                session, tenant_id=tenant_id, campaign_id=campaign_id
            )
        ]
        running = [
            b.rule
            for b in await campaigns.not_calling_reasons(
                session, tenant_id=tenant_id, campaign_id=campaign_id, agent_status="live"
            )
        ]
    for rules in (launch, running):
        assert rules.count(RULE) == 1
        assert not set(rules) & campaigns.NEEDS_A_NUMBER_RULES


async def test_a_running_campaign_of_a_client_found_to_be_regulated_is_named() -> None:
    tenant_id, agent_id = await _client_of("custom", "reg-running")
    campaign_id = await _campaign(tenant_id, agent_id, status="running", people=1)
    await _answer(tenant_id, True, "RBI licence seen")
    async with tenant_session(tenant_id) as session:
        items = (await stalled_campaigns(session)).items
    mine = [item for item in items if item.id == str(campaign_id)]
    assert [item.rule for item in mine] == [RULE]
    assert mine[0].detail == rule.REGULATED_NUMBER_REASON
    assert mine[0].href == f"/campaigns/{campaign_id}"


async def test_readiness_and_pip_say_it_for_a_client_that_calls_out() -> None:
    tenant_id, _ = await _client_of("finance", "reg-ready")
    platform = await get_platform_status()
    async with tenant_session(tenant_id) as session:
        rows = await readiness_rows(session, tenant_id=tenant_id, platform=platform)
        check = await account_outbound(session, tenant_id)
        await session.execute(text("UPDATE agents SET direction = 'inbound'"))
        answering_only = await readiness_rows(session, tenant_id=tenant_id, platform=platform)
    assert RULE in [row.rule for row in rows]
    assert check.status == "problem" and check.detail == rule.REGULATED_NUMBER_REASON
    assert RULE not in [row.rule for row in answering_only]


async def test_the_health_board_asks_us_to_check_and_then_stops_asking() -> None:
    tenant_id, _ = await _client_of("insurance", "reg-health")
    account = Account(
        tenant_id=tenant_id,
        name="Reg",
        slug="reg",
        status="active",
        plan_tier="managed",
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
    )

    async def ours() -> set[str]:
        async with tenant_session(tenant_id) as session:
            health = await tenant_health(session, account=account)
        signals = health.signals if health is not None else ()
        return {c for s in signals if s.rule == "outbound_blocked" for c in s.causes}

    assert RULE in await ours()
    await _answer(tenant_id, True, "IRDAI licence seen")
    assert RULE not in await ours()


# --- the operator's screen ----------------------------------------------------------------------


async def test_the_operator_reads_and_records_it_audited_and_lifting_takes_a_code() -> None:
    tenant_id, agent_id = await _client_of("insurance", "reg-admin")
    other, _ = await _client_of("insurance", "reg-admin-other")
    admin = await _admin_headers()
    path = f"/v1/admin/tenants/{tenant_id}/regulated-caller"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        first = (await http.get(path, headers=admin)).json()
        assert first["covered"] is True and first["decision"] is None
        assert first["by_business_type"] is True and first["calls_blocked"] is True
        assert first["talks_about_money"] is None
        assert first["decided_by"] is None

        body = {"decision": False, "reason": "No licence of its own"}
        unconfirmed = await http.post(path, headers=admin, json=body)
        assert unconfirmed.status_code == 403
        lift = confirmed(admin, f"lift_regulated_caller:{tenant_id}")
        lifted = await http.post(path, headers=lift, json=body)
        assert lifted.status_code == 200, lifted.text
        assert lifted.json()["covered"] is False and lifted.json()["calls_blocked"] is False
        async with untenanted_session() as names:
            who = (
                await names.execute(
                    text("SELECT name FROM admin_users WHERE id = :id"),
                    {"id": admin["Authorization"].rsplit(":", 1)[1]},
                )
            ).scalar_one()
        assert lifted.json()["decided_by"] == who
        assert (await http.get(path, headers=admin)).json()["decided_by"] == who
        assert (await _gate(tenant_id, agent_id)).allowed

        blocked = await http.post(
            path, headers=admin, json={"decision": True, "reason": "Licence seen"}
        )
        assert blocked.status_code == 200, "saying it is regulated only blocks"
        untouched = (
            await http.get(f"/v1/admin/tenants/{other}/regulated-caller", headers=admin)
        ).json()
        assert untouched["decision"] is None
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'organization.regulated_caller_set'"
                ),
                {"t": tenant_id},
            )
        ).scalar_one()
    assert rows == 2


async def test_one_client_cannot_read_or_change_anothers_answer() -> None:
    mine, _ = await _client_of("retail", "reg-mine")
    theirs, _ = await _client_of("insurance", "reg-theirs")
    async with tenant_session(mine) as session:
        with pytest.raises(ProblemError):
            await rule.read_regulated_caller(session, tenant_id=theirs)
        await rule.set_regulated_caller(session, tenant_id=theirs, decision=False, reason="No")
    async with tenant_session(theirs) as session:
        assert (await rule.read_regulated_caller(session, tenant_id=theirs)).decision is None
