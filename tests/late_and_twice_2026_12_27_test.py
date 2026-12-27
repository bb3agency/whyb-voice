"""What reaches us late, twice, or in another order than it happened."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.agents import call_handling, field_suggestions, handoff, write_guard
from apps.api.agents import service as agents_service
from apps.api.campaigns import controls, script_merge, workspace
from apps.api.campaigns import routes as campaign_routes
from apps.api.campaigns import service as campaigns
from apps.api.copilot import agent_actions, agent_setup_actions
from apps.api.core.errors import ProblemError
from apps.api.crm import notes, stage_labels, swipe
from apps.api.crm import service as crm
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.follow_ups import runner
from apps.api.follow_ups import service as follow_ups
from apps.api.inbound import lines
from apps.api.kb.service import lock_tenant_knowledge
from apps.api.main import app
from apps.api.worker import voice_service
from apps.workers import pipeline, retention
from apps.workers.job_notes_live import put_job_notes_live
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.agent_lifecycle_test import _fresh_engine, _move, _tenant, _write_script
from tests.campaign_controls_test import _account
from tests.campaign_controls_test import _campaign as _controls_campaign
from tests.campaign_engine_agents_test import _campaign, _publish
from tests.campaign_script_writer_2026_11_15_test import _script
from tests.conftest import business_contact, verify_kyc_and_pledge_for_tests
from tests.follow_ups_runs_test import _call, _call_follow_up, _dialable_tenant, _lead, _start
from tests.follow_ups_support import publish
from tests.two_at_once import beside, held_until_it_waits
from tests.whatsapp_client_screen_test import (
    _client,
    _connected,
    _entry,
    _ingest,
    fake_graph,  # noqa: F401
    meta_app,  # noqa: F401
)
from tests.whatsapp_stop_reply_test import PHONE, _message
from whyb_shared.extraction import ExtractionOutput

pytestmark = [pytest.mark.rls]


@pytest.mark.usefixtures("meta_app", "fake_graph")
@pytest.mark.parametrize(
    ("written", "ended"),
    [(timedelta(hours=-5), None), (timedelta(seconds=5), "replied")],
)
async def test_a_whatsapp_message_handed_over_late_is_no_reply_to_what_began_after_it(
    written: timedelta, ended: str | None
) -> None:
    """Meta repeats a delivery we could not take for up to 7 days.

    FAILS IF: a person who wrote this morning is dropped from a Follow-up that began since, and
    is never called."""
    tenant_id = await _client()
    _account_id, waba = await _connected(tenant_id)
    follow_up_id = await publish(tenant_id, steps=[{"id": "s1", "kind": "wait", "days": 3}])
    async with tenant_session(tenant_id) as session:
        # Connected before the message was written, or the message belongs to nobody.
        await session.execute(
            text("UPDATE whatsapp_accounts SET signed_in_at = now() - interval '2 days'")
        )
        await session.execute(
            text(
                "INSERT INTO follow_up_runs (id, tenant_id, follow_up_id, version_id, phone_e164, "
                "status, step_id, wake_at, trigger_ref) SELECT :id, tenant_id, follow_up_id, id, "
                ":phone, 'waiting', 's1', now() + interval '3 days', 'test' "
                "FROM follow_up_versions WHERE follow_up_id = :fid"
            ),
            {"id": uuid.uuid4(), "phone": PHONE, "fid": follow_up_id},
        )
    at = datetime.now(UTC) + written
    value = _message(at, type="text", text={"body": "Thank you"})
    await _ingest(_entry("messages", value, waba=waba, at=int(at.timestamp())))
    async with tenant_session(tenant_id) as session:
        reason = await session.scalar(text("SELECT end_reason FROM follow_up_runs"))
    assert reason == ended


# --- a call that begins while the owner saves ----------------------------------------------


async def _with_a_line() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]:
    tenant_id, agent_id, _token = await _tenant()
    async with tenant_session(tenant_id) as session:
        line_id = await lines.create_line(
            session, tenant_id=tenant_id, agent_id=agent_id, created_by=None
        )
        await lines.save_script(session, line_id, _script("Ask their area."), author="owner")
    campaign_id = await _campaign(tenant_id, agent_id, script=_script("Ask their area."))
    return tenant_id, agent_id, line_id, campaign_id


@pytest.mark.parametrize("save", ["publish", "line", "stages", "handling"])
async def test_a_caller_is_put_through_while_the_owner_saves(save: str) -> None:
    """The row of a call asks for the keys of its agent, its line and its account.

    FAILS IF: a save that holds one of them for its edit, a publish while the phone company
    answers among them, holds up every call that begins meanwhile."""
    _fresh_engine()
    tenant_id, agent_id, line_id, _campaign_id = await _with_a_line()
    await _write_script(tenant_id, agent_id)

    async def saves(session: AsyncSession) -> None:
        if save == "publish":
            await agents_service.publish_agent(session, tenant_id=tenant_id, agent_id=agent_id)
        elif save == "line":
            await lines.save_script(session, line_id, _script("Ask their name."), author="owner")
        elif save == "stages":
            await stage_labels.save_stage_labels(
                session, tenant_id=tenant_id, labels={"hot": "Booked"}
            )
        else:
            await session.execute(text(call_handling._ORG_ROW_FOR_UPDATE), {"tid": tenant_id})

    call_id = uuid7()
    async with tenant_session(tenant_id) as owner:
        await saves(owner)
        async with tenant_session(tenant_id) as call:
            await call.execute(text("SET LOCAL lock_timeout = '1500ms'"))
            await voice_service.record_inbound_call(
                call,
                tenant_id=tenant_id,
                agent_id=agent_id,
                line_id=line_id,
                ref="ref",
                call_id=call_id,
                person="+919876500000",
                ours="+918045678901",
                carrier_call_id=str(call_id),
            )


async def _saves_over(session: AsyncSession, kind: str, job_id: uuid.UUID, how: str) -> None:
    """The page's Save, or its "put this version back", as the routes do them."""
    table = "campaign_id" if kind == "campaign" else "inbound_line_id"
    if how == "put back":
        kept = (
            await session.execute(
                text(f"SELECT id FROM script_versions WHERE {table} = :j ORDER BY created_at, id"),
                {"j": job_id},
            )
        ).scalars()
        first, *_between, last = list(kept)
        which = {"version_id": first, "expected_version_id": last, "made_by": None}
        if kind == "campaign":
            await workspace.restore_version(session, job_id, **which)
        else:
            await lines.restore_version(session, job_id, **which)
        return
    typed = _script("Ask their name.")
    script = await script_merge.onto_current(
        session,
        "campaign" if kind == "campaign" else "line",
        job_id,
        typed,
        edited_from=None,
        saved_by=None,
    )
    if kind == "campaign":
        await workspace.save_script(session, job_id, script, author="owner")
    else:
        await lines.save_script(session, job_id, script, author="owner")


