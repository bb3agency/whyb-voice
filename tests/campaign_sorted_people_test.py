"""A campaign's people after its calls, sorted and acted on (D-1413).

FAILS IF: the groups do not add up to the list; somebody not clear is counted, called or shared
with a whole group; a later call that was not clear wipes an answer; an owner's move does not hold
until a newer call; a person a colleague has is rung by an agent; the agent calling somebody again
is not told what they said, when, and what to do now; one tenant reads another's; or an erasure
leaves the answer, or what would have been said to the person, behind.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import (
    again_aim,
    answer_reasons,
    call_again,
    my_calls,
    people_moves,
    sorted_people,
)
from apps.api.compliance import deletion
from apps.api.compliance.export import build_subject_export
from apps.api.compliance.service import add_to_dnc
from apps.api.copilot.actions import ToolActor
from apps.api.copilot.campaign_people_actions import CAMPAIGN_PEOPLE_ACTIONS, CAMPAIGN_PEOPLE_READS
from apps.api.copilot.tools import ToolContext
from apps.api.core.errors import ProblemError
from apps.api.crm import handing
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.api.engine.own_stack import call_variables
from apps.api.insights.models import GAP_SIGNALS
from apps.api.notifications import sources
from apps.workers import again_aim as aim_worker
from apps.workers import callbacks as callback_pass
from apps.workers import campaign_answers, people_given
from apps.workers.extraction import AssistCapability
from apps.workers.retention import execute_deletion_request
from apps.workers.script_assist import JsonAnswer
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from tests.campaign_engine_agents_test import _campaign
from tests.lead_dial_routes_test import _client, _dialable_tenant
from whyb_shared.call_answer import CallAnswer
from whyb_shared.calling_window import IST
from whyb_shared.engine import (
    CALL_REASON_MAX,
    REASON_VARIABLE,
    CallContext,
    call_reason_value,
)
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput

SON = "I must ask my son first."


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    fixed = datetime(2026, 8, 11, 11, 0, tzinfo=IST)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)
    yield


class Sorted:
    """One campaign whose people were called, written as the after-call pipeline leaves them."""

    tenant: UUID
    agent: UUID
    campaign: UUID
    owner: UUID
    headers: dict[str, str]

    async def run(self, sql: str, **params: Any) -> Any:
        async with tenant_session(self.tenant) as session:
            return await session.execute(text(sql), params)

    async def person(
        self,
        group: str | None,
        *,
        status: str = "connected",
        name: str = "Lakshmi",
        reason: str | None = None,
        why: str = "Must ask her son",
        again_on: str | None = None,
        line: str = SON,
        ago: timedelta = timedelta(days=1),
        **call: Any,
    ) -> Person:
        """Somebody on the list; `group` None is a person nobody reached."""
        who = Person(self, uuid7(), uuid7(), f"+9198{uuid.uuid4().int % 100000000:08d}")
        await self.run(
            "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
            "created_at, updated_at) VALUES (:i, :t, :a, :p, :n, 'campaign', 'contacted', now(), "
            "now())",
            i=who.lead,
            t=self.tenant,
            a=self.agent,
            p=who.phone,
            n=name,
        )
        who.call = await who.called(
            group, reason=reason, why=why, again_on=again_on, line=line, ago=ago, **call
        )
        await self.run(
            "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, name, status, "
            "attempts, last_call_id, last_attempt_at) VALUES (:i, :t, :cid, :p, :n, :st, 1, :c, "
            "now())",
            i=who.id,
            t=self.tenant,
            cid=self.campaign,
            p=who.phone,
            n=name,
            st=status,
            c=who.call,
        )
        return who

    async def seen(self) -> sorted_people.Overview:
        async with tenant_session(self.tenant) as session:
            campaign = await sorted_people.campaign_of(session, self.campaign)
            return await sorted_people.overview(session, campaign)

    async def page(
        self, group: Any, reason: str | None = None
    ) -> tuple[list[sorted_people.Person], int]:
        async with tenant_session(self.tenant) as session:
            campaign = await sorted_people.campaign_of(session, self.campaign)
            return await sorted_people.page(
                session, campaign, group=group, reason=reason, limit=50, offset=0
            )

    async def member(self, name: str) -> UUID:
        user = uuid7()
        async with untenanted_session() as session:
            await session.execute(
                text("INSERT INTO users (id, email, name) VALUES (:i, :e, :n)"),
                {"i": user, "e": f"{user}@example.com", "n": name},
            )
        await self.run(
            "INSERT INTO memberships (id, tenant_id, user_id, role) VALUES (:i, :t, :u, 'staff')",
            i=uuid7(),
            t=self.tenant,
            u=user,
        )
        return user

    async def again(self, **chosen: Any) -> call_again.Booked:
        said: dict[str, Any] = {
            "group": None,
            "reason": None,
            "contact_ids": None,
            "aim": "Ask what they decided and offer one slot",
            "when": "day",
            "day": datetime.now(IST).date(),
        } | chosen
        async with tenant_session(self.tenant) as session:
            return await call_again.book(
                session, tenant_id=self.tenant, campaign_id=self.campaign, **said
            )

    async def give(self, user: UUID | None, *people: Person) -> None:
        async with tenant_session(self.tenant) as session:
            await handing.give(
                session,
                tenant_id=self.tenant,
                shares={user: [p.lead for p in people]},
                by_user_id=self.owner,
                actor=str(self.owner),
                href="/campaigns/x",
            )

    async def result(self, who: Person, key: str, **said: Any) -> people_moves.Written:
        given = {"call_on": None, "note": None, "by_user_id": self.owner, "anybodys": True} | said
        async with tenant_session(self.tenant) as session:
            return await people_moves.add_result(
                session,
                tenant_id=self.tenant,
                campaign_id=self.campaign,
                contact_id=who.id,
                key=key,
                actor=str(given["by_user_id"]),
                **given,
            )

    async def move(self, who: Person, to: Any) -> UUID:
        async with tenant_session(self.tenant) as session:
            return await people_moves.move(
                session,
                tenant_id=self.tenant,
                campaign_id=self.campaign,
                contact_id=who.id,
                to=to,
                by_user_id=self.owner,
            )

    async def undo(self, mark: UUID) -> None:
        async with tenant_session(self.tenant) as session:
            await people_moves.undo(
                session,
                campaign_id=self.campaign,
                mark_id=mark,
                by_user_id=self.owner,
                actor=str(self.owner),
                anybodys=True,
            )

    async def waiting(self) -> list[Any]:
        rows = await self.run(
            "SELECT id, phone_e164, requested_at, status, note, source_execution_id, "
            "last_refusal_reason FROM scheduled_callbacks ORDER BY created_at, id"
        )
        return list(rows.all())


class Person:
    def __init__(self, of: Sorted, contact: UUID, lead: UUID, phone: str) -> None:
        self.of, self.id, self.lead, self.phone = of, contact, lead, phone
        self.call: UUID = contact

    async def called(
        self,
        group: str | None,
        *,
        reason: str | None = None,
        why: str = "",
        again_on: str | None = None,
        line: str = SON,
        ago: timedelta = timedelta(hours=1),
        **call: Any,
    ) -> UUID:
        call_id = uuid7()
        values = {
            "status": "no_answer" if group is None else "completed",
            "outcome_tag": "missed" if group is None else "needs_you",
            "summary": "She wants the check-up and must ask her son first.",
            **call,
        }
        sets = dict(values)
        await self.of.run(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
            f"campaign_id, lead_id, started_at, {', '.join(sets)}, created_at, updated_at) VALUES "
            "(:id, :t, :a, :e, 'outbound', :p, :cid, :l, :at, "
            f"{', '.join('CAST(:ending AS jsonb)' if n == 'ending' else f':{n}' for n in sets)}, "
            ":at, now())",
            id=call_id,
            t=self.of.tenant,
            a=self.of.agent,
            e=f"exec_{uuid.uuid4().hex[:12]}",
            p=self.phone,
            cid=self.of.campaign,
            l=self.lead,
            at=datetime.now(UTC) - ago,
            **sets,
        )
        if group is None:
            return call_id
        for idx, (speaker, words) in enumerate(
            [("agent", "Shall I keep a slot for you?"), ("caller", line)]
        ):
            await self.of.run(
                "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                "text_redacted, start_ms) VALUES (:i, :t, :c, :n, :s, :w, :w, :ms)",
                i=uuid7(),
                t=self.of.tenant,
                c=call_id,
                n=idx,
                s=speaker,
                w=words,
                ms=idx * 4000,
            )
        answer = {
            "group": group,
            "because": None,
            "why": why,
            "reason": reason,
            "again_on": again_on,
            "turns": [1],
        }
        await self.of.run(
            "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
            "campaign_answer) VALUES (:i, :t, :c, 1, '{}', CAST(:a AS jsonb))",
            i=uuid7(),
            t=self.of.tenant,
            c=call_id,
            a=None if group == "before" else json.dumps(answer),
        )
        return call_id

    async def where(self) -> tuple[str, bool]:
        async with tenant_session(self.of.tenant) as session:
            campaign = await sorted_people.campaign_of(session, self.of.campaign)
            found = (await sorted_people.people_of(session, campaign, [self.id]))[self.id]
        return found.group, found.unclear

    async def lead_now(self) -> tuple[str, UUID | None, bool]:
        row = (
            await self.of.run(
                "SELECT status, assigned_to, handed_at IS NOT NULL FROM leads WHERE id = :l",
                l=self.lead,
            )
        ).one()
        return str(row[0]), row[1], bool(row[2])


async def _sorted(status: str = "completed") -> Sorted:
    made = Sorted()
    made.tenant, made.agent, _slug, made.headers = await _dialable_tenant()
    made.campaign = await _campaign(made.tenant, made.agent, status=status)
    await made.run(
        "UPDATE campaigns SET purpose = 'our free check-up day', goal = 'they book a slot', "
        "answer_reasons = CAST(:r AS jsonb) WHERE id = :c",
        c=made.campaign,
        r=json.dumps(
            [
                {
                    "group": "undecided",
                    "key": "t_must_ask_family",
                    "label": "Must ask family",
                    "aliases": ["t_has_to_ask_at_home"],
                }
            ]
        ),
    )
    made.owner = (await made.run("SELECT user_id FROM memberships LIMIT 1")).scalar_one()
    return made


# --- sorting ------------------------------------------------------------------------------


async def test_everybody_is_in_one_group_and_the_groups_add_up() -> None:
    made = await _sorted()
    await made.person("interested")
    await made.person("interested", outcome_tag="answered", goal_reached="yes")
    for reason in ("t_must_ask_family", "t_has_to_ask_at_home", None):
        await made.person("undecided", reason=reason)
    await made.person("unclear")
    await made.person("not_interested")
    await made.person(None, status="failed")
    blocked = await made.person(None, status="failed")
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=blocked.phone, source="manual")
    seen = await made.seen()
    groups = seen.groups
    counts = {name: group.count for name, group in groups.items()}
    assert counts == {"interested": 2, "undecided": 3, "not_interested": 1, "not_reached": 2}
    unclear = groups["undecided"].reasons[-1]
    assert (unclear.key, unclear.count) == ("not_clear", 1)
    assert seen.called == sum(counts.values()) + unclear.count == 9
    # One reason under both of its names, then those with none, then the not clear.
    assert [(r.label, r.count) for r in groups["undecided"].reasons] == [
        ("Must ask family", 2),
        ("No reason given", 1),
        ("Not clear", 1),
    ]
    assert groups["undecided"].to_call == 3 and groups["not_reached"].to_call == 1
    assert [r.to_call for r in groups["undecided"].reasons] == [2, 1, 0]
    people, total = await made.page("undecided", "t_must_ask_family")
    assert total == 2 and all(p.reason == "t_must_ask_family" for p in people)
    assert people[0].said == [sorted_people.Said(SON, 4000)]
    assert (await made.page("undecided"))[1] == 3
    assert (await made.page("undecided", "not_clear"))[1] == 1
    assert (await made.page("undecided", "no_reason"))[1] == 1


@pytest.mark.parametrize(
    ("call", "group", "unclear"),
    [
        ({"refusal_reason": "already_has"}, "not_interested", False),
        ({"goal_reached": "yes"}, "interested", False),
        ({"business_outcome": "interested", "business_outcome_label": "Keen"}, "interested", False),
        (
            {"business_outcome": "got_what_they_needed", "business_outcome_label": "Helped"},
            "undecided",
            True,
        ),
        ({"outcome_tag": "hung_up_early"}, "undecided", True),
        ({}, "undecided", True),
    ],
)
async def test_a_call_read_before_the_question_is_placed_by_what_it_holds(
    call: dict[str, Any], group: str, unclear: bool
) -> None:
    made = await _sorted()
    who = await made.person("before", **call)
    assert await who.where() == (group, unclear)


async def test_facts_come_before_what_was_read() -> None:
    made = await _sorted()
    cut = await made.person(
        "interested", status="cut_short", ending='{"how": "provider_failed", "cut_short": true}'
    )
    assert await cut.where() == ("undecided", True)
    booked = await made.person("undecided")
    await made.run(
        "INSERT INTO appointments (id, tenant_id, phone_e164, starts_at, ends_at, state, source, "
        "source_call_id) VALUES (:i, :t, :p, now(), now() + interval '1 hour', 'booked', 'call', "
        ":c)",
        i=uuid7(),
        t=made.tenant,
        p=booked.phone,
        c=booked.call,
    )
    assert await booked.where() == ("interested", False)
    assert (await made.seen()).groups["interested"].left_out == ("done", 1)


async def test_the_latest_clear_answer_stands() -> None:
    made = await _sorted()
    who = await made.person("interested", ago=timedelta(days=3))
    await who.called("unclear", ago=timedelta(days=2))
    assert await who.where() == ("interested", False)
    await who.called("not_interested", ago=timedelta(days=1))
    assert await who.where() == ("not_interested", False)


async def test_a_move_holds_until_a_newer_answer_and_can_be_taken_back() -> None:
    made = await _sorted()
    who = await made.person("unclear")
    mark = await made.move(who, "interested")
    assert await who.where() == ("interested", False)
    with pytest.raises(ProblemError, match="already"):
        await made.move(who, "interested")
    await made.undo(mark)
    assert await who.where() == ("undecided", True)
    await made.move(who, "interested")
    await who.called("unclear", ago=timedelta(hours=-1))
    assert await who.where() == ("interested", False), "a newer call that says nothing is no answer"
    await who.called("not_interested", ago=timedelta(hours=-2))
    assert await who.where() == ("not_interested", False)


async def test_a_campaign_that_plays_a_message_sorts_nobody() -> None:
    made = await _sorted()
    await made.run("UPDATE campaigns SET plays_message = true WHERE id = :c", c=made.campaign)
    with pytest.raises(ProblemError, match="plays a message"):
        await made.seen()


async def test_another_tenant_reads_none_of_it() -> None:
    made, other = await _sorted(), await _sorted()
    who = await made.person("undecided")
    await made.move(who, "interested")
    async with tenant_session(other.tenant) as session:
        marks = await session.scalar(text("SELECT count(*) FROM campaign_people_marks"))
        assert marks == 0
        with pytest.raises(ProblemError, match="ampaign"):
            await sorted_people.campaign_of(session, made.campaign)
    async with _client() as http:
        answer = await http.get(f"/v1/campaigns/{made.campaign}/sorted", headers=other.headers)
    assert answer.status_code == 404


async def test_another_tenants_people_and_members_are_refused_like_nobodys() -> None:
    """Past the checks that come first: this campaign was launched and its person was called."""
    made, other = await _sorted(), await _sorted()
    who, theirs = await made.person("undecided"), await other.person("undecided")
    base = f"/v1/campaigns/{made.campaign}/sorted"
    round_ = {"aim": "Offer one slot", "when": "asked"}

    async with _client() as http:
        for person, member in ((theirs.id, other.owner), (uuid7(), uuid7())):
            answers = [
                await http.request(method, path, headers=made.headers, json=body)
                for method, path, body in (
                    ("POST", f"{base}/again", {"contact_ids": [str(person)], **round_}),
                    (
                        "POST",
                        f"{base}/share",
                        {"contact_ids": [str(person)], "user_ids": [str(made.owner)]},
                    ),
                    (
                        "POST",
                        f"{base}/share",
                        {"contact_ids": [str(who.id)], "user_ids": [str(member)]},
                    ),
                    ("PUT", f"/v1/leads/{who.lead}/with", {"user_id": str(member)}),
                )
            ]
            said = [(a.status_code, a.json()["detail"]) for a in answers]
            assert all(status in (404, 409, 422) for status, _ in said), said
            assert "Everybody you picked" in said[0][1] and "Everybody you picked" in said[1][1]
            assert said[2] == said[3], "refused for the member, not for the person"
    assert (await who.lead_now())[1:] == (None, False)
    assert await made.waiting() == [] and await other.waiting() == []


async def test_the_reading_is_kept_with_its_reason_filed_on_the_campaign() -> None:
    made = await _sorted()
    who = await made.person("before")
    read = ExtractionOutput(
        campaign_answer=CallAnswer(
            group="undecided", lines=[2], why="Too far from home", reason_name="Too far"
        )
    )
    turns = [
        TranscriptTurn(call_id=str(who.call), idx=0, speaker="agent", text="Shall I book?"),
        TranscriptTurn(call_id=str(who.call), idx=1, speaker="caller", text="It is far."),
    ]
    kept = await campaign_answers.settled(made.tenant, who.call, read, turns)
    assert kept is not None and (kept["reason"], kept["turns"]) == ("t_too_far", [1])
    async with tenant_session(made.tenant) as session:
        await campaign_answers.store(session, who.call, kept)
    brief = await campaign_answers.brief_of(made.tenant, who.call)
    assert brief is not None and brief.goal == "they book a slot"
    assert brief.reasons["undecided"]["t_too_far"] == "Too far"
    # Named alike again, by words or by a key put under another: no second one.
    for name in ("Too  far", "Has to ask at home"):
        again = read.model_copy(
            update={
                "campaign_answer": read.campaign_answer.model_copy(update={"reason_name": name})
            }
        )
        await campaign_answers.settled(made.tenant, who.call, again, turns)
    async with tenant_session(made.tenant) as session:
        assert len(await answer_reasons.read(session, made.campaign)) == 2


# --- the agent calls again ----------------------------------------------------------------


async def test_the_agent_is_told_all_of_that_call_and_what_to_do_now() -> None:
    """The founder's condition (1 Jan 2027): it calls knowing what was said and what to do."""
    made = await _sorted()
    who = await made.person(
        "undecided",
        reason="t_must_ask_family",
        next_step="Call her after she has asked her son.",
        next_step_by="business",
        ago=timedelta(days=2),
    )
    await made.run(
        "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, status) VALUES "
        "(:i, :t, :c, '+919800000001', 'failed')",
        i=uuid7(),
        t=made.tenant,
        c=made.campaign,
    )
    booked = await made.again(group="undecided", aim="Ask what her son said, then offer Sunday")
    assert (booked.people, booked.left_out) == (1, 0)
    async with tenant_session(made.tenant) as session:
        await session.execute(text("UPDATE scheduled_callbacks SET requested_at = now()"))
        (due,) = await callbacks.claim_due(session, limit=5)
        ring = await callbacks.why_we_ring(session, due)
    then = (datetime.now(UTC) - timedelta(days=2)).astimezone(IST)
    assert ring.why == "follow_up"
    assert ring.note == (
        "our free check-up day. Aim: they book a slot. "
        "This follows up our last call with them. "
        f"On that call, 2 days ago, {then.day} {then:%b} {then.year}, "
        f"{then.hour % 12 or 12}:{then:%M} {'AM' if then.hour < 12 else 'PM'}: "
        "She wants the check-up and must ask her son first. "
        "Left to do: Call her after she has asked her son. "
        "Where they stood: Must ask her son. "
        "What to do on this call: Ask what her son said, then offer Sunday."
    )
    # What the model reads: the reason line of THIS CALL, whole.
    said = call_variables(who.phone, CallContext(context_note=ring.note), opening="")
    assert said[REASON_VARIABLE] == ring.note
    print("\nWHAT THE AGENT IS TOLD:\n" + ring.note)
    assert who.phone == due.phone_e164 and due.lead_id == who.lead


