"""A clinic's week, followed across the parts: what one of them does, every other one says."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions.execution import CallFacts
from apps.api.actions.schema import CalendarConfig
from apps.api.actions.service import LoadedTool, get_tool
from apps.api.appointments import calendar_sync, from_call, service
from apps.api.compliance import dnc
from apps.api.copilot.appointment_actions import APPOINTMENTS_LIST
from apps.api.copilot.tools import ToolContext
from apps.api.crm import attention
from apps.api.crm.one_call import make_lead
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.workers.appointments import appointment_tick
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_calendar_test import PERSON, _channel, _in_google, _move, _push
from tests.appointments_calls_test import _ends, _ring, _says
from tests.appointments_routes_test import BASE
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    due_now,
    google,
    held,
    soon,
    times,
)
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client
from whyb_shared.engine import CallContext

__all__ = ["_daytime", "google"]

LAKSHMI = "+919876543211"


async def _written_again_and_not_told(
    tenant_id: UUID, google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> service.Row:
    """Deleted in Google, moved here since, and written there again with the answer lost."""
    row, event_id = await _in_google(tenant_id, google)
    google.by_hand(event_id, status="cancelled")
    await _move(tenant_id, row.id, soon(3))
    answer = google._insert

    def lost(sent: dict[str, Any]) -> httpx.Response:
        answer(sent)
        raise httpx.ReadTimeout("no answer")

    with monkeypatch.context() as patch:
        patch.setattr(google, "_insert", lost)
        with pytest.raises(calendar_sync.CalendarUnavailableError):
            await _push(tenant_id, row.id)
    return await held(tenant_id, row.id)


def _standing(google: Calendar) -> list[datetime]:
    return [
        datetime.fromisoformat(event["start"]["dateTime"])
        for event in google.events.values()
        if event["status"] != "cancelled"
    ]


async def test_one_written_again_and_then_changed_stands_once_in_the_calendar(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the calendar keeps the event whose answer was lost beside the later one, and its
    next read books, and rings, the same person twice."""
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _written_again_and_not_told(tenant_id, google, monkeypatch)
    await _move(tenant_id, row.id, soon(4))
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 0
    assert await _push(tenant_id, row.id) == "written"
    assert _standing(google) == [soon(4)]
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 0
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM appointments")) == 1