@pytest.mark.parametrize("how", ["saved", "put back"])
@pytest.mark.parametrize("kind", ["line", "campaign"])
async def test_a_script_saved_while_its_agent_changes_waits_its_turn(kind: str, how: str) -> None:
    """A change to the agent holds it and goes on to its lines and campaigns.

    FAILS IF: the save holds the line or the campaign while it waits for the agent: then each
    waits for the other and Postgres refuses one of them."""
    tenant_id, agent_id, line_id, campaign_id = await _with_a_line()
    job_id = campaign_id if kind == "campaign" else line_id
    for said in ("Ask their area.", "Ask their budget."):
        async with tenant_session(tenant_id) as session:
            if kind == "campaign":
                await workspace.save_script(session, job_id, _script(said), author="owner")
            else:
                await lines.save_script(session, job_id, _script(said), author="owner")

    async def saved() -> None:
        async with tenant_session(tenant_id) as session:
            await _saves_over(session, kind, job_id, how)

    async def goes_on(session: AsyncSession) -> None:
        for table in ("inbound_lines", "campaigns"):
            await session.execute(text(f"UPDATE {table} SET updated_at = now()"))

    await beside(tenant_id, lambda s: write_guard.lock_agent_row(s, agent_id), saved, then=goes_on)


@pytest.mark.parametrize("undo", ["a new agent", "a new name", "a restored agent"])
async def test_pip_takes_back_what_it_did_to_an_agent_in_turn_with_a_publish(undo: str) -> None:
    """A publish of the business's knowledge holds that and then writes every agent."""
    tenant_id, agent_id, _token = await _tenant()
    actor: Any = SimpleNamespace(tenant_id=tenant_id)
    async with tenant_session(tenant_id) as session:
        name, status = (await session.execute(text("SELECT name, status FROM agents"))).one()
    record: Any = SimpleNamespace(
        object_id=str(agent_id),
        args={"agent_id": str(agent_id)},
        prior_state={"name": "Asha"},
        result_state={"name": name}
        if undo != "a restored agent"
        else {"status": status, "numbers": 0},
    )
    invert = {
        "a new agent": agent_actions._invert_agent_create,
        "a new name": agent_actions._invert_agent_rename,
        "a restored agent": agent_setup_actions._invert_restore,
    }[undo]

    async def taken_back() -> None:
        async with tenant_session(tenant_id) as session:
            await invert(session, actor, record)

    await beside(
        tenant_id,
        lambda s: lock_tenant_knowledge(s, tenant_id=tenant_id),
        taken_back,
        then=lambda s: write_guard.lock_agent_row(s, agent_id),
    )


