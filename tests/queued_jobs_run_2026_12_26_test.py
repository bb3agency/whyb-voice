"""Jobs that had only their inner steps tested, run whole: the function the worker has registered,
handed the payload its writer sends. Each once well, once with what it names gone, once twice."""

from __future__ import annotations

import json
import re
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution, in_call
from apps.api.agents import script_builder
from apps.api.billing import payments, reconciliation
from apps.api.billing.razorpay_api import ProviderPayment
from apps.api.campaigns import finish, improve
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.forwarding import testing
from apps.api.main import app
from apps.api.notifications import routes as notification_routes
from apps.api.ops.service_told import Told
from apps.api.reliability.service import claim_inbox_event
from apps.workers import (
    balances,
    business_copy,
    campaign_script,
    client_actions,
    notifications,
    razorpay_jobs,
)
from apps.workers.settings import FUNCTIONS
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.campaign_controls_test import _account, _campaign
from tests.campaign_improve_test import _best_hours_data
from tests.campaigns_test import _daytime as _daytime
from tests.conftest import create_org_with_receptionist
from tests.forwarding_fixtures import Rig
from tests.forwarding_fixtures import rig_fixture as rig_fixture
from tests.forwarding_verification_test import _client_with_line, _close_window, _start
from tests.razorpay_payments_e2e_test import FakeApi
from tests.script_draft_live_test import _line_with_draft, _script


async def _run(job: str, payload: dict[str, Any], *, job_try: int = 1) -> Any:
    """As arq runs it: by its registered name, and the payload as JSON would bring it."""
    registered = {getattr(f, "name", getattr(f, "__name__", "")): f for f in FUNCTIONS}[job]
    call = getattr(registered, "coroutine", registered)
    return await call({"job_try": job_try}, json.loads(json.dumps(payload)))


async def test_a_forwarding_tests_two_jobs_end_its_calls_and_settle_it_once(rig: Rig) -> None:
    tenant_id, _agent, line_id, _ = await _client_with_line()
    test = await _start(tenant_id, line_id)
    queued = dict(rig.enqueued)
    await _close_window(tenant_id, test.id)
    assert (await _run(testing.HANG_UP_JOB, queued[testing.HANG_UP_JOB])).startswith("ended:")
    settled = await _run(testing.SETTLE_JOB, queued[testing.SETTLE_JOB])
    async with tenant_session(tenant_id) as session:
        assert (await testing.read_test(session, test.id)).status == "settled", settled
    assert await _run(testing.SETTLE_JOB, queued[testing.SETTLE_JOB]) == "already_settled"
    ended = list(rig.engine.hung)
    assert await _run(testing.HANG_UP_JOB, queued[testing.HANG_UP_JOB]) == "ended:0"
    assert rig.engine.hung == ended != [], "a call that is over is not ended again"

    gone = {**queued[testing.SETTLE_JOB], "test_id": str(uuid.uuid4())}
    assert await _run(testing.HANG_UP_JOB, gone) == "ended:0"
    assert isinstance(await _run(testing.SETTLE_JOB, gone), str)


async def test_a_lines_script_is_drafted_once(monkeypatch: pytest.MonkeyPatch) -> None:
    _tenant_id, line_id, _token, proposal_id = await _line_with_draft("drafting")
    wrote: list[UUID] = []

    async def write(holder: Any, kind: str, _started: float) -> str:
        wrote.append(holder.holder_id)
        return kind

    monkeypatch.setattr(campaign_script, "_write", write)
    async with untenanted_session() as session:
        payload = await session.scalar(
            text("SELECT payload FROM outbox_messages WHERE payload->>'proposal_id' = :p"),
            {"p": str(proposal_id)},
        )
    assert await _run("draft_line_script", payload) == "line"
    assert await _run("draft_line_script", payload) == "not_pending"
    gone = {**payload, "line_id": str(uuid.uuid4())}
    assert await _run("draft_line_script", gone) == "not_pending"
    assert wrote == [line_id]