async def test_one_written_again_and_then_cancelled_leaves_the_calendar(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _written_again_and_not_told(tenant_id, google, monkeypatch)
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
    assert await _push(tenant_id, row.id) == "deleted"
    assert _standing(google) == []
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("cancelled", None)


async def test_one_deleted_there_twice_is_written_a_third_time(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    for day in (3, 4):
        google.by_hand(event_id, status="cancelled")
        await _move(tenant_id, row.id, soon(day))
        assert await _push(tenant_id, row.id) == "written"
        event_id = str((await held(tenant_id, row.id)).event_id)
        assert _standing(google) == [soon(day)]
    assert len(google.events) == 3


async def _books_on_a_call(
    tenant_id: UUID,
    agent_id: UUID,
    account: UUID,
    at: datetime,
    title: str,
    *,
    phone: str = RAVI,
    call_id: UUID | None = None,
) -> service.Row:
    """The agent books in Google and the booking is kept here, as `run_in_call_action` does."""
    tool = LoadedTool(
        id=uuid4(),
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind="calendar",
        provider="google",
        name="book_the_time",
        description="Book the visit.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=account,
        config=CalendarConfig(
            operation="book",
            calendar_id="primary",
            start_param="start",
            summary_param="summary",
            duration_min=30,
        ).model_dump(),
        params=[
            {"name": "start", "source": "ai", "description": "When"},
            {"name": "summary", "source": "ai", "description": "Who and what for"},
        ],
    )
    args = {"start": at.isoformat(), "summary": title}
    call = CallFacts(
        call_ref=f"c-{uuid4()}", caller_e164=phone, direction="inbound", call_id=call_id
    )
    async with tenant_session(tenant_id) as session:
        done = await execution.execute_action(
            session, tool=tool, received=args, source="in_call", audit=False, call=call
        )
        assert done.status == "booked"
        kept = await from_call.keep(session, tool=tool, payload=done.payload, args=args, call=call)
    assert kept is not None
    return await held(tenant_id, kept)


async def _put_right(tenant_id: UUID, row_id: UUID, phone: str) -> None:
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, row_id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets={"phone_e164": phone},
        )


async def test_a_wrong_number_put_right_leaves_nobody_else_as_booked() -> None:
    """FAILS IF: the person whose number was typed by mistake stays at the booked stage, and the
    owner is told to follow them up."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon(), phone=LAKSHMI)
    other = row.lead_id
    await _put_right(tenant_id, row.id, RAVI)
    async with tenant_session(tenant_id) as session:
        stages = dict(
            (await session.execute(text("SELECT phone_e164, status FROM leads"))).tuples().all()
        )
        waiting = await attention.hot_leads(session)
    assert stages == {LAKSHMI: "new", RAVI: "hot"}
    assert waiting.items == []

    # Somebody with a booking of their own keeps the stage it gave them.
    await book(tenant_id, soon(3), phone=LAKSHMI, name="Lakshmi")
    twice = await book(tenant_id, soon(4), phone=LAKSHMI)
    assert twice.lead_id == other
    await _put_right(tenant_id, twice.id, RAVI)
    async with tenant_session(tenant_id) as session:
        stage = await session.scalar(text("SELECT status FROM leads WHERE id = :i"), {"i": other})
    assert stage == "hot"


async def test_nobody_is_said_to_be_called_whose_number_may_not_be() -> None:
    """FAILS IF: somebody who booked and asked never to be called reads "Reminder at 2:30 pm" on
    the page and in Pip's answer, and nobody is rung when that time comes."""
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
    owner, day = await _owner(tenant_id), f"{soon():%Y-%m-%d}"
    async with _client() as http:
        (item,) = (await http.get(BASE, params={"day": day}, headers=owner)).json()["items"]
    assert (item["next_call"], item["no_call_reason"]) == (None, "refused")
    async with tenant_session(tenant_id) as session:
        context = ToolContext(tenant_id=tenant_id, role="client_owner")
        said = await APPOINTMENTS_LIST.run(session, context, {"day": day})
    assert "on the do-not-call list" in said and "call due" not in said


async def test_a_goal_reached_by_somebody_not_to_be_called_does_not_say_to_follow_up(
    google: Calendar,
) -> None:
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    await _books_on_a_call(tenant_id, agent_id, account, soon(), "Ravi, root canal")
    async with tenant_session(tenant_id) as session:
        (item,) = (await attention.hot_leads(session)).items
        assert item.detail == attention.GOAL_REACHED_DETAIL
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
        (item,) = (await attention.hot_leads(session)).items
    assert item.detail == attention.GOAL_REACHED_NEVER_RING_DETAIL


async def _spoken_to(monkeypatch: pytest.MonkeyPatch, tenant_id: UUID, booking: UUID) -> str | None:
    """Whom the reminder of a booking asks for."""
    seen: list[CallContext] = []
    engine = get_engine()
    start = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext) -> str:
        seen.append(ctx)
        return await start(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    assert (await _ring(tenant_id, booking))["dialled"] == 1
    return seen[0].lead_name


async def test_what_a_first_visit_is_for_is_never_kept_as_the_callers_name(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: a new caller books a root canal, and whoever picks up their phone for the
    reminder is asked for "Ravi, root canal"."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    booked = await _books_on_a_call(tenant_id, agent_id, account, soon(), "Ravi, root canal")
    assert booked.name == "Ravi, root canal"
    google.by_hand(
        "typed", summary=f"Lakshmi scan {LAKSHMI}", created="2026-12-01T10:00:00Z", **times(soon(3))
    )
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 1
    async with tenant_session(tenant_id) as session:
        names = (await session.execute(text("SELECT name FROM leads"))).scalars().all()
    assert names == [None, None]
    assert await _spoken_to(monkeypatch, tenant_id, booked.id) is None


async def test_a_mother_who_books_for_two_children_has_a_booking_for_each_by_name(
    google: Calendar,
) -> None:
    """FAILS IF: both read as the mother, or both as the first child, on the page and in the
    calendar, and the desk does not know whom to expect."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    async with tenant_session(tenant_id) as session:
        await make_lead(
            session, tenant_id=tenant_id, phone=RAVI, agent_id=agent_id, name="Sunita Rao"
        )
    for at, title in ((soon(), "Rahul Rao, fever"), (soon(clock="17:30"), "Priya Rao, fever")):
        row = await _books_on_a_call(tenant_id, agent_id, account, at, title)
        assert row.name == title
        await _push(tenant_id, row.id)
    assert {e["summary"] for e in google.events.values()} == {
        "Rahul Rao, fever",
        "Priya Rao, fever",
    }
    own = await _books_on_a_call(tenant_id, agent_id, account, soon(4), "sunita, a check")
    assert own.name == "Sunita Rao", "their own name is the one we hold"


async def test_somebody_who_booked_on_the_call_that_brought_them_came_by_that_call(
    google: Calendar,
) -> None:
    """FAILS IF: every caller who books reads "Added by your team"."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    call_id = uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', "
                "'in_progress', :f, '+918000000001', now(), now())"
            ),
            {"id": call_id, "t": tenant_id, "a": agent_id, "e": f"c-{call_id}", "f": RAVI},
        )
    await _books_on_a_call(tenant_id, agent_id, account, soon(), "Ravi", call_id=call_id)
    await book(tenant_id, soon(3), phone=LAKSHMI)
    async with tenant_session(tenant_id) as session:
        found = await session.execute(text("SELECT phone_e164, source FROM leads"))
    assert dict(found.tuples().all()) == {RAVI: "inbound_call", LAKSHMI: "manual"}


