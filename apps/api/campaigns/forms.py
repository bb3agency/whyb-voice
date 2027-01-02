"""A form linked to one campaign, so whoever fills it in joins that campaign and is called (D-1416).

ONE OWNER. A source (`inbound_webhooks`) belongs to the account's own new-people calls, or to one
campaign (`campaign_id`). The campaign alone calls a linked form's people, as any of its people:
`ingest.service.ingest_lead` saves the lead and hands it here instead of starting a Follow-up, and
the dispatcher dials it through every check a list's person passes.

LOCKS. An entry holds its campaign (`FOR SHARE`) and then its source; stopping, archiving, ending
or deleting a campaign writes the campaign and then its sources. Taken in that one order, an entry
either joins before the campaign ends and goes back with the rest, or finds the form given back and
goes the account's way. Nobody is called by both.

THE SAME PERSON AGAIN. While they wait or are being tried, only their answers change. Once called,
an entry inside `form_again_hours` changes their answers and nothing else; a later one is a new
request, called the way "Call again" calls (`campaigns/call_again`), so the agent goes on from the
last call. Somebody on the do-not-call list, who asked not to be called, whom the owner left out or
who already did what the campaign is for is never called again for it.

THE DEADLINE. `call_before` is the last moment an enquiry may be answered (`inquiry_window`). The
claim never passes it; somebody it passed for is left out as `late` and shown to the owner on the
Needs attention page, where they can still be rung by hand.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, ist_wall_clock

from apps.api.callbacks.service import AGAIN_FOR_FORM_PREFIX
from apps.api.campaigns.waiting import waiting_reason
from apps.api.compliance.inquiry_window import inquiry_window
from apps.api.compliance.worklist import register_planned_work
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import counted
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox

log = get_logger(__name__)

#: Starts the account's own calls to people a campaign gave back (`workers/linked_forms`).
BACK_TO_ACCOUNT_JOB: Final = "call_form_people"
#: People in one such job: each is a transaction of its own there.
BACK_AT_ONCE: Final = 200
#: `lead_events.payload.kind` of an entry a campaign took, and its `outcome`.
FORM_NOTE: Final = "form_to_campaign"
#: The rule of somebody whose time to be called about their entry passed.
TOO_LATE_RULE: Final = "form_too_late"
#: The rule of somebody kept for a later day, the form having reached its people for today.
DAY_FULL_RULE: Final = "form_day_full"
#: The bell's kind for a form given back (`notifications/preferences.KINDS`).
BELL_KIND: Final = "form_given_back"
#: What the agent is told to do on a call to somebody who filled the form in again.
AGAIN_AIM: Final = (
    "They filled in the form again after that call. Go on from it and help with what they want now."
)

#: What a call asked for on a form says when its campaign ended before making it.
GIVEN_BACK_REASON: Final = "Its campaign ended, so your calls to new people take it over."

Outcome = Literal["added", "updated", "again", "late", "dnc", "stopped", "left_out", "done", "team"]

#: A campaign takes a form's people while it may still call them; a promotional one only before its
#: national do-not-disturb check, and no form waits for that.
LINKABLE_STATUSES: Final = ("draft", "scheduled", "running", "paused")

#: The campaign `c` has a form that may still bring somebody: its end date has not come.
_ENDED: Final = (
    "(COALESCE(c.ends_at <= now(), false) "
    "OR COALESCE(CAST(c.schedule ->> 'until' AS timestamptz) <= now(), false))"
)
WAITS_FOR_PEOPLE_SQL: Final = (
    # One that plays a message takes nobody from a form (`why_not_linkable`), so it waits for none.
    f"(NOT {_ENDED} AND NOT c.plays_message AND EXISTS (SELECT 1 FROM inbound_webhooks lf "
    "WHERE lf.campaign_id = c.id AND lf.active))"
)
#: Of the campaign `c`: running, a linked form, and nobody left to call.
WAITING_FOR_PEOPLE_SQL: Final = (
    f"(c.status = 'running' AND {WAITS_FOR_PEOPLE_SQL} AND NOT EXISTS (SELECT 1 "
    "FROM campaign_contacts lc WHERE lc.campaign_id = c.id AND (lc.status = 'dialing' "
    "OR (lc.status = 'pending' AND lc.included))))"
)


# --- which campaign may have one ------------------------------------------------------------


async def assert_linkable(session: AsyncSession, campaign_id: UUID) -> str:
    """The campaign's name, its row held, or why no form can be linked to it."""
    row = (
        await session.execute(
            text(
                "SELECT name, status, classification, plays_message, archived_at IS NOT NULL "
                "FROM campaigns WHERE id = :cid FOR SHARE"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    refusal = why_not_linkable(
        status=str(row[1]), classification=str(row[2]), plays=bool(row[3]), archived=bool(row[4])
    )
    if refusal is not None:
        raise ProblemError.business_rule("campaign_takes_no_form", refusal)
    return str(row[0])


def why_not_linkable(
    *, status: str, classification: str, plays: bool, archived: bool
) -> str | None:
    if archived:
        return "This campaign is archived. Restore it first."
    if status not in LINKABLE_STATUSES:
        return "This campaign has ended. Start it again first."
    if plays:
        return "This campaign plays a message, so it cannot talk to somebody who asks for a call."
    if classification == "promotional":
        return "A promotional campaign calls only the people it started with."
    return None


async def link(session: AsyncSession, *, source_id: UUID, campaign_id: UUID) -> UUID | None:
    """Give a source to this campaign. Returns the campaign that had it before, if one did.

    The campaigns are held first, in the order of their ids, then the source."""
    had = await session.scalar(
        text("SELECT campaign_id FROM inbound_webhooks WHERE id = :id"), {"id": source_id}
    )
    for held in sorted({campaign_id, *([UUID(str(had))] if had else [])}, key=str):
        if held != campaign_id:
            await session.execute(
                text("SELECT 1 FROM campaigns WHERE id = :cid FOR SHARE"), {"cid": held}
            )
        else:
            await assert_linkable(session, campaign_id)
    row = (
        await session.execute(
            text("SELECT campaign_id, active FROM inbound_webhooks WHERE id = :id FOR UPDATE"),
            {"id": source_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Source")
    if not row[1]:
        raise ProblemError.business_rule(
            "source_is_off", "This form is switched off. Switch it on first."
        )
    held_already = await session.scalar(
        text("SELECT count(*) FROM inbound_webhooks WHERE campaign_id = :cid AND id <> :id"),
        {"cid": campaign_id, "id": source_id},
    )
    if int(held_already or 0) >= MAX_LINKED:
        raise ProblemError.business_rule(
            "campaign_forms_full", f"A campaign can have at most {MAX_LINKED} forms."
        )
    await session.execute(
        text("UPDATE inbound_webhooks SET campaign_id = :cid, updated_at = now() WHERE id = :id"),
        {"id": source_id, "cid": campaign_id},
    )
    return UUID(str(row[0])) if row[0] is not None else None


async def unlink(session: AsyncSession, *, source_id: UUID, campaign_id: UUID) -> bool:
    """Give a source back to the account's own calls. Who already joined stays on the campaign."""
    await session.execute(
        text("SELECT 1 FROM campaigns WHERE id = :cid FOR SHARE"), {"cid": campaign_id}
    )
    done = await session.scalar(
        text(
            "UPDATE inbound_webhooks SET campaign_id = NULL, updated_at = now() "
            "WHERE id = :id AND campaign_id = :cid RETURNING 1"
        ),
        {"id": source_id, "cid": campaign_id},
    )
    return done is not None


#: The most forms one campaign may have: past any real use, and a bound on what its page reads.
MAX_LINKED: Final = 50


@dataclass(frozen=True, slots=True)
class LinkedForm:
    id: UUID
    name: str | None
    source: str
    entry_kind: str
    active: bool
    entries: int
    entries_today: int
    last_entry_at: datetime | None
    waiting: int
    waiting_for_a_day: int
    late: int
    daily_limit: int
    #: A code of `ingest/form_sheets.PROBLEMS`.
    problem: str | None
    fields: list[str]
    mapping: dict[str, str]


async def linked(session: AsyncSession, campaign_id: UUID) -> tuple[str | None, list[LinkedForm]]:
    """Why this campaign can have no form, if it cannot, and the ones it has, newest first."""
    row = (
        await session.execute(
            text(
                "SELECT status, classification, plays_message, archived_at IS NOT NULL "
                "FROM campaigns WHERE id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    refusal = why_not_linkable(
        status=str(row[0]), classification=str(row[1]), plays=bool(row[2]), archived=bool(row[3])
    )
    rows = (
        await session.execute(
            text(
                "WITH people AS (SELECT form_id, "
                "count(*) FILTER (WHERE status = 'pending' AND included) AS waiting, "
                "count(*) FILTER (WHERE status = 'pending' AND included "
                "  AND waiting_rule = :day_full AND next_attempt_at > now()) AS later, "
                "count(*) FILTER (WHERE left_out = 'late') AS late "
                "FROM campaign_contacts WHERE campaign_id = :cid AND form_id IS NOT NULL "
                "GROUP BY form_id) "
                "SELECT w.id, w.name, w.source, w.entry_kind, w.active, w.entries, "
                "CASE WHEN w.entries_day = :today THEN w.entries_today ELSE 0 END, "
                "w.last_entry_at, COALESCE(p.waiting, 0), COALESCE(p.later, 0), "
                "COALESCE(p.late, 0), f.problem, w.seen_fields, w.mapping "
                "FROM inbound_webhooks w LEFT JOIN people p ON p.form_id = w.id "
                "LEFT JOIN form_sheets f ON f.webhook_id = w.id "
                "WHERE w.campaign_id = :cid ORDER BY w.created_at DESC, w.id LIMIT :most"
            ),
            {
                "cid": campaign_id,
                "day_full": DAY_FULL_RULE,
                "today": ist_today(datetime.now(UTC)),
                "most": MAX_LINKED,
            },
        )
    ).all()
    limit = get_settings().form_new_people_per_day
    return refusal, [
        LinkedForm(
            id=r[0],
            name=r[1],
            source=str(r[2]),
            entry_kind=str(r[3]),
            active=bool(r[4]),
            entries=int(r[5]),
            entries_today=int(r[6]),
            last_entry_at=r[7],
            waiting=int(r[8]),
            waiting_for_a_day=int(r[9]),
            late=int(r[10]),
            daily_limit=limit,
            problem=r[11],
            fields=[str(field) for field in r[12] or []],
            mapping={str(k): v for k, v in (r[13] or {}).items() if isinstance(v, str)},
        )
        for r in rows
    ]


# --- somebody filled one in -----------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Owner:
    """The campaign an entry belongs to, held with its source until the entry is taken."""

    campaign_id: UUID
    agent_id: UUID


async def owner_of(
    session: AsyncSession, *, source_id: UUID, campaign_id: UUID | None
) -> Owner | None:
    """The campaign that calls this entry's person, or None for the account's own calls.

    `campaign_id` is what the source said when the entry arrived. It may have moved since, so it is
    read again once the campaign is held; each look is a savepoint, and one that found it moved lets
    its locks go before the next campaign is held."""
    wanted = campaign_id
    while wanted is not None:
        look = await session.begin_nested()
        found = (
            await session.execute(
                text(
                    "SELECT agent_id, status, classification, plays_message, "
                    "archived_at IS NOT NULL FROM campaigns WHERE id = :cid FOR SHARE"
                ),
                {"cid": wanted},
            )
        ).first()
        held = await session.scalar(
            text("SELECT campaign_id FROM inbound_webhooks WHERE id = :id FOR UPDATE"),
            {"id": source_id},
        )
        if found is not None and held is not None and UUID(str(held)) == wanted:
            await look.commit()
            # It may have been changed since the form was linked: one that plays a message now
            # cannot answer somebody who asks for a call.
            refusal = why_not_linkable(
                status=str(found[1]),
                classification=str(found[2]),
                plays=bool(found[3]),
                archived=bool(found[4]),
            )
            return Owner(wanted, UUID(str(found[0]))) if refusal is None else None
        await look.rollback()
        wanted = UUID(str(held)) if held is not None else None
    return None


@dataclass(frozen=True, slots=True)
class Joined:
    outcome: Outcome
    contact_id: UUID | None = None
    #: The day they are called from, when today's people of this form are full.
    from_day: date | None = None


def ist_today(now: datetime) -> date:
    return ist_wall_clock(now).date()


async def take_a_day(session: AsyncSession, *, source_id: UUID, now: datetime) -> date:
    """The first day with room for one more new person of this form, and take the room.

    Days fill in order, so a flood of a thousand is a queue of days and not a thousand calls
    tomorrow, and nobody has to come back to let them through."""
    day = await session.scalar(
        text(
            "UPDATE inbound_webhooks SET "
            "calls_that_day = CASE WHEN calls_day IS NULL OR calls_day < :today "
            "  OR calls_that_day >= :most THEN 1 ELSE calls_that_day + 1 END, "
            "calls_day = CASE WHEN calls_day IS NULL OR calls_day < :today THEN :today "
            "  WHEN calls_that_day >= :most THEN calls_day + 1 ELSE calls_day END "
            "WHERE id = :id RETURNING calls_day"
        ),
        {"id": source_id, "today": ist_today(now), "most": get_settings().form_new_people_per_day},
    )
    return day if isinstance(day, date) else ist_today(now)


async def day_is_full(session: AsyncSession, *, source_id: UUID, now: datetime) -> bool:
    """This form has had the most new people called that one day may have."""
    return bool(
        await session.scalar(
            text(
                "SELECT calls_day > :today OR (calls_day = :today AND calls_that_day >= :most) "
                "FROM inbound_webhooks WHERE id = :id"
            ),
            {
                "id": source_id,
                "today": ist_today(now),
                "most": get_settings().form_new_people_per_day,
            },
        )
    )


def _opening(day: date, now: datetime) -> datetime | None:
    """When somebody given to `day` may first be called; None for now."""
    if day <= ist_today(now):
        return None
    return datetime.combine(day, time(0), tzinfo=IST).astimezone(UTC)


async def _may_never_be_called(session: AsyncSession, phone: str) -> bool:
    return bool(
        await session.scalar(
            text("SELECT EXISTS (SELECT 1 FROM dnc_list WHERE phone_e164 = :phone)"),
            {"phone": phone},
        )
    )


async def join(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    owner: Owner,
    source_id: UUID,
    lead_id: UUID,
    phone: str,
    name: str | None,
    details: Mapping[str, str],
    asked_at: datetime,
    now: datetime,
) -> Joined:
    """Put whoever filled the form in on its campaign, once (the module docstring's rules)."""
    call_before = asked_at + inquiry_window()
    never = await _may_never_be_called(session, phone)
    found = (
        await session.execute(
            text(
                "SELECT id, status, attempts, left_out, included, form_asked_at, last_attempt_at, "
                "last_call_id FROM campaign_contacts "
                "WHERE campaign_id = :cid AND phone_e164 = :phone FOR UPDATE"
            ),
            {"cid": owner.campaign_id, "phone": phone},
        )
    ).first()
    answers = {
        "cid": owner.campaign_id,
        "form": source_id,
        "name": name,
        "custom": json.dumps(dict(details)),
        "asked": asked_at,
        "before": call_before,
    }
    if found is None:
        if never:
            return Joined("dnc")
        if call_before <= now:
            return Joined("late")
        day = await take_a_day(session, source_id=source_id, now=now)
        opens = _opening(day, now)
        contact_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, name, "
                "custom, status, attempts, form_id, form_asked_at, call_before, next_attempt_at, "
                "waiting_rule, waiting_reason, created_at, updated_at) VALUES (:id, :tid, :cid, "
                ":phone, :name, CAST(:custom AS jsonb), 'pending', 0, :form, :asked, :before, "
                ":opens, :rule, :why, now(), now())"
            ),
            {
                **answers,
                "id": contact_id,
                "tid": tenant_id,
                "phone": phone,
                "opens": opens,
                "rule": DAY_FULL_RULE if opens else None,
                "why": waiting_reason(DAY_FULL_RULE) if opens else None,
            },
        )
        await _called_by_this_campaign(session, tenant_id=tenant_id, campaign_id=owner.campaign_id)
        return Joined("added", contact_id, day if opens else None)

    contact_id = UUID(str(found.id))
    # The newest answers, over what was there. The name of somebody being called stays, so the call
    # and the row it is written to agree (`service.add_contacts`).
    await session.execute(
        text(
            "UPDATE campaign_contacts SET custom = COALESCE(custom, '{}'::jsonb) "
            "|| CAST(:custom AS jsonb), name = CASE WHEN status = 'dialing' THEN name "
            "ELSE COALESCE(:name, name) END, updated_at = now() WHERE id = :id"
        ),
        {"id": contact_id, "custom": answers["custom"], "name": name},
    )
    if never:
        return Joined("dnc", contact_id)
    if found.left_out in ("listed", "added") or (not found.included and found.left_out is None):
        return Joined("left_out", contact_id)
    if found.status == "dialing" or (found.status == "pending" and found.left_out is None):
        # Waiting or being tried. They go ahead of the list from now on; the time to call somebody
        # a form brought runs from this entry, and the campaign's own people keep having none.
        await session.execute(
            text(
                "UPDATE campaign_contacts SET form_id = :form, "
                "form_asked_at = COALESCE(form_asked_at, :asked), "
                "call_before = CASE WHEN call_before IS NULL THEN NULL "
                "ELSE GREATEST(call_before, :before) END WHERE id = :id"
            ),
            {"id": contact_id, "form": source_id, "asked": asked_at, "before": call_before},
        )
        return Joined("updated", contact_id)
    last = max(filter(None, (found.form_asked_at, found.last_attempt_at)), default=None)
    # Somebody whose time passed was never called: a call of ours that never rang leaves its id, and
    # gives back its try (`leave_out_late`).
    called = found.left_out != "late" and (found.attempts > 0 or found.last_call_id is not None)
    same_request = timedelta(hours=get_settings().form_again_hours)
    if called and last is not None and now - last < same_request:
        return Joined("updated", contact_id)
    if call_before <= now:
        return Joined("late", contact_id)
    return await _asked_again(
        session,
        tenant_id=tenant_id,
        owner=owner,
        source_id=source_id,
        contact_id=contact_id,
        called=called,
        asked_at=asked_at,
        call_before=call_before,
        now=now,
    )


async def _asked_again(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    owner: Owner,
    source_id: UUID,
    contact_id: UUID,
    called: bool,
    asked_at: datetime,
    call_before: datetime,
    now: datetime,
) -> Joined:
    """A new request from somebody the campaign is done with. Called before, they are booked as
    "Call again" books; never reached by any call, there is nothing to go on from, so they wait on
    the list with their tries whole."""
    # Imported here: it reads the calls through modules that read `campaigns.service`.
    from apps.api.campaigns import call_again, sorted_people

    asked = {"id": contact_id, "form": source_id, "asked": asked_at, "before": call_before}
    if called:
        standing = await sorted_people.standing(session, owner.campaign_id, contact_id)
        if standing.refusal is not None:
            return Joined(standing.refusal, contact_id)
        if standing.booked:
            # The call that is booked answers this entry too, so it may be made for as long.
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET call_before = GREATEST(call_before, :before) "
                    "WHERE id = :id AND call_before IS NOT NULL"
                ),
                {"id": contact_id, "before": call_before},
            )
            return Joined("updated", contact_id)
        if standing.call_id is not None:
            day = await take_a_day(session, source_id=source_id, now=now)
            opens = _opening(day, now)
            await call_again.book_one(
                session,
                tenant_id=tenant_id,
                campaign_id=owner.campaign_id,
                contact_id=contact_id,
                person=standing,
                aim=AGAIN_AIM,
                at=opens or now,
                now=now,
            )
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET form_id = :form, form_asked_at = :asked, "
                    "call_before = :before WHERE id = :id"
                ),
                asked,
            )
            return Joined("again", contact_id, day if opens else None)
    day = await take_a_day(session, source_id=source_id, now=now)
    opens = _opening(day, now)
    await session.execute(
        text(
            "UPDATE campaign_contacts SET status = 'pending', attempts = 0, included = true, "
            "left_out = NULL, form_id = :form, form_asked_at = :asked, call_before = :before, "
            "next_attempt_at = :opens, waiting_rule = :rule, waiting_reason = :why WHERE id = :id"
        ),
        {
            **asked,
            "opens": opens,
            "rule": DAY_FULL_RULE if opens else None,
            "why": waiting_reason(DAY_FULL_RULE) if opens else None,
        },
    )
    await _called_by_this_campaign(session, tenant_id=tenant_id, campaign_id=owner.campaign_id)
    return Joined("again" if called else "added", contact_id, day if opens else None)


async def _called_by_this_campaign(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID
) -> None:
    """What any person added to a campaign sets going (`service.add_contacts`)."""
    # Imported here: it reaches the carrier, which reads the settings of numbers.
    from apps.api.campaigns import line_types

    await register_planned_work(session, tenant_id=tenant_id)
    await line_types.queue_lookup(session, tenant_id=tenant_id, campaign_id=campaign_id)


async def count_entry(session: AsyncSession, *, source_id: UUID, now: datetime) -> None:
    await session.execute(
        text(
            "UPDATE inbound_webhooks SET entries = entries + 1, last_entry_at = :now, "
            "entries_today = CASE WHEN entries_day = :today THEN entries_today + 1 ELSE 1 END, "
            "entries_day = :today WHERE id = :id"
        ),
        {"id": source_id, "now": now, "today": ist_today(now)},
    )


async def too_late_for(session: AsyncSession, *, campaign_id: UUID, phone: str) -> bool:
    """A call planned for somebody who asked on a form, and the time to answer them passed."""
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM campaign_contacts WHERE campaign_id = :cid "
                "AND phone_e164 = :phone AND call_before <= now())"
            ),
            {"cid": campaign_id, "phone": phone},
        )
    )


