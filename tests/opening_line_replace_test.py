"""Replacing an agent's opening line in place (D-846): the line callers hear changes, the rest
of the script is kept, and an autosaved working copy follows only if the owner left its line
alone."""

from __future__ import annotations

import asyncio
import uuid

import pytest
from apps.api.agents import script_builder
from apps.api.agents.roster import agent_by_id
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.conftest import _owner_of, create_org_with_receptionist
from whyb_shared.call_script import SCRIPT_SCHEMA_VERSION, CallScript
from whyb_shared.opening_notices import OpeningNotices

OLD_OPENING = "Namaskaram, Raghava Organics nunchi matladutunnamu. Meeku ela sahayam cheyagalamu?"


async def _agent() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    created = await create_org_with_receptionist(
        name="Raghava Organics",
        slug=f"ol-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = created["id"], created["agent_id"]
    async with tenant_session(tenant_id) as session:
        await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=CallScript(
                schema_version=SCRIPT_SCHEMA_VERSION,
                opening_line=OLD_OPENING,
                goal="Take the order.",
            ),
            notes=None,
            created_by=None,
        )
    return tenant_id, agent_id, await _owner_of(tenant_id)


@pytest.mark.anyio
async def test_the_opening_line_is_replaced_in_place_and_the_rest_of_the_script_kept() -> None:
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        done = await script_builder.replace_opening_line(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            opening_line="  Namaskaram, cheppandi.  ",
            created_by=owner,
        )
    assert done.opening_line == "Namaskaram, cheppandi." and done.version is not None
    async with tenant_session(tenant_id) as session:
        agent = await agent_by_id(session, agent_id)
        loaded = await script_builder.load_agent_script(session, agent_id)
    assert agent is not None and agent.script_opening_line == "Namaskaram, cheppandi."
    assert loaded.script.goal == "Take the order."


@pytest.mark.anyio
async def test_the_working_copy_follows_the_new_line_unless_the_owner_changed_it() -> None:
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        loaded = await script_builder.load_agent_script(session, agent_id)
        await script_builder.save_draft(
            session, agent_id, loaded.script.model_copy(update={"goal": "Take orders."})
        )
        await script_builder.replace_opening_line(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            opening_line="Namaskaram",
            created_by=owner,
        )
        draft = await script_builder.read_draft(session, agent_id)
    assert draft is not None
    assert draft.script.opening_line == "Namaskaram"
    assert draft.script.goal == "Take orders."


@pytest.mark.anyio
async def test_a_script_written_as_one_piece_of_text_refuses_rather_than_dropping_the_line() -> (
    None
):
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=CallScript(raw_override="You answer calls for the shop."),
            notes=None,
            created_by=None,
        )
        with pytest.raises(ProblemError) as refused:
            await script_builder.replace_opening_line(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                opening_line="Namaskaram",
                created_by=owner,
            )
    assert refused.value.code == "opening_line_in_written_script"


@pytest.mark.anyio
async def test_a_blank_opening_line_is_refused_and_the_old_one_kept() -> None:
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await script_builder.replace_opening_line(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                opening_line="   ",
                created_by=owner,
            )
        loaded = await script_builder.load_agent_script(session, agent_id)
    assert refused.value.code == "opening_line_empty"
    assert loaded.script.opening_line == OLD_OPENING


@pytest.mark.anyio
async def test_putting_the_old_line_back_never_writes_over_a_line_saved_meanwhile() -> None:
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        await script_builder.replace_opening_line(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            opening_line="Namaskaram, call record avutundi.",
            created_by=None,
            notices=OpeningNotices(line="Namaskaram, call record avutundi.", before=OLD_OPENING),
        )

    async def put_back() -> None:
        async with tenant_session(tenant_id) as session:
            await script_builder.put_back_opening_line(
                session, tenant_id=tenant_id, agent_id=agent_id, created_by=owner
            )

    async with tenant_session(tenant_id) as session:
        await script_builder.replace_opening_line(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            opening_line="Namaskaram, Ravi ni.",
            created_by=owner,
        )
        waiting = asyncio.create_task(put_back())
        await asyncio.sleep(0.5)
    with pytest.raises(ProblemError) as refused:
        await waiting
    assert refused.value.code == "nothing_to_put_back"
    async with tenant_session(tenant_id) as session:
        loaded = await script_builder.load_agent_script(session, agent_id)
    assert loaded.script.opening_line == "Namaskaram, Ravi ni."


async def test_an_opening_somebody_else_changed_meanwhile_is_not_saved_over() -> None:
    tenant_id, agent_id, owner = await _agent()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (gen_random_uuid(), :t, :u, 'owner', now(), now())"
            ),
            {"t": tenant_id, "u": owner},
        )
    headers = {"Authorization": f"Bearer dev:client:{owner}"}
    path = f"/v1/agents/{agent_id}/script"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        opened = (await http.get(path, headers=headers)).json()["version"]

        async def save(line: str, version: int | None) -> Response:
            body = {"opening_line": line, "expected_version": version}
            return await http.put(f"{path}/opening-line", json=body, headers=headers)

        first = await save("Namaskaram, Ravi ni.", opened)
        assert first.status_code == 200, first.text
        assert first.json()["engine_synced"] is True

        refused = await save("Namaskaram, Priya ni.", opened)
        assert refused.status_code == 409, refused.text
        assert refused.json()["type"].endswith("/opening_line_changed_elsewhere")
        # The same save again after a lost answer is no conflict with itself.
        assert (await save("Namaskaram, Ravi ni.", opened)).status_code == 200

        # A newer version that kept the line (the goal changed) is nobody's change to lose.
        now = (await http.get(path, headers=headers)).json()
        async with tenant_session(tenant_id) as session:
            await script_builder.rewrite_script(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                script=CallScript.model_validate({**now["script"], "goal": "Book a visit."}),
                notes="Goal",
            )
        assert (await save("Namaskaram, Priya ni.", now["version"])).status_code == 200
        # A client that sends no version is answered as before.
        assert (await save("Namaskaram, cheppandi.", None)).status_code == 200