async def test_everything_that_can_be_told_fits_whole() -> None:
    made = await _sorted()
    sentence = "They said a good deal about the fee and the day of it. "
    who = await made.person(
        "undecided",
        why="w" * 118,
        summary=sentence * 20,
        next_step=sentence * 9,
        next_step_by="business",
        ending='{"how": "provider_failed", "cut_short": true}',
        outcome_tag="answered",
    )
    await made.run(
        "UPDATE campaigns SET purpose = :p, goal = :g WHERE id = :c",
        p="p" * 90,
        g="g" * 50,
        c=made.campaign,
    )
    await made.run(
        "INSERT INTO knowledge_gap_occurrences (id, tenant_id, agent_id, call_id, topic_key, "
        "topic_label, question_redacted, answer_redacted, signal) VALUES (:i, :t, :a, :c, 'k', "
        "'K', :q, 'x', :s)",
        i=uuid7(),
        t=made.tenant,
        a=made.agent,
        c=who.call,
        q="Is there a bus from our village to the clinic? " * 9,
        s=GAP_SIGNALS[0],
    )
    aim = "a" * 199
    await made.again(contact_ids=[who.id], aim=aim)
    async with tenant_session(made.tenant) as session:
        await session.execute(text("UPDATE scheduled_callbacks SET requested_at = now()"))
        (due,) = await callbacks.claim_due(session, limit=5)
        note = (await callbacks.why_we_ring(session, due)).note
    assert call_reason_value(note) == note and len(note) <= CALL_REASON_MAX
    assert note.endswith(f"What to do on this call: {aim}.")
    assert note.count("They asked: Is there a bus") == 1
    told = note.split("On that call")[1].split("Left to do")[0]
    assert told.count("about the fee and the day of it.") == told.count("They said a good deal")


