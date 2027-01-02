"""A campaign's people after its calls, in the groups somebody acts on (D-1413).

Everybody on the list is in exactly one of four groups, so the four add up to the list. A person
whose answer we never learned is among the undecided under the reason "not clear", which is counted
beside them: it is in no headline, in nothing left to call and in no action on a whole group.

WHICH CALL COUNTS. The latest answered call with a clear answer; a later one that was not clear
leaves it standing. What the business did by hand, a move or a result, wins until an answered call
made after it.

WHAT A CALL SAYS. Facts first: a request not to be called, a booking or the business's own goal
outcome made on the call, a fault of ours that cut it, a hang-up before the offer. Otherwise the
after-call reading's answer (`whyb_shared.call_answer`). A call read before that was asked is
placed by what its reading already holds, a refusal, a goal met or the business's own outcome, and
is not clear without one: no old call is read again.

Everything is worked out in one statement under the caller's RLS session, so a count and the list
behind it cannot disagree. Words of a person are quoted from the redacted transcript only.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from importlib import resources
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.business_outcomes import PAST_STARTING_OUTCOMES, STARTING_OUTCOMES
from whyb_shared.calling_window import ist_wall_clock

from apps.api.agents.call_outcomes import outcomes_in_use
from apps.api.callbacks.service import AGAIN_PREFIX
from apps.api.campaigns import answer_reasons
from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.results import _OUTCOME_SQL
from apps.api.campaigns.scheduling import first_dial_not_before
from apps.api.campaigns.service import ON_THE_LIST_SQL
from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.core.errors import ProblemError
from apps.api.crm.cut_short import cut_short_sql
from apps.api.crm.handing import with_somebody_sql
from apps.api.crm.note_language import shown_line, shown_note
from apps.api.crm.outcomes import said_no_sql
from apps.api.engine.number_gone import those_with_no_such_number
from apps.api.ingest.lead_policy import business_holidays

PeopleGroup = Literal["interested", "undecided", "not_interested", "not_reached"]
PEOPLE_GROUPS: Final[tuple[PeopleGroup, ...]] = get_args(PeopleGroup)
#: The groups an owner can put somebody in by hand: nobody can be told they were not reached.
MOVES: Final[tuple[PeopleGroup, ...]] = ("interested", "undecided", "not_interested")
#: The reasons that are ours and not the campaign's, as `reason` names them.
NOT_CLEAR: Final = "not_clear"
NO_REASON: Final = "no_reason"
_SAID_BEFORE: Final = "before:"

#: The caller's lines quoted for one person.
LINES_QUOTED: Final = 3

WORDS: Final[dict[str, Any]] = json.loads(
    resources.files(__package__).joinpath("people_words.json").read_text(encoding="utf-8")
)

#: What the call `k` says by itself, its reading `ce` beside it. Bookings are read once for all the
#: calls: no index leads from a call to its booking, and a clinic has thousands.
_BOOKED: Final = (
    "(k.id IN (SELECT ap.source_call_id FROM appointments ap "
    "WHERE ap.source_call_id IS NOT NULL AND ap.state <> 'cancelled'))"
)
_STOPPED: Final = (
    "EXISTS (SELECT 1 FROM consent_ledger cl WHERE cl.call_id = k.id "
    f"AND cl.status = 'withdrawn' AND cl.purpose = '{OPTOUT_PURPOSE}')"
)
#: An outcome the business marked as its goal, unless the same call was judged not to meet it
#: (`workers/pipeline.after_call_status` raises the stage by the same rule).
_DONE: Final = (
    f"({_BOOKED} OR (k.business_outcome = ANY(CAST(:goal_keys AS text[])) "
    "AND COALESCE(k.goal_reached, 'yes') = 'yes') "
    "OR (ce.campaign_answer IS NULL AND k.goal_reached = 'yes'))"
)
_ANSWER: Final = "ce.campaign_answer ->> "
#: What is asked of other tables, once for each call (`f`).
_FACTS: Final = (
    f"(SELECT {_STOPPED} AS stopped, {_DONE} AS done, {cut_short_sql('k')} AS cut, "
    f"{said_no_sql('k')} AS refused OFFSET 0) f"
)
_CALL_GROUP: Final = (
    "CASE WHEN f.stopped THEN 'not_interested' WHEN f.done THEN 'interested' "
    "WHEN f.cut OR (k.outcome_tag = 'hung_up_early' AND NOT f.refused) THEN 'unclear' "
    f"WHEN ce.campaign_answer IS NOT NULL THEN {_ANSWER}'group' "
    "WHEN f.refused THEN 'not_interested' "
    "WHEN k.business_outcome = ANY(CAST(:keen_keys AS text[])) THEN 'interested' "
    "ELSE 'unclear' END"
)
#: Why, as a key: the campaign's own, or one of ours from `people_words.json`.
_CALL_REASON: Final = (
    "CASE WHEN f.stopped THEN 'do_not_call' WHEN f.done THEN NULL WHEN f.cut THEN 'cut' "
    "WHEN k.outcome_tag = 'hung_up_early' AND NOT f.refused THEN 'hung_up' "
    f"WHEN ce.campaign_answer IS NOT NULL THEN COALESCE({_ANSWER}'reason', {_ANSWER}'because') "
    f"WHEN f.refused THEN '{_SAID_BEFORE}' || k.refusal_reason "
    "WHEN k.business_outcome = ANY(CAST(:keen_keys AS text[])) THEN NULL ELSE 'not_read' END"
)

#: One row per person on the list. `:gone` holds the calls whose number does not exist.
PEOPLE_SQL: Final = f"""
WITH camp AS MATERIALIZED (SELECT id, agent_id FROM campaigns WHERE id = :cid),
answered AS MATERIALIZED (
  SELECT DISTINCT ON (k.to_e164) k.to_e164 AS phone, k.id, k.lead_id,
         COALESCE(k.started_at, k.created_at) AS at, g.call_group, {_CALL_REASON} AS reason,
         f.done, k.business_outcome_label AS label,
         ce.campaign_answer AS answer, {shown_note("k", "goal_reason")} AS goal_reason
  FROM calls k LEFT JOIN call_extractions ce ON ce.call_id = k.id AND ce.tenant_id = k.tenant_id
  CROSS JOIN LATERAL {_FACTS} CROSS JOIN LATERAL (SELECT {_CALL_GROUP} AS call_group) g
  WHERE k.campaign_id = :cid AND k.status = 'completed' AND k.played_s IS NULL
    AND k.to_e164 IS NOT NULL
  ORDER BY k.to_e164, g.call_group = 'unclear', COALESCE(k.started_at, k.created_at) DESC,
           k.id DESC),
