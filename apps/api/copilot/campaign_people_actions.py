"""Pip on a campaign's people after its calls (D-1413): read them sorted, and do what the campaign's
own page does with them: have the agent call some again, share them, move one, and write down how
a call went. Giving one person to somebody else is `lead_assign`.

Each calls the function its route calls (`campaigns/sorted_routes.py`), so Pip can take nobody the
screen would not. All of them wait for the person's click: calling again spends money and reaches
people, sharing tells members, and the other two change what becomes of somebody.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from typing import Any, Final, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import call_again, people_moves, sorted_people
from apps.api.campaigns.sorted_people import PeopleGroup
from apps.api.copilot.actions import (
    PROPOSES_ONLY,
    ActionTool,
    Executed,
    Plan,
    ToolActor,
    WriteRefusedError,
    action_schema,
    parse_args,
    principal_of,
)
from apps.api.copilot.id_kinds import unread_id
from apps.api.copilot.tools import ReadTool, ToolContext, _clean
from apps.api.core.errors import ProblemError
from apps.api.core.owner_text import counted, ist_day
from apps.api.core.rbac import holds

#: The people one read names.
NAMED: Final = 20

_ID: Final = {"type": "string", "description": "The campaign's id, from `campaigns_list`."}
_PERSON: Final = {
    "type": "string",
    "description": "The person's contact_id, from `campaign_people`.",
}


def _or_null(schema: dict[str, Any], description: str) -> dict[str, Any]:
    return {"anyOf": [schema, {"type": "null"}], "description": description}


_CHOSEN: Final = {
    "campaign_id": _ID,
    "group": _or_null(
        {"type": "string", "enum": ["interested", "undecided", "not_reached"]},
        "Everybody left to call in this group. Null when contact_ids names them.",
    ),
    "reason": _or_null({"type": "string"}, "Only those with this reason key of the group."),
    "contact_ids": _or_null(
        {"type": "array", "items": {"type": "string"}},
        "These people only, from `campaign_people`. Null when a group is given.",
    ),
}


class _Chosen(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign_id: UUID
    group: Literal["interested", "undecided", "not_reached"] | None = None
    reason: str | None = None
    contact_ids: list[UUID] | None = None

    @model_validator(mode="after")
    def _one_way(self) -> _Chosen:
        if (self.group is None) == (self.contact_ids is None):
            raise ValueError("give a group or contact_ids, one of them")
        if self.reason == sorted_people.NOT_CLEAR:
            raise ValueError("those who were not clear are named one by one in contact_ids")
        return self

    def whom(self) -> dict[str, Any]:
        return {"group": self.group, "reason": self.reason, "contact_ids": self.contact_ids}


async def _read_people(session: AsyncSession, context: ToolContext, args: Mapping[str, Any]) -> str:
    """`GET /v1/campaigns/{id}/sorted`, and one of its groups when it is named."""
    del context
    try:
        campaign_id = UUID(str(args.get("campaign_id")))
    except ValueError:
        return "`campaign_id` must be an id from `campaigns_list`."
    group, reason = args.get("group"), args.get("reason")
    try:
        campaign = await sorted_people.campaign_of(session, campaign_id)
    except ProblemError as refused:
        if refused.kind == "not_found":
            return await unread_id(session, "campaign_id", campaign_id)
        return refused.detail or refused.title
    seen = await sorted_people.overview(session, campaign)
    lines = [f"{counted(seen.called, 'person', 'people')} on the list."]
    for name, here in seen.groups.items():
        why = ", ".join(f"{_clean(r.label)} [{r.key}] {r.count}" for r in here.reasons)
        left = f"; {here.to_call} left to call" if here.to_call else ""
        given = f"; {here.given} with the team" if here.given else ""
        done = f"; {here.left_out[1]} already {here.left_out[0]}" if here.left_out else ""
        waits = f"; {here.waiting} waiting for the agent's call" if here.waiting else ""
        never = f"; {here.never} on the do-not-call list" if here.never else ""
        off = f"; {here.off} taken off this campaign" if here.off else ""
        aside = f"{given}{waits}{never}{off}{done}"
        lines.append(f"{name}: {here.count}{left}{aside}. Why: {why or 'not said'}.")
    asked: PeopleGroup | None = next((g for g in sorted_people.PEOPLE_GROUPS if g == group), None)
    if asked is not None:
        people, total = await sorted_people.page(
            session,
            campaign,
            group=asked,
            reason=str(reason) if reason else None,
            limit=NAMED,
            offset=0,
        )
        lines.append(f"The first {len(people)} of {total}:")
        for person in people:
            day = f"; asked for {person.call_on.isoformat()}" if person.call_on else ""
            came = f"; your team's call: {person.result}" if person.result else ""
            lines.append(
                f"- {_clean(person.name or 'No name')} [contact_id {person.id}]: "
                f"{_clean(person.why)}{day}{_clean(came)}"
            )
    results = await people_moves.results_of(session, campaign.id)
    came_to = ", ".join(f"{r.label} [{r.key}]" for r in results)
    lines.append(f"A call by the team can come to: {came_to}.")
    return "\n".join(lines)


CAMPAIGN_PEOPLE: Final = ReadTool(
    name="campaign_people",
    description=(
        "A campaign's people after its calls: who is interested, undecided, not interested or not "
        "reached, why, and who is left to call. Name a group to read its people."
    ),
    parameters={
        "type": "object",
        "properties": {
            "campaign_id": _ID,
            "group": _or_null(
                {"type": "string", "enum": list(sorted_people.PEOPLE_GROUPS)},
                "The group whose people to name, or null.",
            ),
            "reason": _or_null(
                {"type": "string"}, "Only those with this reason key of the group, or null."
            ),
        },
        "required": ["campaign_id", "group", "reason"],
        "additionalProperties": False,
    },
    permission="leads:read",
    run=_read_people,
)


async def _count(session: AsyncSession, parsed: _Chosen, limit: int) -> tuple[int, int]:
    campaign = await sorted_people.campaign_of(session, parsed.campaign_id)
    people, left_out = await sorted_people.chosen(session, campaign, limit=limit, **parsed.whom())
    if not people:
        raise WriteRefusedError(
            "nobody there is left to call",
            plain="Everybody there is being called already, or may not be.",
        )
    return len(people), left_out


def _left_out(count: int) -> str:
    return f" {counted(count, 'person is', 'people are')} left out." if count else ""


# --- the agent calls again ------------------------------------------------------------------


class _AgainArgs(_Chosen):
    aim: str
    day: date | None = None


async def _plan_again(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    del actor
    parsed = parse_args(_AgainArgs, args)
    aim = call_again.clean_aim(parsed.aim)
    people, left_out = await _count(session, parsed, call_again.MAX_AT_ONCE)
    when = "on the day each asked for" if parsed.day is None else f"on {parsed.day.isoformat()}"
    return Plan(
        object_id=str(parsed.campaign_id),
        title="Call these people again",
        summary=(
            f"The campaign's agent calls {counted(people, 'person', 'people')} once more, {when}, "
            f"knowing what each said. It will: {aim}.{_left_out(left_out)}"
        ),
        current=None,
        proposed=f"{people} calls",
        cost="Calls are billed per minute at your plan's rate; see Billing for the amount.",
        reversal="Waiting calls can be cancelled under Call-backs.",
        args=parsed.model_dump(mode="json"),
    )


async def _execute_again(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_AgainArgs, args)
    booked = await call_again.book(
        session,
        tenant_id=actor.tenant_id,
        campaign_id=parsed.campaign_id,
        aim=parsed.aim,
        when="asked" if parsed.day is None else "day",
        day=parsed.day,
        **parsed.whom(),
    )
    return Executed(
        applied=True,
        detail=f"{counted(booked.people, 'call', 'calls')} set up, from "
        f"{ist_day(booked.first_day)} to {ist_day(booked.last_day)}.",
        audit_summary={"people": booked.people, "left_out": booked.left_out},
    )


CAMPAIGN_PEOPLE_AGAIN: Final = ActionTool(
    name="campaign_people_again",
    tier="confirm",
    undo=None,
    permission="leads:dispatch",
    object_type="campaign",
    audit_action="campaign.people_called_again",
    where="under Call-backs",
    schema=action_schema(
        "campaign_people_again",
        "Propose that the campaign's agent calls some of its people once more, knowing what each "
        "said." + PROPOSES_ONLY,
        {
            **_CHOSEN,
            "aim": {
                "type": "string",
                "description": "What the agent should do this time, one plain sentence from what "
                "they said. No pressure and no price the business has not given.",
            },
            "day": _or_null(
                {"type": "string"}, "YYYY-MM-DD for all; null for the day each asked for."
            ),
        },
    ),
    plan=_plan_again,
    execute=_execute_again,
)


# --- by the team ----------------------------------------------------------------------------


class _ShareArgs(_Chosen):
    user_ids: list[UUID]


async def _names(session: AsyncSession, user_ids: list[UUID]) -> str:
    known = {m.id: m.name for m in await people_moves.members(session, me=None)}
    if not user_ids or any(user not in known for user in user_ids):
        raise WriteRefusedError(
            "somebody named is not on the team, so look them up with `team_members`",
            plain="Somebody you named is not on your team.",
        )
    return ", ".join(known[user] or "a team member" for user in user_ids)


async def _plan_share(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    del actor
    parsed = parse_args(_ShareArgs, args)
    names = await _names(session, parsed.user_ids)
    people, left_out = await _count(session, parsed, people_moves.MAX_SHARED)
    return Plan(
        object_id=str(parsed.campaign_id),
        title="Share these people",
        summary=(
            f"{counted(people, 'person', 'people')} shared evenly among {names}, who are told by "
            f"notification and email. No agent calls them meanwhile.{_left_out(left_out)}"
        ),
        current=None,
        proposed=names,
        cost=None,
        reversal="Each person can be given to somebody else or back on their own page.",
        args=parsed.model_dump(mode="json"),
    )


async def _execute_share(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_ShareArgs, args)
    shared = await people_moves.share(
        session,
        tenant_id=actor.tenant_id,
        campaign_id=parsed.campaign_id,
        user_ids=parsed.user_ids,
        by_user_id=principal_of(actor).client_user_id,
        actor=str(actor.user_id),
        **parsed.whom(),
    )
    return Executed(
        applied=True,
        detail=f"{counted(shared.people, 'person', 'people')} shared, and each member told.",
        audit_summary={"people": shared.people, "members": len(shared.each)},
    )


CAMPAIGN_PEOPLE_SHARE: Final = ActionTool(
    name="campaign_people_share",
    tier="confirm",
    undo=None,
    permission="leads:dispatch",
    object_type="campaign",
    audit_action="campaign.people_shared",
    where="on the campaign's own screen",
    schema=action_schema(
        "campaign_people_share",
        "Propose sharing some of a campaign's people evenly among team members, who call them "
        "themselves. One person: `lead_assign`." + PROPOSES_ONLY,
        {
            **_CHOSEN,
            "user_ids": {
                "type": "array",
                "items": {"type": "string"},
                "description": "The members, by user id from `team_members`.",
            },
        },
    ),
    plan=_plan_share,
    execute=_execute_share,
)


# --- one person -----------------------------------------------------------------------------


class _MoveArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign_id: UUID
    contact_id: UUID
    to: Literal["interested", "undecided", "not_interested"]


async def _who(session: AsyncSession, campaign_id: UUID, contact_id: UUID) -> sorted_people.Person:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    found = await sorted_people.people_of(session, campaign, [contact_id])
    if contact_id not in found:
        raise WriteRefusedError(
            "nobody on that campaign has that id; read `campaign_people`",
            plain="I could not find that person on this campaign.",
        )
    return found[contact_id]


def _group_words(key: str) -> str:
    return key.replace("_", " ")


async def _plan_move(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    del actor
    parsed = parse_args(_MoveArgs, args)
    person = await _who(session, parsed.campaign_id, parsed.contact_id)
    return Plan(
        object_id=str(parsed.campaign_id),
        title="Move this person",
        summary=f"Put {person.name or 'this person'} among the {_group_words(parsed.to)}.",
        current="not clear" if person.unclear else _group_words(person.group),
        proposed=_group_words(parsed.to),
        cost=None,
        reversal="They can be moved again, and a newer answered call counts over this.",
        args=parsed.model_dump(mode="json"),
    )


async def _execute_move(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_MoveArgs, args)
    mark = await people_moves.move(
        session,
        tenant_id=actor.tenant_id,
        campaign_id=parsed.campaign_id,
        contact_id=parsed.contact_id,
        to=parsed.to,
        by_user_id=principal_of(actor).client_user_id,
    )
    return Executed(
        applied=True,
        detail=f"Moved to {_group_words(parsed.to)}.",
        audit_summary={"contact_id": str(parsed.contact_id), "to": parsed.to, "mark": str(mark)},
    )


CAMPAIGN_PERSON_MOVE: Final = ActionTool(
    name="campaign_person_move",
    tier="confirm",
    undo=None,
    permission="leads:dispatch",
    object_type="campaign",
    audit_action="campaign.person_moved",
    where="on the campaign's own screen",
    schema=action_schema(
        "campaign_person_move",
        "Propose putting one person of a campaign in another group." + PROPOSES_ONLY,
        {
            "campaign_id": _ID,
            "contact_id": _PERSON,
            "to": {"type": "string", "enum": ["interested", "undecided", "not_interested"]},
        },
    ),
    plan=_plan_move,
    execute=_execute_move,
)


class _ResultArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign_id: UUID
    contact_id: UUID
    result: str
    call_on: date | None = None
    note: str | None = None


_DOES_WORDS: Final[dict[people_moves.Does, str]] = {
    "done": "They count as a result of this campaign.",
    "again": "They stay on the list to be called again.",
    "no_reply": "They stay on the list.",
    "stop": "Nobody calls them again for this campaign.",
}


async def _plan_result(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    del actor
    parsed = parse_args(_ResultArgs, args)
    person = await _who(session, parsed.campaign_id, parsed.contact_id)
    results = await people_moves.results_of(session, parsed.campaign_id)
    result = next((r for r in results if r.key == parsed.result), None)
    if result is None:
        raise WriteRefusedError(
            "that result is not on the list; `campaign_people` has it",
            plain="That result is not on this campaign's list.",
        )
    day = f" Call again on {ist_day(parsed.call_on)}." if parsed.call_on else ""
    does = people_moves.does_with(result, parsed.call_on)
    return Plan(
        object_id=str(parsed.campaign_id),
        title="Write down how the call went",
        summary=f"{person.name or 'This person'}: {result.label}. {_DOES_WORDS[does]}{day}",
        current=person.result,
        proposed=result.label,
        cost=None,
        reversal="It can be taken back on the campaign's own screen.",
        args=parsed.model_dump(mode="json"),
    )


async def _execute_result(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_ResultArgs, args)
    principal = principal_of(actor)
    written = await people_moves.add_result(
        session,
        tenant_id=actor.tenant_id,
        campaign_id=parsed.campaign_id,
        contact_id=parsed.contact_id,
        key=parsed.result,
        call_on=parsed.call_on,
        note=parsed.note,
        by_user_id=principal.client_user_id,
        actor=str(actor.user_id),
        anybodys=holds(principal, "leads:dispatch"),
    )
    return Executed(
        applied=True,
        detail=f"Written down. {_DOES_WORDS[written.does]}",
        audit_summary={
            "contact_id": str(parsed.contact_id),
            "result": parsed.result,
            "does": written.does,
            "mark": str(written.mark_id),
        },
    )


CAMPAIGN_PERSON_RESULT: Final = ActionTool(
    name="campaign_person_result",
    tier="confirm",
    undo=None,
    permission="leads:write",
    object_type="campaign",
    audit_action="campaign.person_result",
    where="on the campaign's own screen",
    schema=action_schema(
        "campaign_person_result",
        "Propose writing down how the person's own call with one of a campaign's people went."
        + PROPOSES_ONLY,
        {
            "campaign_id": _ID,
            "contact_id": _PERSON,
            "result": {"type": "string", "description": "A result key from `campaign_people`."},
            "call_on": _or_null({"type": "string"}, "YYYY-MM-DD to call them again, or null."),
            "note": _or_null({"type": "string"}, "In the person's words, or null."),
        },
    ),
    plan=_plan_result,
    execute=_execute_result,
)

#: Appended to `WRITE_TOOLS` in this order (wire order).
CAMPAIGN_PEOPLE_ACTIONS: Final[tuple[ActionTool, ...]] = (
    CAMPAIGN_PEOPLE_AGAIN,
    CAMPAIGN_PEOPLE_SHARE,
    CAMPAIGN_PERSON_MOVE,
    CAMPAIGN_PERSON_RESULT,
)

CAMPAIGN_PEOPLE_READS: Final[tuple[ReadTool, ...]] = (CAMPAIGN_PEOPLE,)

__all__ = ["CAMPAIGN_PEOPLE_ACTIONS", "CAMPAIGN_PEOPLE_READS", "NAMED"]
