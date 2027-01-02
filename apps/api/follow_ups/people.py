"""The people of Follow-ups: who needs the owner, who is next and when, who is waited for and whose
follow-up is over (D-1418, docs/FOLLOW-UPS.md "People first").

One person is one phone number, in exactly one of four views. Everything planned for them is read
together (`scheduled_callbacks`, `follow_up_runs`, `appointments`, a campaign's next try), worked
out by `upcoming` as it will really go, and the earliest is their next. One read makes the lists and
the counts, so a number on the page is the length of the list behind it.

Read in a fixed number of statements whatever the number of people, and one more for each running
campaign that has some of them. Never written from here.
"""

from __future__ import annotations

import hashlib
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import TextClause, text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import ist_wall_clock

from apps.api.appointments import messages as booking_messages
from apps.api.appointments import rules as booking_rules
from apps.api.appointments import settings as booking_settings
from apps.api.appointments.messages import ABOUT_NOW
from apps.api.callbacks.service import (
    ASKED_SQL,
    CAMPAIGN_PAUSED_RULE,
    CLIENT_SCHEDULE_PREFIX,
)
from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.scheduling import first_dial_not_before
from apps.api.campaigns.service import DEFAULT_RETRY_POLICY
from apps.api.compliance.consent import MESSAGING_CONSENT_VALIDITY_DAYS
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm.attention import WINDOW_DAYS
from apps.api.crm.lead_definition import REAL_CALL_SQL
from apps.api.crm.note_language import shown_note
from apps.api.crm.notes import SEEN_TO_KIND
from apps.api.crm.outcomes import normalise, unserved_sql
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import runner, standing, upcoming
from apps.api.follow_ups.endings import HOW_SQL, How
from apps.api.follow_ups.models import DECIDING_STARTER, MISSED, MISSED_CALL_STARTER
from apps.api.follow_ups.standing import ASKED_WAITS_SQL, their_time_sql
from apps.api.follow_ups.upcoming import By
from apps.api.ingest.lead_policy import load_plan
from apps.workers.redaction import redact

View = Literal["next", "needs_you", "waiting", "finished"]
VIEWS: Final[tuple[View, ...]] = get_args(View)
When = Literal["today", "later"]
Situation = Literal["new", "asked", "missed", "booked", "after", "deciding"]
SITUATIONS: Final[tuple[Situation, ...]] = get_args(Situation)
Source = Literal["follow_up", "call_back", "booking", "campaign"]
Purpose = Literal[
    "first_call",
    "try_again",
    "asked",
    "arranged",
    "step",
    "reminder",
    "late",
    "after",
    "new_time",
    "campaign",
]
NeedKind = Literal["call", "booking", "wrote", "undecided", "not_reached"]
WaitKind = Literal["colleague", "visit", "date", "paused", "release"]
#: How long a follow-up that ended is listed.
FINISHED_DAYS: Final = 30
PAGE_MAX: Final = 100


@dataclass(frozen=True, slots=True)
class FollowUpRef:
    id: UUID
    name: str


@dataclass(frozen=True, slots=True)
class CampaignRef:
    id: UUID
    name: str


@dataclass(frozen=True, slots=True)
class Thing:
    """One thing planned for a person, at the time it will really go."""

    source: Source
    by: By
    purpose: Purpose
    at: datetime
    #: What names this row and this moment of it (`token`).
    key: str
    situation: Situation | None = None
    follow_up: FollowUpRef | None = None
    agent_name: str | None = None
    template_id: UUID | None = None
    message: str | None = None
    callback_id: UUID | None = None
    run_id: UUID | None = None
    step_id: str | None = None
    appointment_id: UUID | None = None
    source_call_id: UUID | None = None
    #: The person asked for it or a booking needs it, so nothing comes before it.
    first: bool = False
    moved: upcoming.Moved | None = None
    #: It is due, so `at` is the moment of the read and no part of what names it.
    due: bool = False

    @property
    def token(self) -> str:
        at = "due" if self.due else self.at.isoformat()
        return hashlib.sha256(f"{self.key}|{at}".encode()).hexdigest()[:24]


@dataclass(frozen=True, slots=True)
class Need:
    kind: NeedKind
    at: datetime
    words: str | None = None
    call_id: UUID | None = None
    appointment_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class Waits:
    kind: WaitKind
    at: datetime | None = None
    by_name: str | None = None
    follow_up: FollowUpRef | None = None


@dataclass(frozen=True, slots=True)
class Ended:
    how: How
    at: datetime
    follow_up: FollowUpRef | None = None
    situation: Situation | None = None


@dataclass(slots=True)
class Row:
    """One person, in one view."""

    phone_e164: str
    lead_id: UUID | None = None
    name: str | None = None
    things: list[Thing] = field(default_factory=list)
    need: Need | None = None
    waits: Waits | None = None
    ended: Ended | None = None
    colleague: str | None = None
    #: What they said they want, or the business's note of their last call.
    words: str | None = None
    talked_at: datetime | None = None
    booking_at: datetime | None = None
    situations: set[Situation] = field(default_factory=set)
    follow_ups: set[UUID] = field(default_factory=set)
    facts: upcoming.Person | None = None
    #: A running campaign whose turn to call them for the first time has still to come. It may be
    #: before `next`, and nobody can say when.
    first_call_from: CampaignRef | None = None

    @property
    def next(self) -> Thing | None:
        return self.things[0] if self.things else None

    @property
    def view(self) -> View | None:
        if self.need is not None and self.colleague is None:
            return "needs_you"
        if self.things:
            return "next"
        if self.waits is not None:
            return "waiting"
        return "finished" if self.ended is not None else None


