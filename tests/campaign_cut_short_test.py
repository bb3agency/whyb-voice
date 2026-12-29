"""A campaign call a fault of ours cut short is the owner's to place again (D-1149).

Its person is not counted as reached, nothing rings them by itself, and the owner sees them with
Call again and "No need". Call again is the call-back door every call has, so the gate, the one
ring per call and the audit row are `lead_dial_routes_test`'s; here is what is added: the person
moves to the new call, and every way the new call can go files them rightly.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.campaigns import controls, cut_short, diagnose, results, weekly_summary
from apps.api.compliance import pacing
from apps.api.compliance.optout import DETECTED_BY_ENGINE, detect_opt_out, record_call_optout
from apps.api.compliance.service import add_to_dnc
from apps.api.crm import service as crm
from apps.api.crm.attention import attention_queue
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.api.engine.vendor_http import EngineRejectedError
from apps.api.notifications import campaign_finished
from apps.api.tenancy.caller_words import CallerWords
from apps.workers import campaign_dispatch
from apps.workers.campaign_dispatch import resolve_campaign_contact, settle_recalled_contact
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.campaign_engine_agents_test import _campaign
from tests.lead_dial_routes_test import _client, _dialable_tenant, _finished_call, _lead
from whyb_shared.calling_window import IST
from whyb_shared.events import TranscriptTurn

CUT = '{"how": "provider_failed", "cut_short": true}'


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    fixed = datetime(2026, 8, 11, 11, 0, tzinfo=IST)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)
    yield


class Cut:
    """One person whose campaign call we broke, filed as the pipeline files them."""

    tenant: UUID
    agent: UUID
    campaign: UUID
    contact: UUID
    call: UUID
    phone: str
    headers: dict[str, str]

    async def run(self, sql: str, **params: Any) -> Any:
        async with tenant_session(self.tenant) as session:
            return await session.execute(text(sql), params)

    async def person(self) -> tuple[str, int, UUID]:
        row = (
            await self.run(
                "SELECT status, attempts, last_call_id FROM campaign_contacts WHERE id = :c",
                c=self.contact,
            )
        ).one()
        return str(row[0]), int(row[1]), UUID(str(row[2]))

    async def waiting(self) -> list[cut_short.CutShortPerson]:
        async with tenant_session(self.tenant) as session:
            total, people = await cut_short.people(session, campaign_id=self.campaign)
        assert total == len(people)
        return people

    async def ended(self, call: UUID, status: str = "completed", **more: Any) -> str | None:
        """The pipeline's last word on a call."""
        sets = "".join(f", {name} = :{name}" for name in more)
        await self.run(
            f"UPDATE calls SET status = :st{sets} WHERE id = :c", st=status, c=call, **more
        )
        async with tenant_session(self.tenant) as session:
            return await resolve_campaign_contact(
                session, tenant_id=self.tenant, call_id=call, call_status=status
            )

    async def press_raw(self) -> httpx.Response:
        async with _client() as http:
            return await http.post(f"/v1/calls/{self.call}/callback", headers=self.headers)

    async def press(self) -> dict[str, Any]:
        answer = await self.press_raw()
        assert answer.status_code == 200, answer.text
        return dict(answer.json())


async def _cut(*, status: str = "completed", attempts: int = 1, outcome: str = "needs_you") -> Cut:
    made = Cut()
    made.tenant, made.agent, _slug, made.headers = await _dialable_tenant()
    made.campaign = await _campaign(made.tenant, made.agent, status=status)
    lead, made.phone = await _lead(made.tenant, made.agent)
    made.call = await _finished_call(made.tenant, made.agent, lead, made.phone, outcome=outcome)
    made.contact = uuid7()
    await made.run(
        "UPDATE calls SET campaign_id = :cid, ending = CAST(:e AS jsonb) WHERE id = :c",
        cid=made.campaign,
        c=made.call,
        e=CUT,
    )
    await made.run(
        "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, name, status, "
        "attempts, last_call_id, last_attempt_at) VALUES (:i, :t, :cid, :p, 'Priya', 'dialing', "
        ":n, :c, now())",
        i=made.contact,
        t=made.tenant,
        cid=made.campaign,
        p=made.phone,
        n=attempts,
        c=made.call,
    )
    return made


async def _waiting(**more: Any) -> Cut:
    made = await _cut(**more)
    assert await made.ended(made.call) == "cut_short"
    return made