async def test_pips_improve_run_narrows_a_campaigns_hours_once() -> None:
    account = await _account()
    campaign_id = await _campaign(account, status="running")
    await _best_hours_data(account, campaign_id)
    async with tenant_session(account.tenant_id) as session:
        await improve.set_best_hours_auto(session, campaign_id, on=True)
    payload = {"tenant_id": str(account.tenant_id), "campaign_id": str(campaign_id)}
    assert await _run(improve.IMPROVE_JOB, payload) == "opening=False hours=True"
    assert await _run(improve.IMPROVE_JOB, payload) == "opening=False hours=False"
    gone = {**payload, "campaign_id": str(uuid.uuid4())}
    assert await _run(improve.IMPROVE_JOB, gone) == "campaign_gone"


async def test_a_campaigns_finish_is_worked_out_and_written_once_for_its_half_hour() -> None:
    account = await _account()
    campaign_id = await _campaign(account, contacts=20, status="running")
    payload = {"tenant_id": str(account.tenant_id), "campaign_id": str(campaign_id)}
    first = await _run(finish.ESTIMATE_JOB, payload)
    assert await _run(finish.ESTIMATE_JOB, payload) == first != "not_calling"
    async with tenant_session(account.tenant_id) as session:
        rows = await session.scalar(
            text("SELECT count(*) FROM campaign_finishes WHERE campaign_id = :c"),
            {"c": campaign_id},
        )
    assert rows == 1
    gone = {**payload, "campaign_id": str(uuid.uuid4())}
    assert await _run(finish.ESTIMATE_JOB, gone) == "not_calling"


async def test_a_new_prompt_queues_each_copy_behind_it_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    looked: list[UUID] = []

    async def due(tenant: UUID, **_kw: object) -> bool:
        looked.append(tenant)
        return True

    monkeypatch.setattr(
        business_copy, "_DIRECTORY", f"SELECT id FROM organizations WHERE id = '{tenant_id}'"
    )
    monkeypatch.setattr(business_copy, "_due", due)
    payload = {"prompt_version": business_copy.PROMPT_VERSION}
    said = json.loads(await _run(business_copy.UPGRADE_JOB, payload))
    assert said == {"probed": 1, "queued": 1, "failed": 0} and looked == [tenant_id]


async def test_a_sample_alert_goes_to_the_person_who_asked(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        user_id, address = (
            await session.execute(
                text("SELECT u.id, u.email FROM users u JOIN memberships m ON m.user_id = u.id")
            )
        ).one()
    sent: list[str] = []

    async def send(to: str, _email: object) -> bool:
        sent.append(to)
        return True

    monkeypatch.setattr(notifications, "_send_email", send)
    monkeypatch.setattr(get_settings(), "whatsapp_enabled", False)
    payload = {"tenant_id": str(tenant_id), "user_id": str(user_id), "channel": "email"}
    assert await _run("send_alert_sample", payload) == "sent" and sent == [address]
    whatsapp = {**payload, "channel": "whatsapp"}
    assert await _run("send_alert_sample", whatsapp) == "whatsapp_unavailable"
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": user_id})
    assert await _run("send_alert_sample", payload) == "no_address" and len(sent) == 1
    gone = {**payload, "tenant_id": str(uuid.uuid4())}
    assert await _run("send_alert_sample", gone) == "account_closed"


async def test_a_sample_asked_for_twice_is_queued_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """The job sends each time it runs, so the second press stops at the queue."""
    # One window holds every press, whatever the clock says.
    monkeypatch.setattr(notification_routes, "SAMPLE_EVERY_MINUTES", 10**9)
    tenant_id, _slug, token = await _make_tenant()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as http:
        answers = [
            await http.post(
                "/v1/notifications/preferences/sample",
                json={"channel": "email"},
                headers={"Authorization": f"Bearer {token}"},
            )
            for _press in range(2)
        ]
    assert [(a.status_code, a.json()) for a in answers] == [
        (200, {"queued": True}),
        (200, {"queued": False}),
    ]
    async with untenanted_session() as session:
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = :j AND payload->>'tenant_id' = :t"
            ),
            {"j": notification_routes.SAMPLE_JOB, "t": str(tenant_id)},
        )
    assert queued == 1