async def test_a_person_taken_off_the_business_while_they_are_put_on_the_hand_over() -> None:
    """FAILS IF: the save meets the row that has just gone, and the owner reads that something
    went wrong at our end."""
    tenant_id, agent_id, _token = await _tenant()
    contact_id = await business_contact(tenant_id)

    async def removed(session: AsyncSession) -> None:
        await lock_tenant_knowledge(session, tenant_id=tenant_id)
        await session.execute(text("DELETE FROM business_contacts"))

    async def listed() -> None:
        async with tenant_session(tenant_id) as session:
            await handoff.replace_handoff(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                enabled=True,
                trigger=None,
                members=[handoff.HandoffMemberWrite(contact_id=contact_id)],
            )

    with pytest.raises(ProblemError) as gone:
        await beside(tenant_id, removed, listed)
    assert gone.value.status == 404


async def test_two_saves_for_the_whole_account_mark_its_jobs_in_one_order() -> None:
    tenant_id, agent_id, _token = await _tenant()
    first, second = sorted((uuid.uuid4(), uuid.uuid4()))
    async with tenant_session(tenant_id) as session:
        for campaign_id in (second, first):
            await session.execute(
                text(
                    "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification) "
                    "VALUES (:c, :t, :a, 'Offer', 'service')"
                ),
                {"c": campaign_id, "t": tenant_id, "a": agent_id},
            )

    async def marks(session: AsyncSession, campaign_id: uuid.UUID) -> None:
        await session.execute(
            text("UPDATE campaigns SET updated_at = now() WHERE id = :c"), {"c": campaign_id}
        )

    async def everything() -> None:
        async with tenant_session(tenant_id) as session:
            await field_suggestions.queue_account(session, tenant_id=tenant_id)

    await beside(tenant_id, lambda s: marks(s, first), everything, then=lambda s: marks(s, second))


async def test_a_setting_for_every_agent_waits_for_a_save_of_the_business() -> None:
    """A save of the business's details publishes the agents and may end the set-up of the
    account, in that order."""
    tenant_id, _agent_id, _token = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE agents SET status = 'live'"))

    async def saves(session: AsyncSession) -> None:
        await lock_tenant_knowledge(session, tenant_id=tenant_id)
        await session.execute(text("UPDATE agents SET updated_at = now()"))

    async def for_all() -> None:
        async with tenant_session(tenant_id) as session:
            await call_handling.set_call_handling_for_all_agents(
                session, tenant_id=tenant_id, changes={"nudge_after_seconds": 12}
            )

    async def ends_the_set_up(session: AsyncSession) -> None:
        await session.execute(text("UPDATE organizations SET updated_at = now()"))

    await beside(tenant_id, saves, for_all, then=ends_the_set_up)


async def test_two_people_moving_one_lead_each_leave_what_they_replaced() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, _phone = await _lead(tenant_id, agent_id)

    async def lost() -> None:
        async with tenant_session(tenant_id) as session:
            await crm.set_lead_status(session, lead_id, status="lost", actor="second")

    await beside(
        tenant_id, lambda s: crm.set_lead_status(s, lead_id, status="hot", actor="first"), lost
    )
    async with tenant_session(tenant_id) as session:
        moves = (
            await session.execute(
                text(
                    "SELECT payload->'before'->>'status', payload->>'status' FROM lead_events "
                    "WHERE type = 'status_change' ORDER BY created_at, id"
                )
            )
        ).all()
    assert [tuple(m) for m in moves] == [("new", "hot"), ("hot", "lost")]