marked AS MATERIALIZED (
  SELECT DISTINCT ON (m.contact_id) m.contact_id, m.created_at AS at,
         CASE m.does WHEN 'done' THEN 'interested' WHEN 'stop' THEN 'not_interested'
              ELSE m.group_key END AS to_group, m.does
  FROM campaign_people_marks m
  WHERE m.campaign_id = :cid AND m.undone_at IS NULL AND (m.kind = 'move'
    OR m.does IN ('done', 'stop'))
  ORDER BY m.contact_id, m.created_at DESC, m.id DESC),
results AS MATERIALIZED (
  SELECT DISTINCT ON (m.contact_id) m.contact_id, m.id, m.created_at AS at, m.result_label,
         m.does, m.call_on, m.by_user_id
  FROM campaign_people_marks m
  WHERE m.campaign_id = :cid AND m.undone_at IS NULL AND m.kind = 'result'
  ORDER BY m.contact_id, m.created_at DESC, m.id DESC),
people AS MATERIALIZED (
  SELECT r.id, r.name, r.phone_e164, r.attempts, r.included, r.status, r.outcome,
         COALESCE(a.id, r.last_call_id) AS call_id, a.at, a.answer, a.goal_reason,
         moved.to_group IS NOT NULL AS by_hand,
         CASE WHEN moved.to_group IS NOT NULL THEN moved.to_group
              WHEN a.phone IS NULL THEN 'not_reached'
              WHEN a.call_group = 'unclear' THEN 'undecided'
              ELSE a.call_group END AS grp,
         CASE WHEN moved.to_group IS NOT NULL AND moved.to_group IS DISTINCT FROM a.call_group
                THEN NULL
              WHEN a.phone IS NULL THEN CASE WHEN r.last_call_id = ANY(CAST(:gone AS uuid[]))
                THEN 'gone' ELSE r.outcome END
              ELSE a.reason END AS reason,
         COALESCE(moved.to_group IS NULL AND a.call_group = 'unclear', false) AS unclear,
         COALESCE(moved.does = 'done' OR (moved.to_group IS NULL AND a.done), false) AS done,
         COALESCE(moved.does = 'stop', false) AS stopped,
         CASE WHEN moved.does = 'done' THEN res.result_label ELSE a.label END AS done_label,
         res.id AS result_id, res.result_label, res.does AS result_does, res.at AS result_at,
         res.by_user_id AS result_by, res.call_on AS result_day,
         l.id AS lead_id, l.assigned_to, l.handed_at,
         EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = r.phone_e164) AS never,
         {with_somebody_sql("r.phone_e164")} AS held,
         (SELECT min(s.requested_at) FROM scheduled_callbacks s
          WHERE s.phone_e164 = r.phone_e164 AND s.status = 'scheduled') AS call_back_at,
         EXISTS (SELECT 1 FROM scheduled_callbacks b WHERE b.phone_e164 = r.phone_e164
           AND b.status IN ('scheduled', 'dialing')
           AND starts_with(b.source_execution_id, '{AGAIN_PREFIX}')) AS booked_again
  FROM ({_OUTCOME_SQL} AND {ON_THE_LIST_SQL}) r CROSS JOIN camp
  LEFT JOIN answered a ON a.phone = r.phone_e164
  LEFT JOIN marked moved ON moved.contact_id = r.id
    AND (moved.at > a.at OR a.call_group IS NULL OR a.call_group = 'unclear')
  LEFT JOIN results res ON res.contact_id = r.id
    AND (res.at > a.at OR a.call_group IS NULL OR a.call_group = 'unclear')
  LEFT JOIN LATERAL (SELECT le.id, le.assigned_to, le.handed_at FROM leads le
    WHERE le.phone_e164 = r.phone_e164 AND le.deleted_at IS NULL
    ORDER BY le.id = a.lead_id DESC NULLS LAST, le.agent_id = camp.agent_id DESC, le.id LIMIT 1
  ) l ON true)
