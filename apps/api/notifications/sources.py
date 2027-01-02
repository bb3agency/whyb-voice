"""The bell's own sources (D-1048), each read from data the platform already holds.

* `posted`: items a job put on the bell (`preferences.post_bell`), such as a finished campaign.
* `milestones`: the account's first lead, first goal reached, and its 100th, 500th and
  1,000th answered call, each at the instant it happened, shown for `MILESTONE_DAYS`.
* `reminders`: a person who reached the goal at least an hour ago (and at most two days ago)
  whom nobody has rung since. The nudge is dated one hour after they reached it.
* `opt_outs`: people who asked not to be called, one item per IST day.
* `rings_often`: for the owner, one number answered `OFTEN_CALLS` times or for `OFTEN_SECONDS` in
  one IST day (D-1288). It offers to stop answering it and never does: a hospital or an office may
  show one number for all its people.
* `needs_you_split`: the queue's "needs you" calls, told apart into a call-back request and a
  message for the owner (W4.3). A call where the caller asked for a call back, or one was
  booked, is a call-back; any other "needs you" call (`message_left`) is something the caller
  wants the business to do.

Names are shown whole and numbers never: the bell sits behind the login, and a reminder that
does not say who is no use (the hot-lead email's rule, `workers/notifications._compose`).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import DEFAULT_WINDOW, IST, ist_wall_clock

from apps.api.billing.display import display_count
from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.core.owner_text import counted
from apps.api.crm.cut_short import party_sql
from apps.api.crm.lead_definition import (
    BECAME_LEADS_SQL,
    BOOKED_BY_THE_BUSINESS_SQL,
    FIRST_GOAL_SQL,
    GOAL_BAND,
    REAL_CALL_SQL,
)
from apps.api.crm.performance import CONNECTED_SQL
from apps.api.notifications.preferences import BELL_OF
from apps.api.reliability.blocked_callers import OWN_PHONES_SQL
from apps.api.tenancy.caller_words import CallerWords
from apps.api.tenancy.own_words import with_article

#: How long a milestone stays on the bell.
MILESTONE_DAYS: Final = 30
#: Answered calls worth marking.
CALL_MILESTONES: Final = (100, 500, 1000)
#: A person at the goal stage for this long with no call since earns a reminder.
REMINDER_AFTER_MINUTES: Final = 60
#: Past this a reminder is stale; the needs-attention queue still lists the person.
REMINDER_WINDOW_HOURS: Final = 48
MAX_REMINDERS: Final = 20
OPT_OUT_DAYS: Final = 7
POSTED_DAYS: Final = 7
OFTEN_CALLS: Final = 30
OFTEN_SECONDS: Final = 2 * 3600


@dataclass(frozen=True, slots=True)
class BellItem:
    id: str
    kind: str
    title: str
    detail: str | None
    href: str | None
    occurred_at: datetime
    tone: Literal["info", "success", "warning", "critical"] = "info"


_POSTED_SQL: Final = text(
    "SELECT id, kind, title, detail, href, created_at FROM notification_deliveries "
    "WHERE channel = 'bell' AND created_at > now() - make_interval(days => :days) "
    f"AND COALESCE(ref ->> '{BELL_OF}', CAST(:me AS text)) IS NOT DISTINCT FROM CAST(:me AS text) "
    "ORDER BY created_at DESC LIMIT :lim"
)


async def posted(
    session: AsyncSession, *, limit: int, user_id: UUID | None = None
) -> list[BellItem]:
    """What jobs put on the bell of the account, or of this one member."""
    given = {"days": POSTED_DAYS, "lim": limit, "me": None if user_id is None else str(user_id)}
    rows = (await session.execute(_POSTED_SQL, given)).all()
    return [
        BellItem(
            id=f"posted:{r[0]}",
            kind=str(r[1]),
            title=str(r[2]),
            detail=r[3],
            href=r[4],
            occurred_at=r[5],
            tone="success" if r[1] == "campaign_finished" else "info",
        )
        for r in rows
    ]


_FIRST_LEAD_SQL: Final = text(f"SELECT min(bl.became_lead_at) FROM {BECAME_LEADS_SQL} AS bl")
_FIRST_GOAL_SQL: Final = text(FIRST_GOAL_SQL)
#: `NULLS FIRST` changes no answer (a call with no start is left out) and is the order
#: `ix_calls_tenant_started` holds read backwards, so the read stops at the Nth call instead of
#: sorting every call the account has.
_NTH_CALL_SQL: Final = text(
    "SELECT started_at FROM calls WHERE NOT (trial_call OR paid_test_call) "
    "AND forwarding_test_id IS NULL "
    f"AND started_at IS NOT NULL AND {CONNECTED_SQL} "
    "ORDER BY started_at NULLS FIRST, id OFFSET :skip LIMIT 1"
)


def _recent(at: object, now: datetime) -> datetime | None:
    if not isinstance(at, datetime):
        return None
    return at if (now - at).days < MILESTONE_DAYS else None


async def milestones(
    session: AsyncSession,
    *,
    words: CallerWords,
    now: datetime,
    stages: Mapping[str, str] | None = None,
) -> list[BellItem]:
    items: list[BellItem] = []
    first = _recent((await session.execute(_FIRST_LEAD_SQL)).scalar(), now)
    if first is not None:
        items.append(
            BellItem(
                id="milestone:first_lead",
                kind="milestone",
                title=f"Your first {words.new_lead}.",
                detail=None,
                href="/leads",
                occurred_at=first,
                tone="success",
            )
        )
    goal = _recent(
        (await session.execute(_FIRST_GOAL_SQL, {"goal": list(GOAL_BAND)})).scalar(), now
    )
    if goal is not None:
        items.append(
            BellItem(
                id="milestone:first_goal",
                kind="milestone",
                title=(
                    f"Your first {words.caller} at {stages['hot']}."
                    if stages and stages.get("hot")
                    else "Your first goal reached."
                ),
                detail=None,
                href="/leads",
                occurred_at=goal,
                tone="success",
            )
        )
    for n in CALL_MILESTONES:
        at = _recent((await session.execute(_NTH_CALL_SQL, {"skip": n - 1})).scalar(), now)
        if at is None:
            continue
        items.append(
            BellItem(
                id=f"milestone:calls_{n}",
                kind="milestone",
                title=f"{display_count(n)} calls answered.",
                detail=None,
                href="/calls",
                occurred_at=at,
                tone="success",
            )
        )
    return items


#: Through `BECAME_LEADS_SQL`, as the needs-attention queue's goal item: a lead that only the
#: owner's own test calls moved is nobody to call. Nor is a person on the do-not-call list,
#: whom the dial would refuse. A dial that was never placed is no call to them.
_REMINDERS_SQL: Final = text(
    f"SELECT l.id, l.name, l.status_set_at FROM leads l JOIN {BECAME_LEADS_SQL} AS bl "
    "ON bl.id = l.id "
    "WHERE l.status = 'hot' AND l.deleted_at IS NULL AND l.status_set_at IS NOT NULL "
    "AND l.status_set_at <= now() - make_interval(mins => :after) "
    "AND l.status_set_at > now() - make_interval(hours => :window) "
    "AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id "
    "  AND c.direction = 'outbound' AND c.created_at > l.status_set_at "
    f"  AND c.not_placed_reason IS NULL AND {REAL_CALL_SQL}) "
    "AND NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = l.phone_e164) "
    f"AND NOT {BOOKED_BY_THE_BUSINESS_SQL} "
    "ORDER BY l.status_set_at DESC, l.id LIMIT :lim"
)


async def reminders(session: AsyncSession, *, words: CallerWords) -> list[BellItem]:
    rows = (
        await session.execute(
            _REMINDERS_SQL,
            {
                "after": REMINDER_AFTER_MINUTES,
                "window": REMINDER_WINDOW_HOURS,
                "lim": MAX_REMINDERS,
            },
        )
    ).all()
    items: list[BellItem] = []
    for lead_id, name, reached_at in rows:
        who = " ".join((name or "").split()) or with_article(words.caller)
        items.append(
            BellItem(
                id=f"reminder:{lead_id}:{reached_at.isoformat()}",
                kind="reminder",
                title=f"Call {who} back",
                detail="Reached your goal over an hour ago and nobody has called since.",
                href=f"/leads/{lead_id}",
                occurred_at=reached_at + timedelta(minutes=REMINDER_AFTER_MINUTES),
                tone="warning",
            )
        )
    return items


#: One row a campaign: the people a member wrote "call again" for, whose day is today or went by.
_CALLS_AGAIN_SQL: Final = text(
    "SELECT r.campaign_id, count(*), max(r.call_on) FROM (SELECT DISTINCT ON (m.contact_id) "
    "  m.campaign_id, m.contact_id, m.call_on FROM campaign_people_marks m "
    "  WHERE m.kind = 'result' AND m.undone_at IS NULL "
    "  ORDER BY m.contact_id, m.created_at DESC, m.id DESC) r "
    "JOIN campaign_contacts cc ON cc.id = r.contact_id "
    "WHERE r.call_on <= CAST(:today AS date) AND EXISTS (SELECT 1 FROM leads l "
    "  WHERE l.phone_e164 = cc.phone_e164 AND l.assigned_to = :me AND l.handed_at IS NOT NULL "
    "  AND l.deleted_at IS NULL) GROUP BY r.campaign_id ORDER BY r.campaign_id LIMIT :lim"
)


async def calls_again(session: AsyncSession, *, user_id: UUID | None) -> list[BellItem]:
    """The reminder a member set by writing down a day to call somebody again (D-1413), from the
    time calling opens that day."""
    now = ist_wall_clock(datetime.now(UTC))
    if user_id is None or now.time() < DEFAULT_WINDOW[0]:
        return []
    rows = await session.execute(
        _CALLS_AGAIN_SQL, {"today": now.date(), "me": user_id, "lim": MAX_REMINDERS}
    )
    return [
        BellItem(
            id=f"calls_again:{campaign_id}:{day.isoformat()}",
            kind="reminder",
            title=f"{counted(int(people), 'person', 'people')} to call again today",
            detail=None,
            # The tab with the button that starts their calls (`campaigns/people_moves.mine_href`).
            href=f"/campaigns/{campaign_id}?tab=undecided",
            occurred_at=datetime.combine(day, DEFAULT_WINDOW[0], tzinfo=IST),
            tone="warning",
        )
        for campaign_id, people, day in rows
    ]


_OPT_OUTS_SQL: Final = text(
    "SELECT (cl.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, "
    # People, not requests: one who asks on two calls leaves a record for each.
    "count(DISTINCT cl.phone_e164), "
    "max(cl.created_at) FROM consent_ledger cl "
    "WHERE cl.status = 'withdrawn' AND cl.purpose = :purpose "
    "AND cl.created_at > now() - make_interval(days => :days) "
    "GROUP BY day ORDER BY day DESC"
)


async def opt_outs(session: AsyncSession) -> list[BellItem]:
    rows = (
        await session.execute(_OPT_OUTS_SQL, {"purpose": OPTOUT_PURPOSE, "days": OPT_OUT_DAYS})
    ).all()
    return [
        BellItem(
            id=f"opt_out:{day.isoformat()}",
            kind="opt_out",
            title=(
                "1 person asked not to be called."
                if int(count) == 1
                else f"{int(count)} people asked not to be called."
            ),
            detail="They are on your do-not-call list now.",
            href="/do-not-call",
            occurred_at=last,
        )
        for day, count, last in rows
    ]


#: The moment the number passed either mark dates the item, so its later calls do not make it new.
_RINGS_OFTEN_SQL: Final = text(
    "SELECT day, count(*), sum(duration_s), "
    "min(started_at) FILTER (WHERE nth >= :calls OR talked >= :seconds) AS passed_at, "
    "(array_agg(id ORDER BY started_at DESC))[1] FROM ("
    "SELECT c.id, c.from_e164, c.duration_s, c.started_at, "
    "(c.started_at AT TIME ZONE 'Asia/Kolkata')::date AS day, "
    "row_number() OVER w AS nth, sum(c.duration_s) OVER w AS talked FROM calls c "
    "WHERE c.direction = 'inbound' AND NOT c.caller_id_hidden AND c.duration_s > 0 "
    "AND c.started_at > now() - interval '1 day' AND c.from_e164 IS NOT NULL "
    "AND NOT EXISTS (SELECT 1 FROM blocked_callers b WHERE b.phone_e164 = c.from_e164) "
    f"AND c.from_e164 NOT IN (SELECT o.phone FROM ({OWN_PHONES_SQL}) o) "
    "WINDOW w AS (PARTITION BY c.from_e164, (c.started_at AT TIME ZONE 'Asia/Kolkata')::date "
    "ORDER BY c.started_at, c.id)) x GROUP BY from_e164, day "
    "HAVING count(*) >= :calls OR sum(duration_s) >= :seconds "
    "ORDER BY passed_at DESC LIMIT 1"
)


async def rings_often(session: AsyncSession) -> list[BellItem]:
    row = (
        await session.execute(_RINGS_OFTEN_SQL, {"calls": OFTEN_CALLS, "seconds": OFTEN_SECONDS})
    ).first()
    if row is None:
        return []
    day, calls, seconds, passed_at, call_id = row
    return [
        BellItem(
            id=f"rings_often:{day.isoformat()}",
            kind="rings_often",
            title=(
                f"One number rang you {int(calls)} times in a day"
                if int(calls) >= OFTEN_CALLS
                else f"One number talked to you for {int(seconds) // 3600} hours in a day"
            ),
            detail="Look at its last call. You can stop answering this number there.",
            href=f"/calls/{call_id}",
            occurred_at=passed_at,
            tone="warning",
        )
    ]


#: Not somebody on the do-not-call list: they asked, and have since asked never to be rung.
_CALLBACK_ASKED_SQL: Final = text(
    "SELECT c.id FROM calls c WHERE c.id = ANY(:ids) "
    "AND (c.callback_requested IS TRUE OR c.outcome_tag = 'call_back_booked') "
    f"AND NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = {party_sql('c')})"
)


async def needs_you_split(session: AsyncSession, call_ids: list[UUID]) -> set[UUID]:
    """Of these "needs you" calls, the ones that are call-back requests."""
    if not call_ids:
        return set()
    rows = await session.execute(_CALLBACK_ASKED_SQL, {"ids": call_ids})
    return {UUID(str(r[0])) for r in rows}


__all__ = [
    "CALL_MILESTONES",
    "MILESTONE_DAYS",
    "BellItem",
    "milestones",
    "needs_you_split",
    "opt_outs",
    "posted",
    "reminders",
    "rings_often",
]