@dataclass(frozen=True, slots=True)
class People:
    world: upcoming.World
    rows: list[Row]
    _by_view: dict[View, list[Row]] = field(default_factory=dict)

    def of(self, view: View) -> list[Row]:
        """The people of one view, in its order. Sorted once: every count asks as well."""
        if not self._by_view:
            self._by_view.update({one: [] for one in VIEWS})
            for row in self.rows:
                if row.view is not None:
                    self._by_view[row.view].append(row)
            for rows in self._by_view.values():
                rows.sort(key=_order)
        return self._by_view[view]


def situation_of(starter: str | None, trigger: d.AnyTrigger) -> Situation | None:
    """Which of the six a Follow-up is, from what starts it; None for one of its own kind."""
    if isinstance(trigger, d.NewLeadTrigger):
        return "new"
    if starter == DECIDING_STARTER or (
        isinstance(trigger, d.CallEndedTrigger) and trigger.answers is not None
    ):
        return "deciding"
    if isinstance(trigger, d.CallEndedTrigger) and (
        starter == MISSED_CALL_STARTER
        or (trigger.calls == "inbound" and trigger.outcomes == [MISSED])
    ):
        return "missed"
    return None


# --- the account ------------------------------------------------------------------------------


async def world_of(session: AsyncSession, *, now: datetime) -> upcoming.World:
    from apps.api.crm.swipe import connected_account

    account = await connected_account(session)
    approved = (
        (
            await session.execute(
                text(
                    "SELECT id, name FROM whatsapp_templates "
                    "WHERE account_id = :aid AND status = 'approved'"
                ),
                {"aid": account.id},
            )
        ).all()
        if account is not None
        else []
    )
    return upcoming.World(
        now=now,
        hours=await load_plan(session),
        quiet=standing.quiet_hours(),
        connected=account is not None,
        messages={UUID(str(row[0])): str(row[1]) for row in approved},
        new_people_again=get_settings().client_new_lead_retry_on,
    )


# --- what is planned --------------------------------------------------------------------------

_RUNS_SQL: Final = text(
    "SELECT r.id, r.phone_e164, r.lead_id, r.follow_up_id, f.name, f.status AS follow_up_status, "
    "f.starter, r.version_id, r.status, r.step_id, r.wake_at, r.waiting_call_id, r.last_call_id, "
    "r.attempt, r.started_at, k.business_outcome, k.outcome_tag, "
    "k.insights ->> 'outcome' AS insight, k.status = 'completed' AS reached, "
    "EXISTS (SELECT 1 FROM follow_up_run_events e WHERE e.run_id = r.id "
    "  AND ((e.kind = 'call' AND e.result = 'answered') "
    "    OR (e.kind = 'whatsapp' AND e.result = 'sent'))) AS contacted, "
    "EXISTS (SELECT 1 FROM lead_call_holds h WHERE h.lead_id = r.lead_id AND h.status = 'held') "
    "  AS held, "
    # Another request of theirs is not held by the time they named for the first one.
    f"{their_time_sql('r.id', 'r.phone_e164')} AS their_time "
    "FROM follow_up_runs r JOIN follow_ups f ON f.id = r.follow_up_id "
    "LEFT JOIN calls k ON k.id = r.last_call_id "
    "WHERE r.status IN ('running', 'waiting') AND (CAST(:phone AS text) IS NULL "
    "OR r.phone_e164 = :phone)"
)
_CALLBACKS_SQL: Final = text(
    "SELECT s.id, s.phone_e164, s.lead_id, s.source_execution_id AS key, s.source_call_id, "
    "s.status, greatest(s.requested_at, coalesce(s.next_attempt_at, s.requested_at)) AS at, "
    "s.last_refusal_rule = :paused AS campaign_paused, s.note, a.name AS agent_name, "
    f"{ASKED_SQL} AS asked, {ASKED_WAITS_SQL} AS comes_first "
    "FROM scheduled_callbacks s JOIN agents a ON a.id = s.agent_id "
    "LEFT JOIN calls k ON k.id = s.last_call_id "
    # One whose call is over reads `dialing` until the next tick.
    "WHERE (s.status = 'scheduled' OR (s.status = 'dialing' AND coalesce(k.status, 'queued') IN "
    "  ('queued', 'ringing', 'in_progress'))) AND (CAST(:phone AS text) IS NULL "
    "OR s.phone_e164 = :phone)"
)
#: Bookings still to come, asking for something, or with a call or message planned.
_BOOKINGS_SQL: Final = text(
    "SELECT a.id, a.phone_e164, a.lead_id, a.name, a.starts_at, a.state, a.version, a.call_kind, "
    "a.call_attempt, a.next_call_at, a.no_call_reason, a.no_whatsapp, a.updated_at, "
    "EXISTS (SELECT 1 FROM appointment_messages m WHERE m.appointment_id = a.id "
    f"  AND m.kind = 'reminder' AND {ABOUT_NOW}) AS reminded_in_writing "
    "FROM appointments a WHERE a.phone_e164 IS NOT NULL "
    "AND (a.next_call_at IS NOT NULL OR (a.starts_at > :now AND a.state NOT IN "
    "  ('cancelled', 'arrived')) OR a.no_call_reason = :not_reached) "
    "AND (CAST(:phone AS text) IS NULL OR a.phone_e164 = :phone)"
)
#: Everybody on a running campaign its dispatcher may still claim, as its claim reads them.
_CAMPAIGN_TRIES_SQL: Final = text(
    "SELECT cc.phone_e164, cc.next_attempt_at AS at, c.id AS campaign_id, c.name, "
    "ag.name AS agent_name, cc.attempts, cc.form_asked_at IS NOT NULL AS asked, "
    f"{effective_hours_sql('c')} AS hours "
    "FROM campaigns c JOIN campaign_contacts cc ON cc.campaign_id = c.id "
    "JOIN agents ag ON ag.id = c.agent_id "
    "WHERE c.status = 'running' AND c.archived_at IS NULL AND cc.status = 'pending' "
    "AND cc.included AND cc.phone_e164 = ANY(:phones) "
    "AND (cc.call_before IS NULL OR cc.call_before > :now) "
    "AND cc.attempts < coalesce(CAST(c.retry_policy ->> 'max_attempts' AS integer), :tries) "
    "ORDER BY c.created_at, c.id"
)