"""
#: The day they are to be called on, when somebody said one: the business, then the person.
CALL_ON: Final = (
    "COALESCE(p.result_day, (p.call_back_at AT TIME ZONE 'Asia/Kolkata')::date, "
    "CAST(p.answer ->> 'again_on' AS date))"
)
#: The day they would be called on then: never one that has gone by.
_WOULD_CALL: Final = f"GREATEST({CALL_ON}, CAST(:soonest AS date))"
#: Still to be called by somebody: an action on a whole group takes these and nobody else.
_TO_CALL: Final = (
    "(NOT p.unclear AND NOT p.done AND NOT p.stopped AND NOT p.never AND NOT p.held "
    "AND p.included AND p.status NOT IN ('pending', 'dialing') AND NOT p.booked_again "
    "AND (p.grp IN ('interested', 'undecided') OR (p.grp = 'not_reached' "
    "  AND p.reason NOT IN ('gone', 'do_not_call'))))"
)
#: May be called when they are picked one by one: the not clear too, since somebody looked at each.
_MAY_PICK: Final = (
    "(NOT p.done AND NOT p.stopped AND NOT p.never AND NOT p.held AND p.included "
    "AND p.grp <> 'not_interested' "
    "AND p.status NOT IN ('pending', 'dialing') AND p.reason IS DISTINCT FROM 'gone')"
)
#: Why somebody who still could be called is not in `_TO_CALL`, one reason each, so that a group's
#: done, its asides and its `to_call` add up to its count.
_ASIDE: Final = (
    "CASE WHEN p.unclear OR p.done OR p.stopped THEN NULL WHEN p.held THEN 'team' "
    "WHEN p.never THEN 'never' WHEN NOT p.included THEN 'off' "
    "WHEN p.booked_again OR p.status IN ('pending', 'dialing') THEN 'agent' END"
)
#: On the list of the member `:me`, but for whoever the owner moved to the not interested since; and
#: not to be called this minute: on the do-not-call list, done, booked since, or on a call with an
#: agent.
MINE: Final = (
    "(p.held AND p.assigned_to = CAST(:me AS uuid) AND NOT p.stopped "
    "AND NOT (p.by_hand AND p.grp = 'not_interested'))"
)
NOT_NOW: Final = (
    "(p.never OR p.done OR p.phone_e164 IN (SELECT ap.phone_e164 FROM appointments ap "
    "  WHERE ap.phone_e164 IS NOT NULL AND ap.state <> 'cancelled' AND ap.starts_at > now()) "
    "OR p.status = 'dialing' OR EXISTS (SELECT 1 FROM scheduled_callbacks d "
    "  WHERE d.phone_e164 = p.phone_e164 AND d.status = 'dialing'))"
)


@dataclass(frozen=True, slots=True)
class Campaign:
    id: UUID
    agent_id: UUID
    agent_name: str
    status: str
    archived: bool
    reasons: list[answer_reasons.Reason]
    #: What every read of the people is given.
    params: dict[str, Any]


async def campaign_of(session: AsyncSession, campaign_id: UUID) -> Campaign:
    """The campaign, for its people to be read; 404 when not in reach, and refused for one that
    plays a message: nobody answers that, so there is nothing to sort."""
    row = (
        await session.execute(
            text(
                "SELECT c.agent_id, a.name, c.status, c.archived_at IS NOT NULL, "
                "c.plays_message, c.business_outcomes, c.answer_reasons "
                "FROM campaigns c JOIN agents a ON a.id = c.agent_id WHERE c.id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign")
    if row[4]:
        raise ProblemError.business_rule(
            "campaign_plays_a_message",
            "This campaign plays a message, so nobody was asked anything.",
        )
    # The list as it stands, then the starting sets a call may have been read against before the
    # campaign had its own (`agents/call_outcomes.outcome_lead_move`, whose order this keeps).
    moves: dict[str, str] = {}
    for outcome in (*outcomes_in_use(row[5])[0], *STARTING_OUTCOMES, *PAST_STARTING_OUTCOMES):
        moves.setdefault(outcome.key, outcome.lead_status)
    gone = await _gone(session, campaign_id)
    return Campaign(
        id=campaign_id,
        agent_id=UUID(str(row[0])),
        agent_name=str(row[1]),
        status=str(row[2]),
        archived=bool(row[3]),
        reasons=answer_reasons.parsed(row[6]),
        params={
            "cid": campaign_id,
            "goal_keys": [key for key, move in moves.items() if move == "hot"],
            "keen_keys": [key for key, move in moves.items() if move == "interested"],
            "gone": gone,
        },
    )


async def _gone(session: AsyncSession, campaign_id: UUID) -> list[UUID]:
    rows = await session.execute(
        text(
            "SELECT cc.last_call_id FROM campaign_contacts cc JOIN calls k "
            "ON k.id = cc.last_call_id WHERE cc.campaign_id = :cid "
            "AND k.status IN ('failed', 'no_answer')"
        ),
        {"cid": campaign_id},
    )
    return list(await those_with_no_such_number(session, [r[0] for r in rows]))


async def _soonest(session: AsyncSession, campaign_id: UUID) -> date:
    """The first day the campaign's hours let anybody be called."""
    hours = await session.scalar(
        text(f"SELECT {effective_hours_sql('c')} FROM campaigns c WHERE c.id = :cid"),
        {"cid": campaign_id},
    )
    opens = first_dial_not_before(datetime.now(UTC), hours, await business_holidays(session))
    return ist_wall_clock(opens).date()