async def _two_at_once(tenant_id: UUID) -> tuple[service.Row, service.Row]:
    """Two children of one family, the second brought to the first one's time by the desk."""
    first = await book(tenant_id, soon(), name="Rahul")
    second = await book(tenant_id, soon(clock="17:30"), name="Priya")
    await _move(tenant_id, second.id, soon())
    return first, await held(tenant_id, second.id)


@pytest.mark.parametrize(
    ("answer", "state"), [("cancel", "cancelled"), ("coming", "coming"), ("new_time", "wants_time")]
)
async def test_a_family_booked_for_one_time_answers_once(answer: str, state: str) -> None:
    """FAILS IF: a mother cancels her two children's visit, hears it is done, and is rung about
    the second child. To cancel or move she says that she means both (D-1370)."""
    tenant_id, agent_id, _ = await clinic()
    first, second = await _two_at_once(tenant_id)
    more: dict[str, Any] = (
        {"day": f"{soon(3):%Y-%m-%d}", "time": "11:00 am"} if answer == "new_time" else {}
    )
    if answer != "coming":
        asked = await _says(tenant_id, agent_id, answer=answer, **more)
        assert asked.status == "which_one"
        more["which"] = "all"
    await _says(tenant_id, agent_id, answer=answer, **more)
    for row in (first, second):
        after = await held(tenant_id, row.id)
        assert (after.state, after.next_call_at) == (state, None)


async def test_a_family_booked_for_one_time_is_moved_together(google: Calendar) -> None:
    tenant_id, agent_id, _ = await clinic(calendar=True)
    first, second = await _two_at_once(tenant_id)
    wants: dict[str, Any] = {
        "day": f"{soon(3):%Y-%m-%d}",
        "time": "11:00 am",
        "confirmed": "yes",
        "which": "both",
    }
    assert (await _says(tenant_id, agent_id, answer="new_time", **wants)).status == "moved"
    for row in (first, second):
        assert (await held(tenant_id, row.id)).starts_at == soon(3, "11:00")


async def test_a_family_booked_for_one_time_is_rung_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, _ = await clinic()
    first, second = await _two_at_once(tenant_id)
    await due_now(tenant_id, first.id)
    assert (await _ring(tenant_id, second.id))["dialled"] == 1
    await _says(tenant_id, agent_id, answer="coming")
    async with tenant_session(tenant_id) as session:
        # Not `_ends`, which takes the newest: both calls were booked at the one moment.
        await session.execute(
            text("UPDATE calls SET status = 'completed', ended_at = now(), duration_s = 40")
        )
    for _ in range(2):
        assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
        await appointment_tick({})
    for row in (first, second):
        assert (await held(tenant_id, row.id)).state == "coming"


async def test_a_second_child_at_the_same_time_is_down_beside_the_first() -> None:
    """FAILS IF: Priya is typed in for the time her brother has under the same number, and she is on
    no list. Until D-1371 the desk was told to give her another minute."""
    tenant_id, _, _ = await clinic()
    owner = await _owner(tenant_id)
    body = {"name": "Rahul Rao", "phone": RAVI, "starts_at": soon().isoformat()}
    async with _client() as http:
        first = await http.post(BASE, json=body, headers=owner)
        assert first.status_code == 201
        for same in ("Rahul Rao", "rahul", None):
            again = await http.post(BASE, json={**body, "name": same}, headers=owner)
            assert again.json()["id"] == first.json()["id"], "one press more is the same booking"
        other = await http.post(BASE, json={**body, "name": "Priya Rao"}, headers=owner)
    assert (other.status_code, other.json()["name"]) == (201, "Priya Rao")
    assert other.json()["id"] != first.json()["id"]


