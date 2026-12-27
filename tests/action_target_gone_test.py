"""An action whose spreadsheet, tab or calendar is gone is the owner's to mend (Needs attention).

The runs here are real: the executor asks a pretend Google, and the job that logs a run writes it.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution, jobs, service
from apps.api.actions.execution import CallFacts
from apps.api.actions.job_routes import read_job_integrations
from apps.api.actions.pre_dial import pre_dial_lookup
from apps.api.campaigns.job_ref import Job
from apps.api.copilot import notes
from apps.api.copilot.diagnostics import diagnose_delivery
from apps.api.core.context import Principal
from apps.api.crm.attention import attention_queue, broken_actions, stopped_actions
from apps.api.db.session import tenant_session
from apps.api.integrations import egress_guard
from apps.workers.action_audit import record_action_invocation
from tests.job_integrations_test import _campaign, _change
from tests.shared_actions_test import _add, _business

pytestmark = pytest.mark.rls

CALLER = "+919876500001"
SHEET, OTHER = "a" * 44, "b" * 44
CAL = "visits@group.calendar.google.com"
Google = Callable[[httpx.Request], httpx.Response]


@pytest.fixture(autouse=True)
def _wired(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    async def _log(job: str, payload: dict[str, Any], **_: Any) -> None:
        await record_action_invocation({}, payload)

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    monkeypatch.setattr(execution, "enqueue", _log)
    execution.reset_access_cache()


async def _account(tenant: UUID, kind: str) -> UUID:
    """A Google connection whose access token is already minted, so no refresh is asked."""
    async with tenant_session(tenant) as s:
        made = await creds.create_credential(
            s, tenant_id=tenant, kind=kind, label="shop@example.in", secret="refresh"
        )
    execution._ACCESS[(str(made.id), made.version)] = ("at", time.monotonic() + 3000, {})
    return made.id


def _look_up(account: UUID, sheet: str = SHEET) -> dict[str, Any]:
    return {
        "kind": "caller_lookup",
        "provider": "sheet",
        "name": "look_up_the_caller",
        "description": "Use this first, to find out who is calling.",
        "trigger": "during_call",
        "pre_call_message": None,
        "credential_id": account,
        "params": [],
        "config": {
            "spreadsheet_id": sheet,
            "worksheet": "Customers",
            "match_header": "Mobile",
            "return_headers": ["Name"],
        },
    }


def _booking(account: UUID) -> dict[str, Any]:
    return {
        "kind": "calendar",
        "provider": "google",
        "name": "book_a_visit",
        "description": "Book the visit once the caller has chosen a time.",
        "trigger": "during_call",
        "pre_call_message": None,
        "credential_id": account,
        "params": [{"name": "start", "source": "ai", "type": "string", "description": "When"}],
        "config": {
            "operation": "book",
            "calendar_id": CAL,
            "start_param": "start",
            "duration_min": 30,
        },
    }


async def _run(tenant: UUID, tool_id: UUID, google: Google, **received: Any) -> str:
    async with tenant_session(tenant) as s:
        tool = await service.get_tool(s, tool_id=tool_id)
        assert tool is not None
        async with httpx.AsyncClient(transport=httpx.MockTransport(google)) as client:
            result = await execution.execute_action(
                s,
                tool=tool,
                received=received,
                source="in_call",
                client=client,
                call=CallFacts(call_ref=f"pc-{uuid4()}", caller_e164=CALLER, direction="inbound"),
            )
    return result.status


def _says(status: int, body: dict[str, Any] | None = None) -> Google:
    return lambda _: httpx.Response(status, json=body or {})


FOUND = _says(200, {"values": [["Name", "Mobile"], ["Ravi", "9876500001"]]})


async def _items(tenant: UUID) -> list[Any]:
    async with tenant_session(tenant) as s:
        return (await broken_actions(s)).items


async def test_a_lost_spreadsheet_is_shown_after_two_runs_and_leaves_after_one_that_works() -> None:
    """FAILS IF: every caller is a stranger because the customer list was deleted, and the owner
    is told nothing."""
    tenant, _, _, (varsha,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, _look_up(account))

    assert await _run(tenant, tool.id, _says(404)) == "sheet_not_shared"
    assert await _items(tenant) == [], "one odd answer is not a lost sheet"
    assert await _run(tenant, tool.id, _says(404)) == "sheet_not_shared"
    (item,) = await _items(tenant)
    assert item.title == "“Look up the caller” cannot open its spreadsheet"
    assert item.detail.startswith("Varsha uses it on calls") and "Choose it again" in item.detail
    assert (item.rule, item.href) == (
        "action_spreadsheet",
        f"/integrations#setup-{tool.setup_id}",
    )

    # Google being busy says nothing about the sheet, either way.
    assert await _run(tenant, tool.id, _says(503)) == "sheet_error"
    async with tenant_session(tenant) as s:
        queue = await attention_queue(s)
        assert queue["counts"]["action_broken"] == 1
        assert [i["title"] for i in queue["items"] if i["kind"] == "action_broken"] == [item.title]
        assert (await stopped_actions(s))[(tool.id, None)] == (item.title, item.href)
        # Pip gives the same answer, and only where it is the answer.
        for channel, broken in (("sheet", True), ("whatsapp", False)):
            found = await diagnose_delivery(s, tenant, channel, None)  # type: ignore[arg-type]
            (check,) = [c for c in found.checks if c.key == "actions"]
            assert (item.title in str(check)) is broken
        linked = await notes._linked(s, role="owner", now=datetime.now(UTC))
        (note,) = [n for n in linked if n.kind == "action_broken"]
        assert note.line == "1 integration has stopped working on calls."

    assert await _run(tenant, tool.id, FOUND) == "found"
    assert await _items(tenant) == []
    async with tenant_session(tenant) as s:
        assert "action_broken" not in (await attention_queue(s))["counts"]


async def test_a_renamed_tab_names_the_tab_and_choosing_another_sheet_clears_it() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, _look_up(account))
    for _ in range(2):
        assert await _run(tenant, tool.id, _says(400)) == "sheet_tab_missing"
    (item,) = await _items(tenant)
    assert item.title == "“Look up the caller” cannot find its tab"
    assert "“Customers”" in item.detail and item.rule == "action_tab"

    async with tenant_session(tenant) as s:
        from apps.api.actions import agent_tools

        await agent_tools.save_setup(
            s, setup_id=tool.setup_id, impersonating=False, values=_look_up(account, OTHER)
        )
    assert await _items(tenant) == []


@pytest.mark.parametrize(
    ("free", "insert", "status", "title"),
    [
        (
            {"calendars": {CAL: {"errors": [{"domain": "global", "reason": "notFound"}]}}},
            None,
            "calendar_not_found",
            "“Book a visit” cannot find its calendar",
        ),
        (
            {"calendars": {CAL: {"busy": []}}},
            httpx.Response(403, json={"error": {"errors": [{"reason": "forbidden"}]}}),
            "calendar_read_only",
            "“Book a visit” cannot save in its calendar",
        ),
        (
            {"calendars": {CAL: {"busy": []}}},
            httpx.Response(403, json={"error": {"errors": [{"reason": "rateLimitExceeded"}]}}),
            "booking_failed",
            None,
        ),
        (
            {"calendars": {CAL: {"errors": [{"reason": "internalError"}]}}},
            None,
            "calendar_error",
            None,
        ),
    ],
)
async def test_a_calendar_that_is_gone_or_only_to_look_at(
    free: dict[str, Any], insert: httpx.Response | None, status: str, title: str | None
) -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    account = await _account(tenant, "google_calendar")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, _booking(account))

    def google(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/freeBusy"):
            return httpx.Response(200, json=free)
        assert insert is not None
        return insert

    start = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    for _ in range(2):
        assert await _run(tenant, tool.id, google, start=start) == status
    items = await _items(tenant)
    assert [i.title for i in items] == ([] if title is None else [title])
    assert all(i.rule == "action_calendar" for i in items)


async def test_a_campaign_s_own_sheet_is_that_campaign_s_to_mend(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The look-up runs before the dial, when there is no call yet to say which campaign.

    FAILS IF: the agent's own sheet, which works, is called lost."""
    tenant, _, _, (varsha,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, _look_up(account))
        diwali = await _campaign(s, tenant, varsha)
        await _change(s, diwali, tool.id, _look_up(account, OTHER))
        plain = await _campaign(s, tenant, varsha, name="Sankranti")

    def google(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={}) if OTHER in str(request.url) else FOUND(request)

    real = httpx.AsyncClient
    monkeypatch.setattr(
        execution, "egress_client", lambda **_: real(transport=httpx.MockTransport(google))
    )

    async def dial(job: Job) -> str | None:
        async with tenant_session(tenant) as s:
            found = await pre_dial_lookup(
                s, tenant_id=tenant, agent_id=varsha, phone_e164=CALLER, job=job
            )
        return found.name

    for _ in range(2):
        assert await dial(diwali) is None
    assert await dial(plain) == "Ravi"
    (item,) = await _items(tenant)
    assert item.href == f"/campaigns/{diwali.id}#campaign-integrations"
    assert "Varsha (Diwali) uses it" in item.detail
    owner = Principal(
        realm="client", user_id=uuid4(), tenant_id=tenant, role="owner", impersonating=False
    )
    async with tenant_session(tenant) as s:
        assert set(await stopped_actions(s)) == {(tool.id, diwali.id)}
        for job, why in ((diwali, item.title), (plain, None)):
            page = await read_job_integrations("campaign", job.id, s, owner)
            assert [(a.stopped, a.stopped_href) for a in page.actions] == [
                (why, None if why is None else item.href)
            ]
        await jobs.use_shared(s, job=diwali, tool_id=tool.id, leave_off=False)
    assert await _items(tenant) == []


async def test_a_lost_account_is_said_once_and_first() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, _look_up(account))
    for _ in range(2):
        await _run(tenant, tool.id, _says(404))
    async with tenant_session(tenant) as s:
        await creds.delete_credential(s, credential_id=account)
    (item,) = await _items(tenant)
    assert (item.title, item.rule) == ("Google Sheets is not connected", "connection")
