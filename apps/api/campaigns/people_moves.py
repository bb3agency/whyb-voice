"""What the business does by hand with a campaign's people (D-1413): puts somebody in another
group, shares them among its members, and writes down how a member's own call went.

A mark is never rewritten, only undone, so what stood before it stands again. It counts from when
it was made: an answered call after it is newer, and speaks for the person again
(`sorted_people.PEOPLE_SQL`).

A RESULT IS THE BUSINESS'S OWN WORD. The list is the campaign's own outcomes
(`agents/call_outcomes`), the ones its agent's calls are read against, and beside them two things
that can become of any call and name nothing of the business. What each does is read from how far
that outcome already moves a person's stage, never from its name.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.business_outcomes import LeadMove

from apps.api.agents.call_outcomes import outcomes_of_job
from apps.api.campaigns import sorted_people
from apps.api.campaigns.job_ref import Job
from apps.api.campaigns.scheduling import MAX_HORIZON
from apps.api.campaigns.sorted_people import WORDS, PeopleGroup, Person
from apps.api.core.errors import InvalidStatusTransitionError, ProblemError
from apps.api.crm import handing, notes
from apps.api.crm import service as crm_service
from apps.api.crm.schemas import MAX_BULK_LEADS as MAX_SHARED
from apps.api.db.base import uuid7

Does = Literal["done", "again", "no_reply", "stop"]
#: What an outcome does, from how far it moves the stage: the goal is done, interest is called
#: again, and one that moves nobody past "contacted" leaves nothing to call them for.
_DOES: Final[dict[LeadMove, Does]] = {"hot": "done", "interested": "again", "contacted": "stop"}
_ALWAYS: Final[dict[str, Does]] = {"no_answer": "no_reply", "call_later": "again"}


@dataclass(frozen=True, slots=True)
class Result:
    key: str
    label: str
    does: Does
    move: LeadMove | None = None


async def results_of(session: AsyncSession, campaign_id: UUID) -> list[Result]:
    """What a member's call can come to: the campaign's own outcomes, then the two of any call."""
    job = Job.of(campaign_id=campaign_id, inbound_line_id=None)
    assert job is not None
    own = [
        Result(o.key, o.label, _DOES[o.lead_status], o.lead_status)
        for o in await outcomes_of_job(session, job)
    ]
    taken = {r.key for r in own}
    return own + [
        Result(key, str(WORDS["results"][key]), does)
        for key, does in _ALWAYS.items()
        if key not in taken
    ]


def does_with(result: Result, call_on: date | None) -> Does:
    """What a result does. A day to call again on says that there is more to come, whatever the
    result is called."""
    return "again" if call_on is not None and result.does == "stop" else result.does


async def _person(
    session: AsyncSession, campaign_id: UUID, contact_id: UUID
) -> tuple[sorted_people.Campaign, Person]:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    # Held, so two marks at once each see the other's.
    await session.execute(
        text("SELECT 1 FROM campaign_contacts WHERE id = :id FOR NO KEY UPDATE"), {"id": contact_id}
    )
    found = await sorted_people.people_of(session, campaign, [contact_id])
    if contact_id not in found:
        raise ProblemError.not_found("Person")
    return campaign, found[contact_id]


_MARK_SQL: Final = text(
    "INSERT INTO campaign_people_marks (id, tenant_id, campaign_id, contact_id, kind, group_key, "
    "result_key, result_label, does, call_on, stage_from, stage_to, by_user_id, created_at, "
    "updated_at) VALUES (:id, :tid, :cid, :contact, :kind, :group, :key, :label, :does, :call_on, "
    ":stage_from, :stage_to, :by, clock_timestamp(), now())"
)


async def _mark(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, contact_id: UUID, **said: Any
) -> UUID:
    mark_id = uuid7()
    blank = dict.fromkeys(
        ("group", "key", "label", "does", "call_on", "stage_from", "stage_to", "by")
    )
    await session.execute(
        _MARK_SQL,
        {
            **blank,
            **said,
            "id": mark_id,
            "tid": tenant_id,
            "cid": campaign_id,
            "contact": contact_id,
        },
    )
    return mark_id


async def move(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    contact_id: UUID,
    to: PeopleGroup,
    by_user_id: UUID | None,
) -> UUID:
    """Put one person in another group. Returns the mark, by which it can be undone."""
    _campaign, person = await _person(session, campaign_id, contact_id)
    if person.group == to and not person.unclear:
        raise ProblemError.business_rule("campaign_person_there", "They are in that group already.")
    return await _mark(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign_id,
        contact_id=contact_id,
        kind="move",
        group=to,
        by=by_user_id,
    )


@dataclass(frozen=True, slots=True)
class Written:
    mark_id: UUID
    does: Does
    call_on: date | None


async def add_result(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    contact_id: UUID,
    key: str,
    call_on: date | None,
    note: str | None,
    by_user_id: UUID | None,
    actor: str,
    anybodys: bool,
    now: datetime | None = None,
) -> Written:
    """Write down how a member's own call went, and do what that result does to the person.

    `anybodys`: this role may write one for any person; otherwise only for somebody it has."""
    campaign, person = await _person(session, campaign_id, contact_id)
    if not anybodys and (person.with_id is None or person.with_id != by_user_id):
        raise ProblemError.business_rule(
            "campaign_person_not_yours", "This person is not on your list."
        )
    result = next((r for r in await results_of(session, campaign_id) if r.key == key), None)
    if result is None:
        raise ProblemError.business_rule(
            "campaign_result_unknown",
            "That result is not on this campaign's list any more.",
            remediation="Pick one from the list.",
        )
    today = sorted_people.today_ist(now or datetime.now(UTC))
    if call_on is not None and not today <= call_on <= today + MAX_HORIZON:
        raise ProblemError.business_rule(
            "campaign_again_day", f"Pick a day from today, up to {MAX_HORIZON.days} days ahead."
        )
    does = does_with(result, call_on)
    stage: tuple[str | None, str | None] = (None, None)
    if person.lead_id is not None:
        stage = await _move_stage(session, person.lead_id, result.move, does=does, actor=actor)
        if does in ("done", "stop"):
            await handing.release(session, person.lead_id)
        if note and note.strip():
            await notes.add_note(
                session,
                tenant_id=tenant_id,
                lead_id=person.lead_id,
                body=note.strip(),
                call_id=None,
                author_user_id=by_user_id,
                actor=actor,
            )
    mark_id = await _mark(
        session,
        tenant_id=tenant_id,
        campaign_id=campaign.id,
        contact_id=contact_id,
        kind="result",
        key=result.key,
        label=result.label,
        does=does,
        call_on=call_on if does in ("again", "no_reply") else None,
        stage_from=stage[0],
        stage_to=stage[1],
        by=by_user_id,
    )
    return Written(mark_id, does, call_on if does in ("again", "no_reply") else None)


#: The stages a call moves somebody through, lowest first; won and lost are a person's own verdicts
#: on the whole matter and no result of one call changes them.
_LADDER: Final = ("new", "contacted", "interested", "hot")


async def _move_stage(
    session: AsyncSession, lead_id: UUID, to: LeadMove | None, *, does: Does, actor: str
) -> tuple[str | None, str | None]:
    """Move the person's stage as the outcome does on the agent's calls: up, and down only for a
    result that ends it. Returns the stage before and after, or nothing when it stayed."""
    if to is None:
        return None, None
    held = await session.scalar(
        text("SELECT status FROM leads WHERE id = :lid AND deleted_at IS NULL FOR NO KEY UPDATE"),
        {"lid": lead_id},
    )
    if held not in _LADDER or held == to:
        return None, None
    if _LADDER.index(to) < _LADDER.index(held) and does != "stop":
        return None, None
    await crm_service.set_lead_status(
        session, lead_id, status=to, actor=actor, expected_status=held
    )
    await crm_service.emit_lead_updated(session, [lead_id])
    return str(held), to


async def undo(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    mark_id: UUID,
    by_user_id: UUID | None,
    actor: str,
    anybodys: bool,
) -> None:
    """Take one mark back: what it moved goes back, unless somebody moved it since."""
    mark = (
        await session.execute(
            text(
                "UPDATE campaign_people_marks SET undone_at = now(), updated_at = now() "
                "WHERE id = :id AND campaign_id = :cid AND undone_at IS NULL "
                "AND (CAST(:anybodys AS boolean) OR by_user_id = CAST(:by AS uuid)) "
                "RETURNING contact_id, kind, does, stage_from, stage_to, by_user_id"
            ),
            {"id": mark_id, "cid": campaign_id, "anybodys": anybodys, "by": by_user_id},
        )
    ).first()
    if mark is None:
        raise ProblemError.not_found("Result")
    if mark.kind != "result":
        return
    _campaign, person = await _person(session, campaign_id, mark.contact_id)
    if person.lead_id is None:
        return
    if mark.stage_from is not None:
        try:
            await crm_service.set_lead_status(
                session,
                person.lead_id,
                status=mark.stage_from,
                actor=actor,
                expected_status=mark.stage_to,
            )
        except InvalidStatusTransitionError:
            # Somebody moved them on meanwhile: theirs stands.
            pass
        else:
            await crm_service.emit_lead_updated(session, [person.lead_id])
    if mark.does in ("done", "stop") and mark.by_user_id is not None:
        # Theirs to call once more, where they are still the one who has them.
        await session.execute(
            text(
                "UPDATE leads SET handed_at = now(), updated_at = now() WHERE id = :lid "
                "AND assigned_to = :by AND handed_at IS NULL AND deleted_at IS NULL"
            ),
            {"lid": person.lead_id, "by": mark.by_user_id},
        )


@dataclass(frozen=True, slots=True)
class Shared:
    people: int
    left_out: int
    each: dict[UUID, int]


async def share(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    group: PeopleGroup | None,
    reason: str | None,
    contact_ids: Collection[UUID] | None,
    user_ids: Sequence[UUID],
    by_user_id: UUID | None,
    actor: str,
) -> Shared:
    """Deal the chosen people out evenly among these members, each of whom is told once."""
    # Held, so two presses at once do not both give the same person out.
    await session.execute(
        text("SELECT 1 FROM campaigns WHERE id = :cid FOR NO KEY UPDATE"), {"cid": campaign_id}
    )
    campaign = await sorted_people.campaign_of(session, campaign_id)
    people, left_out = await sorted_people.chosen(
        session,
        campaign,
        group=group,
        reason=reason,
        contact_ids=contact_ids,
        limit=MAX_SHARED,
    )
    leads = list(dict.fromkeys(p.lead_id for p in people if p.lead_id is not None))
    left_out += len(people) - len(leads)
    if not leads:
        raise ProblemError.business_rule(
            "campaign_nobody_to_call",
            "Everybody you picked is being called already, or may not be.",
        )
    members = list(dict.fromkeys(user_ids))
    shares = handing.evenly(leads, members)
    await handing.give(
        session,
        tenant_id=tenant_id,
        shares=shares,
        by_user_id=by_user_id,
        actor=actor,
        href=mine_href(campaign_id, interested=all(p.group == "interested" for p in people)),
    )
    return Shared(len(leads), left_out, {user: len(shares[user]) for user in members})


@dataclass(frozen=True, slots=True)
class Member:
    id: UUID
    name: str
    #: How many they have to call now, from any campaign.
    doing: int
    you: bool


async def members(session: AsyncSession, *, me: UUID | None) -> list[Member]:
    """Who is on the account, the reader first. One is an owner with nobody to share with."""
    rows = await session.execute(
        text(
            "SELECT u.id, u.name, (SELECT count(*) FROM leads l WHERE l.assigned_to = u.id "
            "AND l.handed_at IS NOT NULL AND l.deleted_at IS NULL) "
            "FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.deactivated_at IS NULL "
            "ORDER BY u.id = CAST(:me AS uuid) DESC NULLS LAST, u.name, u.id LIMIT :most"
        ),
        {"me": me, "most": MAX_MEMBERS},
    )
    return [Member(r[0], str(r[1] or ""), int(r[2]), r[0] == me) for r in rows]


def mine_href(campaign_id: UUID, *, interested: bool) -> str:
    """Where a member starts calling their people of this campaign: its Interested and Undecided
    tabs have the button, and the page's first tab does not."""
    return f"/campaigns/{campaign_id}?tab={'leads' if interested else 'undecided'}"