@dataclass(slots=True)
class Reason:
    key: str
    label: str
    count: int
    #: Whom an action on this reason alone takes.
    to_call: int = 0


@dataclass(slots=True)
class Group:
    count: int = 0
    reasons: list[Reason] = field(default_factory=list)
    to_call: int = 0
    given: int = 0
    #: The agent is to call them already: from the campaign's own list, or booked again from here.
    waiting: int = 0
    #: On the business's do-not-call list, and switched off in the campaign.
    never: int = 0
    off: int = 0
    #: Those who already did what the campaign is for, in the business's own word.
    left_out: tuple[str, int] | None = None
    #: The first and last day of calling `to_call` on the day each asked for, and how many named
    #: one: the rest are called as soon as the campaign's hours allow.
    first_day: date | None = None
    last_day: date | None = None
    named_a_day: int = 0


@dataclass(frozen=True, slots=True)
class Overview:
    called: int
    groups: dict[PeopleGroup, Group]
    #: How many wait on the reader's own list (`my_calls`).
    mine: int


class _Reasons:
    """Every key a person's reason may be stored under, as the one it is shown by."""

    def __init__(self, campaign: Campaign) -> None:
        self._own: dict[tuple[str, str], answer_reasons.Reason] = {
            (r.group, key): r for r in campaign.reasons for key in r.keys
        }

    def shown(self, group: str, stored: str | None, *, unclear: bool) -> tuple[str, str]:
        if unclear:
            return NOT_CLEAR, str(WORDS[NOT_CLEAR])
        key = stored or ""
        own = self._own.get((group, key))
        if own is not None:
            return own.key, own.label
        if group == "not_reached" and key in WORDS["not_reached"]:
            return key, str(WORDS["not_reached"][key])
        if key in WORDS["refused"]:
            return key, str(WORDS["refused"][key])
        before = key.removeprefix(_SAID_BEFORE)
        if before != key and before in WORDS["said_before"]:
            return key, str(WORDS["said_before"][before])
        return NO_REASON, str(WORDS[NO_REASON])

    def stored(self, group: str, key: str) -> list[str]:
        """The keys behind one that is shown."""
        return next(
            (list(r.keys) for r in self._own.values() if (r.group, r.key) == (group, key)), [key]
        )

    def named(self) -> list[str]:
        """Every stored key that has words of its own."""
        before = [f"{_SAID_BEFORE}{word}" for word in WORDS["said_before"]]
        return [*(key for _group, key in self._own), *before, *WORDS["refused"]]


