"""Integrations per agent, campaign and inbound line (D-1178).

An agent is allowed to use an integration or not. Each campaign and line then has it on or off
and may set it differently, and chooses where its results go. Saying nothing means the shared
set-up, so what was live before this keeps working.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import agent_tools, jobs, service, setups
from apps.api.actions import routes as action_routes
from apps.api.actions.service import LoadedTool
from apps.api.campaigns.controls import duplicate_campaign, update_draft
from apps.api.campaigns.job_ref import Job
from apps.api.campaigns.service import create_campaign
from apps.api.core.errors import ProblemError
from apps.api.crm.attention import broken_actions, stopped_actions
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.inbound.lines import update_line
from apps.api.integrations import service as integrations
from apps.api.main import app
from apps.api.whatsapp import template_users
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.impersonation_grant_test import _make_admin, view_as_headers
from tests.shared_actions_test import (
    LOOK_UP,
    _add,
    _business,
    _edit,
    _key,
    _tools,
    _whatsapp,
    _wire,
)

pytestmark = pytest.mark.rls

GUNTUR = "https://guntur.example/orders"


@pytest.fixture(autouse=True)
def _no_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _ok(url: str, *, field: str = "url") -> None:
        return None

    monkeypatch.setattr(service, "assert_public_http_url", _ok)


async def _line(s: AsyncSession, tenant: UUID, agent: UUID, name: str = "Front desk") -> Job:
    line_id = uuid7()
    await s.execute(
        text("INSERT INTO inbound_lines (id, tenant_id, name, agent_id) VALUES (:id, :t, :n, :a)"),
        {"id": line_id, "t": tenant, "n": name, "a": agent},
    )
    return Job("line", line_id)


async def _campaign(s: AsyncSession, tenant: UUID, agent: UUID, name: str = "Diwali") -> Job:
    return Job(
        "campaign",
        await create_campaign(
            s,
            tenant_id=tenant,
            agent_id=agent,
            name=name,
            classification="service",
            number_id=None,
            dlt_template_id=None,
            concurrency=1,
        ),
    )


def _at(url: str, **over: Any) -> dict[str, Any]:
    return {**LOOK_UP, "config": {**LOOK_UP["config"], "url": url}, **over}


async def _change(s: AsyncSession, job: Job, tool: UUID, values: dict[str, Any]) -> jobs.JobAction:
    return await agent_tools.change_on_job(
        s, job=job, tool_id=tool, impersonating=False, values=values
    )


async def _live(s: AsyncSession, agent: UUID, job: Job | None) -> list[LoadedTool]:
    return await jobs.in_call_tools(s, agent_id=agent, job=job)


# ------------------------------------------------------------------ the two switches ----


async def test_a_new_integration_is_off_where_the_agent_already_works_and_on_in_what_is_new() -> (
    None
):
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        old = [await _campaign(s, tenant, varsha), await _line(s, tenant, varsha)]
        tool = await _add(s, tenant, varsha, LOOK_UP)
        new = [await _campaign(s, tenant, varsha, "New"), await _line(s, tenant, varsha, "New")]
        for job in old:
            assert await _live(s, varsha, job) == []
        for job in [*new, None]:
            assert [t.id for t in await _live(s, varsha, job)] == [tool.id]
        await agent_tools.switch_on_job(s, job=old[0], tool_id=tool.id, enabled=True)
        assert len(await _live(s, varsha, old[0])) == 1
        assert await _live(s, varsha, old[1]) == []


async def test_off_for_the_agent_stops_it_everywhere_and_on_again_brings_back_what_was() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        desk = await _line(s, tenant, varsha)
        quiet = await _line(s, tenant, varsha, "Quiet")
        await agent_tools.switch_on_job(s, job=quiet, tool_id=tool.id, enabled=False)
        await _change(s, diwali, tool.id, _at(GUNTUR))
        used = (await jobs.used_in(s, agent_id=varsha))[tool.id]
        assert [(u.kind, u.name) for u in used] == [("campaign", "Diwali"), ("line", "Front desk")]

        await agent_tools.switch_action(s, agent_id=varsha, tool_id=tool.id, enabled=False)
        for job in (diwali, desk, quiet, None):
            assert await _live(s, varsha, job) == []
        with pytest.raises(ProblemError) as refused:
            await agent_tools.switch_on_job(s, job=desk, tool_id=tool.id, enabled=True)
        assert refused.value.code == "action_not_allowed_for_agent"
        # One made while it was off has said nothing, so it follows the agent.
        late = await _line(s, tenant, varsha, "Late")

        await agent_tools.switch_action(s, agent_id=varsha, tool_id=tool.id, enabled=True)
        assert (await _live(s, varsha, diwali))[0].config["url"] == GUNTUR
        assert len(await _live(s, varsha, desk)) == 1
        assert await _live(s, varsha, quiet) == []
        assert await _live(s, varsha, late) == []


async def test_a_set_up_is_deleted_only_once_no_agent_has_it_on() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        assert tool.setup_id is not None
        with pytest.raises(ProblemError) as refused:
            await setups.forget(s, setup_id=tool.setup_id)
        assert refused.value.code == "action_setup_in_use"
        await agent_tools.switch_action(s, agent_id=varsha, tool_id=tool.id, enabled=False)
        await setups.forget(s, setup_id=tool.setup_id)
        assert await _tools(s, varsha) == []
        assert await setups.list_setups(s) == []


async def test_allowing_one_wakes_an_agent_whose_actions_were_all_off_without_the_rest() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        first = await _add(s, tenant, varsha, LOOK_UP)
        desk = await _line(s, tenant, varsha)
        await service.set_actions_enabled(s, agent_id=varsha, enabled=False)
        second = await _add(s, tenant, varsha, {**LOOK_UP, "name": "find_price"})
        assert [t.id for t in await _live(s, varsha, None)] == [second.id]
        assert await _live(s, varsha, desk) == []
        held = await service.get_tool(s, tool_id=first.id)
        assert held is not None and not held.enabled


# ------------------------------------------------------------------- its own set-up ----


async def test_a_campaign_keeps_only_what_it_changed_and_follows_the_rest() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali, holi = await _campaign(s, tenant, varsha), await _campaign(s, tenant, varsha, "H")
        done = await _change(s, diwali, tool.id, _at(GUNTUR))
        assert done.changed_here == ("config.url",)
        assert (await _live(s, varsha, holi))[0].config["url"] == LOOK_UP["config"]["url"]
        assert (await _live(s, varsha, None))[0].config["url"] == LOOK_UP["config"]["url"]

        await _edit(s, tool.setup_id, {**LOOK_UP, "pre_call_message": "Let me look."})
        (mine,) = await _live(s, varsha, diwali)
        assert mine.config["url"] == GUNTUR and mine.pre_call_message == "Let me look."

        back = await agent_tools.change_on_job(
            s, job=diwali, tool_id=tool.id, impersonating=False, values=None
        )
        assert back.changed_here == () and back.tool.config["url"] == LOOK_UP["config"]["url"]


async def test_its_name_and_when_it_runs_are_not_a_campaign_s_to_change() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        done = await _change(
            s, diwali, tool.id, {**LOOK_UP, "name": "other", "trigger": "after_call"}
        )
        assert done.changed_here == () and done.tool.name == "look_up_order"


async def test_a_shared_edit_that_would_break_a_campaign_leaves_it_as_it_was() -> None:
    """The campaign sends its own detail under a name the shared edit no longer collects."""
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        query = [{"key": "order", "param": "order_id"}]
        await _change(
            s, diwali, tool.id, {**LOOK_UP, "config": {**LOOK_UP["config"], "query": query}}
        )
        (before,) = await _live(s, varsha, diwali)
        await _edit(
            s,
            tool.setup_id,
            {
                **LOOK_UP,
                "params": [{**LOOK_UP["params"][0], "name": "number"}],
                "config": {**LOOK_UP["config"], "query": [{"key": "id", "param": "number"}]},
            },
        )
        (after,) = await _live(s, varsha, diwali)
        assert (after.config, after.params) == (before.config, before.params)
        assert (await _live(s, varsha, None))[0].params[0]["name"] == "number"


async def test_a_copied_campaign_uses_what_its_source_used() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        await _change(s, diwali, tool.id, _at(GUNTUR))
        copy, _added = await duplicate_campaign(
            s, tenant_id=tenant, source_id=diwali.id, name=None, with_unreached=False
        )
        assert (await _live(s, varsha, Job("campaign", copy)))[0].config["url"] == GUNTUR


async def test_a_new_voice_keeps_what_the_campaign_and_the_line_set_for_themselves() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        orders = await _add(s, tenant, varsha, LOOK_UP)
        stock = await _add(s, tenant, varsha, _at(GUNTUR, name="find_stock"))
        for tool in (orders, stock):
            assert tool.setup_id is not None
            await agent_tools.start_using(
                s, agent_id=kiran, setup_id=tool.setup_id, impersonating=False
            )
        for job in (await _campaign(s, tenant, varsha), await _line(s, tenant, varsha)):
            await _change(s, job, orders.id, _at("https://diwali.example/orders"))
            await agent_tools.switch_on_job(s, job=job, tool_id=stock.id, enabled=False)
            if job.kind == "campaign":
                await update_draft(s, campaign_id=job.id, changes={"agent_id": kiran})
            else:
                await update_line(s, job.id, agent_id=kiran)
            (mine,) = await _live(s, kiran, job)
            assert mine.agent_id == kiran
            assert mine.config["url"] == "https://diwali.example/orders"


async def test_a_neighbour_s_choices_are_not_there() -> None:
    a, _, _, (varsha,) = await _business("Varsha")
    b, _, _, _ = await _business("Kiran")
    async with tenant_session(a) as s:
        tool = await _add(s, a, varsha, LOOK_UP)
        diwali = await _campaign(s, a, varsha)
        await _change(s, diwali, tool.id, _at(GUNTUR))
        endpoint = await _destination(s, a)
        await jobs_choose(s, diwali, endpoint, enabled=False)
    async with tenant_session(b) as s:
        for table in ("job_actions", "job_destinations"):
            assert (await s.execute(text(f"SELECT count(*) FROM {table}"))).scalar_one() == 0
            changed = await s.execute(text(f"UPDATE {table} SET enabled = true"))
            assert changed.rowcount == 0  # type: ignore[attr-defined]
        with pytest.raises(ProblemError) as absent:
            await jobs.switch(s, job=diwali, tool_id=tool.id, enabled=True)
        assert absent.value.kind == "not_found"


def _migration() -> Any:
    path = next(
        (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob("e4b9c2d7a615_*.py")
    )
    spec = importlib.util.spec_from_file_location("job_integrations", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_the_migration_carries_what_a_line_had_switched_off() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        await _add(s, tenant, varsha, LOOK_UP)
        await _add(s, tenant, varsha, {**LOOK_UP, "name": "find_price"})
        desk = await _line(s, tenant, varsha)
        await s.execute(
            text("UPDATE inbound_lines SET actions_off = ARRAY['find_price'] WHERE id = :l"),
            {"l": desk.id},
        )
        await s.execute(text(_migration().CARRY_LINES_SQL))
        assert [t.name for t in await _live(s, varsha, desk)] == ["look_up_order"]


# ------------------------------------------------------------ accounts and messages ----


async def test_an_account_only_one_campaign_uses_stops_that_campaign_alone() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        shared, other = await _key(s, tenant), await _key(s, tenant)
        tool = await _add(s, tenant, varsha, _whatsapp(shared))
        diwali = await _campaign(s, tenant, varsha)
        await _change(s, diwali, tool.id, _whatsapp(other))
        usage = {u.credential_id: u.actions for u in await setups.credential_usage(s)}
        assert usage[other] == ("send_app_link",)
        await s.execute(
            text(
                "INSERT INTO action_invocations (id, tenant_id, agent_id, tool_id, source, "
                "status, credential_id, created_at, updated_at) VALUES (:id, :t, :a, :tool, "
                "'in_call', 'auth_failed', :c, clock_timestamp() + interval '1 second', now())"
            ),
            {"id": uuid7(), "t": tenant, "a": varsha, "tool": tool.id, "c": other},
        )
        assert (await broken_actions(s)).total == 1
        stopped = await stopped_actions(s)
        assert set(stopped) == {(tool.id, diwali.id)}
        # Deleting an agent archives it, and it then tells no caller anything.
        await s.execute(
            text("UPDATE agents SET status = 'archived', archived_at = now() WHERE id = :a"),
            {"a": varsha},
        )
        assert (await broken_actions(s)).total == 0
        assert await stopped_actions(s) == {}


async def test_a_message_that_changes_is_followed_by_a_campaign_s_own_version() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    asks = {"name": "city", "source": "ai", "type": "string", "description": "City"}
    async with tenant_session(tenant) as s:
        key = await _key(s, tenant)
        base = _whatsapp(key)
        tool = await _add(s, tenant, varsha, base)
        diwali = await _campaign(s, tenant, varsha)
        own = _whatsapp(
            key,
            params=[*base["params"], asks],
            config={**base["config"], "template": "festival", "body_params": ["city"]},
        )
        await _change(s, diwali, tool.id, own)
        agents = await template_users.follow(
            s,
            template_users.Message(uuid7(), key, "festival", "te"),
            before=[1],
            after=[1, 2],
            details=[{"label": "City", "example": "Guntur"}, {"label": "Day", "example": "Monday"}],
        )
        assert agents == [varsha]
        (mine,) = await _live(s, varsha, diwali)
        assert mine.config["body_params"] == ["city", "day"]
        assert {p["name"] for p in mine.params} == {"recipient", "city", "day"}
        assert (await _tools(s, varsha))[0].config["template"] == "app_link"


# ------------------------------------------------------------------ where results go ----


async def _destination(s: AsyncSession, tenant: UUID, *, every_call: bool = True) -> UUID:
    endpoint = uuid7()
    await s.execute(
        text(
            "INSERT INTO outbound_webhooks (id, tenant_id, kind, url, secret_ref, events, "
            "every_call, active) VALUES (:id, :t, 'google_sheets', :u, :c, "
            "ARRAY['call.completed'], :every, true)"
        ),
        {
            "id": endpoint,
            "t": tenant,
            "u": f"1{endpoint.hex}",
            "c": str(uuid7()),
            "every": every_call,
        },
    )
    return endpoint


async def jobs_choose(s: AsyncSession, job: Job, endpoint: UUID, *, enabled: bool) -> None:
    from apps.api.integrations import job_destinations

    await job_destinations.choose(s, job=job, endpoint_id=endpoint, enabled=enabled)


async def _sent_to(s: AsyncSession, tenant: UUID, **about: Any) -> set[UUID]:
    call = str(uuid7())
    await integrations.enqueue_events(
        s,
        tenant_id=tenant,
        event="call.completed",
        rows=[{"call_id": call, **{k: str(v) for k, v in about.items()}}],
    )
    rows = await s.execute(
        text("SELECT payload FROM outbox_messages WHERE payload::text LIKE :call"),
        {"call": f"%{call}%"},
    )
    return {UUID(str(r[0]["endpoint_id"])) for r in rows}


async def test_each_campaign_s_results_go_where_it_chose() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        everyone = await _destination(s, tenant)
        festival = await _destination(s, tenant, every_call=False)
        diwali, holi = await _campaign(s, tenant, varsha), await _campaign(s, tenant, varsha, "H")
        await jobs_choose(s, diwali, festival, enabled=True)
        await jobs_choose(s, diwali, everyone, enabled=False)
        assert await _sent_to(s, tenant, campaign_id=diwali.id) == {festival}
        assert await _sent_to(s, tenant, campaign_id=holi.id) == {everyone}
        assert await _sent_to(s, tenant) == {everyone}


# --------------------------------------------------------------------------- doors ----


async def test_a_campaign_s_integrations_page_end_to_end() -> None:
    tenant, slug, token, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        endpoint = await _destination(s, tenant)
    headers = {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
    base = f"/v1/job-integrations/campaign/{diwali.id}"
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://api", headers=headers
    ) as http:
        page = (await http.get(base)).json()
        assert page["agent_name"] == "Varsha"
        (action,) = page["actions"]
        assert action["enabled"] and action["allowed"] and action["changed_here"] == []
        assert [c["heading"] for c in page["columns"]][:2] == ["Name", "What they want"]
        assert page["results"][0]["enabled"] and page["results"][0]["shared"]
        # Its Google account was disconnected.
        assert page["results"][0]["credential_id"] is None

        changed = await http.put(f"{base}/actions/{tool.id}", json=_wire(_at(GUNTUR)))
        assert changed.status_code == 200, changed.text
        assert changed.json()["actions"][0]["changed_here"] == ["config.url"]
        back = await http.post(f"{base}/actions/{tool.id}/use-shared")
        assert back.json()["actions"][0]["changed_here"] == []
        off = await http.put(f"{base}/actions/{tool.id}/enabled", json={"enabled": False})
        assert not off.json()["actions"][0]["enabled"] and off.json()["actions"][0]["allowed"]
        away = await http.put(f"{base}/results/{endpoint}", json={"enabled": False})
        assert away.status_code == 200, away.text
        assert away.json()["results"][0]["enabled"] is False
        only = await http.put(
            f"/v1/integrations/endpoints/{endpoint}/every-call", json={"every_call": False}
        )
        assert only.status_code == 200 and only.json()["every_call"] is False
        absent = await http.get(f"/v1/job-integrations/line/{uuid7()}")
        assert absent.status_code == 404


async def test_an_operator_changes_a_campaign_s_and_never_switches_on() -> None:
    tenant, slug, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        diwali = await _campaign(s, tenant, varsha)
        endpoint = await _destination(s, tenant)
    _admin, token = await _make_admin()
    base = f"/v1/job-integrations/campaign/{diwali.id}"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        headers = await view_as_headers(http, token, slug)
        changed = await http.put(
            f"{base}/actions/{tool.id}", json=_wire(_at(GUNTUR)), headers=headers
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()["actions"][0]["enabled"] is False
        for path in (f"actions/{tool.id}/enabled", f"results/{endpoint}"):
            on = await http.put(f"{base}/{path}", json={"enabled": True}, headers=headers)
            assert on.status_code == 403, path


async def test_a_new_spreadsheet_is_made_in_the_owner_s_drive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[httpx.Request] = []

    def google(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if request.method == "POST":
            return httpx.Response(
                200, json={"spreadsheetId": "1" * 30, "spreadsheetUrl": "https://docs.example/1"}
            )
        if "missing" in request.url.path:
            return httpx.Response(404, json={})
        return httpx.Response(200, json={"sheets": [{"properties": {"title": "Leads"}}, {}]})

    async def token(*_: Any, **__: Any) -> str:
        return "token"

    monkeypatch.setattr(
        action_routes,
        "egress_client",
        lambda **_: httpx.AsyncClient(transport=httpx.MockTransport(google)),
    )
    monkeypatch.setattr(action_routes, "_sheets_token", token)
    tenant, slug, session_token, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        await _campaign(s, tenant, varsha)
    headers = {"Authorization": f"Bearer {session_token}", "X-Org-Slug": slug}
    base = f"/v1/integrations/google-sheets/{uuid7()}/spreadsheets"
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://api", headers=headers
    ) as http:
        made = await http.post(base, json={"title": " Diwali ", "worksheet": "Bookings"})
        assert made.status_code == 201, made.text
        assert made.json()["spreadsheet_id"] == "1" * 30
        assert json.loads(asked[0].content) == {
            "properties": {"title": "Diwali"},
            "sheets": [{"properties": {"title": "Bookings"}}],
        }
        blank = await http.post(base, json={"title": "  ", "worksheet": "Bookings"})
        assert blank.status_code == 422
        tabs = await http.get(f"{base}/{'1' * 30}/tabs")
        assert tabs.json() == {"tabs": ["Leads"]}
        gone = await http.get(f"{base}/missing{'1' * 30}/tabs")
        assert gone.status_code == 422 and "spreadsheet_not_opened" in gone.text


async def test_a_sheet_s_columns_are_the_ones_chosen_in_their_order() -> None:
    from apps.api.integrations.routes import SheetColumnIn, _sheet_layout

    layout = _sheet_layout(
        [
            SheetColumnIn(field="fields.name", heading="Name"),
            SheetColumnIn(field="summary", heading=" What was said "),
            SheetColumnIn(field="phone", heading="Call them on"),
        ]
    )
    assert layout == {
        "columns": ["fields.name", "summary", "phone"],
        "headers": {"fields.name": "Name", "summary": "What was said", "phone": "Call them on"},
    }
    for bad in ("fields.Not A Key", "nothing_we_send"):
        with pytest.raises(ProblemError) as refused:
            _sheet_layout([SheetColumnIn(field=bad, heading="X")])
        assert refused.value.code == "sheet_column_unknown"
