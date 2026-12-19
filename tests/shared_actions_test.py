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
from apps.api.actions import agent_tools, service, setups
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
    return await agent_tools.add_action(
        s, tenant_id=tenant, agent_id=agent, impersonating=False, **values
    )


async def _edit(
    s: AsyncSession, agent: UUID, tool: UUID, values: dict[str, Any], scope: setups.Scope | None
) -> setups.Edited:
    return await agent_tools.edit_action(
        s, agent_id=agent, tool_id=tool, impersonating=False, scope=scope, **values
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
                await service.declare(s, agent_id=agent, direction="inbound"),
                await client_definitions(s, "pipecat", "pipecat:x", agent),
                await client_definitions(s, "bolna", "bolna:x", agent),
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
        edited = await _edit(s, varsha, tool.id, {**LOOK_UP, "pre_call_message": "Wait."}, None)
        (setup,) = await setups.list_setups(s)
        assert edited.tool.setup_id == setup.id and setup.pre_call_message == "Wait."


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
        own = {**LOOK_UP, "config": {**LOOK_UP["config"], "url": "https://guntur.example/o"}}
        alone = await _edit(s, anjali, hers.id, own, "this_agent")
        assert alone.changed == (anjali,) and alone.tool.own_settings == ("config.url",)
        assert (await _tools(s, kiran))[0].config["url"] == LOOK_UP["config"]["url"]

        wanted = {**LOOK_UP, "description": "Use this once the caller gives an order number."}
        done = await _edit(s, varsha, mine.id, wanted, "all_agents")
        assert set(done.changed) == {varsha, kiran, anjali} and done.shared
        for agent in (varsha, kiran, anjali):
            assert (await _tools(s, agent))[0].description == wanted["description"]
        (hers,) = await _tools(s, anjali)
        assert hers.config["url"] == "https://guntur.example/o"
        assert hers.own_settings == ("config.url",)

        back = await agent_tools.use_shared(
            s, agent_id=anjali, tool_id=hers.id, impersonating=False
        )
        assert back.own_settings == () and back.config["url"] == LOOK_UP["config"]["url"]


async def test_without_a_scope_a_shared_action_changes_for_this_agent_only() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        await _edit(s, varsha, mine.id, {**LOOK_UP, "pre_call_message": "Hold on."}, None)
        assert (await _tools(s, kiran))[0].pre_call_message == "One moment."
        (setup,) = await setups.list_setups(s)
        assert setup.pre_call_message == "One moment."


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
        done = await _edit(s, varsha, mine.id, reads_budget, "all_agents")
        assert done.kept == ("Kiran",) and done.changed == (varsha,)
        (hers,) = await _tools(s, kiran)
        assert len(hers.params) == 1 and hers.own_settings == ("params",)


async def test_a_rename_for_all_keeps_a_line_s_switched_off_action_off() -> None:
    tenant, _, _, (varsha, kiran) = await _business("Varsha", "Kiran")
    async with tenant_session(tenant) as s:
        mine = await _add(s, tenant, varsha, LOOK_UP)
        await agent_tools.start_using(
            s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
        )
        await s.execute(
            text(
                "INSERT INTO inbound_lines (id, tenant_id, name, agent_id, actions_off) "
                "VALUES (:id, :t, 'Front desk', :a, ARRAY['look_up_order'])"
            ),
            {"id": uuid7(), "t": tenant, "a": kiran},
        )
        await _edit(s, varsha, mine.id, {**LOOK_UP, "name": "find_order"}, "all_agents")
        assert (await _tools(s, kiran))[0].name == "find_order"
        off = (await s.execute(text("SELECT actions_off FROM inbound_lines"))).scalar_one()
        assert list(off) == ["find_order"]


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
        assert [t.name for t in await service.in_call_tools(s, agent_id=fresh)] == ["look_up_order"]

        # Changed for one agent, the shared one stays what new agents start with.
        await _edit(s, varsha, mine.id, {**LOOK_UP, "pre_call_message": "Wait."}, "this_agent")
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
        done = await _edit(s, varsha, mine.id, posts, "all_agents")
        assert done.switched_off == ("Kiran",) and done.tool.enabled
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
        assert spread.has_own == ["Kiran"] and spread.changed == [varsha]
        with pytest.raises(ProblemError) as refused:
            await agent_tools.start_using(
                s, agent_id=kiran, setup_id=mine.setup_id, impersonating=False
            )
        assert refused.value.code == "action_already_on_agent"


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
        joined = await setups.join(s, agent_id=kiran, tool_id=theirs.id, setup_id=mine.setup_id)
        assert joined.setup_id == mine.setup_id and len(await setups.list_setups(s)) == 1
        await _edit(s, kiran, theirs.id, {**LOOK_UP, "pre_call_message": "X y"}, "this_agent")
        third = await _add(s, tenant, await _agent(s, tenant, "Anjali"), LOOK_UP)
        with pytest.raises(ProblemError) as refused:
            await setups.join(s, agent_id=kiran, tool_id=theirs.id, setup_id=third.setup_id)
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
        made = await http.post(f"/v1/agents/{varsha}/actions", json=_wire(LOOK_UP), headers=headers)
        assert made.status_code == 201, made.text
        page = (await http.get(f"/v1/agents/{kiran}/actions", headers=headers)).json()
        assert page["tools"] == [] and page["warn_above"] == 15
        (ready,) = page["ready"]
        assert [a["name"] for a in ready["used_by"]] == ["Varsha"]
        used = await http.post(f"/v1/agents/{kiran}/actions/use/{ready['id']}", headers=headers)
        assert used.status_code == 201, used.text
        assert [a["name"] for a in used.json()["shared_with"]] == ["Varsha"]
        saved = await http.put(
            f"/v1/agents/{kiran}/actions/{used.json()['id']}",
            json=_wire(LOOK_UP, pre_call_message="Let me look.", scope="all_agents"),
            headers=headers,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["changed_agents"] == 2 and saved.json()["kept"] == []
        every = await http.put(
            f"/v1/action-setups/{ready['id']}/every-agent", json={"enabled": True}, headers=headers
        )
        assert every.status_code == 200 and every.json()["every_agent"] is True
        page = (await http.get(f"/v1/agents/{varsha}/actions", headers=headers)).json()
        assert page["ready"] == [] and page["tools"][0]["every_agent"] is True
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
            f"/v1/agents/{varsha}/actions/{mine.id}",
            json=_wire(LOOK_UP, pre_call_message="Wait.", scope="all_agents"),
            headers=headers,
        )
        assert edited.status_code == 200, edited.text
        assert edited.json()["enabled"] is False
        assert edited.json()["switched_off"] == ["Kiran"]
    async with tenant_session(tenant) as s:
        assert not (await setups.list_setups(s))[0].every_agent
        assert await service.in_call_tools(s, agent_id=kiran) == []
        assert await _tools(s, await _agent(s, tenant, f"A{uuid4().hex[:4]}")) == []
