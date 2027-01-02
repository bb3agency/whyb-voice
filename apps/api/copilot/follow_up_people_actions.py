"""Pip on one person's plan (D-1418): stop everything for them, change what is next, call them now,
and take them off Needs you (D-1423).

The four buttons of a person's page (`/follow-ups/people/[leadId]`), each running the function its
route runs (`follow_ups/plan.py`) under the permission that route declares. All are `confirm`: they
stop, move or place a call or a message, and none has an exact inverse. A card about what is next
carries its token, so one that changed meanwhile is refused rather than changed unseen; so does a
card that takes somebody off Needs you, or a call of theirs nobody has seen would be marked seen to.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, replace
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any, Final
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import moment_words

from apps.api.callbacks import service as callbacks
from apps.api.copilot.actions import (
    PROPOSES_ONLY,
    ActionTool,
    Executed,
    Plan,
    ToolActor,
    WriteRefusedError,
    action_schema,
    on_card,
    parse_args,
    principal_of,
)
from apps.api.copilot.console_actions import _callback_time, _plan_call_place, _refuse_standing
from apps.api.copilot.follow_up_actions import NEED_WORDS
from apps.api.copilot.tools import _clean
from apps.api.core.owner_text import counted
from apps.api.crm import swipe
from apps.api.crm.service import lead_phone
from apps.api.follow_ups import plan
from apps.api.follow_ups.people import NeedKind, Thing
from apps.api.tenancy.own_words import words_here

_PERMISSION: Final = "leads:dispatch"
_WHERE: Final = "on their page under Follow-ups"
_BILLED: Final = "The call is billed per minute at your plan's rate."
_LEAD_ID: Final = {
    "type": "string",
    "description": "The person's lead id, from follow_ups_list or leads_search.",
}


def _what(thing: Thing) -> str:
    return "a call" if thing.by == "call" else f"WhatsApp “{_clean(thing.message or 'a message')}”"


def _planned(thing: Thing) -> str:
    return f"{_what(thing)}, {moment_words(thing.at)}"


class _PersonArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lead_id: UUID


class _SeenArgs(_PersonArgs):
    #: What was next when the card was drawn; never the model's to give.
    token: str | None = None


def _still_next(thing: Thing | None, token: str | None) -> None:
    if token is not None and (thing is None or thing.token != token):
        raise WriteRefusedError(
            "what comes next for them has changed since this was proposed; propose it again",
            plain="What comes next for them has changed. Ask again.",
        )


# --- stop everything ----------------------------------------------------------------------


async def _plan_stop(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    parsed = parse_args(_PersonArgs, args)
    phone, name = await lead_phone(session, parsed.lead_id)
    read = await plan.read(session, tenant_id=actor.tenant_id, lead_id=parsed.lead_id)
    planned = [*([read.row.next] if read.row.next else []), *read.held]
    words = await words_here(session)
    stays = (
        f" Their {words.booking} stays, with nothing more called or sent about it."
        if read.row.booking_at is not None
        else ""
    )
    return Plan(
        object_id=str(parsed.lead_id),
        title="Stop everything for them",
        summary=(
            "Stop everything that goes out to this person by itself: they leave every Follow-up "
            "and every campaign still to call them, and waiting calls are called off." + stays
        ),
        current=f"{on_card(name, phone)}: "
        + ("; ".join(_planned(thing) for thing in planned) or "nothing has a time yet"),
        proposed="Nothing goes out by itself",
        cost=None,
        reversal="A Follow-up that ends for them does not start again by itself. A campaign's page "
        "can put them back on it.",
        args={"lead_id": str(parsed.lead_id)},
    )


async def _execute_stop(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    """`POST /v1/follow-ups/people/{lead_id}/stop`."""
    parsed = parse_args(_PersonArgs, args)
    done = await plan.stop_all(
        session,
        tenant_id=actor.tenant_id,
        lead_id=parsed.lead_id,
        user_id=principal_of(actor).client_user_id,
    )
    words = await words_here(session)
    said = [
        what
        for n, what in (
            (done.follow_ups, f"Stopped {counted(done.follow_ups, 'Follow-up')}."),
            (done.calls, f"Called off {counted(done.calls, 'call')}."),
            (done.campaigns, f"Left out of {counted(done.campaigns, 'campaign')}."),
            (done.bookings, f"Their {words.booking if done.bookings == 1 else words.bookings} "),
        )
        if n
    ]
    if done.bookings:
        said[-1] += "stays." if done.bookings == 1 else "stay."
    return Executed(
        applied=bool(said),
        detail=" ".join(said) or "Nothing was planned for them.",
        audit_summary=asdict(done),
    )


FOLLOW_UP_STOP_PERSON: Final = ActionTool(
    name="follow_up_stop_person",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="lead",
    audit_action="follow_up.person_stopped",
    where=_WHERE,
    schema=action_schema(
        "follow_up_stop_person",
        "Propose stopping everything that goes out to one person by itself: Follow-ups, waiting "
        "calls and campaigns. Their bookings stand. To never call them again use `dnc_add`."
        + PROPOSES_ONLY,
        {"lead_id": _LEAD_ID},
    ),
    plan=_plan_stop,
    execute=_execute_stop,
)


# --- change what is next ------------------------------------------------------------------


class _ChangeArgs(_SeenArgs):
    at: str | None = None
    call_instead: bool = False


async def _plan_change(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    parsed = parse_args(_ChangeArgs, args)
    phone, name = await lead_phone(session, parsed.lead_id)
    read = await plan.read(session, tenant_id=actor.tenant_id, lead_id=parsed.lead_id)
    thing = read.row.next
    _still_next(thing, parsed.token)
    if thing is None:
        raise WriteRefusedError(
            "nothing is planned for them now; offer `callback_book` instead",
            plain="Nothing is planned for them now. Book a call for them instead.",
        )
    if not plan.may_take_a_time(thing):
        raise WriteRefusedError(
            "what is next belongs to a booking or a campaign: move the booking "
            "(appointment_change), or change the campaign",
            plain="What is next belongs to their booking or to a campaign. Change it there.",
        )
    if parsed.call_instead and thing.by == "call":
        raise WriteRefusedError(
            "what is next is a call already, so give a time in `at`",
            plain="What is next for them is a call already. Say when it should be.",
        )
    if parsed.at is None and not parsed.call_instead:
        raise WriteRefusedError("ask the person for the new time", plain="Say when it should be.")
    when = thing.at if parsed.at is None else _callback_time(parsed.at, field="at")
    calls = parsed.call_instead or thing.by == "call"
    if calls:
        agent_id = await swipe.contact_agent(session, parsed.lead_id, None)
        await _refuse_standing(session, actor, agent_id=agent_id, phone=phone, at=when)
    was, then = moment_words(thing.at), moment_words(when)
    return Plan(
        object_id=str(parsed.lead_id),
        title="Change what is next for them",
        summary=(
            f"Call them {then} instead of sending the message planned for {was}."
            if parsed.call_instead
            else f"Move the {'call' if calls else 'message'} planned for {was} to {then}."
        ),
        current=f"{on_card(name, phone)}: {_planned(thing)}",
        proposed=f"{'a call' if calls else _what(thing)}, {then}",
        cost=_BILLED if calls else None,
        reversal="You can change it again until it goes out."
        + (" The message it replaces is not sent." if parsed.call_instead else ""),
        args={
            "lead_id": str(parsed.lead_id),
            "at": None if parsed.at is None else when.isoformat(),
            "call_instead": parsed.call_instead,
            "token": thing.token,
        },
    )


class _ChangeSigned(_ChangeArgs):
    token: str


async def _execute_change(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    """`POST /v1/follow-ups/people/{lead_id}/next`."""
    parsed = parse_args(_ChangeSigned, args)
    await plan.change_next(
        session,
        tenant_id=actor.tenant_id,
        lead_id=parsed.lead_id,
        token=parsed.token,
        at=None if parsed.at is None else datetime.fromisoformat(parsed.at),
        call_instead=parsed.call_instead,
    )
    read = await plan.read(session, tenant_id=actor.tenant_id, lead_id=parsed.lead_id)
    now = "" if read.row.next is None else f" Next for them: {_planned(read.row.next)}."
    return Executed(
        applied=True,
        detail=f"Changed.{now}",
        audit_summary={"moved": parsed.at is not None, "call_instead": parsed.call_instead},
    )


FOLLOW_UP_CHANGE_NEXT: Final = ActionTool(
    name="follow_up_change_next",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="lead",
    audit_action="follow_up.next_changed",
    where=_WHERE,
    schema=action_schema(
        "follow_up_change_next",
        "Propose another time for what is next for one person, or a call in place of a message."
        + PROPOSES_ONLY,
        {
            "lead_id": _LEAD_ID,
            "at": {
                "anyOf": [{"type": "string"}, {"type": "null"}],
                "description": "The new time in India time, like 2026-10-12T10:30; null keeps it.",
            },
            "call_instead": {
                "type": "boolean",
                "description": "True to call them instead of sending the message that is next.",
            },
        },
    ),
    plan=_plan_change,
    execute=_execute_change,
)


# --- call them now ------------------------------------------------------------------------


class _CallArgs(_SeenArgs):
    #: One attempt a proposal: the dial's idempotency key, so a retried confirm rings once.
    attempt: UUID | None = None


async def _plan_call(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    """The gate is asked as for any call Pip proposes (`call_place`), so a call it refuses is never
    offered."""
    parsed = parse_args(_CallArgs, args)
    read = await plan.read(session, tenant_id=actor.tenant_id, lead_id=parsed.lead_id)
    thing = read.row.next
    _still_next(thing, parsed.token)
    waiting = (
        await callbacks.get_callback(session, thing.callback_id)
        if thing is not None and thing.source == "call_back" and thing.callback_id is not None
        else None
    )
    agent_id = (
        UUID(str(waiting["agent_id"]))
        if waiting is not None
        else await swipe.contact_agent(session, parsed.lead_id, None)
    )
    call = await _plan_call_place(
        session, actor, {"lead_id": str(parsed.lead_id), "agent_id": str(agent_id)}
    )
    takes_its_place = thing is not None and thing.by == "call" and plan.may_take_a_time(thing)
    return replace(
        call,
        current=f"Next for them: {_planned(thing)}" if thing is not None else None,
        reversal=call.reversal
        + (" It takes the place of the call that was planned." if takes_its_place else ""),
        args={
            "lead_id": str(parsed.lead_id),
            "token": None if thing is None else thing.token,
            "attempt": str(parsed.attempt or uuid4()),
        },
    )


class _CallSigned(_CallArgs):
    attempt: UUID


async def _execute_call(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    """`POST /v1/follow-ups/people/{lead_id}/call-now`."""
    parsed = parse_args(_CallSigned, args)
    done = await plan.call_now(
        session,
        principal=principal_of(actor),
        lead_id=parsed.lead_id,
        token=parsed.token,
        idempotency_key=f"copilot:{parsed.attempt}",
    )
    if done.status == "blocked":
        return Executed(
            applied=False,
            detail=f"The call was not placed: {done.reason}",
            audit_summary={"status": "blocked"},
        )
    return Executed(
        applied=True,
        detail="They are being called. It appears in Calls as it happens.",
        audit_summary={"status": done.status},
    )


FOLLOW_UP_CALL_NOW: Final = ActionTool(
    name="follow_up_call_now",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="lead",
    audit_action="follow_up.called_now",
    where="in Calls",
    schema=action_schema(
        "follow_up_call_now",
        "Propose calling one person of the Follow-ups now: a call planned for them is made now "
        "rather than twice. Every calling rule is checked first; relay a refusal's reason."
        + PROPOSES_ONLY,
        {"lead_id": _LEAD_ID},
    ),
    plan=_plan_call,
    execute=_execute_call,
)


# --- done with them -----------------------------------------------------------------------


class _DoneArgs(_PersonArgs):
    #: Why they were on Needs you when the card was drawn; never the model's to give.
    seen: str | None = None


class _DoneSigned(_DoneArgs):
    seen: str


async def _why_needed(
    session: AsyncSession, actor: ToolActor, lead_id: UUID
) -> tuple[NeedKind, str, int]:
    """Why they need the owner, a mark that changes with any of it, and how many calls it is."""
    phone, _name = await lead_phone(session, lead_id)
    read = await plan.read(session, tenant_id=actor.tenant_id, lead_id=lead_id)
    need = read.row.need
    if need is None:
        raise WriteRefusedError(
            "they are not on Needs you, so there is nothing to mark done; say so",
            plain="They are not on Needs you.",
        )
    if need.kind == "booking":
        words = await words_here(session)
        raise WriteRefusedError(
            "their booking needs the owner: it is answered on the booking (appointment_change), "
            "never marked done",
            plain=f"Their {words.booking} needs you. Answer it on their {words.booking}.",
        )
    calls = await plan.calls_to_see_to(session, phone=phone, lead_id=lead_id, now=datetime.now(UTC))
    told = "|".join([need.kind, need.at.isoformat(), *map(str, calls)])
    return need.kind, sha256(told.encode()).hexdigest()[:16], len(calls)


async def _plan_done(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    parsed = parse_args(_DoneArgs, args)
    phone, name = await lead_phone(session, parsed.lead_id)
    kind, seen, calls = await _why_needed(session, actor, parsed.lead_id)
    marked = (
        f" {counted(calls, 'call')} of theirs is marked seen to."
        if calls == 1
        else (f" {counted(calls, 'call')} of theirs are marked seen to." if calls else "")
    )
    return Plan(
        object_id=str(parsed.lead_id),
        title="Done with them",
        summary=f"Take this person off Needs you, because you have seen to them.{marked}",
        current=f"{on_card(name, phone)}: {NEED_WORDS[kind]}",
        proposed="Off Needs you",
        cost=None,
        reversal="Nothing is sent, and nothing planned for them is called off. If they call or "
        "write again, they come back.",
        args={"lead_id": str(parsed.lead_id), "seen": seen},
    )


async def _execute_done(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    """`POST /v1/follow-ups/people/{lead_id}/handled`."""
    parsed = parse_args(_DoneSigned, args)
    _kind, seen, calls = await _why_needed(session, actor, parsed.lead_id)
    if seen != parsed.seen:
        raise WriteRefusedError(
            "something new needs the owner since this was proposed; read them again first",
            plain="Something new came from them. Look at it first.",
        )
    await plan.handled(session, lead_id=parsed.lead_id, user_id=principal_of(actor).client_user_id)
    left = (await plan.read(session, tenant_id=actor.tenant_id, lead_id=parsed.lead_id)).row.need
    return Executed(
        applied=True,
        detail="They are off Needs you."
        if left is None
        else f"Marked done. They are still on Needs you: {NEED_WORDS[left.kind]}.",
        audit_summary={"calls": calls, "still_needed": left is not None},
    )


FOLLOW_UP_PERSON_DONE: Final = ActionTool(
    name="follow_up_person_done",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="lead",
    audit_action="follow_up.person_handled",
    where=_WHERE,
    schema=action_schema(
        "follow_up_person_done",
        "Propose taking one person off Needs you. Only when the user says they have dealt with "
        "this person, or asks for it: never because a call or a message looks settled to you. "
        "Sends nothing and cancels nothing. Not for a booking that needs the owner."
        + PROPOSES_ONLY,
        {"lead_id": _LEAD_ID},
    ),
    plan=_plan_done,
    execute=_execute_done,
)


#: Appended to `WRITE_TOOLS` in this order (wire order).
FOLLOW_UP_PEOPLE_ACTIONS: Final[tuple[ActionTool, ...]] = (
    FOLLOW_UP_STOP_PERSON,
    FOLLOW_UP_CHANGE_NEXT,
    FOLLOW_UP_CALL_NOW,
    FOLLOW_UP_PERSON_DONE,
)

__all__ = ["FOLLOW_UP_PEOPLE_ACTIONS"]