# --- who they are -----------------------------------------------------------------------------

_LEADS_SQL: Final = text(
    "SELECT DISTINCT ON (l.phone_e164) l.phone_e164, l.id, l.name, l.data, l.status, "
    "CASE WHEN l.handed_at IS NOT NULL THEN u.name END AS colleague, "
    "l.handed_at IS NOT NULL AND u.id IS NOT NULL AS handed "
    "FROM leads l LEFT JOIN memberships m ON m.user_id = l.assigned_to "
    "LEFT JOIN users u ON u.id = m.user_id "
    "WHERE l.phone_e164 = ANY(:phones) AND l.deleted_at IS NULL "
    "ORDER BY l.phone_e164, l.handed_at IS NULL, l.updated_at DESC, l.id"
)
_STANDING_SQL: Final = text(
    "SELECT p.phone, EXISTS (SELECT 1 FROM dnc_list n WHERE n.phone_e164 = p.phone) AS never, "
    "w.status = 'granted' AND w.captured_at > :agreed_since AS agreed, c.status AS call_status, "
    "c.expires_at AS call_until FROM unnest(CAST(:phones AS text[])) AS p(phone) "
    "LEFT JOIN LATERAL (SELECT status, captured_at FROM consent_ledger "
    "  WHERE tenant_id = :tid AND phone_e164 = p.phone AND purpose = 'messaging' "
    "  ORDER BY captured_at DESC, created_at DESC LIMIT 1) w ON true "
    "LEFT JOIN LATERAL (SELECT status, expires_at FROM consent_ledger "
    "  WHERE tenant_id = :tid AND phone_e164 = p.phone AND purpose = 'callback' "
    "  ORDER BY captured_at DESC, id DESC LIMIT 1) c ON true"
)
_HAD_SQL: Final = text(
    "SELECT l.phone_e164, e.payload ->> 'template' FROM leads l JOIN lead_events e "
    "ON e.lead_id = l.id JOIN follow_ups f ON e.actor = 'follow-up:' || f.id::text "
    "WHERE l.phone_e164 = ANY(:phones) AND f.starter = :deciding AND e.type = 'notification' "
    "AND e.payload ->> 'status' = 'sent'"
)

# --- who needs the owner, and whose follow-up is over -------------------------------------------