async def _another_call(made: Cut, *, direction: str = "outbound", **more: Any) -> UUID:
    """A later call with the same person, outside the campaign."""
    call = uuid7()
    theirs = "from_e164" if direction == "inbound" else "to_e164"
    values = {"status": "completed", "outcome_tag": "needs_you", theirs: made.phone, **more}
    await made.run(
        f"INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
        f"{', '.join(values)}, created_at, updated_at) VALUES (:id, :t, :a, :e, :d, "
        f"{', '.join(f':{n}' for n in values)}, now() + interval '1 minute', now())",
        id=call,
        t=made.tenant,
        a=made.agent,
        e=f"exec_{uuid.uuid4().hex[:12]}",
        d=direction,
        **values,
    )
    return call


# --- who it is, and who it is not -----------------------------------------------------------------


async def test_a_call_we_broke_leaves_its_person_waiting_with_the_try_handed_back() -> None:
    made = await _waiting(attempts=2)
    assert await made.person() == ("cut_short", 1, made.call)
    # Filed again, as a late recording or a second report has it: nothing is taken twice.
    assert await made.ended(made.call) is None
    assert await made.person() == ("cut_short", 1, made.call)


@pytest.mark.parametrize(
    "known",
    [
        "outcome_tag = 'answered'",
        "outcome_tag = 'transferred'",
        "outcome_tag = 'call_back_booked'",
        "goal_reached = 'yes'",
        "ending = jsonb_build_object('how', 'caller_hung_up')",
        "ending = NULL",
    ],
)
async def test_a_conversation_that_got_where_it_was_going_was_not_cut_short(known: str) -> None:
    made = await _cut()
    await made.run(f"UPDATE calls SET {known} WHERE id = :c", c=made.call)
    assert await made.ended(made.call) == "connected"
    assert (await made.person())[0] == "connected" and await made.waiting() == []


async def test_a_person_who_asked_to_be_left_alone_on_it_is_not_offered() -> None:
    made = await _cut()
    said = detect_opt_out(
        [TranscriptTurn(call_id="c", idx=0, speaker="caller", text="Do not call me again.")]
    )
    assert said is not None
    async with tenant_session(made.tenant) as session:
        await record_call_optout(
            session,
            tenant_id=made.tenant,
            raw_phone=made.phone,
            call_id=made.call,
            detected_by=DETECTED_BY_ENGINE,
            signal=said,
        )
    assert await made.ended(made.call) == "connected"


async def test_what_is_learned_later_of_a_call_moves_its_person_both_ways() -> None:
    """The word that the line broke can come after the call was filed, and a reading done again can
    find that the call had come to its outcome."""
    made = await _cut(attempts=1)
    await made.run("UPDATE calls SET ending = NULL WHERE id = :c", c=made.call)
    assert await made.ended(made.call) == "connected"
    await made.run("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :c", e=CUT, c=made.call)
    await made.ended(made.call)
    assert await made.person() == ("cut_short", 0, made.call)
    await made.ended(made.call, outcome_tag="answered")
    assert await made.person() == ("connected", 1, made.call)


# --- what the owner sees --------------------------------------------------------------------------


async def test_the_owner_sees_who_where_they_work_with_what_was_said_last() -> None:
    made = await _waiting()
    said = (
        "I wanted to ask about the two bedroom flat on the second floor and whether the price "
        "we spoke of still holds"
    )
    for idx, (speaker, words) in enumerate([("agent", "Hello."), ("caller", said), ("agent", "")]):
        await made.run(
            "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
            "text_redacted) VALUES (:i, :t, :c, :n, :s, :w, :w)",
            i=uuid7(),
            t=made.tenant,
            c=made.call,
            n=idx,
            s=speaker,
            w=words,
        )
    async with _client() as http:
        path = f"/v1/campaigns/{made.campaign}/cut-short"
        page = (await http.get(path, headers=made.headers)).json()
        detail = (await http.get(f"/v1/calls/{made.call}", headers=made.headers)).json()
        missing = await http.get(f"/v1/campaigns/{uuid7()}/cut-short", headers=made.headers)
    assert missing.status_code == 404
    assert page["total"] == 1
    [person] = page["people"]
    assert (person["call_id"], person["name"]) == (str(made.call), "Priya")
    assert (person["phone_e164"], person["last_said_by"]) == (made.phone, "caller")
    assert person["last_words"].endswith("…")
    assert said.startswith(person["last_words"].removesuffix("…"))
    assert len(person["last_words"]) <= cut_short.LAST_WORDS_MAX + 1
    assert person["call_back_at"] is None and detail["cut_short"] is True

    async with tenant_session(made.tenant) as session:
        queue = await attention_queue(session)
    assert queue["counts"]["call_cut_short"] == 1
    assert "call_needs_you" not in queue["counts"], "the same person was named twice"
    [item] = [i for i in queue["items"] if i["kind"] == "call_cut_short"]
    assert item["title"] == "Call Priya again"
    assert (item["id"], item["href"]) == (str(made.call), f"/campaigns/{made.campaign}")

    await made.run("UPDATE campaign_contacts SET name = NULL WHERE id = :c", c=made.contact)
    async with tenant_session(made.tenant) as session:
        queue = await attention_queue(session)
    [item] = [i for i in queue["items"] if i["kind"] == "call_cut_short"]
    assert item["title"].startswith("Call a ") and item["title"].endswith(" again")