async def test_a_follow_up_turned_off_while_somebody_in_it_moves_on() -> None:
    """The second write of a run in one go asks for its Follow-up's key again, so a turn-off that
    held the Follow-up against that waited for the run and the run for it."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _call_follow_up(tenant_id, agent_id)
    lead_id, _phone = await _lead(tenant_id, agent_id)
    run_id = await _start(tenant_id, follow_up_id, lead_id)

    async def claims(session: AsyncSession) -> None:
        assert await runner._claim(session, run_id) is not None

    async def moves_on(session: AsyncSession) -> None:
        await session.execute(text("UPDATE follow_up_runs SET updated_at = clock_timestamp()"))

    async def off() -> str:
        async with tenant_session(tenant_id) as session:
            return (await follow_ups.turn_off(session, follow_up_id)).status

    assert await beside(tenant_id, claims, off, then=moves_on) == "off"


async def test_a_call_read_while_somebody_works_on_it_waits_its_turn() -> None:
    """An erasure and a translation hold the call and go on to its reading.

    FAILS IF: the after-call job holds the reading while it waits for the call."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, phone = await _lead(tenant_id, agent_id)
    call_id = await _call(tenant_id, agent_id, lead_id=lead_id, phone=phone)
    read = ExtractionOutput(data={"area": "Guntur"})

    async def reads() -> None:
        await pipeline._persist_extraction(tenant_id, call_id, read, schema_version=1)

    await reads()

    async def holds(session: AsyncSession) -> None:
        await session.execute(
            text("SELECT 1 FROM calls WHERE id = :c FOR NO KEY UPDATE"), {"c": call_id}
        )

    async def goes_on(session: AsyncSession) -> None:
        await session.execute(text("UPDATE call_extractions SET updated_at = now()"))

    await beside(tenant_id, holds, reads, then=goes_on)


# --- the voice of a campaign that is just starting ------------------------------------------


async def test_a_new_voice_chosen_as_the_campaign_starts_is_the_one_that_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the save goes by the status from before the start, which published the old
    voice: the page then names the new agent and the old one goes on calling."""
    engine = _fresh_engine()
    tenant_id, agent_id, token = await _tenant()
    headers = {"Authorization": f"Bearer {token}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        made = await http.post(
            "/v1/agents", json={"name": "Evening voice", "direction": "both"}, headers=headers
        )
        second = uuid.UUID(made.json()["id"])
        for agent in (agent_id, second):
            async with tenant_session(tenant_id) as session:
                await session.execute(
                    text("UPDATE agents SET direction = 'both' WHERE id = :a"), {"a": agent}
                )
            await _write_script(tenant_id, agent)
            code, body = await _move(token, agent, "activate")
            assert code == 200, body
        campaign_id = await _campaign(tenant_id, agent_id)

        real = controls.update_draft

        async def once_it_has_started(session: AsyncSession, **asked: Any) -> list[str]:
            async with tenant_session(tenant_id) as starts:
                await starts.execute(
                    text("UPDATE campaigns SET status = 'running' WHERE id = :c"),
                    {"c": campaign_id},
                )
            await _publish(tenant_id, campaign_id)
            return await real(session, **asked)

        monkeypatch.setattr(campaign_routes.controls, "update_draft", once_it_has_started)
        changed = await http.patch(
            f"/v1/campaigns/{campaign_id}", json={"agent_id": str(second)}, headers=headers
        )
    assert changed.status_code == 204, changed.text
    async with tenant_session(tenant_id) as session:
        ref = await session.scalar(
            text("SELECT engine_agent_ref FROM campaigns WHERE id = :c"), {"c": campaign_id}
        )
    assert engine._agents[str(ref)].name.startswith("Evening voice")


async def test_a_script_saved_as_the_campaign_starts_is_the_one_it_calls_with(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The start publishes what the campaign says and then starts it.

    FAILS IF: words saved between the two are left for a next start."""
    account = await _account()
    engine = _fresh_engine()
    await verify_kyc_and_pledge_for_tests(account.tenant_id)
    campaign_id = await _controls_campaign(account, contacts=1)
    async with tenant_session(account.tenant_id) as session:
        await workspace.save_script(
            session, campaign_id, _script("Ask their area."), author="owner"
        )
    await campaigns.put_live_for_start(tenant_id=account.tenant_id, campaign_id=campaign_id)
    async with tenant_session(account.tenant_id) as session:
        await workspace.save_script(
            session, campaign_id, _script("Ask who referred them."), author="owner"
        )
    async with tenant_session(account.tenant_id) as session:
        await campaigns.launch_campaign(
            session, tenant_id=account.tenant_id, campaign_id=campaign_id
        )
    async with untenanted_session() as session:
        owed = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'put_job_notes_live' "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"t": str(account.tenant_id)},
            )
        ).scalars()
        for payload in list(owed):
            await put_job_notes_live({"job_try": 1}, payload)
    async with tenant_session(account.tenant_id) as session:
        ref = await session.scalar(
            text("SELECT engine_agent_ref FROM campaigns WHERE id = :c"), {"c": campaign_id}
        )
    assert "Ask who referred them." in engine._agents[str(ref)].system_prompt