#: The person on the call `c`.
_PARTY: Final = "CASE WHEN c.direction = 'outbound' THEN c.to_e164 ELSE c.from_e164 END"
_NEEDS_CALL_SQL: Final = text(
    "SELECT DISTINCT ON (phone) phone, id, at, words FROM (SELECT "
    f"coalesce(l.phone_e164, {_PARTY}) AS phone, c.id, c.created_at AS at, "
    f"{shown_note('c', 'next_step')} AS words FROM calls c "
    "LEFT JOIN leads l ON l.id = c.lead_id AND l.deleted_at IS NULL "
    "WHERE (c.outcome_tag = 'needs_you' OR c.follow_up_state = 'needs_you') "
    f"AND c.follow_up_state IS DISTINCT FROM 'resolved' AND {REAL_CALL_SQL} "
    "AND c.created_at > :since) n WHERE phone IS NOT NULL "
    "AND (CAST(:phone AS text) IS NULL OR phone = :phone) ORDER BY phone, at DESC, id DESC"
)
#: They asked for a call, every try of it rang out, and nobody has talked with them since.
_NOT_REACHED_SQL: Final = text(
    "SELECT DISTINCT ON (s.phone_e164) s.phone_e164 AS phone, s.settled_at AS at, s.source_call_id "
    "FROM scheduled_callbacks s JOIN calls k ON k.id = s.last_call_id "
    f"WHERE s.status = 'completed' AND s.settled_at > :since AND {ASKED_SQL} "
    "AND k.status IN ('no_answer', 'busy', 'voicemail') "
    "AND (CAST(:phone AS text) IS NULL OR s.phone_e164 = :phone) "
    "AND NOT EXISTS (SELECT 1 FROM calls m WHERE m.id = s.source_call_id "
    "  AND m.follow_up_state = 'resolved') "
    "AND NOT EXISTS (SELECT 1 FROM follow_up_run_events h JOIN follow_up_runs r ON r.id = h.run_id "
    "  WHERE r.phone_e164 = s.phone_e164 AND h.kind = 'handled' AND h.at > s.settled_at) "
    "AND NOT EXISTS (SELECT 1 FROM lead_events t JOIN leads l ON l.id = t.lead_id "
    "  WHERE l.phone_e164 = s.phone_e164 AND t.type = 'note' "
    f"  AND t.payload ->> 'kind' = '{SEEN_TO_KIND}' AND t.created_at > s.settled_at) "
    "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks w WHERE w.phone_e164 = s.phone_e164 "
    "  AND w.created_at >= s.settled_at) "
    "ORDER BY s.phone_e164, s.settled_at DESC, s.id"
)
#: Runs over lately, the last of each person first, with what would take them off "Needs you".
_ENDED_SQL: Final = text(
    "SELECT DISTINCT ON (r.phone_e164) r.phone_e164 AS phone, r.id, r.lead_id, r.follow_up_id, "
    "f.name, f.starter, r.version_id, v.trigger, r.end_reason, r.ended_at, "
    "EXISTS (SELECT 1 FROM follow_up_run_events h WHERE h.run_id = r.id AND h.kind = 'handled') "
    "  AS handled, "
    f"{HOW_SQL} AS how, "
    "(SELECT l.status FROM leads l WHERE l.id = r.lead_id) AS stage "
    "FROM follow_up_runs r JOIN follow_ups f ON f.id = r.follow_up_id "
    "JOIN follow_up_versions v ON v.id = r.version_id "
    "WHERE r.status IN ('done', 'stopped') AND r.ended_at > :since "
    "AND r.end_reason <> 'lead_erased' "
    "AND (CAST(:phone AS text) IS NULL OR r.phone_e164 = :phone) "
    "ORDER BY r.phone_e164, r.ended_at DESC, r.id DESC"
)
#: When each of these people last talked with the business.
_TALKED_SQL: Final = text(
    "SELECT phone, max(at) AS at FROM (SELECT k.to_e164 AS phone, k.created_at AS at FROM calls k "
    f"WHERE k.to_e164 = ANY(:phones) AND k.status = 'completed' AND NOT {unserved_sql('k')} "
    "UNION ALL SELECT k.from_e164, k.created_at FROM calls k "
    f"WHERE k.from_e164 = ANY(:phones) AND k.status = 'completed' AND NOT {unserved_sql('k')}) t "
    "GROUP BY phone"
)
#: Their last conversation: when it was, and what was noted of it. By each of the two indexes of a
#: number on a call, never by one condition over both, which reads every call of the account.
_LAST_TALK_SQL: Final = text(
    "SELECT p.phone, k.at, k.words FROM unnest(CAST(:phones AS text[])) AS p(phone) "
    "JOIN LATERAL (SELECT c.created_at AS at, "
    f"coalesce(ce.campaign_answer ->> 'why', {shown_note('c', 'next_step')}) AS words "
    "FROM (SELECT t.id FROM calls t WHERE t.to_e164 = p.phone UNION "
    "  SELECT f.id FROM calls f WHERE f.from_e164 = p.phone) theirs "
    "JOIN calls c ON c.id = theirs.id LEFT JOIN call_extractions ce ON ce.call_id = c.id "
    f"WHERE c.status = 'completed' AND {REAL_CALL_SQL} "
    "ORDER BY c.created_at DESC, c.id DESC LIMIT 1) k ON true"
)


# --- putting it together ------------------------------------------------------------------------


@dataclass(slots=True)
class _Reading:
    session: AsyncSession
    world: upcoming.World
    now: datetime
    phone: str | None
    rows: dict[str, Row] = field(default_factory=dict)
    versions: dict[UUID, runner.LiveFollowUp] = field(default_factory=dict)

    def row(self, phone: str, lead_id: UUID | None = None) -> Row:
        found = self.rows.setdefault(phone, Row(phone))
        found.lead_id = found.lead_id or lead_id
        return found

    async def all(self, sql: TextClause, **params: Any) -> Sequence[Any]:
        return (await self.session.execute(sql, params)).all()


async def read(
    session: AsyncSession, *, tenant_id: UUID, now: datetime | None = None, phone: str | None = None
) -> People:
    """Everybody the page speaks of, or the one with this number."""
    moment = now or datetime.now(UTC)
    it = _Reading(session, await world_of(session, now=moment), moment, phone)
    runs = await it.all(_RUNS_SQL, phone=phone)
    backs = await it.all(_CALLBACKS_SQL, phone=phone, paused=CAMPAIGN_PAUSED_RULE)
    bookings = await it.all(
        _BOOKINGS_SQL, phone=phone, now=moment, not_reached=booking_rules.NOT_REACHED
    )
    for one in (*runs, *backs, *bookings):
        it.row(str(one.phone_e164), one.lead_id)
    await _needs(it, bookings)
    await _ended(it)
    if phone is not None:
        it.row(phone)
    writes = [str(one.phone_e164) for one in runs if one.starter == DECIDING_STARTER]
    await _who(it, tenant_id=tenant_id, backs=backs, written_to=writes)
    await _versions(it, runs)
    resolved = await booking_settings.resolve(session, tenant_id=tenant_id)
    _from_callbacks(it, backs, runs)
    _from_runs(it, runs)
    _from_bookings(it, bookings, resolved)
    await _from_campaigns(it)
    for row in it.rows.values():
        _settle(row, now=moment)
    return People(it.world, [row for row in it.rows.values() if row.view is not None])