async def test_another_client_sees_none_of_it_and_cannot_press_it() -> None:
    made, other = await _waiting(), await _waiting()
    async with _client() as http:
        read = await http.get(f"/v1/campaigns/{made.campaign}/cut-short", headers=other.headers)
        pressed = await http.post(f"/v1/calls/{made.call}/callback", headers=other.headers)
        own = (
            await http.get(f"/v1/campaigns/{other.campaign}/cut-short", headers=other.headers)
        ).json()
    assert (read.status_code, pressed.status_code) == (404, 404)
    assert [p["call_id"] for p in own["people"]] == [str(other.call)]
    async with tenant_session(other.tenant) as session:
        _, theirs = await cut_short.people(session)
        assert [p.call_id for p in theirs] == [other.call]
        # Not even by id, from a job acting for the wrong client.
        assert await cut_short.settle_answered(session, made.call) is None
        assert await cut_short.put_back(session, made.call) is False
    assert (await made.person())[0] == "cut_short"


async def _no_need(made: Cut) -> None:
    async with _client() as http:
        marked = await http.put(
            f"/v1/calls/{made.call}/follow-up", headers=made.headers, json={"state": "resolved"}
        )
    assert marked.status_code == 200, marked.text


async def _do_not_call(made: Cut) -> None:
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=made.phone, source="manual")


async def _stopped(made: Cut) -> None:
    await made.run("UPDATE campaigns SET status = 'cancelled' WHERE id = :c", c=made.campaign)


async def _archived(made: Cut) -> None:
    await made.run("UPDATE campaigns SET archived_at = now() WHERE id = :c", c=made.campaign)


async def _too_old(made: Cut) -> None:
    days = cut_short.listed_days()
    await made.run(
        f"UPDATE calls SET created_at = now() - interval '{days} days' WHERE id = :c", c=made.call
    )


async def test_calling_everybody_not_reached_again_rings_them_now() -> None:
    made = await _waiting(status="completed")
    async with tenant_session(made.tenant) as session:
        again, people = await controls.duplicate_campaign(
            session,
            tenant_id=made.tenant,
            source_id=made.campaign,
            name=None,
            with_unreached=True,
        )
        assert people == 1
        held = await pacing.recently_called_opens_at(
            session, tenant_id=made.tenant, phone_e164=made.phone, campaign_id=again, days=7
        )
        assert held is None, "a call we broke off held them for a week"
        assert await pacing.recently_called_waiting(session, campaign_id=again, days=7) == 0


@pytest.mark.parametrize(
    ("seconds", "played_s", "held"), [(None, None, 0), (0, None, 0), (40, None, 1), (9, 24, 0)]
)
async def test_a_dial_the_network_dropped_holds_nobody_when_they_are_called_again(
    seconds: int | None, played_s: int | None, held: int
) -> None:
    """`failed` is a dial a network dropped, an ending we do not know with somebody on the line,
    and a message that broke off."""
    made = await _cut(attempts=3)
    ended = await made.ended(
        made.call, "failed", outcome_tag=None, ending=None, duration_s=seconds, played_s=played_s
    )
    assert ended == "failed"
    async with tenant_session(made.tenant) as session:
        again, people = await controls.duplicate_campaign(
            session,
            tenant_id=made.tenant,
            source_id=made.campaign,
            name=None,
            with_unreached=True,
        )
        assert people == 1
        assert await pacing.recently_called_waiting(session, campaign_id=again, days=7) == held