async def test_the_dial_goes_out_through_the_one_door(monkeypatch: pytest.MonkeyPatch) -> None:
    made = await _sorted()
    who = await made.person("undecided")
    await made.again(contact_ids=[who.id])
    await made.run("UPDATE scheduled_callbacks SET requested_at = now()")
    sent: list[CallContext] = []
    engine = get_engine()
    real = engine.start_outbound_call

    async def spy(agent_ref: Any, to: Any, ctx: CallContext, **more: Any) -> Any:
        sent.append(ctx)
        return await real(agent_ref, to, ctx, **more)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    assert (await callback_pass.dispatch_due_callbacks(made.tenant, 5))["dialled"] == 1
    assert sent and "ask her son" in str(sent[0].context_note)
    row = (
        await made.run(
            "SELECT campaign_id, lead_id FROM calls ORDER BY created_at DESC, id DESC LIMIT 1"
        )
    ).one()
    assert (row[0], row[1]) == (made.campaign, who.lead)


async def test_a_round_takes_the_place_of_the_call_back_they_were_promised() -> None:
    made = await _sorted()
    who = await made.person("undecided", callback_requested=True)
    at = (datetime.now(IST) + timedelta(days=3)).replace(hour=16, minute=0, second=0, microsecond=0)
    async with tenant_session(made.tenant) as session:
        await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=made.tenant,
            agent_id=made.agent,
            source_call_id=who.call,
            source_execution_id=f"after-call:{who.call}",
            lead_id=who.lead,
            phone_e164=who.phone,
            requested_at=at,
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    named = (await made.seen()).groups["undecided"]
    assert (named.last_day, named.named_a_day) == (at.date(), 1)
    no = await made.person("not_interested")
    with pytest.raises(ProblemError, match="may not be"):
        await made.again(contact_ids=[no.id])
    booked = await made.again(group="undecided", when="asked", day=None)
    assert booked.first_day == booked.last_day == at.date()
    first, second = await made.waiting()
    assert (first.status, second.status) == ("cancelled", "scheduled")
    assert second.requested_at == at and second.note
    with pytest.raises(ProblemError, match="already"):
        await made.again(group="undecided")