# --- the time to call them passed -----------------------------------------------------------


async def leave_out_late(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID | None = None
) -> int:
    """Leave out whoever was never called and may no longer be, and show each to the owner: the
    note is what Needs attention lists (`crm/attention.blocked_leads`). Returns how many.

    Not while a call back they asked for is still to come: that one rings them (D-1419). Nor is
    anybody shown whom the business has talked with since they filled the form in."""
    # Imported here: it reaches the campaigns through the calls back.
    from apps.api.follow_ups.standing import ASKED_WAITS_SQL, SPOKE_SQL

    rows = (
        await session.execute(
            text(
                "WITH late AS (UPDATE campaign_contacts cc SET included = false, "
                "left_out = 'late', waiting_rule = :rule, waiting_reason = :why, "
                "updated_at = now() WHERE cc.tenant_id = :tid AND cc.call_before <= now() "
                "AND cc.status = 'pending' AND cc.included AND cc.attempts = 0 "
                "AND (CAST(:cid AS uuid) IS NULL OR cc.campaign_id = CAST(:cid AS uuid)) "
                "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks s "
                f"  WHERE s.phone_e164 = cc.phone_e164 AND {ASKED_WAITS_SQL}) "
                "RETURNING cc.campaign_id, cc.phone_e164, cc.form_asked_at) "
                f"SELECT ({_LEAD_OF_SQL}), EXISTS (SELECT 1 FROM calls k WHERE "
                "(k.to_e164 = x.phone_e164 OR k.from_e164 = x.phone_e164) "
                f"AND k.created_at >= x.form_asked_at AND {SPOKE_SQL}) "
                "FROM late x JOIN campaigns c ON c.id = x.campaign_id"
            ),
            {
                "tid": tenant_id,
                "cid": campaign_id,
                "rule": TOO_LATE_RULE,
                "why": waiting_reason(TOO_LATE_RULE),
            },
        )
    ).all()
    for lead_id, talked in rows:
        if lead_id is not None and not talked:
            await note_on_lead(
                session, tenant_id=tenant_id, lead_id=lead_id, kind="blocked", rule=TOO_LATE_RULE
            )
    return len(rows)