async def overview(
    session: AsyncSession, campaign: Campaign, *, me: UUID | None = None
) -> Overview:
    rows = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT p.grp, p.reason, p.unclear, "
                "CASE WHEN p.done THEN p.done_label END, p.done, count(*), "
                f"count(*) FILTER (WHERE {_TO_CALL}), "
                f"count(*) FILTER (WHERE {_ASIDE} = 'team'), "
                f"count({CALL_ON}) FILTER (WHERE {_TO_CALL}), "
                f"min({_WOULD_CALL}) FILTER (WHERE {_TO_CALL}), "
                f"max({_WOULD_CALL}) FILTER (WHERE {_TO_CALL}), "
                f"count(*) FILTER (WHERE {MINE} AND NOT {NOT_NOW}), "
                f"count(*) FILTER (WHERE {_ASIDE} = 'agent'), "
                f"count(*) FILTER (WHERE {_ASIDE} = 'never'), "
                f"count(*) FILTER (WHERE {_ASIDE} = 'off') "
                "FROM people p GROUP BY 1, 2, 3, 4, 5"
            ),
            {**campaign.params, "me": me, "soonest": await _soonest(session, campaign.id)},
        )
    ).all()
    words = _Reasons(campaign)
    groups: dict[PeopleGroup, Group] = {group: Group() for group in PEOPLE_GROUPS}
    labels: dict[PeopleGroup, Counter[str]] = {group: Counter() for group in PEOPLE_GROUPS}
    found: dict[PeopleGroup, dict[str, Reason]] = {group: {} for group in PEOPLE_GROUPS}
    for row in rows:
        name, stored, unclear, label, done, count, to_call, given, named, first, last = row[:11]
        group: PeopleGroup = name
        here, number = groups[group], int(count)
        here.waiting += int(row[12])
        here.never += int(row[13])
        here.off += int(row[14])
        if not unclear:
            here.count += number
        here.to_call += int(to_call)
        here.given += int(given)
        here.named_a_day += int(named)
        here.first_day = min(filter(None, (here.first_day, first)), default=None)
        here.last_day = max(filter(None, (here.last_day, last)), default=None)
        if done:
            labels[group][label or str(WORDS["done"])] += number
            continue
        key, said = words.shown(group, stored, unclear=unclear)
        reason = found[group].setdefault(key, Reason(key, said, 0))
        reason.count += number
        reason.to_call += int(to_call)
    for group, here in groups.items():
        # The most given first; then what named nothing, and last those who were not clear.
        here.reasons = sorted(
            found[group].values(), key=lambda r: (r.key == NOT_CLEAR, r.key == NO_REASON, -r.count)
        )
        if labels[group]:
            most = labels[group].most_common(1)[0][0]
            here.left_out = (most, sum(labels[group].values()))
    return Overview(
        called=sum(int(row[5]) for row in rows),
        groups=groups,
        mine=sum(int(row[11]) for row in rows),
    )


