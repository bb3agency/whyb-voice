"""A campaign's own try comes after what its person asked for and after the quiet time (D-1419),
and somebody waiting for the time they named is not rung sooner for filling a form in again."""

from __future__ import annotations

import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import controls, forms
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.follow_ups import people, plan, service, situations, standing
from apps.api.ingest.service import create_lead_source, ingest_lead, load_config
from apps.workers import campaign_dispatch
from sqlalchemy import text
from tests import people_first_support as s
from tests.campaign_controls_test import Account, _campaign
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _TENANTS,
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
)
from tests.conftest import verify_kyc_and_pledge_for_tests
from tests.follow_ups_leave_alone_test import _message
from tests.follow_ups_runs_test import _start
from tests.follow_ups_support import publish, set_new_lead_call
from tests.lead_dial_routes_test import _dialable_tenant

pytestmark = [pytest.mark.rls]

FIRST, SECOND, THIRD, FOURTH = (f"+91987650000{n}" for n in range(4))


@pytest.fixture(autouse=True)
def _by_day(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    s.by_day(monkeypatch)
    yield


class World:
    def __init__(self, account: Account) -> None:
        self.account, self.tenant, self.agent = account, account.tenant_id, account.agent_id

    async def run(self, sql: str, **params: Any) -> Any:
        async with tenant_session(self.tenant) as session:
            return await session.execute(text(sql), params)

    async def one(self, sql: str, **params: Any) -> Any:
        return (await self.run(sql, **params)).first()

    async def campaign(self, people: int = 2) -> UUID:
        """One that is running and does not skip people called lately, which is a longer wait."""
        campaign_id = await _campaign(self.account, contacts=people, status="running")
        await self.run("UPDATE campaigns SET skip_recent_days = NULL WHERE id = :c", c=campaign_id)
        return campaign_id

    async def tick(self, campaign_id: UUID, slots: int = 3) -> dict[str, int]:
        return await campaign_dispatch._dispatch_for_campaign(
            self.tenant, campaign_id, slots, {"max_attempts": 3}
        )

    async def rung(self) -> list[str]:
        rows = await self.run("SELECT to_e164 FROM calls WHERE status = 'queued' ORDER BY to_e164")
        return [str(one) for one in rows.scalars()]

    async def on_it(self, campaign_id: UUID, number: str) -> Any:
        return await self.one(
            "SELECT * FROM campaign_contacts WHERE campaign_id = :c AND phone_e164 = :p",
            c=campaign_id,
            p=number,
        )

    async def status(self, campaign_id: UUID) -> str:
        return str((await self.one("SELECT status FROM campaigns WHERE id = :c", c=campaign_id))[0])

    async def talked(self, number: str, **more: Any) -> tuple[UUID, UUID]:
        lead = await self.one("SELECT id FROM leads WHERE phone_e164 = :p", p=number)
        lead_id = lead[0] if lead else (await s.person(self.tenant, self.agent, number=number))[0]
        return lead_id, await s.talk(self.tenant, self.agent, lead_id, number, **more)

    async def asks(self, number: str, at: datetime, **more: Any) -> UUID:
        """They talk with the business, and ask to be called at `at`."""
        lead_id, call_id = await self.talked(number, **more)
        return await s.asks_for(self.tenant, self.agent, lead_id, number, call_id, at)

    async def form(self, campaign: UUID | None = None) -> UUID:
        async with tenant_session(self.tenant) as session:
            source, _ = await create_lead_source(
                session,
                tenant_id=self.tenant,
                source="website_form",
                mapping={"phone": "mobile", "name": "full"},
                supplied_secret=None,
                name="Visits",
                entry_kind="signed" if campaign is None else "address",
            )
            if campaign is not None:
                await forms.link(session, source_id=source, campaign_id=campaign)
        return source

    async def fills(self, source: UUID, number: str) -> dict[str, Any]:
        async with tenant_session(self.tenant) as session:
            config = await load_config(session, source)
            assert config is not None
            return await ingest_lead(
                session,
                config=config,
                payload={"mobile": number, "full": "Ravi"},
                received_at=time.time(),
            )


@pytest.fixture
async def world() -> World:
    tenant_id, agent_id, _slug, _headers = await _dialable_tenant()
    await verify_kyc_and_pledge_for_tests(tenant_id)
    _TENANTS.append(tenant_id)
    return World(Account(tenant_id, agent_id, ""))


def _in(**span: float) -> datetime:
    return datetime.now(UTC) + timedelta(**span)


def _near(at: datetime, expected: datetime) -> bool:
    return abs(at - expected) < timedelta(seconds=40)


# --- a campaign's try -----------------------------------------------------------------------


async def test_a_second_campaign_leaves_somebody_the_first_just_reached(world: World) -> None:
    """FAILS IF: two campaigns ring one person in a row, the one that waits spends a try or looks
    finished, or those behind them wait too."""
    first, second = await world.campaign(1), await world.campaign(2)
    assert (await world.tick(first))["dialled"] == 1
    async with tenant_session(world.tenant) as session:
        await session.execute(
            text("UPDATE calls SET status = 'completed', ended_at = now(), duration_s = 60")
        )
        await session.execute(
            text("UPDATE campaign_contacts SET status = 'connected' WHERE campaign_id = :c"),
            {"c": first},
        )
    ticked = await world.tick(second)
    assert (ticked["dialled"], ticked["passed_over"]) == (1, 1) and "shut_out" not in ticked
    assert await world.rung() == [SECOND]
    held = await world.on_it(second, FIRST)
    assert (held.status, held.attempts, held.last_attempt_at, held.last_call_id) == (
        "pending",
        0,
        None,
        None,
    )
    assert held.waiting_rule == "quiet_time" and "a short while ago" in held.waiting_reason
    assert _near(held.next_attempt_at, _in(hours=get_settings().follow_up_quiet_hours))

    # Everybody else is done with: it goes on waiting for the one, and its first round is not over.
    await world.run("UPDATE calls SET status = 'completed', ended_at = now()")
    await world.run(
        "UPDATE campaign_contacts SET status = 'connected' WHERE campaign_id = :c "
        "AND phone_e164 = :p",
        c=second,
        p=SECOND,
    )
    assert (await world.tick(second))["dialled"] == 0
    assert await world.status(second) == "running"
    assert (await world.one("SELECT first_round_at FROM campaigns WHERE id = :c", c=second))[
        0
    ] is None
    await s.passes(world.tenant, hours=4)
    await world.run("UPDATE campaign_contacts SET next_attempt_at = now() WHERE status = 'pending'")
    assert (await world.tick(second))["dialled"] == 1
    assert await world.rung() == [FIRST]


async def test_the_time_they_named_comes_before_a_campaigns_try(world: World) -> None:
    """FAILS IF: somebody who said "tomorrow at five" is rung by a campaign today; or the hold
    outlives the call it waits for."""
    campaign_id = await world.campaign(4)
    at = _in(hours=26)
    booked = await world.asks(FIRST, at, direction="inbound")
    # The one held stands first in line, and takes nobody's place on the next pass.
    assert (await world.tick(campaign_id, slots=2))["dialled"] == 1
    assert (await world.tick(campaign_id, slots=2))["dialled"] == 2
    assert await world.rung() == [SECOND, THIRD, FOURTH]
    held = await world.on_it(campaign_id, FIRST)
    assert (held.waiting_rule, held.attempts) == ("their_time_first", 0)
    assert _near(held.next_attempt_at, at + standing.AFTER_THEIR_TIME)
    await world.run(
        "UPDATE scheduled_callbacks SET status = 'completed', settled_at = now() WHERE id = :i",
        i=booked,
    )
    await world.run("UPDATE calls SET status = 'completed', ended_at = now()")
    await world.run(
        "UPDATE campaign_contacts SET next_attempt_at = now() WHERE phone_e164 = :p", p=FIRST
    )
    assert (await world.tick(campaign_id))["dialled"] == 1


async def test_a_promise_nobody_will_keep_holds_nobody(world: World) -> None:
    """FAILS IF: a campaign waits for as long as another one stays paused, or for a call back of a
    campaign that was stopped."""
    made_by, campaign_id = await world.campaign(1), await world.campaign(1)
    booked = await world.asks(FIRST, _in(hours=5), direction="inbound")
    await world.run(
        "UPDATE calls SET campaign_id = :c WHERE id = (SELECT source_call_id FROM "
        "scheduled_callbacks WHERE id = :i)",
        c=made_by,
        i=booked,
    )

    async def held() -> bool:
        async with tenant_session(world.tenant) as session:
            found = await standing.campaign_holds(
                session,
                campaign_id=campaign_id,
                phones=[FIRST],
                came=[FIRST],
                now=datetime.now(UTC),
            )
        return FIRST in found

    await world.run("UPDATE campaigns SET status = 'paused' WHERE id = :c", c=made_by)
    assert await held(), "their time is still to come"
    await world.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 hour'")
    assert not await held()
    await world.run("UPDATE campaigns SET status = 'running' WHERE id = :c", c=made_by)
    assert await held()
    await world.run("UPDATE campaigns SET status = 'cancelled' WHERE id = :c", c=made_by)
    assert not await held()


async def test_a_batch_is_asked_about_in_one_read(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[int] = []
    real = campaign_dispatch.campaign_holds

    async def counted(*args: Any, **named: Any) -> Any:
        asked.append(len(named["phones"]))
        return await real(*args, **named)

    monkeypatch.setattr(campaign_dispatch, "campaign_holds", counted)
    assert (await world.tick(await world.campaign(3)))["dialled"] == 3
    assert asked == [3]


async def test_its_own_retries_are_its_own_to_space(world: World) -> None:
    """FAILS IF: a call of this campaign that broke off holds its next try for the quiet time."""
    campaign_id = await world.campaign(1)
    await world.tick(campaign_id)
    await world.run("UPDATE calls SET status = 'completed', ended_at = now(), duration_s = 5")
    async with tenant_session(world.tenant) as session:
        found = await standing.campaign_holds(
            session, campaign_id=campaign_id, phones=[FIRST], came=(), now=datetime.now(UTC)
        )
        other = await standing.campaign_holds(
            session, campaign_id=uuid7(), phones=[FIRST], came=(), now=datetime.now(UTC)
        )
    assert found == {} and other[FIRST].why == "quiet"


async def test_a_call_a_person_arranged_does_not_wait_for_the_quiet_time(world: World) -> None:
    """FAILS IF: the owner presses for a call and is made to wait behind our own rule."""
    from apps.api.callbacks import service as callbacks

    lead_id, _call = await world.talked(FIRST)
    async with tenant_session(world.tenant) as session:
        await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=world.tenant,
            agent_id=world.agent,
            source_call_id=None,
            source_execution_id=f"{callbacks.CLIENT_SCHEDULE_PREFIX}{uuid7()}",
            lead_id=lead_id,
            phone_e164=FIRST,
            requested_at=datetime.now(UTC),
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    await world.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
    assert (await s.dial_due(world.tenant))["dialled"] == 1


# --- people of a linked form ------------------------------------------------------------------


async def test_somebody_who_just_asked_on_its_form_waits_only_for_their_own_time(
    world: World,
) -> None:
    """FAILS IF: an entry on the campaign's form waits for the quiet time, or is rung before the
    time they named."""
    campaign_id = await world.campaign(0)
    source = await world.form(campaign_id)
    await world.talked(FIRST)
    await world.fills(source, FIRST)
    await world.asks(SECOND, _in(hours=20), direction="inbound")
    await world.fills(source, SECOND)
    assert (await world.tick(campaign_id))["dialled"] == 1
    assert await world.rung() == [FIRST]
    assert (await world.on_it(campaign_id, SECOND)).waiting_rule == "their_time_first"


async def test_a_day_a_form_is_full_for_is_never_brought_forward(world: World) -> None:
    """FAILS IF: the hold writes over a later day somebody was given."""
    campaign_id = await world.campaign(0)
    source = await world.form(campaign_id)
    await world.fills(source, FIRST)
    day = _in(days=2)
    await world.run(
        "UPDATE campaign_contacts SET next_attempt_at = :d, waiting_rule = 'form_day_full'", d=day
    )
    await world.asks(FIRST, _in(hours=1), direction="inbound")
    await world.tick(campaign_id)
    kept = await world.on_it(campaign_id, FIRST)
    assert (kept.next_attempt_at, kept.waiting_rule) == (day, "form_day_full")


@pytest.mark.parametrize("tried", [0, 1])
@pytest.mark.parametrize("talks", [True, False])
async def test_their_call_back_is_left_to_ring_them_past_the_days_of_an_entry(
    world: World, tried: int, talks: bool
) -> None:
    """FAILS IF: somebody whose named time is past those days is called too late, or out of tries,
    while that call is still to come; or the owner is told they were missed when they talked."""
    campaign_id = await world.campaign(0)
    await world.fills(await world.form(campaign_id), FIRST)
    booked = await world.asks(FIRST, _in(hours=3), direction="inbound", status="no_answer")
    await world.run(
        "UPDATE campaign_contacts SET attempts = :n, form_asked_at = now() - interval '7 days', "
        "call_before = now() - interval '1 minute'",
        n=tried,
    )
    await world.tick(campaign_id)
    waits = await world.on_it(campaign_id, FIRST)
    assert (waits.status, waits.included, waits.left_out) == ("pending", True, None)
    assert await world.status(campaign_id) == "running" and await world.rung() == []

    if talks:
        await world.talked(FIRST)
    await world.run(
        "UPDATE scheduled_callbacks SET status = 'completed', settled_at = now() WHERE id = :i",
        i=booked,
    )
    await world.tick(campaign_id)
    over = await world.on_it(campaign_id, FIRST)
    assert over.status == "failed" if tried else over.left_out == "late"
    told = await world.one(
        "SELECT count(*) FROM lead_events WHERE payload ->> 'rule' = :r", r=forms.TOO_LATE_RULE
    )
    assert told[0] == (0 if tried or talks else 1)


# --- a new enquiry while they wait for their time ----------------------------------------------


async def _enquired_and_asked(world: World, at: datetime) -> UUID:
    """They fill a form in, are rung, and ask to be called at `at`."""
    await set_new_lead_call(world.tenant, agent_id=world.agent)
    source = await world.form()
    assert (await world.fills(source, FIRST))["dispatched"]
    call_id = await s.ended(
        world.tenant, FIRST, status="completed", outcome_tag="call_back_booked", duration_s=50
    )
    lead_id = (await world.one("SELECT id FROM leads"))[0]
    await s.asks_for(world.tenant, world.agent, lead_id, FIRST, call_id, at)
    await s.drive_all(world.tenant)
    return source


async def test_the_same_form_again_does_not_ring_them_before_their_time(world: World) -> None:
    """FAILS IF: "call me tomorrow at five" is broken because they filled the form in again."""
    at = _in(hours=20)
    source = await _enquired_and_asked(world, at)
    await s.passes(world.tenant, hours=1)
    at -= timedelta(hours=1)
    answer = await world.fills(source, FIRST)
    assert (answer["dispatched"], answer["blocked"]) == (False, standing.HELD_RULE)
    assert _near(answer["callback_at"], at + standing.AFTER_THEIR_TIME)
    assert (await s.dial_due(world.tenant))["dialled"] == 0
    row = await s.seen(world.tenant, FIRST)
    assert row is not None and row.next is not None
    assert (row.next.purpose, row.next.at) == ("asked", at)

    # Their call answers the entry too: nobody rings them a second time.
    await s.passes(world.tenant, hours=19, minutes=1)
    assert (await s.dial_due(world.tenant))["dialled"] == 1
    await s.ended(world.tenant, FIRST, status="completed", outcome_tag="answered", duration_s=50)
    await s.passes(world.tenant, hours=1)
    assert (await s.dial_due(world.tenant))["dialled"] == 0


async def test_another_form_is_another_request_and_is_answered_at_once(world: World) -> None:
    """FAILS IF: what they ask for elsewhere waits a day behind the call about the first thing, or
    the page says it does."""
    await _enquired_and_asked(world, _in(hours=20))
    other = await world.form()
    answer = await world.fills(other, FIRST)
    assert answer["dispatched"], answer
    # Nobody picks up: its next try does not wait for the other call either, and the page says so.
    await s.ended(world.tenant, FIRST, status="no_answer")
    await s.drive_all(world.tenant)
    row = await s.seen(world.tenant, FIRST)
    assert row is not None and row.next is not None
    assert row.next.source == "follow_up" and row.next.moved != "their_time"


async def test_an_entry_after_a_call_of_their_own_waits_for_their_time(world: World) -> None:
    await set_new_lead_call(world.tenant, agent_id=world.agent)
    await world.asks(FIRST, _in(hours=20), direction="inbound")
    answer = await world.fills(await world.form(), FIRST)
    assert answer["blocked"] == standing.HELD_RULE and await world.rung() == []


async def test_people_a_stopped_campaign_gives_back_are_rung_all_the_same(world: World) -> None:
    """FAILS IF: a promise that went with the campaign keeps the account from calling them."""
    await set_new_lead_call(world.tenant, agent_id=world.agent)
    ended = await world.campaign(0)
    booked = await world.asks(FIRST, _in(hours=20), direction="inbound")
    await world.run(
        "UPDATE calls SET campaign_id = :c WHERE id = (SELECT source_call_id FROM "
        "scheduled_callbacks WHERE id = :i)",
        c=ended,
        i=booked,
    )
    await world.run("UPDATE campaigns SET status = 'cancelled' WHERE id = :c", c=ended)
    assert (await world.fills(await world.form(), FIRST))["dispatched"]


# --- what the page says --------------------------------------------------------------------------


async def test_a_campaign_is_part_of_what_is_next_for_somebody_on_the_page(world: World) -> None:
    """FAILS IF: a campaign's people fill the page; or somebody here is rung first by a campaign
    nothing on the page spoke of."""
    campaign_id = await world.campaign(3)
    assert await s.seen(world.tenant, FIRST) is None, "a campaign's list is its own page's"
    async with tenant_session(world.tenant) as session:
        found = await people.read(session, tenant_id=world.tenant)
    assert found.rows == []

    # On the page for a Follow-up: its message in two days is next, and the campaign may be before.
    held = await s.whatsapp(world.tenant, "offer")
    made = await publish(
        world.tenant,
        steps=[
            {"id": "s1", "kind": "wait", "days": 2, "next": "s2"},
            _message(held["offer"], "s2"),
        ],
    )
    lead_id, _ = await s.person(world.tenant, world.agent, number=FIRST)
    await _start(world.tenant, made, lead_id)
    await s.drive_all(world.tenant)
    async with tenant_session(world.tenant) as session:
        found = await people.read(session, tenant_id=world.tenant)
    [row] = found.rows
    assert row.next is not None and row.next.by == "whatsapp"
    assert row.first_call_from is not None and row.first_call_from.id == campaign_id

    # Held for the time they named, the campaign's call has a time: after theirs.
    at = _in(hours=6)
    await world.asks(FIRST, at, direction="inbound")
    await world.run("UPDATE campaign_contacts SET included = false WHERE phone_e164 <> :p", p=FIRST)
    before = await s.seen(world.tenant, FIRST)
    await world.tick(campaign_id)
    after = await s.seen(world.tenant, FIRST)
    for seen in (before, after):
        assert seen is not None and seen.first_call_from is None
        assert [thing.purpose for thing in seen.things][:2] == ["asked", "campaign"]
        assert seen.things[1].at >= at + standing.AFTER_THEIR_TIME
        assert seen.things[1].moved in ("their_time", "hours")
    async with tenant_session(world.tenant) as session:
        await controls.leave_out(
            session, tenant_id=world.tenant, campaign_id=campaign_id, phones=[FIRST]
        )
    gone = await s.seen(world.tenant, FIRST)
    assert gone is not None and all(one.source != "campaign" for one in gone.things)


async def test_one_persons_plan_names_the_campaign_that_has_still_to_call_them(
    world: World,
) -> None:
    campaign_id = await world.campaign(1)
    lead_id, _ = await s.person(world.tenant, world.agent, number=FIRST)
    async with tenant_session(world.tenant) as session:
        found = await plan.read(session, tenant_id=world.tenant, lead_id=lead_id)
    assert found.row.next is None and found.row.first_call_from is not None
    assert found.row.first_call_from.id == campaign_id


async def test_try_it_and_the_card_leave_a_linked_forms_people_to_the_campaign(
    world: World,
) -> None:
    """FAILS IF: "Somebody new" counts people a campaign calls, or Try it says the Follow-up would
    start for them."""
    follow_up_id = await set_new_lead_call(world.tenant, agent_id=world.agent)
    campaign_id = await world.campaign(0)
    linked, own = await world.form(campaign_id), await world.form()
    lead_id = (await world.fills(linked, FIRST))["lead_id"]

    async def starts_not() -> str | None:
        async with tenant_session(world.tenant) as session:
            tried = await plan.try_it(
                session, tenant_id=world.tenant, follow_up_id=follow_up_id, lead_id=lead_id
            )
        return tried.starts_not

    assert await starts_not() == "a_campaigns"
    async with tenant_session(world.tenant) as session:
        who = await people.read(session, tenant_id=world.tenant)
        board = await situations.board(session, tenant_id=world.tenant, who=who)
    assert next(card.people for card in board.cards if card.key == "new") == 0
    # Another form, of the account's own, does start it.
    await world.fills(own, FIRST)
    assert await starts_not() != "a_campaigns"


# --- one goal -------------------------------------------------------------------------------------


async def test_the_goal_is_one_number_wherever_it_is_said(world: World) -> None:
    """FAILS IF: a Follow-up's page, its results and the list count different people as having
    reached the goal, or a call that reached it by the rule of calls is not among them."""
    made = await publish(
        world.tenant, steps=[{"id": "s1", "kind": "call", "agent_id": str(world.agent)}]
    )
    for number, judged in ((FIRST, "yes"), (SECOND, "no"), (THIRD, None)):
        lead_id, call_id = await world.talked(number)
        run_id = await _start(world.tenant, made, lead_id)
        await world.run("UPDATE calls SET goal_reached = :g WHERE id = :c", g=judged, c=call_id)
        await world.run(
            "UPDATE follow_up_runs SET status = 'done', ended_at = now(), last_call_id = :c, "
            "end_reason = :r WHERE id = :i",
            c=call_id,
            r="booked" if number == THIRD else "finished",
            i=run_id,
        )
    async with tenant_session(world.tenant) as session:
        counts = (await service.counts(session, [made]))[made]
        now = await service.standing_now(session, made)
        runs, _ = await service.list_runs(session, made, status=None, cursor=None, limit=50)
    assert (now.ended.get("goal"), now.ended.get("booked")) == (1, 1)
    assert counts.goal_30d == 2 == sum(run.goal_reached for run in runs)