#: The members one read names; no account shares a list among more.
MAX_MEMBERS: Final = 100

#: The latest mark closes them: a result that does, or a move to the not interested, whom nobody
#: calls again for this campaign.
_CLOSED_BY_HAND: Final = text(
    "SELECT EXISTS (SELECT 1 FROM campaign_contacts cc JOIN LATERAL ("
    "  SELECT CASE WHEN m.group_key = 'not_interested' THEN 'stop' ELSE m.does END AS does, "
    "  m.created_at FROM campaign_people_marks m WHERE m.contact_id = cc.id "
    "  AND m.undone_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 1"
    ") r ON true WHERE cc.campaign_id = CAST(:cid AS uuid) AND cc.phone_e164 = :phone "
    "AND r.does = ANY(CAST(:closing AS text[])) AND r.created_at > CAST(:since AS timestamptz))"
)

WITH_A_COLLEAGUE: Final = "Somebody on your team has them to call."
CLOSED_BY_HAND: Final = "Your team closed this for them."


_LONG_AGO: Final = datetime(2000, 1, 1, tzinfo=UTC)


async def why_not_ring(
    session: AsyncSession,
    *,
    campaign_id: UUID | None,
    phone_e164: str,
    since: datetime | None,
    its_own_try: bool = False,
) -> str | None:
    """Why no agent rings this person now: a member has them, or somebody closed it for them on
    this campaign after the call was planned (`since`). Asked right before a dial, so nothing has
    to be put back when it is taken back. `its_own_try`: the campaign's own dial, which only "no
    more calls" stops: one that repeats every week rings those it is done with again."""
    if await handing.with_somebody(session, phone_e164):
        return WITH_A_COLLEAGUE
    if campaign_id is None:
        return None
    closed = await session.scalar(
        _CLOSED_BY_HAND,
        {
            "cid": campaign_id,
            "phone": phone_e164,
            "since": since or _LONG_AGO,
            "closing": ["stop"] if its_own_try else ["done", "stop"],
        },
    )
    return CLOSED_BY_HAND if closed else None


__all__ = [
    "CLOSED_BY_HAND",
    "MAX_SHARED",
    "WITH_A_COLLEAGUE",
    "Does",
    "Member",
    "Result",
    "Shared",
    "Written",
    "add_result",
    "does_with",
    "members",
    "mine_href",
    "move",
    "results_of",
    "share",
    "undo",
    "why_not_ring",
]