@pytest.mark.parametrize("goes", [_no_need, _do_not_call, _stopped, _archived, _too_old])
async def test_a_person_leaves_the_list(goes: Any) -> None:
    made = await _waiting()
    assert len(await made.waiting()) == 1
    await goes(made)
    assert await made.waiting() == []
    assert (await made.person())[0] == "cut_short", "nobody has spoken with them"


@pytest.mark.parametrize("direction", ["inbound", "outbound"])
async def test_a_conversation_either_way_since_reaches_them(direction: str) -> None:
    made = await _waiting()
    hung_up = await _another_call(made, direction=direction, outcome_tag="hung_up_early")
    await made.ended(hung_up)
    assert (await made.person())[0] == "cut_short", "a quick hang-up is no conversation"
    talked = await _another_call(made, direction=direction)
    await made.ended(talked)
    assert (await made.person())[0] == "connected" and await made.waiting() == []
    # The broken call filed once more does not bring them back, and its button says why.
    await made.ended(made.call)
    assert (await made.person())[0] == "connected"
    async with _client() as http:
        asked = await http.get(f"/v1/calls/{made.call}/callback", headers=made.headers)
    assert (asked.json()["eligible"], asked.json()["rule"]) == (False, "callback_already_spoken")


async def test_a_caller_whose_own_number_was_hidden_is_known_by_the_one_they_gave() -> None:
    made = await _waiting()
    lead = (await made.run("SELECT lead_id FROM calls WHERE id = :c", c=made.call)).scalar_one()
    rang = await _another_call(
        made, direction="inbound", caller_id_hidden=True, lead_id=lead, from_e164="+914012345678"
    )
    await made.ended(rang)
    assert (await made.person())[0] == "connected"
    await made.ended(made.call)
    assert (await made.person())[0] == "connected"


async def test_a_call_filed_after_a_later_conversation_is_reached_at_once() -> None:
    made = await _cut()
    await _another_call(made)
    assert await made.ended(made.call) == "connected"
    assert await made.person() == ("connected", 1, made.call)


# --- Call again -----------------------------------------------------------------------------------


async def test_call_again_rings_once_for_the_same_person_and_campaign() -> None:
    made = await _waiting(attempts=1)
    pressed = await asyncio.gather(made.press_raw(), made.press_raw())
    answers = [a.json() for a in pressed if a.status_code == 200]
    assert answers and all(a["status"] == "queued" for a in answers)
    again = await made.press()
    assert again["status"] == "queued" and again["call_id"] == answers[0]["call_id"]
    rows = (
        await made.run(
            "SELECT id, campaign_id, placed_by_person, to_e164 FROM calls "
            "WHERE callback_of_call_id = :c",
            c=made.call,
        )
    ).all()
    assert [(str(r[0]), r[1], r[2], r[3]) for r in rows] == [
        (again["call_id"], made.campaign, True, made.phone)
    ], "one ring however many presses"
    assert await made.person() == ("dialing", 1, UUID(again["call_id"]))
    assert await made.waiting() == []
    async with untenanted_session() as session:
        audited = await session.scalar(
            text(
                "SELECT count(*) FROM audit_log WHERE action = 'call.callback_dispatched' "
                "AND object_id = :c"
            ),
            {"c": str(made.call)},
        )
    assert audited == 1

    assert await made.ended(UUID(again["call_id"])) == "connected"
    assert (await made.person())[:2] == ("connected", 1)


async def test_a_call_again_we_cut_short_too_may_be_pressed_again_however_often() -> None:
    """Follow-ups stop after two. One we broke is not one the person has had."""
    made = await _waiting()
    for _ in range(crm.MAX_CALLBACK_DEPTH + 1):
        async with tenant_session(made.tenant) as session:
            plan = await crm.plan_callback(session, made.call)
        assert plan.depth == 0 and plan.context_note.startswith("Our fault cut")
        # A person is rung at most three times a day, whoever presses; not what is asked here.
        await made.run("UPDATE calls SET created_at = created_at - interval '25 hours'")
        placed = UUID((await made.press())["call_id"])
        await made.run(
            "UPDATE calls SET lead_id = p.lead_id, ending = p.ending, outcome_tag = 'needs_you' "
            "FROM calls p WHERE p.id = :was AND calls.id = :now",
            was=made.call,
            now=placed,
        )
        assert await made.ended(placed) == "cut_short"
        made.call = placed
    assert [p.call_id for p in await made.waiting()] == [made.call]