async def stranger(
    session: AsyncSession, *, tenant_id: UUID, now: datetime, phone: str, world: upcoming.World
) -> tuple[Row, upcoming.Person]:
    """Where somebody stands for whom nothing is planned and nothing has been."""
    it = _Reading(session, world, now, phone)
    row = it.row(phone)
    await _who(it, tenant_id=tenant_id, backs=(), written_to=[phone])
    await _from_campaigns(it)
    _settle(row, now=now)
    assert row.facts is not None
    return row, row.facts


async def _needs(it: _Reading, bookings: Sequence[Any]) -> None:
    since = it.now - timedelta(days=WINDOW_DAYS)
    for one in await it.all(_NOT_REACHED_SQL, phone=it.phone, since=since):
        it.row(str(one.phone)).need = Need("not_reached", one.at, call_id=one.source_call_id)
    for one in await it.all(_NEEDS_CALL_SQL, phone=it.phone, since=since):
        words = redact(one.words).text.strip() if one.words else None
        it.row(str(one.phone)).need = Need("call", one.at, words or None, call_id=one.id)
    for one in bookings:
        ahead = one.starts_at > it.now or one.no_call_reason == booking_rules.NOT_REACHED
        if ahead and booking_rules.needs_owner(one.state, one.no_call_reason):
            it.row(str(one.phone_e164)).need = Need(
                "booking", one.updated_at, appointment_id=one.id
            )


async def still_not_reached(session: AsyncSession, phone: str, *, now: datetime) -> bool:
    """They asked for a call nobody picked up, and nothing says that somebody has seen to it."""
    since = now - timedelta(days=WINDOW_DAYS)
    found = await session.execute(_NOT_REACHED_SQL, {"phone": phone, "since": since})
    return found.first() is not None


async def _ended(it: _Reading) -> None:
    found = await it.all(_ENDED_SQL, phone=it.phone, since=it.now - timedelta(days=FINISHED_DAYS))
    open_still: dict[str, Any] = {}
    situations: dict[UUID, Situation | None] = {}
    for one in found:
        if one.version_id not in situations:
            situations[one.version_id] = situation_of(one.starter, d.load_trigger(one.trigger))
        row = it.row(str(one.phone), one.lead_id)
        row.ended = Ended(
            one.how,
            one.ended_at,
            FollowUpRef(one.follow_up_id, one.name),
            situations[one.version_id],
        )
        for_the_owner = one.end_reason == "replied" or (
            one.starter == DECIDING_STARTER and one.end_reason == "finished"
        )
        seen_to = one.handled or one.how == "booked" or one.stage in ("won", "lost")
        if for_the_owner and not seen_to and row.need is None:
            open_still[str(one.phone)] = one
    if not open_still:
        return
    talked = {str(p): at for p, at in await it.all(_TALKED_SQL, phones=list(open_still))}
    for phone, one in open_still.items():
        since = talked.get(phone)
        if since is None or since <= one.ended_at:
            kind: NeedKind = "wrote" if one.end_reason == "replied" else "undecided"
            it.rows[phone].need = Need(kind, one.ended_at)


async def _who(
    it: _Reading, *, tenant_id: UUID, backs: Sequence[Any], written_to: Sequence[str]
) -> None:
    """Who they are and how they stand. `written_to`: those "Still deciding" is with, whose earlier
    messages matter."""
    phones = list(it.rows)
    if not phones:
        return
    asked: dict[str, datetime] = {}
    for one in backs:
        if one.comes_first:
            phone = str(one.phone_e164)
            asked[phone] = min(one.at, asked.get(phone, one.at))
    leads = {str(one.phone_e164): one for one in await it.all(_LEADS_SQL, phones=phones)}
    agreed_since = it.now - timedelta(days=MESSAGING_CONSENT_VALIDITY_DAYS)
    stand = await it.all(_STANDING_SQL, phones=phones, tid=tenant_id, agreed_since=agreed_since)
    heard = await standing.last_heard(it.session, phones, since=it.now - it.world.quiet)
    had: dict[str, set[str]] = {}
    if written_to:
        sent = await it.all(_HAD_SQL, phones=list(written_to), deciding=DECIDING_STARTER)
        for phone, name in sent:
            had.setdefault(str(phone), set()).add(str(name))
    for one in stand:
        phone = str(one.phone)
        row, lead = it.rows[phone], leads.get(phone)
        if lead is not None:
            row.lead_id, row.name = lead.id, " ".join((lead.name or "").split()) or None
            if lead.handed:
                row.colleague = str(lead.colleague or "")
        row.facts = upcoming.Person(
            phone_e164=phone,
            data=lead.data if lead is not None and isinstance(lead.data, dict) else {},
            never=bool(one.never),
            call_refused=one.call_status not in (None, "granted"),
            call_until=one.call_until if one.call_status == "granted" else None,
            agreed_to_whatsapp=bool(one.agreed),
            asked_at=asked.get(phone),
            heard_at=heard.get(phone),
            had=frozenset(had.get(phone, ())),
        )