class _Sheet:
    """One Google sheet over HTTP: rows of cells, column A holding the call."""

    def __init__(self) -> None:
        self.rows: list[list[str]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "GET":
            ranges = request.url.params.get_list("ranges") or [path.rsplit("/", 1)[1]]
            read = [
                {"values": self.rows[:1] if a1.endswith("1:1") else [r[:1] for r in self.rows]}
                for a1 in ranges
            ]
            return httpx.Response(200, json={"valueRanges": read, **read[0]})
        body = json.loads(request.content)
        if ":append" in path:
            self.rows.extend(body["values"])
            return httpx.Response(200, json={})
        for cell in body["data"]:
            at = re.fullmatch(r".*!([A-Z])(\d+)", cell["range"])
            assert at is not None
            column, row = ord(at[1]) - ord("A"), int(at[2]) - 1
            while len(self.rows) <= row:
                self.rows.append([])
            self.rows[row] += [""] * (column + 1 - len(self.rows[row]))
            self.rows[row][column] = cell["values"][0][0]
        return httpx.Response(200, json={})


async def test_a_sheet_row_saved_twice_for_one_call_is_one_row(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The executor itself, with only Google's sheet standing in: a job run again after its
    worker was stopped must not leave the client the call twice."""
    tenant_id, _slug, _token = await _make_tenant()
    tool_id, sheet_id = uuid.uuid4(), uuid.uuid4().hex + "a" * 12
    config = {
        "operation": "record",
        "spreadsheet_id": sheet_id,
        "worksheet": "Calls",
        "columns": [{"header": "Order", "param": "order_id"}],
    }
    params = [{"name": "order_id", "source": "ai", "description": "The order"}]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, kind, provider, name, "
                "description, enabled, trigger, config, params) SELECT :i, :t, id, 'sheets', "
                "'google', 'save_it', 'when asked', true, 'during_call', CAST(:c AS jsonb), "
                "CAST(:p AS jsonb) FROM agents LIMIT 1"
            ),
            {"i": tool_id, "t": tenant_id, "c": json.dumps(config), "p": json.dumps(params)},
        )

    async def signed_in(*_args: object) -> str:
        return "a-token"

    sheet = _Sheet()
    monkeypatch.setattr(execution, "_sheets_token", signed_in)
    monkeypatch.setattr(
        execution,
        "egress_client",
        lambda **_kw: httpx.AsyncClient(transport=httpx.MockTransport(sheet)),
    )
    payload = {
        "tenant_id": str(tenant_id),
        "tool_id": str(tool_id),
        "call_ref": "a-call",
        "job": None,
        "args": {"order_id": "17"},
    }
    assert await _run(in_call.CLIENT_ACTION_JOB, payload) == "row_added"
    assert await _run(in_call.CLIENT_ACTION_JOB, payload) == "row_updated"
    assert [row[1:] for row in sheet.rows] == [["Order"], ["17"]]


async def test_an_action_left_to_the_background_runs_as_the_call_asked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The payload is the one the call itself queues (`in_call.run_in_call_action`)."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        tool_id = uuid.uuid4()
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, kind, name, description, "
                "enabled, trigger, config, params) VALUES (:i, :t, :a, 'custom_api', 'save_it', "
                "'when asked', true, 'during_call', '{}', '[]')"
            ),
            {"i": tool_id, "t": tenant_id, "a": agent_id},
        )
    ran: list[dict[str, Any]] = []
    answers = ["ok", "http_503"]

    async def execute(_session: object, *, tool: Any, received: Any, call: Any, **_: Any) -> Any:
        ran.append({"tool": tool.id, "args": received, "ref": call.call_ref})
        status = answers[min(len(ran), len(answers)) - 1]
        return execution.ExecutionResult(ok=status == "ok", payload={}, status=status)

    monkeypatch.setattr(client_actions, "execute_action", execute)
    payload = {
        "tenant_id": str(tenant_id),
        "tool_id": str(tool_id),
        "call_ref": "a-call",
        "job": {"kind": "line", "id": str(uuid.uuid4())},
        "args": {"order_id": "17"},
    }
    assert await _run(in_call.CLIENT_ACTION_JOB, payload) == "ok"
    assert ran == [{"tool": tool_id, "args": {"order_id": "17"}, "ref": "a-call"}]
    told: list[str] = []
    monkeypatch.setattr(client_actions, "alert", lambda _stage, code, **_kw: told.append(code))
    a_day_ago = {**payload, "since": (datetime.now(UTC) - timedelta(hours=25)).isoformat()}
    assert await _run(in_call.CLIENT_ACTION_JOB, a_day_ago, job_try=9) == "http_503"
    assert told == ["client_action_not_completed"]
    gone = {**payload, "tool_id": str(uuid.uuid4())}
    assert await _run(in_call.CLIENT_ACTION_JOB, gone) == "tool_gone" and len(ran) == 2


async def test_an_action_that_ran_is_written_down_with_what_became_of_it() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    tool_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, kind, name, description, "
                "enabled, trigger, config, params) VALUES (:i, :t, :a, 'custom_api', 'save_it', "
                "'when asked', true, 'during_call', '{}', '[]')"
            ),
            {"i": tool_id, "t": tenant_id, "a": agent_id},
        )
    # As `execution.execute_action` queues it.
    payload = {
        "tenant_id": str(tenant_id),
        "agent_id": str(agent_id),
        "tool_id": str(tool_id),
        "kind": "custom_api",
        "provider": "",
        "status": "http_503",
        "source": "in_call",
        "call_ref": "a-call",
        "credential_id": None,
        "duration_ms": 812,
    }

    async def written() -> tuple[list[Any], int]:
        async with tenant_session(tenant_id) as session:
            runs = await session.execute(
                text("SELECT status, duration_ms, call_ref FROM action_invocations")
            )
            audited = await session.scalar(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'action_tool.invoked'"
                ),
                {"t": tenant_id},
            )
            return [tuple(row) for row in runs], int(audited or 0)

    await _run(execution.ACTION_AUDIT_JOB, payload)
    assert await written() == ([("http_503", 812, "a-call")], 1)
    # Deleted since: the record of what was done stands, and there is no log to add to.
    await _run(execution.ACTION_AUDIT_JOB, {**payload, "tool_id": str(uuid.uuid4())})
    assert await written() == ([("http_503", 812, "a-call")], 2)


async def test_a_services_own_word_settles_the_delivery_that_brought_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    states: list[str] = []

    async def work_out(service: Any, *, told: Any = None) -> str:
        states.append(service.key)
        return "out"

    monkeypatch.setattr(balances, "work_out", work_out)
    async with untenanted_session() as session:
        claim = await claim_inbox_event(
            session,
            provider="pipecat-cloud",
            event_key=uuid.uuid4().hex,
            payload_hash="h",
            event_name="out",
        )
    told = Told(service="pipecat_cloud", state="out", at=datetime.now(UTC).isoformat(), text="")
    payload = {"told": told.kept(), "inbox_id": str(claim.row_id)}
    for _delivery in range(2):
        assert await _run("take_service_word", payload) == "out"
    async with untenanted_session() as session:
        settled = await session.scalar(
            text("SELECT status FROM webhook_inbox_events WHERE id = :i"), {"i": claim.row_id}
        )
    assert settled == "processed" and states == ["pipecat_cloud"] * 2
    # A service we no longer use: nothing is worked out, and its delivery is not left waiting.
    async with untenanted_session() as session:
        claim = await claim_inbox_event(
            session,
            provider="pipecat-cloud",
            event_key=uuid.uuid4().hex,
            payload_hash="h",
            event_name="out",
        )
    gone = {"told": {**told.kept(), "service": "one-we-left"}, "inbox_id": str(claim.row_id)}
    assert await _run("take_service_word", gone) == "malformed" and len(states) == 2
    async with untenanted_session() as session:
        assert (
            await session.scalar(
                text("SELECT status FROM webhook_inbox_events WHERE id = :i"), {"i": claim.row_id}
            )
            == "processed"
        )


async def test_a_reconciliation_asked_for_twice_credits_a_payment_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With only Razorpay's own answers standing in. A payment for an account that is not here
    is told to an operator and credited to nobody."""
    tenant_id, _slug, _token = await _make_tenant()
    ours, nobodys = (f"pay_{uuid.uuid4().hex[:14]}" for _ in range(2))

    def paid(payment_id: str, tenant: UUID) -> ProviderPayment:
        return ProviderPayment(
            payment_id=payment_id,
            status="captured",
            amount_paise=15000,
            currency="INR",
            order_id=None,
            method="upi",
            international=False,
            token_id=None,
            customer_id=None,
            notes={payments.NOTES_TENANT_KEY: str(tenant)},
            error_code=None,
            created_at=int(datetime.now(UTC).timestamp()),
        )

    api = FakeApi(payments=[paid(ours, tenant_id), paid(nobodys, uuid.uuid4())])
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: api)
    monkeypatch.setattr(
        razorpay_jobs, "payment_capability", lambda: SimpleNamespace(creates_orders=True)
    )
    first, second = [await _run("reconcile_razorpay", {}) for _ in range(2)]
    found = {"payments": 2, "refunds": 0, "disputes_late": 0, "unexplained": 1}
    assert first == {**found, "credited_late": 1}
    assert second == {**found, "credited_late": 0}
    async with tenant_session(tenant_id) as session:
        entries = (
            await session.execute(text("SELECT reason, delta, ref FROM credit_ledger"))
        ).all()
    assert [tuple(row) for row in entries] == [("topup", Decimal("150.0000"), ours)]


async def test_an_old_script_stops_asking_for_the_agents_own_list_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A version written before D-1028 still carries the list; `rebuild_collect` takes it out."""
    created = await create_org_with_receptionist(
        name="Bedroom Homes",
        slug=f"old-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email=None,
        created_by=None,
    )
    tenant_id, agent_id = created["id"], created["agent_id"]

    async with tenant_session(tenant_id) as session:
        saved = await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=_script("Which size do you need?"),
            notes=None,
            created_by=None,
        )
        assert saved is not None
        await session.execute(
            text(
                "UPDATE prompt_versions SET body = body || E'\\n[WHAT TO COLLECT]\\n- Budget' "
                "WHERE id = (SELECT system_prompt_id FROM agents WHERE id = :a)"
            ),
            {"a": agent_id},
        )
    payload = {"tenant_id": str(tenant_id), "agent_id": str(agent_id)}
    assert await _run("rebuild_collect", payload) == "rebuilt"
    async with tenant_session(tenant_id) as session:
        held = await session.scalar(
            text(
                "SELECT pv.body FROM agents a JOIN prompt_versions pv "
                "ON pv.id = a.system_prompt_id WHERE a.id = :a"
            ),
            {"a": agent_id},
        )
    assert "Which size" in held and "WHAT TO COLLECT" not in held
    assert await _run("rebuild_collect", payload) == "unchanged"
    assert await _run("rebuild_collect", {**payload, "agent_id": str(uuid.uuid4())}) in (
        "refused",
        "unchanged",
    )