async def test_the_not_clear_are_called_only_when_ticked() -> None:
    made = await _sorted()
    unclear = await made.person("unclear")
    with pytest.raises(ProblemError, match="Everybody"):
        await made.again(group="undecided")
    assert (await made.again(contact_ids=[unclear.id])).people == 1


@pytest.mark.parametrize("aim", ["", "a", "Say *hello*", "Offer a flat 50% discount, buy now"])
async def test_an_aim_no_agent_could_say_is_refused(aim: str) -> None:
    made = await _sorted()
    await made.person("undecided")
    with pytest.raises(ProblemError):
        await made.again(group="undecided", aim=aim)
    assert await made.waiting() == []


def test_the_key_of_a_second_call_is_what_the_sql_looks_for() -> None:
    assert callbacks.AGAIN_PREFIX.startswith(callbacks.CLIENT_SCHEDULE_PREFIX)
    assert (
        f"left(s.source_execution_id, {len(callbacks.AGAIN_PREFIX)}) = '{callbacks.AGAIN_PREFIX}'"
    ) == callbacks._IS_AGAIN


async def test_a_list_longer_than_a_day_waits_for_the_next_and_then_ends() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    await made.again(contact_ids=[who.id])
    await made.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '5 hours'")
    async with tenant_session(made.tenant) as session:
        assert await callbacks.carry_over_again(session) == 1
        assert await callbacks.expire_stale(session) == 0
        late = datetime.now(UTC) + timedelta(days=4)
        assert await callbacks.carry_over_again(session, now=late) == 0
        assert await callbacks.expire_stale(session, now=late) == 1


# --- by people ----------------------------------------------------------------------------


async def test_shared_evenly_told_once_and_no_agent_rings_them() -> None:
    made = await _sorted()
    people = [await made.person("undecided") for _ in range(5)]
    await made.person("unclear")
    priya, kiran = await made.member("Priya"), await made.member("Kiran")
    async with tenant_session(made.tenant) as session:
        shared = await people_moves.share(
            session,
            tenant_id=made.tenant,
            campaign_id=made.campaign,
            group="undecided",
            reason=None,
            contact_ids=None,
            user_ids=[priya, kiran],
            by_user_id=made.owner,
            actor=str(made.owner),
        )
    assert shared.people == 5 and sorted(shared.each.values()) == [2, 3]
    told = await made.run(
        "SELECT payload FROM outbox_messages WHERE job = :j AND payload ->> 'tenant_id' = :t",
        j=handing.TELL_JOB,
        t=str(made.tenant),
    )
    payloads = [row[0] for row in told]
    assert {(p["user_id"], p["count"]) for p in payloads} == {(str(priya), 3), (str(kiran), 2)}
    assert all(who.phone not in json.dumps(payloads) for who in people)
    group = (await made.seen()).groups["undecided"]
    assert (group.count, group.given, group.to_call) == (5, 5, 0)
    async with tenant_session(made.tenant) as session:
        why = await people_moves.why_not_ring(
            session, campaign_id=made.campaign, phone_e164=people[0].phone, since=None
        )
    assert why == people_moves.WITH_A_COLLEAGUE


async def test_a_group_says_where_everybody_is_who_is_not_left_to_call() -> None:
    """The headline of a group is its done, each reason somebody is set aside and those left to
    call, so what the screen says adds up."""
    made = await _sorted()
    priya = await made.member("Priya")
    left, again = [await made.person("interested") for _ in range(2)]
    await made.person("interested", status="pending")
    await made.person("interested", status="dialing")
    blocked = await made.person("interested")
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=blocked.phone, source="manual")
    off = await made.person("interested")
    await made.run("UPDATE campaign_contacts SET included = false WHERE id = :i", i=off.id)
    await made.give(priya, await made.person("interested"))
    await made.run(
        "UPDATE campaigns SET business_outcomes = CAST(:o AS jsonb) WHERE id = :c",
        c=made.campaign,
        o='[{"key": "slot", "label": "Slot kept", "meaning": "", "lead_status": "hot"}]',
    )
    await made.result(await made.person("interested"), "slot")
    # Booked again from the screen: with the agent from that press on, and not offered twice.
    await made.again(contact_ids=[again.id])
    here = (await made.seen()).groups["interested"]
    assert here.left_out == ("Slot kept", 1) and here.count == 8
    assert (here.given, here.waiting, here.never, here.off, here.to_call) == (1, 3, 1, 1, 1)
    async with tenant_session(made.tenant) as session:
        campaign = await sorted_people.campaign_of(session, made.campaign)
        people, _ = await sorted_people.chosen(
            session, campaign, group="interested", reason=None, contact_ids=None, limit=50
        )
    assert [p.id for p in people] == [left.id]