async def test_outside_calling_hours_it_says_when(monkeypatch: pytest.MonkeyPatch) -> None:
    made = await _waiting()
    late = datetime(2026, 8, 11, 22, 0, tzinfo=IST)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: late)
    answer = await made.press()
    assert (answer["status"], answer["blocked_rule"]) == ("blocked", "calling_hours")
    assert "You can call back from " in answer["blocked_reason"]
    assert (await made.person())[0] == "cut_short" and len(await made.waiting()) == 1


async def _refuses(*_a: Any, **_k: Any) -> str:
    raise EngineRejectedError(status=400)


async def test_a_call_again_refused_before_it_rang_leaves_them_waiting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _waiting()
    with monkeypatch.context() as patch:
        patch.setattr(FakeEngine, "start_outbound_call", _refuses)
        answer = await made.press_raw()
    assert answer.status_code >= 400
    assert await made.person() == ("cut_short", 0, made.call)
    assert (await made.press())["status"] == "queued", "the next press is a new try"


async def test_a_call_again_refused_before_its_row_was_written_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _waiting()
    monkeypatch.setattr("apps.api.agents.service.dispatch_call", _refuses)
    assert (await made.press_raw()).status_code >= 400
    assert await made.person() == ("cut_short", 0, made.call)


@pytest.mark.parametrize("campaign", ["completed", "running", "paused"])
async def test_a_call_again_nobody_answered(campaign: str) -> None:
    """A campaign still under way tries once more as it would anybody; one that has finished will
    never visit them again, so that was the last try."""
    made = await _waiting(status=campaign)
    placed = UUID((await made.press())["call_id"])
    filed = await made.ended(placed, "no_answer", outcome_tag="missed")
    after = "failed" if campaign == "completed" else "pending"
    assert (filed, (await made.person())[0]) == (after, after)
    assert await made.waiting() == []


async def test_a_call_again_that_rang_nobody_comes_back_to_the_owner() -> None:
    made = await _waiting()
    placed = UUID((await made.press())["call_id"])
    async with tenant_session(made.tenant) as session:
        settled = await resolve_campaign_contact(
            session,
            tenant_id=made.tenant,
            call_id=placed,
            call_status="failed",
            not_placed="refused",
        )
    assert settled == "cut_short"
    assert await made.person() == ("cut_short", 0, made.call)


async def test_a_call_again_recalled_for_the_persons_own_word_ends_there() -> None:
    made = await _waiting()
    placed = UUID((await made.press())["call_id"])
    async with tenant_session(made.tenant) as session:
        assert await settle_recalled_contact(session, call_id=placed, rule=None) == "dnc_blocked"


@pytest.mark.parametrize("campaign", ["completed", "scheduled"])
async def test_the_tick_settles_a_call_again_on_a_campaign_not_running(campaign: str) -> None:
    """Nothing else visits one that finished or waits for its next run: one whose pipeline never
    filed the call would read "being called now" for ever."""
    made = await _waiting(status=campaign)
    placed = UUID((await made.press())["call_id"])
    async with untenanted_session() as session:
        flagged = await session.scalar(
            text(
                "SELECT has_stopped_dialing FROM dispatch_scan(ARRAY['queued'], "
                "interval '1 hour') WHERE scanned_tenant_id = :t"
            ),
            {"t": made.tenant},
        )
    assert flagged is True
    [found] = await campaign_dispatch._stopped_campaigns_dialing(made.tenant)
    assert found.campaign_id == made.campaign
    await made.run(
        "UPDATE calls SET status = 'completed', ending = CAST(:e AS jsonb) WHERE id = :c",
        e=CUT,
        c=placed,
    )
    await made.run(
        "UPDATE campaign_contacts SET last_attempt_at = now() - CAST(:ago AS interval) "
        "WHERE id = :c",
        ago=campaign_dispatch.STUCK_DIALING_AFTER + timedelta(minutes=1),
        c=made.contact,
    )
    await campaign_dispatch._settle_out_of_hours(made.tenant, made.campaign, {})
    assert await made.person() == ("cut_short", 0, placed)
    status = await made.run("SELECT status FROM campaigns WHERE id = :c", c=made.campaign)
    assert status.scalar_one() == campaign, "the campaign was reopened"


