"""An action is set up once for the business and used by its agents (D-1155).

What must hold: existing agents keep exactly what they had; an edit for all reaches every agent
less the settings one keeps; what messages or charges a customer is chosen agent by agent; an
operator never switches anything on; and one lost account names every agent it stops.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.actions import agent_tools, jobs, service, setups
from apps.api.actions import credentials as creds
from apps.api.agents import lifecycle
from apps.api.core.errors import ProblemError
from apps.api.crm.attention import broken_actions
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.main import app
from apps.api.reliability.engine_actions import client_definitions, too_many_client_actions
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.api_security_test import _make_tenant
from tests.impersonation_grant_test import _make_admin, view_as_headers

pytestmark = [pytest.mark.rls]


@pytest.fixture(autouse=True)
def _no_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _ok(url: str, *, field: str = "url") -> None:
        return None

    monkeypatch.setattr(service, "assert_public_http_url", _ok)


async def _business(*names: str) -> tuple[UUID, str, str, list[UUID]]:
    """A client with these agents, its first one included."""
    tenant, slug, token = await _make_tenant()
    async with tenant_session(tenant) as s:
        agents = [UUID(str((await s.execute(text("SELECT id FROM agents"))).scalar_one()))]
        await s.execute(
            text("UPDATE agents SET name = :n WHERE id = :a"), {"n": names[0], "a": agents[0]}
        )
        for name in names[1:]:
            agents.append(await _agent(s, tenant, name))
    return tenant, slug, token, agents


async def _agent(s: AsyncSession, tenant: UUID, name: str) -> UUID:
    return await lifecycle.create_agent(
        s, tenant_id=tenant, name=name, direction="inbound", language_primary="te-IN"
    )


LOOK_UP: dict[str, Any] = {
    "kind": "custom_api",
    "provider": None,
    "name": "look_up_order",
    "description": "Use this when the caller asks about an order.",
    "trigger": "during_call",
    "pre_call_message": "One moment.",
    "credential_id": None,
    "params": [{"name": "order_id", "source": "ai", "type": "string", "description": "The id"}],
    "config": {
        "method": "GET",
        "url": "https://api.shop.example/orders",
        "query": [{"key": "id", "param": "order_id"}],
    },
}


def _whatsapp(key: UUID, **over: Any) -> dict[str, Any]:
    return {
        "kind": "whatsapp",
        "provider": "interakt",
        "name": "send_app_link",
        "description": "Send this message once the caller asks for it.",
        "trigger": "during_call",
        "pre_call_message": None,
        "credential_id": key,
        "params": [{"name": "recipient", "source": "lead_var", "lead_var": "caller_phone"}],
        "config": {"recipient_param": "recipient", "template": "app_link", "language": "te"},
        **over,
    }


async def _key(s: AsyncSession, tenant: UUID, kind: str = "interakt") -> UUID:
    return (
        await creds.create_credential(
            s, tenant_id=tenant, kind=kind, label=f"{kind} account", secret="k-123456"
        )
    ).id


async def _add(s: AsyncSession, tenant: UUID, agent: UUID, values: dict[str, Any]) -> Any:
    """Set up on the Integrations page, then allowed for one agent."""
    setup = await setups.create(s, tenant_id=tenant, values=values)
    return await agent_tools.start_using(s, agent_id=agent, setup_id=setup.id, impersonating=False)


async def _edit(s: AsyncSession, setup: UUID | None, values: dict[str, Any]) -> setups.Saved:
    assert setup is not None
    return await agent_tools.save_setup(s, setup_id=setup, impersonating=False, values=values)


async def _own_url(s: AsyncSession, tool: UUID, url: str) -> None:
    """A setting an agent was given for itself by the release before D-1178, which it keeps."""
    await s.execute(
        text(
            "UPDATE action_tools SET own_settings = ARRAY['config.url'], "
            "config = jsonb_set(config, '{url}', to_jsonb(CAST(:u AS text))) WHERE id = :id"
        ),
        {"id": tool, "u": url},
    )


async def _tools(s: AsyncSession, agent: UUID) -> list[service.LoadedTool]:
    return await service.list_tools(s, agent_id=agent)


# --------------------------------------------------------------- existing agents ----


def _migration() -> Any:
    path = next(
        (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob("d1b7e4a9c263_*.py")
    )
    spec = importlib.util.spec_from_file_location("one_set_up", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_the_migration_changes_nothing_an_existing_agent_does() -> None:
    """The release before wrote no link. After the migration's own statements each agent
    declares the same tools, names and parameters, and runs the same values."""
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    before: dict[UUID, Any] = {}
    async with tenant_session(tenant) as s:
        key = await _key(s, tenant)
        await _add(s, tenant, varsha, LOOK_UP)
        # Exactly the same on both agents: never joined by itself.
        await _add(s, tenant, varsha, _whatsapp(key))
        off = await _add(s, tenant, kiran, _whatsapp(key))
        await service.set_enabled(s, agent_id=kiran, tool_id=off.id, enabled=False)
        for agent in (varsha, kiran):
            await service.set_actions_enabled(s, agent_id=agent, enabled=True)
        await s.execute(text("UPDATE action_tools SET setup_id = NULL"))
        await s.execute(text("DELETE FROM action_setups"))

        async def behaviour(agent: UUID) -> Any:
            rows = await s.execute(
                text(
                    "SELECT to_jsonb(t) - 'setup_id' - 'own_settings' FROM action_tools t "
                    "WHERE agent_id = :a ORDER BY id"
                ),
                {"a": agent},
            )
            return (
                await jobs.declare(s, agent_id=agent, job=None),
                await client_definitions(s, "pipecat", "pipecat:x", agent),
                await client_definitions(s, "pipecat", "pipecat:x", agent),
                [r[0] for r in rows],
            )

        for agent in (varsha, kiran):
            before[agent] = await behaviour(agent)
        assert len(before[varsha][0]) == 2 and before[kiran][0] == ()
        module = _migration()
        await s.execute(text(module.COPY_SQL))
        await s.execute(text(module.LINK_SQL))
        for agent in (varsha, kiran):
            assert await behaviour(agent) == before[agent]
            for tool in await _tools(s, agent):
                assert tool.setup_id == tool.id and tool.own_settings == ()
        uses = await setups.live_uses(s)
        assert sorted(len(u) for u in uses.values()) == [1, 1, 1]
        assert not any(x.every_agent for x in await setups.list_setups(s))


async def test_an_action_written_by_the_release_before_gets_its_set_up_on_the_next_edit() -> None:
    tenant, _, _, (varsha,) = await _business("Varsha")
    async with tenant_session(tenant) as s:
        tool = await _add(s, tenant, varsha, LOOK_UP)
        await s.execute(text("UPDATE action_tools SET setup_id = NULL"))
        await s.execute(text("DELETE FROM action_setups"))
        held = await service.get_tool(s, tool_id=tool.id)
        assert held is not None
        setup = await setups.ensure_setup(s, held)
        await _edit(s, setup.id, {**LOOK_UP, "pre_call_message": "Wait."})
        (after,) = await _tools(s, varsha)
        assert after.setup_id == setup.id and after.pre_call_message == "Wait."


# ------------------------------------------------------------------- one and all ----


async def test_an_edit_for_all_reaches_every_agent_less_what_one_keeps() -> None:
    tenant, _, _, (varsha, kiran, anjali) = await _business("Varsha", "Kiran", "Anjali")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        assert mine.setup_id is not None
        for agent in (kiran, anjali):
            await agent_tools.start_using(
                s, agent_id=agent, setup_id=mine.setup_id, impersonating=False
            )
        (hers,) = await _tools(s, anjali)
        await _own_url(s, hers.id, "https://guntur.example/o")

        wanted = {**LOOK_UP, "description": "Use this once the caller gives an order number."}
        done = await _edit(s, mine.setup_id, wanted)
        assert set(done.changed) == {varsha, kiran, anjali}
        for agent in (varsha, kiran, anjali):
            assert (await _tools(s, agent))[0].description == wanted["description"]
        (hers,) = await _tools(s, anjali)
        assert hers.config["url"] == "https://guntur.example/o"
        assert hers.own_settings == ("config.url",)

        back = await agent_tools.use_shared(
            s, agent_id=anjali, tool_id=hers.id, impersonating=False
        )
        assert back.own_settings == () and back.config["url"] == LOOK_UP["config"]["url"]


async def test_an_edit_that_would_break_another_agent_leaves_that_agent_as_it_was() -> None:
    """Varsha notes a budget and Kiran does not: a value read from it is refused for Kiran,
    who keeps what she had rather than sending an empty value."""
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    fields = json.dumps([{"key": "budget", "label": "Budget", "type": "text"}])
    async with tenant_session(tenant) as s:
        await s.execute(
            text(
                "INSERT INTO inbound_lines (id, tenant_id, name, agent_id, extraction_fields) "
                "VALUES (:id, :t, 'Front desk', :a, CAST(:f AS jsonb))"
            ),
            {"id": uuid7(), "t": tenant, "a": varsha, "f": fields},
        )
        mine = await _add(s, tenant, varsha, LOOK_UP)
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        reads_budget = {
            **LOOK_UP,
            "params": [
                *LOOK_UP["params"],
                {"name": "budget", "source": "lead_var", "lead_var": "field:budget"},
            ],
        }
        done = await _edit(s, mine.setup_id, reads_budget)
        assert done.kept == ("Kiran",) and done.changed == (varsha,)
        (hers,) = await _tools(s, kiran)
        assert len(hers.params) == 1 and hers.own_settings == ("params",)


async def test_a_name_already_on_the_agent_is_not_taken_twice() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        other = {**LOOK_UP, "config": {**LOOK_UP["config"], "url": "https://b.example/x"}}
        await _add(s, tenant, kiran, other)
        taken = await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        assert taken.name == "look_up_order_2" and taken.own_settings == ()
        again = await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        assert again.id == taken.id


# ------------------------------------------------------------------ every agent ----


async def test_one_for_every_agent_reaches_those_there_are_and_the_next_one() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        await service.set_actions_enabled(s, agent_id=varsha, enabled=True)
        spread = await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=True)
        assert spread.changed == [kiran]
        assert (await _tools(s, kiran))[0].enabled
        assert await service.actions_enabled(s, agent_id=kiran)
        fresh = await _agent(s, tenant, "Anjali")
        assert [t.name for t in await jobs.in_call_tools(s, agent_id=fresh, job=None)] == [
            "look_up_order"
        ]

        await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=False)
        assert (await _tools(s, kiran))[0].enabled
        assert await _tools(s, await _agent(s, tenant, "Ravi")) == []


async def test_what_messages_or_charges_a_customer_is_never_spread() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    post = {**LOOK_UP, "name": "place_order", "config": {"method": "POST", "url": "https://a.in/o"}}
    async with tenant_session(tenant) as s:
        for values in (_whatsapp(await _key(s, tenant)), post):
            tool = await _add(s, tenant, varsha, values)
            with pytest.raises(ProblemError) as refused:
                await agent_tools.set_every_agent(s, setup_id=tool.setup_id, enabled=True)
            assert refused.value.code == "action_chosen_per_agent"
        assert not setups.may_be_for_every_agent("payment_link", {})
        assert await _tools(s, kiran) == []
        assert await _tools(s, await _agent(s, tenant, "Anjali")) == []


async def test_a_look_up_turned_into_a_post_is_switched_off_everywhere_else() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=True)
        posts = {**LOOK_UP, "params": [], "config": {"method": "POST", "url": "https://a.in/o"}}
        done = await _edit(s, mine.setup_id, posts)
        assert done.switched_off == ("Varsha", "Kiran")
        assert not (await _tools(s, kiran))[0].enabled
        assert not (await setups.list_setups(s))[0].every_agent


async def test_an_agent_with_its_own_way_of_doing_the_job_is_left_alone() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        calendar = await _key(s, tenant, "google_calendar")

        def books(length: int) -> dict[str, Any]:
            return {
                **LOOK_UP,
                "kind": "calendar",
                "provider": "google",
                "name": "book_the_time",
                "credential_id": calendar,
                "params": [
                    {"name": "start", "source": "ai", "type": "string", "description": "When"}
                ],
                "config": {"operation": "book", "start_param": "start", "duration_min": length},
            }

        mine = await _add(s, tenant, varsha, books(30))
        await _add(s, tenant, kiran, books(60))
        spread = await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=True)
        assert spread.has_own == ["Kiran"] and spread.changed == []
        with pytest.raises(ProblemError) as refused:
            await agent_tools.start_using(
                s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
            )
        assert refused.value.code == "action_already_on_agent"
        # Switched off, hers is kept and out of the way; it cannot come back on beside this one.
        hers = (await _tools(s, kiran))[0]
        await agent_tools.switch_action(s, agent_id=kiran, tool_id=hers.id, enabled=False)
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        with pytest.raises(ProblemError) as second:
            await agent_tools.switch_action(s, agent_id=kiran, tool_id=hers.id, enabled=True)
        assert second.value.code == "action_already_on_agent"


# --------------------------------------------------------------- remove and join ----


async def test_removing_it_from_one_agent_leaves_it_ready_and_only_an_unused_one_goes() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        theirs = await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        with pytest.raises(ProblemError) as used:
            await setups.forget(s, setup_id=mine.setup_id)
        assert "Varsha and Kiran" in (used.value.detail or "")
        await agent_tools.remove_action(s, agent_id=varsha, tool_id=mine.id)
        await agent_tools.remove_action(s, agent_id=kiran, tool_id=theirs.id)
        assert len(await setups.list_setups(s)) == 1
        await setups.forget(s, setup_id=mine.setup_id)
        assert await setups.list_setups(s) == []


async def test_two_that_are_the_same_are_joined_only_when_asked() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        theirs = await _add(s, tenant, kiran, LOOK_UP)
        assert mine.setup_id != theirs.setup_id
        kept = await setups.merge(s, setup_id=theirs.setup_id, into=mine.setup_id)
        assert kept.id == mine.setup_id and len(await setups.list_setups(s)) == 1
        assert (await _tools(s, kiran))[0].setup_id == mine.setup_id
        third = await _add(
            s,
            tenant,
            await _agent(s, tenant, "Anjali"),
            {**LOOK_UP, "pre_call_message": "Hold on."},
        )
        with pytest.raises(ProblemError) as refused:
            await setups.merge(s, setup_id=third.setup_id, into=mine.setup_id)
        assert refused.value.code == "action_setups_differ"


async def test_a_change_that_puts_another_agent_over_its_limit_names_that_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")

    async def _sync(session: AsyncSession, *, agent_id: UUID) -> str:
        if agent_id == kiran:
            raise too_many_client_actions("pipecat")
        return "synced"

    monkeypatch.setattr(agent_tools, "sync_client_actions_now", _sync)
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        with pytest.raises(ProblemError) as refused:
            await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=True)
        assert refused.value.code == "client_actions_over_limit"
        assert (refused.value.detail or "").startswith("Kiran:")


# ------------------------------------------------------------- accounts that stop ----


async def test_a_removed_account_names_every_agent_and_one_connection_mends_all() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        key = await _key(s, tenant)
        mine = await _add(s, tenant, varsha, _whatsapp(key))
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        (usage,) = await setups.credential_usage(s)
        assert [n for _, n in usage.agents] == ["Varsha", "Kiran"]
        assert usage.actions == ("send_app_link",)
        assert (await broken_actions(s)).items == []

        await creds.delete_credential(s, credential_id=key)
        source = await broken_actions(s)
        assert source.total == 1
        assert source.items[0].title == "WhatsApp is not connected"
        assert "Varsha and Kiran" in source.items[0].detail

        fresh = await _key(s, tenant)
        found = await service.reconnect_lost(s, kind="interakt", credential_id=fresh)
        assert set(found.agent_ids) == {varsha, kiran}
        assert {t.credential_id for a in (varsha, kiran) for t in await _tools(s, a)} == {fresh}
        assert (await setups.list_setups(s))[0].credential_id == fresh
        assert (await broken_actions(s)).items == []


async def test_a_refused_account_stops_every_agent_that_uses_it_until_it_is_renewed() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        key = await _key(s, tenant)
        mine = await _add(s, tenant, varsha, _whatsapp(key))
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        await s.execute(
            text(
                "INSERT INTO action_invocations (id, tenant_id, agent_id, tool_id, source, "
                "status, created_at, updated_at) VALUES (:id, :t, :a, :tool, 'in_call', "
                "'auth_failed', clock_timestamp() + interval '1 second', now())"
            ),
            {"id": uuid7(), "t": tenant, "a": varsha, "tool": mine.id},
        )
        (item,) = (await broken_actions(s)).items
        assert item.title == "WhatsApp stopped working" and "Varsha and Kiran" in item.detail
        await s.execute(
            text(
                "UPDATE integration_credentials "
                "SET updated_at = clock_timestamp() + interval '2 seconds'"
            )
        )
        assert (await broken_actions(s)).items == []


# ---------------------------------------------------------------- doors and rules ----


async def test_a_neighbour_s_set_ups_are_not_there() -> None:
    a, _, _, (varsha,) = await _business("Varsha")
    b, _, _, (kiran,) = await _business("Kiran")
    async with tenant_session(a) as s:
        mine = await _add(s, a, varsha, LOOK_UP)
    async with tenant_session(b) as s:
        assert await setups.list_setups(s) == [] and await setups.live_uses(s) == {}
        assert (await s.execute(text("SELECT count(*) FROM action_setups"))).scalar_one() == 0
        with pytest.raises(ProblemError) as absent:
            await setups.use(s, agent_id=kiran, setup_id=mine.setup_id, enabled=True)
        assert absent.value.kind == "not_found"
        changed = await s.execute(text("UPDATE action_setups SET every_agent = true"))
        assert changed.rowcount == 0  # type: ignore[attr-defined]


def _wire(values: dict[str, Any], **over: Any) -> dict[str, Any]:
    key = values["credential_id"]
    return {**values, "credential_id": None if key is None else str(key), **over}


async def test_the_page_says_who_shares_it_and_what_is_ready() -> None:
    _, slug, token, (varsha, kiran) = await _business("Varsha", "Kiran")
    headers = {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        made = await http.post("/v1/action-setups", json=_wire(LOOK_UP), headers=headers)
        assert made.status_code == 201, made.text
        assert made.json()["used_by"] == []
        allowed = await http.post(
            f"/v1/agents/{varsha}/actions/use/{made.json()['id']}", headers=headers
        )
        assert allowed.status_code == 201, allowed.text
        page = (await http.get(f"/v1/agents/{kiran}/actions", headers=headers)).json()
        assert page["tools"] == [] and page["warn_above"] == 15
        (ready,) = page["ready"]
        assert [a["name"] for a in ready["used_by"]] == ["Varsha"]
        used = await http.post(f"/v1/agents/{kiran}/actions/use/{ready['id']}", headers=headers)
        assert used.status_code == 201, used.text
        assert [a["name"] for a in used.json()["shared_with"]] == ["Varsha"]
        saved = await http.put(
            f"/v1/action-setups/{ready['id']}",
            json=_wire(LOOK_UP, pre_call_message="Let me look."),
            headers=headers,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["changed_agents"] == 2 and saved.json()["kept"] == []
        every = await http.put(
            f"/v1/action-setups/{ready['id']}/every-agent", json={"enabled": True}, headers=headers
        )
        assert every.status_code == 200 and every.json()["every_agent"] is True
        page = (await http.get(f"/v1/agents/{varsha}/actions", headers=headers)).json()
        assert page["ready"] == [] and page["tools"][0]["used_in"] == []
        assert page["tools"][0]["pre_call_message"] == "Let me look."


async def test_an_operator_sets_up_and_never_switches_on() -> None:
    tenant, slug, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
    _admin, token = await _make_admin()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        headers = await view_as_headers(http, token, slug)
        used = await http.post(f"/v1/agents/{kiran}/actions/use/{mine.setup_id}", headers=headers)
        assert used.status_code == 201 and used.json()["enabled"] is False
        every = await http.put(
            f"/v1/action-setups/{mine.setup_id}/every-agent",
            json={"enabled": True},
            headers=headers,
        )
        assert every.status_code == 403
        async with tenant_session(tenant) as s:
            await agent_tools.set_every_agent(s, setup_id=mine.setup_id, enabled=True)
        edited = await http.put(
            f"/v1/action-setups/{mine.setup_id}",
            json=_wire(LOOK_UP, pre_call_message="Wait."),
            headers=headers,
        )
        assert edited.status_code == 200, edited.text
        assert edited.json()["switched_off"] == ["Varsha", "Kiran"]
    async with tenant_session(tenant) as s:
        assert not (await setups.list_setups(s))[0].every_agent
        assert await jobs.in_call_tools(s, agent_id=kiran, job=None) == []
        assert await _tools(s, await _agent(s, tenant, f"A{uuid4().hex[:4]}")) == []


async def test_a_deleted_agent_holds_nothing_back_and_uses_no_account() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        key = await _key(s, tenant)
        tool = await _add(s, tenant, varsha, _whatsapp(key))
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=tool.setup_id, impersonating=False
        )
        # Deleting an agent on the roster archives it, with its actions as they were.
        await s.execute(
            text("UPDATE agents SET status = 'archived', archived_at = now() WHERE id = :a"),
            {"a": varsha},
        )
        assert [u.agent_name for u in (await setups.live_uses(s))[tool.setup_id]] == ["Kiran"]
        assert [u.agents for u in await setups.credential_usage(s)] == [((kiran, "Kiran"),)]
        (mine,) = await _tools(s, kiran)
        await agent_tools.switch_action(s, agent_id=kiran, tool_id=mine.id, enabled=False)
        await setups.forget(s, setup_id=tool.setup_id)
        # Restored later, it does not bring back what was deleted meanwhile.
        assert await _tools(s, varsha) == [] and await setups.list_setups(s) == []