async def test_the_member_is_told_on_their_own_bell(monkeypatch: pytest.MonkeyPatch) -> None:
    made = await _sorted()
    priya = await made.member("Priya")
    mailed: list[Any] = []

    async def keep(email: Any, recipients: list[str]) -> int:
        mailed.append((email, recipients))
        return 1

    monkeypatch.setattr(people_given, "send_to_each", keep)
    payload = {
        "tenant_id": str(made.tenant),
        "user_id": str(priya),
        "count": 3,
        "href": f"/campaigns/{made.campaign}",
        "batch": "b1",
    }
    assert await people_given.tell_people_given({"job_try": 1}, payload) == "sent"
    await people_given.tell_people_given({"job_try": 1}, payload)
    assert mailed[0][1] == [f"{priya}@example.com"]
    async with tenant_session(made.tenant) as session:
        hers = await sources.posted(session, limit=9, user_id=priya)
        owners = await sources.posted(session, limit=9, user_id=made.owner)
    assert [b.title for b in hers] == ["3 people given to you to call"] and owners == []


async def test_a_call_due_while_somebody_has_them_is_not_made() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    await made.again(contact_ids=[who.id])
    await made.run("UPDATE scheduled_callbacks SET requested_at = now()")
    await made.give(await made.member("Priya"), who)
    assert (await callback_pass.dispatch_due_callbacks(made.tenant, 5))["dialled"] == 0
    (row,) = await made.waiting()
    assert (row.status, row.last_refusal_reason) == ("cancelled", people_moves.WITH_A_COLLEAGUE)


async def test_somebody_moved_to_not_interested_is_not_rung_by_a_call_booked_before() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    await made.again(contact_ids=[who.id])
    booked = datetime.now(UTC)

    async def refused(**said: Any) -> str | None:
        async with tenant_session(made.tenant) as session:
            return await people_moves.why_not_ring(
                session,
                campaign_id=made.campaign,
                phone_e164=who.phone,
                **({"since": booked} | said),
            )

    assert await refused() is None
    mark = await made.move(who, "not_interested")
    assert await refused() == people_moves.CLOSED_BY_HAND
    assert await refused(since=None, its_own_try=True) == people_moves.CLOSED_BY_HAND
    await made.undo(mark)
    assert await refused() is None
    await made.move(who, "interested")
    assert await refused() is None


async def test_one_picked_by_hand_is_called_again_without_words_only_if_never_reached() -> None:
    made = await _sorted()
    silent = await made.person(None, status="failed")
    spoken = await made.person("undecided")
    (row,), _ = await made.page("not_reached")
    assert row.to_call
    assert (await made.again(contact_ids=[silent.id], aim=None)).people == 1
    with pytest.raises(ProblemError, match="Say what your agent should do"):
        await made.again(contact_ids=[spoken.id], aim=None)


async def test_who_may_be_called_alone_is_said_of_each_person() -> None:
    made = await _sorted()
    gone_off = await made.person("undecided")
    await made.person("undecided")
    said_no = await made.person("not_interested")
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=gone_off.phone, source="manual")
    people, _ = await made.page("undecided")
    assert {p.id == gone_off.id: p.to_call for p in people} == {True: False, False: True}
    (no,), _ = await made.page("not_interested")
    assert no.id == said_no.id and not no.to_call


async def test_sharing_leads_each_member_to_the_button_that_starts_their_calls() -> None:
    made = await _sorted()
    priya = await made.member("Priya")
    for group, tab in (("undecided", "undecided"), ("interested", "leads")):
        who = await made.person(group)
        async with tenant_session(made.tenant) as session:
            await people_moves.share(
                session,
                tenant_id=made.tenant,
                campaign_id=made.campaign,
                group=None,
                reason=None,
                contact_ids=[who.id],
                user_ids=[priya],
                by_user_id=made.owner,
                actor=str(made.owner),
            )
        told = await made.run(
            "SELECT payload ->> 'href' FROM outbox_messages WHERE job = :j "
            "AND payload ->> 'user_id' = :u ORDER BY created_at DESC, id DESC LIMIT 1",
            j=handing.TELL_JOB,
            u=str(priya),
        )
        assert told.scalar_one() == f"/campaigns/{made.campaign}?tab={tab}"


async def test_one_person_is_given_to_somebody_else_and_back() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    priya, kiran = await made.member("Priya"), await made.member("Kiran")
    await made.give(priya, who)
    async with _client() as http:
        put = f"/v1/leads/{who.lead}/with"
        answer = await http.put(put, headers=made.headers, json={"user_id": str(kiran)})
        assert answer.status_code == 200, answer.text
        assert (await who.lead_now())[1:] == (kiran, True)
        answer = await http.put(put, headers=made.headers, json={"user_id": None})
        assert answer.status_code == 200, answer.text
        stranger = await http.put(put, headers=made.headers, json={"user_id": str(uuid7())})
    assert stranger.status_code == 422 and (await who.lead_now())[1:] == (None, False)
    audited = await made.run(
        "SELECT 1 FROM audit_log WHERE action = 'lead.reassigned' AND object_id = :l",
        l=str(who.lead),
    )
    assert len(audited.all()) == 2


async def test_what_a_result_does_is_read_from_the_outcome_and_can_be_undone() -> None:
    made = await _sorted()
    await made.run(
        "UPDATE campaigns SET business_outcomes = CAST(:o AS jsonb) WHERE id = :c",
        c=made.campaign,
        o=json.dumps(
            [
                {"key": "slot", "label": "Slot kept", "meaning": "", "lead_status": "hot"},
                {"key": "thinks", "label": "Thinking", "meaning": "", "lead_status": "interested"},
                {"key": "stays", "label": "Stays away", "meaning": "", "lead_status": "contacted"},
            ]
        ),
    )
    async with tenant_session(made.tenant) as session:
        results = await people_moves.results_of(session, made.campaign)
    assert [(r.label, r.does) for r in results] == [
        ("Slot kept", "done"),
        ("Thinking", "again"),
        ("Stays away", "stop"),
        ("No answer", "no_reply"),
        ("Call another day", "again"),
    ]
    who = await made.person("undecided")
    priya = await made.member("Priya")
    await made.give(priya, who)
    done = await made.result(who, "slot", by_user_id=priya, anybodys=False, note="Comes on Sunday")
    assert await who.lead_now() == ("hot", priya, False) and await who.where() == (
        "interested",
        False,
    )
    left = (await made.seen()).groups["interested"]
    assert left.left_out == ("Slot kept", 1) and left.to_call == 0
    await made.undo(done.mark_id)
    assert await who.lead_now() == ("contacted", priya, True)
    assert await who.where() == ("undecided", False)
    await made.result(who, "stays")
    assert await who.where() == ("not_interested", False)
    never = await made.run("SELECT count(*) FROM dnc_list WHERE phone_e164 = :p", p=who.phone)
    assert never.scalar_one() == 0, "only the person's own request goes on the do-not-call list"
    soon = datetime.now(IST).date() + timedelta(days=2)
    again = await made.result(who, "stays", call_on=soon)
    assert (again.does, again.call_on) == ("again", soon)