@dataclass(frozen=True, slots=True)
class Said:
    words: str
    #: Where in the recording, in milliseconds; None when the line has no time.
    at_ms: int | None


@dataclass(frozen=True, slots=True)
class Person:
    id: UUID
    lead_id: UUID | None
    name: str | None
    phone_e164: str
    group: PeopleGroup
    unclear: bool
    #: Why they are here, in a few words, and the reason it is counted under.
    why: str
    reason: str
    tries: int
    call_on: date | None
    with_id: UUID | None
    #: What their own call with the business came to, when one was written down.
    result: str | None
    result_id: UUID | None
    call_id: UUID | None
    called_at: datetime | None
    #: Put here by hand.
    moved: bool
    said: list[Said]
    #: An action on them alone takes them (`chosen`).
    to_call: bool


#: The people a filter leaves. `reason` is asked by the keys it is stored under; "not clear" and "no
#: reason" are asked by what they are.
_FILTER: Final = (
    "WHERE p.grp = :group AND (CASE CAST(:asked AS text) WHEN 'not_clear' THEN p.unclear "
    "WHEN 'no_reason' THEN NOT p.unclear AND NOT p.done "
    "  AND (p.reason IS NULL OR p.reason <> ALL(CAST(:named AS text[]))) "
    "WHEN '' THEN NOT p.unclear "
    "ELSE NOT p.unclear AND NOT p.done AND p.reason = ANY(CAST(:keys AS text[])) END)"
)


def _filter(campaign: Campaign, group: PeopleGroup, reason: str | None) -> dict[str, Any]:
    words = _Reasons(campaign)
    own = words.named() if group != "not_reached" else list(WORDS["not_reached"])
    return {
        **campaign.params,
        "group": group,
        "asked": reason or "",
        "keys": words.stored(group, reason) if reason else [],
        "named": own,
    }


_PERSON_COLUMNS: Final = (
    "p.id, p.lead_id, p.name, p.phone_e164, p.grp, p.unclear, p.reason, p.answer, p.goal_reason, "
    f"p.attempts, {CALL_ON} AS call_on, CASE WHEN p.held THEN p.assigned_to END AS with_id, "
    "p.result_id, p.result_label, p.call_id, p.at, p.by_hand, p.result_by, p.done_label, p.done, "
    f"{_MAY_PICK} AS to_call"
)