#: The lead of the person `x` on the campaign `c`.
_LEAD_OF_SQL: Final = (
    "SELECT l.id FROM leads l WHERE l.phone_e164 = x.phone_e164 AND l.deleted_at IS NULL "
    "ORDER BY l.agent_id = c.agent_id DESC, l.updated_at DESC LIMIT 1"
)


async def note_on_lead(
    session: AsyncSession, *, tenant_id: UUID, lead_id: UUID, kind: str, **codes: str
) -> None:
    """One line of our own codes on a person's page (`crm/service._project_event`)."""
    await session.execute(
        text(
            "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, created_at, "
            "updated_at) VALUES (:id, :tid, :lid, 'note', CAST(:payload AS jsonb), 'system', "
            "now(), now())"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "lid": lead_id,
            "payload": json.dumps({"kind": kind, **codes}),
        },
    )


# --- the campaign ends ----------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class GivenBack:
    forms: list[str]
    people: int


async def give_back(session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID) -> GivenBack:
    """Give a campaign's forms, and whoever from one it never called, to the account's own calls.

    In the transaction that stops, archives, ends or deletes it, the campaign held. The people
    leave its list, so starting it again cannot call them too, and whoever had asked again has that
    call called off here; each is started by a job of its own.
    Somebody too late to call stays and is shown as late. Told once, in the bell."""
    forms = [
        str(name)
        for name in (
            await session.execute(
                text(
                    "UPDATE inbound_webhooks SET campaign_id = NULL, updated_at = now() "
                    "WHERE campaign_id = :cid RETURNING COALESCE(name, source)"
                ),
                {"cid": campaign_id},
            )
        ).scalars()
    ]
    rows = (
        await session.execute(
            text(
                "WITH gone AS (DELETE FROM campaign_contacts cc WHERE cc.campaign_id = :cid "
                "AND cc.form_asked_at IS NOT NULL AND cc.call_before > now() "
                "AND cc.status = 'pending' AND cc.included AND cc.attempts = 0 "
                "RETURNING cc.campaign_id, cc.phone_e164, cc.form_id, cc.form_asked_at) "
                f"SELECT ({_LEAD_OF_SQL}), x.form_id FROM gone x "
                "JOIN campaigns c ON c.id = x.campaign_id ORDER BY x.form_asked_at"
            ),
            {"cid": campaign_id},
        )
    ).all()
    booked = (
        await session.execute(
            text(
                "WITH off AS (UPDATE scheduled_callbacks s SET status = 'cancelled', "
                "settled_at = now(), last_refusal_reason = :why, updated_at = now() FROM calls k "
                "WHERE k.id = s.source_call_id AND k.campaign_id = :cid "
                "AND s.status = 'scheduled' AND starts_with(s.source_execution_id, :again) "
                "RETURNING s.phone_e164) "
                f"SELECT ({_LEAD_OF_SQL}), x.form_id FROM campaign_contacts x "
                "JOIN campaigns c ON c.id = x.campaign_id WHERE x.campaign_id = :cid "
                "AND x.call_before > now() AND x.phone_e164 IN (SELECT phone_e164 FROM off)"
            ),
            {"cid": campaign_id, "again": AGAIN_FOR_FORM_PREFIX, "why": GIVEN_BACK_REASON},
        )
    ).all()
    people = [
        (str(lead), str(form) if form else None)
        for lead, form in (*rows, *booked)
        if lead is not None
    ]
    handing = str(uuid7())
    for start in range(0, len(people), BACK_AT_ONCE):
        await enqueue_outbox(
            session,
            job=BACK_TO_ACCOUNT_JOB,
            payload={
                "tenant_id": str(tenant_id),
                "campaign_id": str(campaign_id),
                "handing": handing,
                "people": [list(pair) for pair in people[start : start + BACK_AT_ONCE]],
            },
        )
    await leave_out_late(session, tenant_id=tenant_id, campaign_id=campaign_id)
    if forms or people:
        await _tell(
            session, tenant_id=tenant_id, campaign_id=campaign_id, forms=len(forms), n=len(people)
        )
    return GivenBack(forms, len(people))