# --- an erasure, and somebody using that person's record at that moment ----------------------

_FROM_THE_RECORD: dict[str, Callable[..., Awaitable[Any]]] = {
    "added to a campaign": lambda s, t, lead, campaign, _f: controls.add_leads(
        s, tenant_id=t, campaign_id=campaign, lead_ids=[lead]
    ),
    "a call booked": lambda s, t, lead, _c, _f: swipe.schedule_lead_callback(
        s,
        tenant_id=t,
        lead_id=lead,
        at=(datetime.now(UTC) + timedelta(days=1)).replace(hour=6, minute=0),
        note="Ring him",
    ),
    "a note": lambda s, t, lead, _c, _f: notes.add_note(
        s,
        tenant_id=t,
        lead_id=lead,
        body="Lives next to the temple",
        call_id=None,
        author_user_id=None,
        actor="test",
    ),
    "a follow-up": lambda s, t, lead, _c, follow_up: follow_ups.start_leads(
        s, follow_up, tenant_id=t, lead_ids=[lead]
    ),
}


@pytest.mark.parametrize("use", _FROM_THE_RECORD)
async def test_nothing_is_copied_from_a_record_that_is_being_erased(
    use: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: somebody who opened the record before the erasure ended writes the number, the
    name or words about that person after the erasure has passed: the certificate says they are
    gone and they are not."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, phone = await _lead(tenant_id, agent_id)
    campaign_id = await _campaign(tenant_id, agent_id, script=None)
    follow_up_id = await publish(tenant_id, steps=[{"id": "s1", "kind": "wait", "days": 3}])
    request_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO deletion_requests (id, tenant_id, phone_e164, scope, subject_ref, "
                "requested_at) VALUES (:i, :t, :p, 'all', 'x', now())"
            ),
            {"i": request_id, "t": tenant_id, "p": phone},
        )

    async def used() -> None:
        try:
            async with tenant_session(tenant_id) as session:
                await _FROM_THE_RECORD[use](session, tenant_id, lead_id, campaign_id, follow_up_id)
        except ProblemError as gone:
            assert gone.status == 404, gone

    # The whole erasure is the first of the two: the other begins once everything is wiped.
    real = retention._search_knowledge_base
    begun: list[Any] = []

    async def nearly_done(session: AsyncSession, **asked: Any) -> Any:
        begun.append(await held_until_it_waits(session, used))
        return await real(session, **asked)

    monkeypatch.setattr(retention, "_search_knowledge_base", nearly_done)
    done = await retention.execute_deletion_request(
        {"job_try": 1}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
    )
    assert done.startswith("erased"), done
    await begun[0]

    async with tenant_session(tenant_id) as session:
        left = await session.scalar(
            text(
                "SELECT concat_ws(' ', (SELECT json_agg(c) FROM campaign_contacts c), "
                "(SELECT json_agg(b) FROM scheduled_callbacks b), "
                "(SELECT json_agg(n) FROM lead_notes n), "
                "(SELECT json_agg(r) FROM follow_up_runs r))"
            )
        )
    assert phone not in str(left) and "temple" not in str(left)