async def interested_leads(session: AsyncSession, campaign_id: UUID) -> list[UUID | None] | None:
    """Everybody the campaign's calls left interested, one each, by their lead; None in place of a
    lead since deleted. None for the whole when there is nothing to sort: the campaign plays a
    message, or is not in reach."""
    try:
        campaign = await campaign_of(session, campaign_id)
    except ProblemError:
        return None
    rows = await session.execute(
        text(f"{PEOPLE_SQL} SELECT p.lead_id FROM people p WHERE p.grp = 'interested'"),
        campaign.params,
    )
    return list(rows.scalars())


async def page(
    session: AsyncSession,
    campaign: Campaign,
    *,
    group: PeopleGroup,
    reason: str | None,
    limit: int,
    offset: int,
    left_to_call: bool = False,
) -> tuple[list[Person], int]:
    """One page of a group: those who named the nearest day first, then the latest called.
    `left_to_call`: only whom an action on the whole group would take."""
    left = f"AND {_TO_CALL} " if left_to_call else ""
    rows = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT {_PERSON_COLUMNS}, count(*) OVER () AS total "
                f"FROM people p {_FILTER} {left}"
                f"ORDER BY {CALL_ON} NULLS LAST, p.at DESC NULLS LAST, p.id "
                "LIMIT :limit OFFSET :offset"
            ),
            {**_filter(campaign, group, reason), "limit": limit, "offset": offset},
        )
    ).all()
    return await _people(session, campaign, rows), int(rows[0].total) if rows else 0


async def people_of(
    session: AsyncSession, campaign: Campaign, contact_ids: Collection[UUID]
) -> dict[UUID, Person]:
    rows = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT {_PERSON_COLUMNS} FROM people p "
                "WHERE p.id = ANY(CAST(:ids AS uuid[]))"
            ),
            {**campaign.params, "ids": list(contact_ids)},
        )
    ).all()
    return {person.id: person for person in await _people(session, campaign, rows)}


async def _people(session: AsyncSession, campaign: Campaign, rows: Sequence[Any]) -> list[Person]:
    words = _Reasons(campaign)
    quoted = await _lines(session, rows)
    found = []
    for r in rows:
        key, label = words.shown(r.grp, r.reason, unclear=r.unclear)
        answer = r.answer if isinstance(r.answer, dict) else {}
        because = WORDS["unclear"].get(r.reason) if r.unclear else None
        found.append(
            Person(
                id=r.id,
                lead_id=r.lead_id,
                name=" ".join(str(r.name).split()) if r.name else None,
                phone_e164=str(r.phone_e164),
                group=r.grp,
                unclear=bool(r.unclear),
                why=str(answer.get("why") or because or r.goal_reason or r.done_label or label),
                reason=key,
                tries=int(r.attempts),
                call_on=r.call_on,
                with_id=r.with_id or r.result_by,
                result=r.result_label,
                result_id=r.result_id,
                call_id=r.call_id,
                called_at=r.at,
                moved=bool(r.by_hand),
                said=quoted.get(r.call_id, []),
                to_call=bool(r.to_call),
            )
        )
    return found


async def _lines(session: AsyncSession, rows: Sequence[Any]) -> dict[UUID, list[Said]]:
    """The caller's own words each answer rests on, redacted, by call."""
    wanted = [
        (r.call_id, turn)
        for r in rows
        if r.call_id is not None and isinstance(r.answer, dict)
        for turn in list(r.answer.get("turns") or [])[:LINES_QUOTED]
    ]
    if not wanted:
        return {}
    lines = await session.execute(
        text(
            f"SELECT t.call_id, {shown_line('t')}, t.start_ms FROM transcript_turns t "
            "JOIN unnest(CAST(:calls AS uuid[]), CAST(:turns AS int[])) AS w(call_id, idx) "
            "ON w.call_id = t.call_id AND w.idx = t.idx "
            "WHERE t.speaker = 'caller' AND btrim(COALESCE(t.text_redacted, '')) <> '' "
            "ORDER BY t.call_id, t.idx"
        ),
        {"calls": [call for call, _ in wanted], "turns": [turn for _, turn in wanted]},
    )
    found: dict[UUID, list[Said]] = {}
    for call_id, words, at_ms in lines:
        found.setdefault(call_id, []).append(Said(str(words), at_ms))
    return found


