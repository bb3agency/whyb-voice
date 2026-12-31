"""Failure and skip branches the full ratchet left unexecuted on the hard-rule surfaces: the
campaign tick, the ledgers, the key re-wrap, an experiment arm's re-publish and the relay note."""

from __future__ import annotations

import uuid
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import carrier_routes
import pytest
from apps.api.agents import service as agents_service
from apps.api.billing.cost_unit import mis_metered_calls, record_cost_unit_correction
from apps.api.billing.service import payments_left_inr
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.legal.catalogue import DOCUMENTS, awaiting_acceptance
from apps.api.main import app
from apps.api.ops import secret_service
from apps.workers import campaign_dispatch
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests import cost_unit_correction_test as cost
from tests.credit_lots_helpers import make_tenant
from tests.lead_dial_routes_test import _dialable_tenant
from tests.publish_verification_test import (
    SCRIPT,
    RecordingEngine,
    _engine,
    _publishable_agent,
    _running_arm,
)

pytestmark = [pytest.mark.rls]


class _RedisDown:
    async def _refused(self, *_a: Any, **_k: Any) -> Any:
        raise ConnectionError("redis is away")

    get = set = delete = _refused


# --- the campaign tick --------------------------------------------------------------------------


async def test_an_unreadable_lease_is_not_taken_for_a_refill(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(campaign_dispatch, "get_redis", _RedisDown)
    assert await campaign_dispatch._refill_holds_the_lease() is False


async def test_a_second_engine_nothing_of_ours_is_on_is_given_no_lines(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engines = [SimpleNamespace(name="fake"), SimpleNamespace(name="pipecat")]
    asked: list[str] = []

    async def not_on_it(engine: str) -> bool:
        asked.append(engine)
        return False

    monkeypatch.setattr(campaign_dispatch, "engines_holding_credentials", lambda: engines)
    monkeypatch.setattr(campaign_dispatch, "_dials_out_on", not_on_it)
    shared = await campaign_dispatch._shared_lines(3)
    assert asked == ["pipecat"]
    assert len(shared.pools) == 1


class _Fleet:
    """`_dispatch_fleet` over clients and lines the test names, with the dials themselves
    recorded instead of made."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, *, free: int) -> None:
        self.work: list[campaign_dispatch.TenantWork] = []
        self.given: dict[uuid.UUID, int] = {}
        self.settled: list[uuid.UUID] = []
        self.dialled: list[tuple[uuid.UUID, int]] = []
        self.failures: list[campaign_dispatch._TenantFailure] = []

        async def work() -> list[campaign_dispatch.TenantWork]:
            return self.work

        async def lines(_outbound: int) -> Any:
            return SimpleNamespace(
                given=self.given, free=free, pools=(), short=list, anyone_waits=lambda: True
            )

        async def plan(tenant_id: uuid.UUID, _shared: Any) -> Any:
            return [(tenant_id, tenant_id, 2, {})], []

        async def settle(settling: list[Any], _failures: Any) -> None:
            self.settled += [one.tenant_id for one in settling]

        async def dial(tenant_id: uuid.UUID, _campaign: Any, take: int, _retry: Any) -> Any:
            self.dialled.append((tenant_id, take))
            return {"dialled": take, "blocked": 0, "exhausted": 0}

        async def nothing() -> None:
            return None

        async def no_wait(*_: Any) -> float:
            return 0.0

        async def whole(budget: int) -> int:
            return budget

        for name, stand_in in {
            "_tenants_with_work": work,
            "_shared_lines": lines,
            "_plan_tenant": plan,
            "_settle_each": settle,
            "_dispatch_for_campaign": dial,
            "dial_hold_refusal": nothing,
            "dial_backoff_remaining_s": no_wait,
            "resume_budget": whole,
        }.items():
            monkeypatch.setattr(campaign_dispatch, name, stand_in)

    def client(self, *, lines: int, **has: bool) -> uuid.UUID:
        tenant_id = uuid.uuid4()
        flags = {"has_due_schedule": False, "has_due_callback": False, **has}
        self.work.append(campaign_dispatch.TenantWork(tenant_id, 0, True, **flags))
        self.given[tenant_id] = lines
        return tenant_id

    async def run(self) -> str:
        return await campaign_dispatch._dispatch_fleet(5, self.failures)


async def test_a_schedule_that_fails_to_start_stops_no_other_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fleet = _Fleet(monkeypatch, free=5)
    broken = fleet.client(lines=0, has_due_schedule=True)
    other = fleet.client(lines=2)

    async def fails(_tenant: uuid.UUID) -> int:
        raise RuntimeError("the schedule cannot be read")

    monkeypatch.setattr(campaign_dispatch, "_fire_due_schedules", fails)
    await fleet.run()
    assert [(f.tenant_id, f.step, f.error) for f in fleet.failures] == [
        (broken, "plan", "RuntimeError")
    ]
    assert (other, 2) in fleet.dialled


async def test_campaigns_after_the_last_free_line_are_settled_and_not_dialled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fleet = _Fleet(monkeypatch, free=2)
    first, second, third = (fleet.client(lines=2) for _ in range(3))
    await fleet.run()
    assert fleet.dialled == [(first, 2)]
    assert fleet.settled == [second, third]


async def test_a_campaign_whose_lines_its_own_call_backs_took_is_only_settled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fleet = _Fleet(monkeypatch, free=5)
    calling_back = fleet.client(lines=2, has_due_callback=True)
    other = fleet.client(lines=2)

    async def calls_back(_tenant: uuid.UUID, lines: int) -> dict[str, int]:
        return {"dialled": lines}

    monkeypatch.setattr(campaign_dispatch, "dispatch_due_callbacks", calls_back)
    await fleet.run()
    assert fleet.dialled == [(other, 2)]
    assert fleet.settled == [calling_back]


# --- the ledgers --------------------------------------------------------------------------------


async def test_one_cost_unit_flip_is_written_once_for_a_call() -> None:
    tenant_id, agent_id = await cost._published_tenant()
    await cost._metered_call(tenant_id, agent_id, source_currency="INR")
    flip = {
        "source_currency": "INR",
        "from_divisor": Decimal(100),
        "to_divisor": Decimal(1),
    }
    async with tenant_session(tenant_id) as session:
        (call,) = await mis_metered_calls(session, source_currency="INR")
        first = await record_cost_unit_correction(session, tenant_id=tenant_id, call=call, **flip)
    corrected = await cost._our_cost(tenant_id)
    # The same candidate again, as a second operator who listed it before the first wrote.
    async with tenant_session(tenant_id) as session:
        again = await record_cost_unit_correction(session, tenant_id=tenant_id, call=call, **flip)
    assert first is not None
    assert again is None
    assert await cost._our_cost(tenant_id) == corrected


async def test_a_refund_of_a_payment_that_credited_nothing_leaves_nothing_to_take_back() -> None:
    tenant_id = await make_tenant("refund-only")
    ref = f"pay_{uuid.uuid4().hex[:14]}"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO credit_ledger (id, tenant_id, delta, reason, meta, balance_after, "
                "occurred_at, created_at) VALUES (:i, :t, -100, 'refund', "
                "jsonb_build_object('payment_ref', CAST(:r AS text)), -100, now(), now())"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "r": ref},
        )
    async with tenant_session(tenant_id) as session:
        assert await payments_left_inr(session, tenant_id=tenant_id, payment_refs=[ref]) == {}


# --- stored keys, legal papers, the account's language ------------------------------------------


async def test_a_rewrap_goes_on_without_its_note_when_redis_is_away(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(secret_service, "get_redis", _RedisDown)
    assert await secret_service._rewrap_after(1) is None
    await secret_service._keep_rewrap_after(1, uuid.uuid4())
    await secret_service._keep_rewrap_after(1, None)


def test_an_acceptance_of_a_version_we_cannot_place_names_no_changes() -> None:
    assert awaiting_acceptance(DOCUMENTS[0], "9999") == []


async def test_choosing_the_language_already_chosen_is_not_audited_again() -> None:
    tenant_id, _agent, _slug, headers = await _dialable_tenant()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        for _ in range(2):
            answer = await client.put(
                "/v1/organization/notes-language", headers=headers, json={"language": "te-IN"}
            )
            assert answer.status_code == 200, answer.text
            assert answer.json()["language"] == "te-IN"
    async with untenanted_session() as session:
        written = await session.scalar(
            text("SELECT count(*) FROM audit_log WHERE tenant_id = :t AND action = :a"),
            {"t": tenant_id, "a": "organization.notes_language_set"},
        )
    assert written == 1


# --- agents and calls ---------------------------------------------------------------------------


async def test_a_republished_arm_we_could_not_record_is_left_on_the_engine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The arm was there before this publish and answers calls: reclaiming it as an orphan would
    take a live arm away."""
    tenant_id, agent_id = await _publishable_agent()
    variant_id, disclosure = await _running_arm(tenant_id, agent_id)

    async def publish(session: Any, existing: str | None) -> str:
        return await agents_service.publish_variant(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            variant_id=variant_id,
            label="B",
            body=SCRIPT,
            disclosure_line=disclosure,
            existing_ref=existing,
        )

    async def cannot_record(*_: Any, **__: Any) -> None:
        raise RuntimeError("the record cannot be written")

    with _engine(RecordingEngine()) as engine:
        async with tenant_session(tenant_id) as session:
            ref = await publish(session, None)
        monkeypatch.setattr(agents_service, "_record_published", cannot_record)
        with pytest.raises(RuntimeError, match="cannot be written"):
            async with tenant_session(tenant_id) as session:
                await publish(session, ref)
        assert ref in engine._agents


async def test_a_relayed_call_we_could_not_note_fails_nothing(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def refused(*_: Any, **__: Any) -> None:
        raise ConnectionError("the queue is away")

    monkeypatch.setattr(carrier_routes, "_take_in", refused)
    await carrier_routes._note_relayed("call-1", "+919876600001")
    (line,) = [r for r in caplog.records if r.getMessage() == "carrier_relay_unnoted"]
    assert line.__dict__["error"] == "ConnectionError"
    assert "9876600001" not in str(line.__dict__)