async def test_a_member_writes_results_only_for_their_own_people() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    priya, kiran = await made.member("Priya"), await made.member("Kiran")
    await made.give(priya, who)
    with pytest.raises(ProblemError, match="not on your list"):
        await made.result(who, "no_answer", by_user_id=kiran, anybodys=False)
    assert (await made.result(who, "no_answer", by_user_id=priya, anybodys=False)).does == (
        "no_reply"
    )
    with pytest.raises(ProblemError, match="not on this campaign"):
        await made.result(who, "made_up")


async def test_my_calls_stand_in_the_order_to_call_them() -> None:
    made = await _sorted()
    today = datetime.now(IST).date()

    def on(days: int) -> str:
        return (today + timedelta(days=days)).isoformat()

    rest = await made.person("undecided", name="Rest")
    later = await made.person("undecided", name="Later", again_on=on(4))
    keen = await made.person("interested", name="Keen")
    asks = await made.person("undecided", name="Asks")
    await made.run(
        "INSERT INTO knowledge_gap_occurrences (id, tenant_id, agent_id, call_id, topic_key, "
        "topic_label, question_redacted, answer_redacted, signal) VALUES (:i, :t, :a, :c, 'k', "
        "'K', 'Is there a bus?', 'x', :s)",
        i=uuid7(),
        t=made.tenant,
        a=made.agent,
        c=asks.call,
        s=GAP_SIGNALS[0],
    )
    overdue = await made.person("undecided", name="Overdue", again_on=on(-2))
    due = await made.person("undecided", name="Due", again_on=on(0))
    gone = await made.person("undecided", name="Gone")
    priya = await made.member("Priya")
    await made.give(priya, rest, later, keen, asks, overdue, due, gone)
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=gone.phone, source="manual")
    await made.result(rest, "no_answer", by_user_id=priya, anybodys=False)
    async with tenant_session(made.tenant) as session:
        campaign = await sorted_people.campaign_of(session, made.campaign)
        mine = await my_calls.read(session, campaign, me=priya, limit=50)
        others = await my_calls.read(session, campaign, me=made.owner, limit=50)
    assert [(p.name, p.place) for p in mine.people] == [
        ("Due", "asked"),
        ("Overdue", "overdue"),
        ("Keen", "interested"),
        ("Asks", "question"),
        ("Rest", "rest"),
        ("Later", "later"),
    ]
    assert (mine.done, mine.waiting, mine.left_out) == (0, 6, 1), (
        "somebody who did not pick up is still to be called, and is not done too"
    )
    assert mine.people[3].question == "Is there a bus?"
    assert mine.people[0].points == ["She wants the check-up and must ask her son first."]
    assert others.people == []


async def test_my_calls_count_each_person_once_and_say_who_was_never_reached() -> None:
    made = await _sorted()
    won, silent, closed = [
        await made.person(g, status="connected" if g else "failed")
        for g in ("undecided", None, "interested")
    ]
    priya = await made.member("Priya")
    await made.give(priya, won, silent, closed)
    await made.result(won, "no_answer", by_user_id=priya, anybodys=False)
    await made.result(won, "call_later", by_user_id=priya, anybodys=False)
    await made.move(closed, "not_interested")

    async def mine() -> my_calls.MyCalls:
        async with tenant_session(made.tenant) as session:
            campaign = await sorted_people.campaign_of(session, made.campaign)
            return await my_calls.read(session, campaign, me=priya, limit=50)

    now = await mine()
    assert (now.done, now.waiting) == (0, 2), "and nobody the owner moved to not interested"
    assert {p.id: p.place for p in now.people} == {won.id: "rest", silent.id: "not_reached"}
    own = next(r for r in await _results(made) if r.does == "stop")
    await made.result(won, own.key, by_user_id=priya, anybodys=False)
    now = await mine()
    assert (now.done, now.waiting) == (1, 1)


async def _results(made: Sorted) -> list[people_moves.Result]:
    async with tenant_session(made.tenant) as session:
        return await people_moves.results_of(session, made.campaign)