@dataclass(frozen=True, slots=True)
class Chosen:
    """Somebody an action was asked for, and what it needs of them."""

    id: UUID
    lead_id: UUID | None
    phone_e164: str
    group: PeopleGroup
    call_id: UUID | None
    call_on: date | None
    call_back_at: datetime | None


async def chosen(
    session: AsyncSession,
    campaign: Campaign,
    *,
    group: PeopleGroup | None,
    reason: str | None,
    contact_ids: Collection[UUID] | None,
    limit: int,
) -> tuple[list[Chosen], int]:
    """Whom an action takes, and how many it was asked for and leaves out. A group or a reason
    takes those still to be called (`_TO_CALL`), never anybody who was not clear. People ticked by
    hand may be the not clear too, since somebody looked at each. Whoever said no is not called
    again either way; a wrong reading is put right by moving them first."""
    if contact_ids is not None:
        params: dict[str, Any] = {**campaign.params, "ids": list(contact_ids)}
        which, may = "WHERE p.id = ANY(CAST(:ids AS uuid[]))", _MAY_PICK
    else:
        assert group is not None
        params = _filter(campaign, group, reason)
        which, may = _FILTER, _TO_CALL
    rows = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT p.id, p.lead_id, p.phone_e164, p.grp, p.call_id, "
                f"{CALL_ON}, p.call_back_at, {may} AS may FROM people p {which} "
                "ORDER BY p.at NULLS LAST, p.id"
            ),
            params,
        )
    ).all()
    taken = [Chosen(*row[:7]) for row in rows if row[7] and str(row[2]).startswith("+")]
    if len(taken) > limit:
        raise ProblemError.business_rule(
            "campaign_people_too_many",
            f"{len(taken):,} people are too many at once. Choose up to {limit:,}.",
            remediation="Pick one reason, or tick some of them.",
        )
    return taken, len(rows) - len(taken)


@dataclass(frozen=True, slots=True)
class Standing:
    """Somebody the campaign has called, as their new request finds them."""

    phone_e164: str
    agent_id: UUID
    lead_id: UUID | None
    #: The call a new one goes on from; None when none of theirs was ever placed.
    call_id: UUID | None
    #: A call to them is booked already.
    booked: bool
    refusal: Literal["done", "stopped", "team"] | None


async def standing(session: AsyncSession, campaign_id: UUID, contact_id: UUID) -> Standing:
    campaign = await campaign_of(session, campaign_id)
    row = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT p.phone_e164, p.lead_id, p.call_id, "
                "p.booked_again OR p.call_back_at IS NOT NULL AS booked, "
                "CASE WHEN p.stopped OR p.never OR p.reason = 'do_not_call' THEN 'stopped' "
                "WHEN p.done THEN 'done' WHEN p.held THEN 'team' END AS refusal "
                "FROM people p WHERE p.id = :id"
            ),
            {**campaign.params, "id": contact_id},
        )
    ).one()
    return Standing(
        str(row.phone_e164),
        campaign.agent_id,
        row.lead_id,
        row.call_id,
        bool(row.booked),
        row.refusal,
    )


def today_ist(now: datetime) -> date:
    return ist_wall_clock(now).date()


__all__ = [
    "CALL_ON",
    "MINE",
    "MOVES",
    "NOT_CLEAR",
    "NOT_NOW",
    "NO_REASON",
    "PEOPLE_GROUPS",
    "PEOPLE_SQL",
    "WORDS",
    "Campaign",
    "Chosen",
    "Group",
    "Overview",
    "PeopleGroup",
    "Person",
    "Reason",
    "Said",
    "Standing",
    "campaign_of",
    "chosen",
    "interested_leads",
    "overview",
    "page",
    "people_of",
    "standing",
    "today_ist",
]