async def with_last_talk(session: AsyncSession, rows: Sequence[Row]) -> None:
    """Add when these people last talked with the business and what was noted of it. For the ones
    about to be shown: no count and no order rests on it."""
    if not rows:
        return
    by_phone = {row.phone_e164: row for row in rows}
    for one in await session.execute(_LAST_TALK_SQL, {"phones": list(by_phone)}):
        row = by_phone[str(one.phone)]
        row.talked_at = one.at
        if row.words is None and one.words:
            row.words = redact(str(one.words)).text.strip() or None


async def _versions(it: _Reading, runs: Sequence[Any]) -> None:
    ids = list({one.version_id for one in runs})
    if not ids:
        return
    for one in await it.all(
        text(
            "SELECT follow_up_id, id, trigger, steps, settings FROM follow_up_versions "
            "WHERE id = ANY(:ids)"
        ),
        ids=ids,
    ):
        it.versions[one.id] = runner.LiveFollowUp(
            id=one.follow_up_id,
            version_id=one.id,
            trigger=d.load_trigger(one.trigger),
            steps=d.load_steps(one.steps),
            settings=d.load_settings(one.settings),
        )


def came(trigger: d.AnyTrigger, *, contacted: bool) -> bool:
    """Nobody has reached them yet, and they turned to the business themselves."""
    return not contacted and (
        isinstance(trigger, d.NewLeadTrigger)
        or (isinstance(trigger, d.CallEndedTrigger) and trigger.outcomes == [MISSED])
    )


def _from_callbacks(it: _Reading, backs: Sequence[Any], runs: Sequence[Any]) -> None:
    by_run = {one.id: one for one in runs}
    for one in backs:
        row = it.rows[str(one.phone_e164)]
        assert row.facts is not None
        now_on = one.status == "dialing"
        if one.campaign_paused:
            row.waits = row.waits or Waits("paused")
            continue
        common: dict[str, Any] = {
            "by": "call",
            "agent_name": one.agent_name,
            "callback_id": one.id,
            "source_call_id": one.source_call_id,
            "key": f"callback:{one.id}",
        }
        key = str(one.key)
        ref = runner.parse_callback_key(key)
        if key.startswith("appointment:"):
            kind = key.split(":")[3]
            row.things.append(
                Thing(
                    source="booking",
                    purpose=kind,  # type: ignore[arg-type]
                    situation="booked" if kind in ("reminder", "new_time") else "after",
                    at=max(one.at, it.now),
                    first=True,
                    **common,
                )
            )
            continue
        if ref is not None:
            run = by_run.get(ref.run_id)
            if run is None or run.follow_up_status != "live" or run.step_id != ref.step_id:
                continue
            version = it.versions[run.version_id]
            first_word = came(version.trigger, contacted=run.contacted)
            facts = replace(row.facts, asked_at=run.their_time)
            found = upcoming.call_time(it.world, facts, one.at, quiet=not first_word)
            if found is None or (upcoming.call_refused(row.facts, found[0]) and not now_on):
                continue
            row.things.append(
                Thing(
                    source="follow_up",
                    purpose="try_again" if ref.attempt else "first_call" if first_word else "step",
                    situation=situation_of(run.starter, version.trigger),
                    follow_up=FollowUpRef(run.follow_up_id, run.name),
                    at=one.at if now_on else found[0],
                    moved=found[1],
                    run_id=run.id,
                    step_id=ref.step_id,
                    **common,
                )
            )
            continue
        arranged = key.startswith(CLIENT_SCHEDULE_PREFIX)
        at = one.at if now_on else max(booking_rules.next_open(one.at), it.now)
        if not now_on and upcoming.call_refused(row.facts, at):
            continue
        row.things.append(
            Thing(
                source="call_back",
                purpose="arranged" if arranged else "first_call" if not one.asked else "asked",
                situation="asked" if one.asked else None if arranged else "new",
                at=at,
                first=bool(one.asked),
                **common,
            )
        )
        if one.asked and one.note:
            row.words = redact(str(one.note)).text.strip() or None


def _from_runs(it: _Reading, runs: Sequence[Any]) -> None:
    booked = {thing.run_id for row in it.rows.values() for thing in row.things}
    for one in runs:
        row = it.rows[str(one.phone_e164)]
        assert row.facts is not None
        version = it.versions[one.version_id]
        named = FollowUpRef(one.follow_up_id, one.name)
        situation = situation_of(one.starter, version.trigger)
        row.follow_ups.add(one.follow_up_id)
        if situation is not None:
            row.situations.add(situation)
        if one.id in booked:
            continue
        if one.follow_up_status != "live":
            row.waits = row.waits or Waits("paused", follow_up=named)
            continue
        if one.held:
            row.waits = Waits("release", follow_up=named)
            continue
        if one.wake_at is None and one.status != "running":
            # On a call, or its end is being read: what follows is known in a moment.
            continue
        facts = replace(row.facts, asked_at=one.their_time)
        moment = upcoming.next_contact(it.world, facts, journey_of(one, version, now=it.now))
        if moment is None or moment.by is None:
            step = d.step_by_id(version.steps, one.step_id)
            if isinstance(step, d.WaitStep) and step.until_field is not None:
                row.waits = row.waits or Waits("date", one.wake_at, follow_up=named)
            continue
        template = moment.step.template_id if isinstance(moment.step, d.WhatsAppStep) else None
        first_word = came(version.trigger, contacted=one.contacted)
        row.things.append(
            Thing(
                source="follow_up",
                by=moment.by,
                purpose="first_call" if moment.by == "call" and first_word else "step",
                at=moment.at,
                key=f"run:{one.id}:{moment.step.id}:{one.attempt}",
                situation=situation,
                follow_up=named,
                template_id=template,
                message=None if template is None else it.world.messages.get(template),
                run_id=one.id,
                step_id=moment.step.id,
                moved=moment.moved,
            )
        )