async def test_a_call_again_whose_dial_was_lost_comes_back_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _waiting()
    placed = UUID((await made.press())["call_id"])
    await made.run(
        "UPDATE calls SET engine_call_id = :e, engine_agent_ref = 'fake:x', status = 'queued', "
        "created_at = now() - interval '1 hour' WHERE id = :c",
        e=campaign_dispatch.unconfirmed_engine_call_id(placed),
        c=placed,
    )

    class Asked:
        name = "fake"

    async def nothing(*_a: Any, **_k: Any) -> None:
        return None

    monkeypatch.setattr(campaign_dispatch, "askable_handles", lambda: ["^fake:"])
    monkeypatch.setattr(campaign_dispatch, "FindsPlacedCalls", Asked)
    monkeypatch.setattr(campaign_dispatch, "engine_for", lambda _ref: Asked())
    monkeypatch.setattr("apps.workers.pipeline._placed_call_handle", nothing)
    assert await campaign_dispatch._resolve_unconfirmed_dials(made.tenant, made.campaign) == 1
    assert await made.person() == ("cut_short", 0, made.call)


# --- the figures ----------------------------------------------------------------------------------


async def test_the_campaigns_figures_count_them_as_cut_short_until_somebody_speaks() -> None:
    made = await _waiting(outcome="hung_up_early")
    async with tenant_session(made.tenant) as session:
        read = await results.summary(session, campaign_id=made.campaign, include_spend=False)
        page = await results.contacts_page(
            session, campaign_id=made.campaign, outcome="cut_short", search=None, limit=5, offset=0
        )
        finished = (
            await session.execute(campaign_dispatch._CAMPAIGN_COMPLETED_SQL, {"cid": made.campaign})
        ).one()
    assert (read["outcomes"]["cut_short"], read["outcomes"]["connected"]) == (1, 0)
    assert (read["tried"], read["pickup_rate"], read["people_answered"]) == (1, 0.0, 0)
    assert read["outcome_tags"] == {}, "a hang-up of ours was put down to them"
    assert [p["outcome"] for p in page.items] == ["cut_short"]
    assert finished.reached == 0

    placed = UUID((await made.press())["call_id"])
    await made.ended(placed, outcome_tag="answered")
    async with tenant_session(made.tenant) as session:
        read = await results.summary(session, campaign_id=made.campaign, include_spend=False)
    assert (read["outcomes"]["cut_short"], read["outcomes"]["connected"]) == (0, 1)
    assert (read["pickup_rate"], read["people_answered"]) == (1.0, 1)


async def test_the_week_and_the_script_are_not_judged_on_them() -> None:
    made = await _waiting(outcome="hung_up_early")
    steps = '{"steps": [{"step": 1, "name": "Ask", "state": "not_reached"}]}'
    await made.run(
        "UPDATE calls SET step_progress = CAST(:s AS jsonb), started_at = now() WHERE id = :c",
        s=steps,
        c=made.call,
    )
    holder = diagnose.Holder(kind="campaign", id=made.campaign)
    next_week = datetime.now(IST) + timedelta(days=7)
    async with tenant_session(made.tenant) as session:
        assert (await diagnose.drop_off(session, holder)).judged_calls == 0
        week = await weekly_summary.week_figures(session, next_week)
    assert (week.calls, week.answered) == (1, 0)
    await made.run("UPDATE calls SET ending = NULL WHERE id = :c", c=made.call)
    async with tenant_session(made.tenant) as session:
        assert (await diagnose.drop_off(session, holder)).judged_calls == 1
        assert (await weekly_summary.week_figures(session, next_week)).answered == 1


@pytest.mark.parametrize("statuses", [controls.UNREACHED_STATUSES, controls.REDO_FROM_PAUSED])
def test_calling_the_unreached_again_takes_them_along(statuses: tuple[str, ...]) -> None:
    assert "cut_short" in statuses


def test_the_finished_notice_says_how_many_we_cut_short() -> None:
    told = campaign_finished.title("Diwali", (4, 1, 0), CallerWords())
    assert "short" not in told
    for count, words in ((1, "We cut 1 call short."), (2, "We cut 2 calls short.")):
        assert campaign_finished.title("Diwali", (4, 1, 0), CallerWords(), cut_short=count) == (
            f"{told} {words}"
        )


async def test_an_unknown_status_is_still_refused() -> None:
    made = await _waiting()
    with pytest.raises(IntegrityError):
        await made.run("UPDATE campaign_contacts SET status = 'cut' WHERE id = :c", c=made.contact)