async def test_call_now_says_when_a_number_may_not_be_called() -> None:
    """FAILS IF: the desk reads that they will be called within a minute, and nobody is rung."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
    async with _client() as http:
        pressed = await http.post(f"{BASE}/{row.id}/call-now", headers=await _owner(tenant_id))
    assert (pressed.status_code, pressed.json()["detail"]) == (
        409,
        "This number is on your do-not-call list.",
    )


async def test_call_now_does_not_send_the_desk_to_a_list_that_is_not_theirs() -> None:
    """FAILS IF: a number we blocked for everybody is said to be on the clinic's own list, which
    they would open and not find it on."""
    tenant_id, _, _ = await clinic()
    phone = f"+9198{uuid4().int % 10**8:08d}"
    row = await book(tenant_id, soon(), phone=phone)
    async with untenanted_session() as session:
        await dnc.add_global_numbers(session, raw_numbers=[phone], source="regulator")
        await session.commit()
    async with _client() as http:
        pressed = await http.post(f"{BASE}/{row.id}/call-now", headers=await _owner(tenant_id))
    said = pressed.json()
    assert (pressed.status_code, said["detail"], said.get("remediation")) == (
        409,
        "We have blocked this number for every business, so it cannot be called from here.",
        "Write to us if you think this is a mistake.",
    )


def _hours(closes: str, *, but: str = "sun") -> list[dict[str, Any]]:
    days = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    return [
        {"day": day, "closed": True}
        if day == but
        else {"day": day, "opens": "09:00", "closes": closes}
        for day in days
    ]


async def test_the_booking_hours_follow_the_opening_hours_they_were_copied_from(
    google: Calendar,
) -> None:
    """FAILS IF: the clinic now shuts at one, its agent tells callers so, and books them for six."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    owner = await _owner(tenant_id)

    def setup(name: str, closes: str) -> dict[str, Any]:
        said = "Each booking is 30 minutes. Only offer and book times between 9 am and 8 pm "
        return {
            "kind": "calendar",
            "provider": "google",
            "name": name,
            "description": f"Use this to book. {said}India time on Mon to Sat.",
            "credential_id": str(account),
            "params": [{"name": "start", "source": "ai", "type": "string", "description": "When"}],
            "config": {
                "operation": "book",
                "start_param": "start",
                "duration_min": 30,
                "hours": {
                    row["day"]: {"opens": row["opens"], "closes": row["closes"]}
                    for row in _hours(closes)
                    if not row.get("closed")
                },
            },
        }

    async with _client() as http:

        async def ask(method: str, path: str, body: Any = None) -> Any:
            answer = await http.request(method, path, json=body, headers=owner)
            assert answer.is_success, answer.text
            return answer.json()

        await ask("PATCH", "/v1/business-profile", {"hours": _hours("20:00")})
        copied = await ask("POST", "/v1/action-setups", setup("book_the_time", "20:00"))
        chosen = await ask("POST", "/v1/action-setups", setup("book_a_scan", "17:00"))
        await ask("POST", f"/v1/agents/{agent_id}/actions/use/{copied['id']}")

        await ask("PATCH", "/v1/business-profile", {"hours": _hours("13:00")})
        now = {one["id"]: one for one in await ask("GET", "/v1/action-setups")}
        (used,) = (await ask("GET", f"/v1/agents/{agent_id}/actions"))["tools"]
    assert now[copied["id"]]["config"]["hours"]["mon"]["closes"] == "13:00"
    assert now[copied["id"]]["config"]["hours"].get("sun") is None
    assert "1:00 PM" in used["description"] and "8 pm" not in used["description"]
    assert used["own_settings"] == [] and used["enabled"]
    assert now[chosen["id"]]["config"] == chosen["config"], "the owner's own hours stay"

    async with tenant_session(tenant_id) as session:
        tool = await get_tool(session, tool_id=UUID(used["id"]))
        assert tool is not None
        done = await execution.execute_action(
            session,
            tool=tool,
            received={"start": soon(clock="18:00").isoformat()},
            source="in_call",
            call=CallFacts(call_ref=f"c-{uuid4()}", caller_e164=RAVI, direction="inbound"),
        )
    assert done.status == "outside_hours"


async def test_a_call_waiting_to_go_out_is_not_counted_as_made() -> None:
    """FAILS IF: "No answer, called 4 times" of somebody rung three times, while the fourth waits
    for the day they may be rung again."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    waiting = await held(tenant_id, row.id)
    assert waiting.call_booked_at is not None and waiting.calls_made == 0
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    await _ends(tenant_id, spoke=False)
    assert (await held(tenant_id, row.id)).calls_made == 1


@pytest.mark.parametrize(
    ("held", "title", "whose"),
    [
        ("Ravi Kumar", "ravi, root canal", "Ravi Kumar"),
        ("రవి కుమార్", "రవి, root canal", "రవి కుమార్"),
        ("रवि", "रवि, root canal", "रवि"),
        ("రవి", "లక్ష్మి, root canal", "లక్ష్మి, root canal"),
        ("-", "Ravi", "-"),
    ],
)
def test_the_held_name_is_known_in_any_script(held: str, title: str, whose: str) -> None:
    """FAILS IF: a name in Telugu or Hindi is cut at its vowel signs, and the person's own booking
    is listed as "రవి, root canal" beside their record."""
    assert from_call._whose(held, title) == whose