def journey_of(run: Any, version: runner.LiveFollowUp, *, now: datetime) -> upcoming.Journey:
    """Where a live run stands, for `upcoming.walk`."""
    step = d.step_by_id(version.steps, run.step_id)
    outcomes: tuple[str, ...] = ()
    if run.last_call_id is not None:
        found = (run.business_outcome, normalise(run.outcome_tag), run.insight)
        outcomes = tuple(key for key in found if key) or ("other",)
    return upcoming.Journey(
        steps=version.steps,
        trigger=version.trigger,
        settings=version.settings,
        started_at=run.started_at,
        step_id=run.step_id,
        at=max(run.wake_at or now, now),
        under_way=isinstance(step, d.WaitStep) and run.wake_at is not None and run.wake_at > now,
        attempt=run.attempt if isinstance(step, d.CallStep) else 0,
        outcomes=outcomes,
        follows_call=run.last_call_id is not None,
        they_came=came(version.trigger, contacted=run.contacted),
        once_only=run.starter == DECIDING_STARTER,
    )


def _from_bookings(
    it: _Reading, bookings: Sequence[Any], resolved: booking_settings.Resolved
) -> None:
    for one in bookings:
        row = it.rows[str(one.phone_e164)]
        ahead = one.starts_at > it.now and one.state not in ("cancelled", "arrived")
        if ahead:
            row.booking_at = min(one.starts_at, row.booking_at or one.starts_at)
            row.situations.add("booked")
            if row.waits is None or row.waits.kind != "release":
                row.waits = Waits("visit", row.booking_at)
        if one.next_call_at is None or one.call_kind is None:
            continue
        last = _written(one.updated_at) if one.reminded_in_writing else None
        by = booking_messages.goes_by(
            one.call_kind, resolved.figures, last, writes=_writes(it, row, one)
        )
        if by is None or not resolved.shown:
            continue
        after = one.call_kind in ("late", "after")
        row.things.append(
            Thing(
                source="booking",
                by=by,
                purpose=one.call_kind,
                at=max(one.next_call_at, it.now),
                key=f"booking:{one.id}:{one.version}:{one.call_kind}:{one.call_attempt}",
                situation="after" if after else "booked",
                appointment_id=one.id,
                first=True,
            )
        )
        row.situations.add("after" if after else "booked")


def _writes(it: _Reading, row: Row, booking: Any) -> bool:
    """Whether a WhatsApp of a booking would reach them, as its sender will ask."""
    assert row.facts is not None
    return it.world.connected and row.facts.agreed_to_whatsapp and not booking.no_whatsapp


def _written(at: datetime) -> booking_messages.Sent:
    return booking_messages.Sent(UUID(int=0), "reminder", "sent", at, None, None)


async def _from_campaigns(it: _Reading) -> None:
    """What the running campaigns have planned for the people of this page, or the one asked for.

    A campaign's own people are listed on its page and never here, or one list of thousands would
    be everybody there is. But for somebody who is here, whatever a campaign does comes into what is
    next: a try whose time is known, because it was tried before or waits for something, at that
    time; and a first call, which has no time but its turn on the list, as `first_call_from`."""
    phones = [
        phone
        for phone, row in it.rows.items()
        if phone == it.phone or row.things or row.waits is not None
    ]
    if not phones:
        return
    tries = await it.all(
        _CAMPAIGN_TRIES_SQL,
        phones=phones,
        now=it.now,
        tries=DEFAULT_RETRY_POLICY["max_attempts"],
    )
    by_campaign: dict[UUID, list[Any]] = {}
    for one in tries:
        by_campaign.setdefault(one.campaign_id, []).append(one)
    for campaign_id, waiting in by_campaign.items():
        holds = await standing.campaign_holds(
            it.session,
            campaign_id=campaign_id,
            phones={str(one.phone_e164) for one in waiting},
            came={str(one.phone_e164) for one in waiting if one.asked and not one.attempts},
            now=it.now,
        )
        for one in waiting:
            _from_campaign(it, one, holds.get(str(one.phone_e164)))


def _from_campaign(it: _Reading, one: Any, hold: standing.Hold | None) -> None:
    row = it.rows[str(one.phone_e164)]
    assert row.facts is not None
    due = max(one.at or it.now, it.now)
    if hold is not None and hold.until > due:
        due = hold.until
    elif one.at is None:
        if row.first_call_from is None and not upcoming.call_refused(row.facts, it.now):
            row.first_call_from = CampaignRef(one.campaign_id, one.name)
        return
    else:
        hold = None
    at = first_dial_not_before(due, one.hours, it.world.hours.holidays)
    if upcoming.call_refused(row.facts, at):
        return
    row.things.append(
        Thing(
            source="campaign",
            by="call",
            purpose="campaign",
            at=at,
            key=f"campaign:{one.campaign_id}",
            agent_name=one.agent_name,
            moved="hours" if at > due else None if hold is None else hold.why,
        )
    )