async def test_a_day_written_down_is_a_reminder_on_that_members_bell(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _sorted()
    who = await made.person("undecided")
    priya = await made.member("Priya")
    await made.give(priya, who)
    day = datetime.now(IST).date() + timedelta(days=1)
    await made.result(who, "call_later", by_user_id=priya, anybodys=False, call_on=day)

    class _Then(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return datetime(day.year, day.month, day.day, 10, 0, tzinfo=IST).astimezone(tz)

    monkeypatch.setattr(sources, "datetime", _Then)
    async with tenant_session(made.tenant) as session:
        (item,) = await sources.calls_again(session, user_id=priya)
        assert await sources.calls_again(session, user_id=made.owner) == []
    assert item.title == "1 person to call again today"
    assert item.href == f"/campaigns/{made.campaign}?tab=undecided"


# --- the suggested aim --------------------------------------------------------------------


def test_an_aim_or_an_opening_with_a_figure_nobody_gave_is_not_used() -> None:
    def read(aim: str, *opens: str) -> aim_worker.Suggested | None:
        raw = {"aim": aim, "openings": [{"n": n, "opens": o} for n, o in enumerate(opens, 1)]}
        return aim_worker.parse({**raw, "same": [["a", "b"]]}, sources="Fee 300. Sunday.", people=3)

    assert read("Tell them the fee is 200") is None
    found = read("Tell them the fee is 300", "Shall I keep 10 for you?", "Did your son agree?")
    assert found is not None and found.openings == {2: "Did your son agree?"}
    assert found.same == {"a": "b"}


async def test_an_aim_is_asked_for_once_until_the_calls_change() -> None:
    made = await _sorted()
    who = await made.person("undecided")

    async def ask() -> again_aim.Aim:
        async with tenant_session(made.tenant) as session:
            campaign = await sorted_people.campaign_of(session, made.campaign)
            return await again_aim.ask(
                session, tenant_id=made.tenant, campaign=campaign, group="undecided"
            )

    async def queued() -> int:
        rows = await made.run(
            "SELECT count(*) FROM outbox_messages WHERE job = :j AND payload ->> 'tenant_id' = :t",
            j=again_aim.JOB,
            t=str(made.tenant),
        )
        return int(rows.scalar_one())

    assert (await ask()).state == "making" and (await ask()).state == "making"
    assert await queued() == 1
    async with tenant_session(made.tenant) as session:
        campaign = await sorted_people.campaign_of(session, made.campaign)
        of = await again_aim.made_from(session, campaign, "undecided")
        now = datetime.now(UTC).isoformat()
        example = {"contact_id": str(who.id), "opens": "Did your son agree?"}
        made_aim = {
            "state": "ready",
            "of": of,
            "asked_at": now,
            "aim": "Ask",
            "examples": [example],
        }
        await again_aim.save(session, made.campaign, "undecided", made_aim)
    ready = await ask()
    assert (ready.state, ready.aim, await queued()) == ("ready", "Ask", 1)
    assert [(e.person.said[0].words, e.opens) for e in ready.examples] == [
        (SON, "Did your son agree?")
    ]
    await made.person("undecided")
    again = await ask()
    assert again.state == "making" and await queued() == 2
    assert [e.person.id for e in again.examples] == [who.id]
    await made.move(who, "not_interested")
    assert (await ask()).examples == [], "nobody opens a call with somebody who is left alone"


async def test_the_worker_keeps_the_aim_and_joins_reasons_that_say_the_same(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _sorted()
    who = await made.person("undecided", reason="t_must_ask_family")
    async with tenant_session(made.tenant) as session:
        await answer_reasons.file_under(
            session, campaign_id=made.campaign, group="undecided", key="t_ask", label="Ask at home"
        )
        campaign = await sorted_people.campaign_of(session, made.campaign)
        aim = await again_aim.ask(
            session, tenant_id=made.tenant, campaign=campaign, group="undecided"
        )
    assert aim.state == "making"
    seen: dict[str, Any] = {}

    async def fixed(prompt: str, instruction: str, **kwargs: Any) -> JsonAnswer[Any]:
        seen.update(prompt=prompt, instruction=instruction, gemini_only=kwargs["gemini_only"])
        value = kwargs["parse"](
            {
                "aim": "Ask what her son said and offer one slot",
                "openings": [{"n": 1, "opens": "Did your son agree?"}],
                "same": [["t_ask", "t_must_ask_family"]],
            }
        )
        return JsonAnswer(
            value=value, capability=AssistCapability(available=True), model="gemini-2.5-flash-lite"
        )

    class _Leg:
        serves_dashboard = True

    monkeypatch.setattr(aim_worker, "ask_json", fixed)
    monkeypatch.setattr(aim_worker, "google_assist_leg", lambda: _Leg())
    payload = {"tenant_id": str(made.tenant), "campaign_id": str(made.campaign)}
    (queued,) = await made.run(
        "SELECT payload FROM outbox_messages WHERE job = :j AND payload ->> 'tenant_id' = :t",
        j=again_aim.JOB,
        t=str(made.tenant),
    )
    assert queued[0] == payload | {"group": "undecided", "of": queued[0]["of"]}
    assert await aim_worker.suggest_again_aim({}, queued[0]) == "ready"
    assert SON in seen["prompt"] and "Must ask family: 1" in seen["prompt"]
    assert who.phone not in seen["prompt"] and seen["gemini_only"] is True
    assert "left it open" in seen["instruction"] and "{" + "they}" not in seen["instruction"]
    async with tenant_session(made.tenant) as session:
        campaign = await sorted_people.campaign_of(session, made.campaign)
        ready = await again_aim.read(session, campaign, "undecided")
    assert (ready.state, ready.aim) == ("ready", "Ask what her son said and offer one slot")
    assert [e.opens for e in ready.examples] == ["Did your son agree?"]
    assert [(r.key, r.aliases) for r in campaign.reasons] == [
        ("t_must_ask_family", ("t_has_to_ask_at_home", "t_ask"))
    ]

    async def broken(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("no answer")

    monkeypatch.setattr(aim_worker, "ask_json", broken)
    assert await aim_worker.suggest_again_aim({}, queued[0]) == "failed"
    async with tenant_session(made.tenant) as session:
        kept = await again_aim.read(session, campaign, "undecided")
    assert kept.aim == ready.aim, "a run that fails leaves what was suggested before"


# --- a person's rights --------------------------------------------------------------------


async def test_an_erasure_and_an_export_reach_all_of_it() -> None:
    made = await _sorted()
    who = await made.person("undecided")
    await made.result(who, "no_answer")
    await made.run(
        "UPDATE campaigns SET again_aim = CAST(:a AS jsonb) WHERE id = :c",
        c=made.campaign,
        a=json.dumps({"undecided": {"state": "ready", "aim": "Ask"}}),
    )
    async with tenant_session(made.tenant) as session:
        found = await build_subject_export(session, tenant_id=made.tenant, phone_e164=who.phone)
    assert found["calls"][0]["campaign_answer"]["why"] == "Must ask her son"
    assert found["campaign_contacts"][0]["results"] == ["No answer"]
    async with tenant_session(made.tenant) as session:
        asked = await deletion.request_erasure(session, tenant_id=made.tenant, phone_e164=who.phone)
    await execute_deletion_request(
        {"job_try": 1}, {"tenant_id": str(made.tenant), "request_id": str(asked.id)}
    )
    answer = await made.run("SELECT campaign_answer FROM call_extractions")
    aim = await made.run("SELECT again_aim FROM campaigns WHERE id = :c", c=made.campaign)
    assert answer.scalar_one() is None and aim.scalar_one() is None


# --- over the wire ------------------------------------------------------------------------


async def test_the_routes_answer_in_the_shape_the_screens_read() -> None:
    made = await _sorted()
    who = await made.person("undecided", reason="t_must_ask_family")
    await made.person("interested")
    base = f"/v1/campaigns/{made.campaign}"

    async def call(http: httpx.AsyncClient, method: str, path: str, body: Any = None) -> Any:
        answer = await http.request(method, f"{base}{path}", headers=made.headers, json=body)
        assert answer.status_code < 300, (path, answer.text)
        return answer.json() if answer.content else None

    async with _client() as http:
        seen = await call(http, "GET", "/sorted")
        assert set(seen["groups"]) == set(sorted_people.PEOPLE_GROUPS) and seen["called"] == 2
        assert [m["you"] for m in seen["team"]] == [True]
        one = (await call(http, "GET", "/sorted/undecided?reason=t_must_ask_family"))["items"][0]
        assert one["said"] == [{"words": SON, "at_ms": 4000}] and one["lead_id"] == str(who.lead)
        mark = await call(http, "POST", f"/sorted/people/{who.id}/move", {"to": "interested"})
        await call(http, "POST", f"/sorted/marks/{mark['mark_id']}/undo")
        shared = await call(
            http, "POST", "/sorted/share", {"group": "undecided", "user_ids": [str(made.owner)]}
        )
        assert shared["people"] == 1
        mine = await call(http, "GET", "/my-calls")
        assert (mine["waiting"], mine["people"][0]["place"]) == (1, "rest")
        assert (await call(http, "GET", "/sorted"))["mine"] == 1
        wrote = await call(http, "POST", f"/sorted/people/{who.id}/result", {"key": "no_answer"})
        assert wrote["does"] == "no_reply"
        again = await call(
            http,
            "POST",
            "/sorted/again",
            {"group": "interested", "aim": "Offer one slot", "when": "asked"},
        )
        assert again["people"] == 1 and date.fromisoformat(again["first_day"])
        for wrong in (
            {"group": "undecided", "reason": "not_clear", "aim": "x y z", "when": "asked"},
            {"group": "not_interested", "aim": "x y z", "when": "asked"},
            {"aim": "x y z", "when": "asked"},
        ):
            refused = await http.post(f"{base}/sorted/again", headers=made.headers, json=wrong)
            assert refused.status_code == 422


async def test_a_list_of_a_thousand_is_read_at_once() -> None:
    made = await _sorted()
    await _thousand(made)
    await _analyzed()
    times = []
    for _ in range(5):
        began = time.perf_counter()
        seen = await made.seen()
        times.append(time.perf_counter() - began)
    began = time.perf_counter()
    _people, total = await made.page("undecided")
    page_took = time.perf_counter() - began
    print(
        f"\n1,000 PEOPLE: overview {sorted(times)[2] * 1000:.0f} ms, page {page_took * 1000:.0f} ms"
    )
    assert seen.called == 1000 and total == seen.groups["undecided"].count
    assert sorted(times)[2] < 0.3 and page_took < 0.3


async def _analyzed() -> None:
    """Statistics for rows this young, as autovacuum leaves them on a real database: without any the
    planner takes each table for a few rows and joins them one by one."""
    url = os.environ.get("ALEMBIC_DATABASE_URL")
    assert url, "ALEMBIC_DATABASE_URL required: ANALYZE needs the table owner"
    engine = create_async_engine(url, isolation_level="AUTOCOMMIT")
    try:
        async with engine.connect() as connection:
            for table in (
                "calls",
                "call_extractions",
                "campaign_contacts",
                "leads",
                "appointments",
            ):
                await connection.execute(text(f"ANALYZE {table}"))
    finally:
        await engine.dispose()


async def _thousand(made: Sorted) -> None:
    """A thousand people, each called twice, as plain inserts."""
    groups = ("interested", "undecided", "not_interested", "unclear")
    people = [(uuid7(), uuid7(), f"+9177{n:08d}", groups[n % 4]) for n in range(1000)]
    async with tenant_session(made.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status) "
                "VALUES (:l, :t, :a, :p, 'campaign', 'contacted')"
            ),
            [{"l": lead, "t": made.tenant, "a": made.agent, "p": p} for _c, lead, p, _g in people],
        )
        calls = [
            {
                "i": uuid7(),
                "x": uuid7(),
                "t": made.tenant,
                "a": made.agent,
                "e": uuid.uuid4().hex,
                "p": phone,
                "c": made.campaign,
                "l": lead,
                "w": json.dumps({"group": group, "why": "said so", "turns": []}),
                "phone": phone,
            }
            for _again in range(2)
            for _contact, lead, phone, group in people
        ]
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "campaign_id, lead_id, status, outcome_tag, started_at) VALUES (:i, :t, :a, :e, "
                "'outbound', :p, :c, :l, 'completed', 'answered', now())"
            ),
            calls,
        )
        await session.execute(
            text(
                "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                "campaign_answer) VALUES (:x, :t, :i, 1, '{}', CAST(:w AS jsonb))"
            ),
            calls,
        )
        # As a clinic has them: bookings of other people, which no call here made.
        await session.execute(
            text(
                "INSERT INTO appointments (id, tenant_id, phone_e164, starts_at, ends_at, state, "
                "source) SELECT gen_random_uuid(), :t, '+9166' || lpad(n::text, 8, '0'), "
                "now() + make_interval(hours => n), now() + make_interval(hours => n + 1), "
                "'booked', 'typed' FROM generate_series(1, 4000) AS n"
            ),
            {"t": made.tenant},
        )
        last = {call["phone"]: call["i"] for call in calls}
        await session.execute(
            text(
                "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, status, "
                "attempts, last_call_id) VALUES (:i, :t, :c, :p, 'connected', 1, :k)"
            ),
            [
                {"i": contact, "t": made.tenant, "c": made.campaign, "p": p, "k": last[p]}
                for contact, _l, p, _g in people
            ],
        )