async def _tell(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, forms: int, n: int
) -> None:
    # Imported here: the alert settings read the modules that list campaigns.
    from apps.api.ingest.service import call_new_leads
    from apps.api.notifications import preferences

    name = await session.scalar(
        text("SELECT name FROM campaigns WHERE id = :cid"), {"cid": campaign_id}
    )
    standing = await call_new_leads(session)
    takes = standing[1] if standing is not None else "Call new leads"
    people = f"{counted(n, 'person', 'people')} it had not called" if n else ""
    form = "" if not forms else "its form" if forms == 1 else "its forms"
    what = " and ".join(filter(None, (form, people)))
    verb = "goes" if (forms, n) in ((1, 0), (0, 1)) else "go"
    await preferences.post_bell(
        session,
        tenant_id=tenant_id,
        kind=BELL_KIND,
        dedupe_key=f"form-given-back:{campaign_id}:{uuid7()}",
        title=f"“{name}” has ended",
        detail=f"{what[0].upper()}{what[1:]} {verb} to “{takes}” now.",
        href="/lead-sources",
    )


async def give_back_if_ended(session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID) -> bool:
    """A campaign whose end date has come keeps no form, whoever is still on its list."""
    ended = await session.scalar(
        text(
            f"SELECT {_ENDED} AND EXISTS (SELECT 1 FROM inbound_webhooks w "
            "WHERE w.campaign_id = c.id) FROM campaigns c WHERE c.id = :cid"
        ),
        {"cid": campaign_id},
    )
    if not ended:
        return False
    await session.execute(
        text("SELECT 1 FROM campaigns WHERE id = :cid FOR UPDATE"), {"cid": campaign_id}
    )
    await give_back(session, tenant_id=tenant_id, campaign_id=campaign_id)
    return True


async def keeps_open(session: AsyncSession, campaign_id: UUID) -> bool:
    """A linked form may still bring somebody, so nobody left to call is not the end of it."""
    return bool(
        await session.scalar(
            text(f"SELECT {WAITS_FOR_PEOPLE_SQL} FROM campaigns c WHERE c.id = :cid"),
            {"cid": campaign_id},
        )
    )


__all__ = [
    "BACK_TO_ACCOUNT_JOB",
    "BELL_KIND",
    "DAY_FULL_RULE",
    "FORM_NOTE",
    "MAX_LINKED",
    "TOO_LATE_RULE",
    "WAITING_FOR_PEOPLE_SQL",
    "WAITS_FOR_PEOPLE_SQL",
    "GivenBack",
    "Joined",
    "LinkedForm",
    "Outcome",
    "Owner",
    "assert_linkable",
    "count_entry",
    "day_is_full",
    "give_back",
    "give_back_if_ended",
    "ist_today",
    "join",
    "keeps_open",
    "leave_out_late",
    "link",
    "linked",
    "note_on_lead",
    "owner_of",
    "take_a_day",
    "too_late_for",
    "unlink",
    "why_not_linkable",
]