def _settle(row: Row, *, now: datetime) -> None:
    """Put what is planned in order, and take away what will not happen."""
    for thing in row.things:
        if thing.situation is not None:
            row.situations.add(thing.situation)
    if row.colleague is not None:
        if row.things or row.waits is not None:
            row.waits = Waits("colleague", by_name=row.colleague or None)
        row.things, row.first_call_from = [], None
        return
    row.things = [replace(thing, due=thing.at <= now) for thing in row.things]
    row.things.sort(key=lambda thing: (thing.at, not thing.first, thing.key))


def _order(row: Row) -> tuple[datetime, str]:
    """Soonest first; what needs the owner and what is over, latest first."""
    thing = row.next
    if row.view == "next" and thing is not None:
        return thing.at, row.phone_e164
    if row.view == "waiting":
        assert row.waits is not None
        return row.waits.at or datetime.max.replace(tzinfo=UTC), row.phone_e164
    at = row.need.at if row.view == "needs_you" and row.need is not None else None
    at = at or (row.ended.at if row.ended is not None else datetime.min.replace(tzinfo=UTC))
    # Mirrored round a fixed point, so one ascending order and one cursor serve every view.
    return _MIRROR - (at - _MIRROR), row.phone_e164


_MIRROR: Final = datetime(2100, 1, 1, tzinfo=UTC)


# --- counting and paging --------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Counts:
    needs_you: int
    today: int
    today_calls: int
    today_messages: int
    later: int
    waiting: int
    finished: int
    finished_booked: int


def is_today(at: datetime, now: datetime) -> bool:
    return ist_wall_clock(at).date() <= ist_wall_clock(now).date()


def counted(people: People) -> Counts:
    upcoming_now = [row.next for row in people.of("next") if row.next is not None]
    today = [thing for thing in upcoming_now if is_today(thing.at, people.world.now)]
    finished = people.of("finished")
    return Counts(
        needs_you=len(people.of("needs_you")),
        today=len(today),
        today_calls=sum(thing.by == "call" for thing in today),
        today_messages=sum(thing.by == "whatsapp" for thing in today),
        later=len(upcoming_now) - len(today),
        waiting=len(people.of("waiting")),
        finished=len(finished),
        finished_booked=sum(
            row.ended is not None and row.ended.how == "booked" for row in finished
        ),
    )


def chosen(
    people: People,
    view: View,
    *,
    when: When | None = None,
    situation: Situation | None = None,
    follow_up_id: UUID | None = None,
    how: How | None = None,
) -> list[Row]:
    found = people.of(view)
    if when is not None and view == "next":
        found = [
            row
            for row in found
            if row.next is not None and is_today(row.next.at, people.world.now) == (when == "today")
        ]
    if situation is not None:
        found = [row for row in found if situation in _situations(row)]
    if follow_up_id is not None:
        found = [row for row in found if follow_up_id in _follow_ups(row)]
    if how is not None and view == "finished":
        found = [row for row in found if row.ended is not None and row.ended.how == how]
    return found


def _situations(row: Row) -> set[Situation]:
    if row.view == "finished" and row.ended is not None:
        return set() if row.ended.situation is None else {row.ended.situation}
    return row.situations


def _follow_ups(row: Row) -> set[UUID]:
    ended = row.ended.follow_up if row.view == "finished" and row.ended is not None else None
    return row.follow_ups if ended is None else {ended.id}


def people_in(people: People, situations: Iterable[Situation]) -> Mapping[Situation, int]:
    """How many are in each situation now: the length of its list over next and waiting."""
    here: Collection[Row] = [*people.of("next"), *people.of("waiting")]
    return {one: sum(one in row.situations for row in here) for one in situations}


def page(rows: Sequence[Row], *, cursor: str | None, limit: int) -> tuple[list[Row], str | None]:
    """One page after `cursor`, which names the place and not a count, so somebody who leaves the
    list between two pages hides nobody."""
    after = None if cursor is None else _place(cursor)
    rest = [row for row in rows if after is None or _key(row) > after]
    shown = rest[:limit]
    return shown, "|".join(_key(shown[-1])) if len(rest) > len(shown) and shown else None


def _key(row: Row) -> tuple[str, str]:
    at, phone = _order(row)
    return at.astimezone(UTC).isoformat(timespec="microseconds"), _blind(phone)


def _blind(phone: str) -> str:
    """A place in the order that is not the person's number, which a link would carry away."""
    return hashlib.sha256(phone.encode()).hexdigest()[:16]


def _place(cursor: str) -> tuple[str, str]:
    at, _, rest = cursor.partition("|")
    try:
        datetime.fromisoformat(at)
    except ValueError as exc:
        raise ProblemError(
            kind="validation",
            code="cursor_invalid",
            title="That page link is not valid",
            detail="Reload the list.",
        ) from exc
    return at, rest


__all__ = [
    "FINISHED_DAYS",
    "PAGE_MAX",
    "SITUATIONS",
    "VIEWS",
    "Counts",
    "Ended",
    "FollowUpRef",
    "Need",
    "People",
    "Row",
    "Situation",
    "Thing",
    "View",
    "Waits",
    "When",
    "came",
    "chosen",
    "counted",
    "is_today",
    "journey_of",
    "page",
    "people_in",
    "read",
    "situation_of",
    "still_not_reached",
    "stranger",
    "with_last_talk",
    "world_of",
]