# --- Pip ----------------------------------------------------------------------------------


async def test_pip_reads_them_and_does_what_the_page_does() -> None:
    made = await _sorted()
    who = await made.person("undecided", reason="t_must_ask_family")
    call_one = await made.person("interested", name="Ramesh")
    priya = await made.member("Priya")
    reads = {tool.name: tool for tool in CAMPAIGN_PEOPLE_READS}
    acts = {tool.name: tool for tool in CAMPAIGN_PEOPLE_ACTIONS}
    actor = ToolActor(tenant_id=made.tenant, user_id=made.owner, role="owner", impersonating=False)
    campaign = {"campaign_id": str(made.campaign)}

    async def read(**args: Any) -> str:
        async with tenant_session(made.tenant) as session:
            return await reads["campaign_people"].run(
                session, ToolContext(tenant_id=made.tenant, role="owner"), {**campaign, **args}
            )

    async def act(name: str, **args: Any) -> tuple[Any, Any]:
        async with tenant_session(made.tenant) as session:
            plan = await acts[name].plan(session, actor, {**campaign, **args})
            return plan, await acts[name].execute(session, actor, plan.args)

    seen = await read(group="undecided")
    assert "Must ask family [t_must_ask_family] 1" in seen and f"contact_id {who.id}" in seen
    assert who.phone not in seen
    plan, _ = await act("campaign_people_share", group="undecided", user_ids=[str(priya)])
    assert "1 person shared evenly among Priya" in plan.summary
    assert (await who.lead_now())[1:] == (priya, True)
    plan, _ = await act("campaign_person_result", contact_id=str(who.id), result="no_answer")
    assert plan.proposed == "No answer" and "your team's call: No answer" in await read(
        group="undecided"
    )
    _plan, done = await act("campaign_people_again", group="interested", aim="Offer one slot")
    assert done.audit_summary == {"people": 1, "left_out": 0}
    await act("campaign_person_move", contact_id=str(call_one.id), to="not_interested")
    assert await call_one.where() == ("not_interested", False)


async def test_every_count_of_the_interested_is_the_list_of_them() -> None:
    """The tab, the tile, the list, its file and its stages all hold whom the campaign's calls left
    interested, and not somebody whose record was marked so before their last answer."""
    made = await _sorted()
    keen = await made.person("interested", name="Lakshmi")
    goal = await made.person("interested", name="Ramesh")
    earlier = await made.person("undecided", name="Sunitha")
    for who, stage in ((goal, "hot"), (earlier, "interested"), (keen, "interested")):
        await made.run("UPDATE leads SET status = :s WHERE id = :i", s=stage, i=who.lead)
    body = {"campaign_id": str(made.campaign), "leads_only": True}
    slug = (await made.run("SELECT slug FROM organizations")).scalar_one()
    async with _client() as http:
        results = (
            await http.get(f"/v1/campaigns/{made.campaign}/results", headers=made.headers)
        ).json()
        listed = (await http.post("/v1/leads/search", headers=made.headers, json=body)).json()
        confirm = {"X-Org-Slug": slug, "X-Confirm-Action": f"export_leads:{slug}"}
        file = await http.post(
            "/v1/leads/export.csv", headers={**made.headers, **confirm}, json=body
        )
        account = await http.post(
            "/v1/leads/search", headers=made.headers, json={"leads_only": True}
        )
    assert results["interested_leads"] == listed["total"] == 2
    assert (await made.seen()).groups["interested"].count == 2
    assert (results["hot_leads"], results["leads"]) == (1, 3)
    assert {lead["id"] for lead in results["recent_leads"]} == {str(keen.lead), str(goal.lead)}
    assert {item["id"] for item in listed["items"]} == {str(keen.lead), str(goal.lead)}
    assert file.status_code == 200, file.text
    assert "Ramesh" in file.text and "Sunitha" not in file.text
    # The account's own list keeps everybody whose record shows interest.
    assert {item["id"] for item in account.json()["items"]} >= {str(earlier.lead)}


async def test_another_tenants_campaign_gives_nobody_as_interested() -> None:
    made, other = await _sorted(), await _sorted()
    await other.person("interested")
    async with tenant_session(made.tenant) as session:
        assert await sorted_people.interested_leads(session, other.campaign) is None
    async with _client() as http:
        found = await http.post(
            "/v1/leads/search",
            headers=made.headers,
            json={"campaign_id": str(other.campaign), "leads_only": True},
        )
    assert found.status_code == 200 and found.json()["total"] == 0
