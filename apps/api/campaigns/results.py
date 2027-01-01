"""What a campaign achieved, per person and in total (D-773, FLOWS §5).

Everything is computed here, in SQL, under the caller's RLS session, and every list is
bounded: the per-contact list pages with a `limit` the route caps, and the summary's lists
are bounded by an enum (outcomes, sentiments) or a constant (`RECENT_LEADS`).

ONE OUTCOME VOCABULARY. A contact's own status says only connected, opted out, failed or
still waiting; whether an unconnected try was busy, unanswered or a voicemail is a fact
about its last CALL. `_OUTCOME_SQL` reads both, and both the list and the summary count
through it, so a filter chip and the number on it cannot disagree.

PEOPLE, NOT CALLS (D-913). A call-back's call belongs to its campaign (D-905), so one
person can have several answered calls. Every breakdown of what a conversation came to —
the agent's own outcomes, the outcome tags, the mood and each choice field — counts each
person ONCE, by their LATEST answered call (`_LATEST_ANSWERED_SQL`). The choice fields read
the person's lead, whose values are the latest call's wherever that call captured one
(`workers/pipeline` merges newest-wins). The dial outcome (`_OUTCOME_SQL`) is per contact
already. Credit spent, call counts and talk time stay totals over EVERY call, because every
call cost money and took time.

MONEY. What the campaign cost the client is the `usage` debits on `credit_ledger` for its
calls, keyed by call id (`billing.service.charge_for_call`), summed as NUMERIC and returned
as a Decimal (hard rule 7). It is the client's charge, never our cost (`usage_events.
unit_cost_paid` is not read here).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from decimal import Decimal
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.rates import ROUNDING
from apps.api.campaigns import complaint_spike
from apps.api.campaigns.contact_details import contact_details_of
from apps.api.campaigns.played_message import results as played_results
from apps.api.campaigns.service import ON_THE_LIST_SQL
from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.compliance.pacing import said_now
from apps.api.core.errors import ProblemError
from apps.api.crm.cut_short import cut_short_sql
from apps.api.crm.goal_reached import reached_goal_sql
from apps.api.crm.lead_definition import BECAME_LEADS_SQL, LEAD_BAND, ONLY_THE_DESK_SQL
from apps.api.crm.note_language import quote, quotes_shown, shown_note
from apps.api.crm.outcomes import normalise as normalise_outcome
from apps.api.db.like import contains_pattern, phone_suffix_pattern
from apps.api.engine.number_gone import those_with_no_such_number

ContactOutcome = Literal[
    "connected",
    "no_answer",
    "busy",
    "voicemail",
    "failed",
    "cut_short",
    "do_not_call",
    "calling",
    "not_called",
]
CONTACT_OUTCOMES: tuple[ContactOutcome, ...] = get_args(ContactOutcome)

#: The outcomes under which the phone company may have said that the number does not exist.
_NOT_REACHED: Final[tuple[ContactOutcome, ...]] = ("failed", "no_answer")

#: How many of the campaign's leads the summary names.
RECENT_LEADS = 10
#: The most opt-outs one review page lists.
MAX_OPTOUTS_LISTED = 100

#: The contact rows with their outcome. `completed` and `no_answer` contact statuses are in
#: the CHECK and written by nothing; they map to the words they would mean. One row per
#: person already; `last_call_id` stays on the campaign's own dial, so a call-back nobody
#: answered does not turn a person the campaign reached into "No answer" (D-913).
_OUTCOME_SQL = """
    SELECT cc.id, cc.name, cc.phone_e164, cc.attempts, cc.last_attempt_at,
           cc.next_attempt_at, cc.last_call_id, cc.status, cc.created_at, cc.included,
           cc.waiting_reason, cc.custom, cc.list_id,
           CASE
             WHEN cc.status IN ('connected', 'completed') THEN 'connected'
             WHEN cc.status = 'cut_short' THEN 'cut_short'
             WHEN cc.status = 'dnc_blocked' THEN 'do_not_call'
             WHEN cc.status = 'dialing' THEN 'calling'
             WHEN cc.status = 'pending' AND cc.attempts = 0 THEN 'not_called'
             WHEN k.status IN ('busy', 'no_answer', 'voicemail') THEN k.status
             WHEN cc.status = 'no_answer' THEN 'no_answer'
             ELSE 'failed'
           END AS outcome
    FROM campaign_contacts cc
    LEFT JOIN calls k ON k.id = cc.last_call_id
    WHERE cc.campaign_id = :cid
"""


#: Each person's latest answered call on this campaign, one row per person (D-913). A
#: person is the number dialled: a campaign holds a number once and its call-backs dial
#: the same number. A call with no number left (erased) stands for itself rather than
#: merging with every other erased call. Latest by start, then by uuid7 id (time-ordered),
#: so two calls started in the same instant still have one winner.
#:
#: Answered only, because only an answered call has an outcome, a mood or captured values:
#: a call-back nobody picked up leaves the person's earlier conversation as their answer.
#: A call we cut short is no answer either (D-1149): what it came to is our doing, not theirs.
_LATEST_ANSWERED_SQL = f"""
    SELECT DISTINCT ON (coalesce(k.to_e164, k.id::text))
           k.to_e164, k.id, k.lead_id, k.outcome_tag, k.sentiment, k.business_outcome,
           k.business_outcome_label, k.goal_reached, {reached_goal_sql("k")} AS reached_goal,
           {shown_note("k", "goal_reason")} AS goal_reason
    FROM calls k
    WHERE k.campaign_id = :cid AND k.status = 'completed' AND NOT {cut_short_sql("k")}
    ORDER BY coalesce(k.to_e164, k.id::text), coalesce(k.started_at, k.created_at) DESC,
             k.id DESC
"""


@dataclass(frozen=True, slots=True)
class ContactsPage:
    items: list[dict[str, Any]]
    total: int
    counts: dict[str, int]
    included: int = 0
    everyone: int = 0


async def _campaign_status(session: AsyncSession, campaign_id: UUID) -> str:
    status = (
        await session.execute(
            text("SELECT status FROM campaigns WHERE id = :cid"), {"cid": campaign_id}
        )
    ).scalar()
    if status is None:
        raise ProblemError.not_found("Campaign")
    return str(status)


async def _outcome_counts(session: AsyncSession, campaign_id: UUID) -> dict[str, int]:
    rows = (
        await session.execute(
            text(f"SELECT outcome, count(*) FROM ({_OUTCOME_SQL}) r GROUP BY outcome"),
            {"cid": campaign_id},
        )
    ).all()
    counts: dict[str, int] = dict.fromkeys(CONTACT_OUTCOMES, 0)
    for outcome, count in rows:
        counts[str(outcome)] = int(count)
    return counts


#: The people a filter leaves, for the page and for the file of the same people. A filter not set
#: is a null, and a null leaves everybody.
_SHOWN_SQL = """
    WHERE (CAST(:outcome AS text) IS NULL OR r.outcome = :outcome)
      AND (CAST(:list AS uuid) IS NULL OR r.list_id = :list)
      AND (CAST(:search AS text) IS NULL OR r.name ILIKE :search OR r.phone_e164 LIKE :suffix)
"""


def _shown(
    campaign_id: UUID, *, outcome: ContactOutcome | None, search: str | None, list_id: UUID | None
) -> dict[str, Any]:
    return {
        "cid": campaign_id,
        "outcome": outcome,
        "list": list_id,
        "search": contains_pattern(search) if search else None,
        "suffix": phone_suffix_pattern(search) if search else None,
    }


#: The most people one file holds: every list a campaign can have, at its longest.
MAX_PEOPLE_IN_FILE = 50_000


async def people_shown(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    list_id: UUID | None,
    outcome: ContactOutcome | None,
    search: str | None,
) -> list[tuple[str, str | None, dict[str, str]]]:
    """Everybody the filter leaves, with their details, in the order they were added. Somebody
    whose number was erased is not in a file of people."""
    await _campaign_status(session, campaign_id)
    params = _shown(campaign_id, outcome=outcome, search=search, list_id=list_id)
    rows = (
        await session.execute(
            text(
                f"SELECT r.phone_e164, r.name, r.custom FROM ({_OUTCOME_SQL}) r {_SHOWN_SQL} "
                "ORDER BY r.created_at, r.id LIMIT :limit"
            ),
            {**params, "limit": MAX_PEOPLE_IN_FILE + 1},
        )
    ).all()
    if len(rows) > MAX_PEOPLE_IN_FILE:
        raise ProblemError.business_rule(
            "campaign_people_file_too_long",
            f"A file holds {MAX_PEOPLE_IN_FILE:,} people at most.",
            remediation="Pick one list, then download it again.",
        )
    return [
        (str(phone), name, contact_details_of(custom))
        for phone, name, custom in rows
        if str(phone).startswith("+")
    ]


async def contacts_page(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    outcome: ContactOutcome | None,
    search: str | None,
    limit: int,
    offset: int,
    list_id: UUID | None = None,
) -> ContactsPage:
    """One page of the campaign's people with their outcome, most recently tried first.

    `counts` covers the whole campaign whatever the filter, so every chip can show its
    number. `will_retry` is true only while the campaign can still call them again.
    """
    status = await _campaign_status(session, campaign_id)
    counts = await _outcome_counts(session, campaign_id)
    params = _shown(campaign_id, outcome=outcome, search=search, list_id=list_id) | {
        "limit": limit,
        "offset": offset,
    }
    total = int(
        (
            await session.execute(
                text(f"SELECT count(*) FROM ({_OUTCOME_SQL}) r {_SHOWN_SQL}"), params
            )
        ).scalar()
        or 0
    )
    rows = (
        await session.execute(
            text(
                f"SELECT r.id, r.name, r.phone_e164, r.outcome, r.attempts, r.last_attempt_at, "
                "r.next_attempt_at, r.last_call_id, r.status, "
                "CASE WHEN g.reached_goal THEN 'yes' ELSE g.goal_reached END, "
                "CASE WHEN g.reached_goal = (g.goal_reached = 'yes') THEN g.goal_reason END, "
                f"r.included, g.business_outcome_label, r.waiting_reason, now(), r.custom, "
                f"r.list_id, li.name "
                f"FROM ({_OUTCOME_SQL}) r LEFT JOIN contact_lists li ON li.id = r.list_id "
                # The person's verdict is their latest answered call's (D-913), call-backs
                # included, as the summary counts it.
                f"LEFT JOIN ({_LATEST_ANSWERED_SQL}) g ON g.to_e164 = r.phone_e164 {_SHOWN_SQL} "
                # A total order, so OFFSET pages neither repeat nor skip a row.
                "ORDER BY r.last_attempt_at DESC NULLS LAST, r.created_at, r.id "
                "LIMIT :limit OFFSET :offset"
            ),
            params,
        )
    ).all()
    can_retry = status in ("running", "paused")
    gone = await those_with_no_such_number(
        session, [r[7] for r in rows if r[3] in _NOT_REACHED and r[7] is not None]
    )
    items = []
    for r in rows:
        will_retry = can_retry and r[8] == "pending" and int(r[4]) > 0 and bool(r[11])
        # Why a person still to be rung was put back to wait unrung, and from when they are
        # tried again (the database's clock, as the claim compares it).
        waiting = can_retry and r[8] == "pending" and bool(r[11]) and r[13] is not None
        items.append(
            {
                "id": r[0],
                "name": r[1],
                "phone_e164": r[2],
                "outcome": r[3],
                "attempts": int(r[4]),
                "last_attempt_at": r[5],
                "will_retry": will_retry,
                "next_attempt_at": r[6] if will_retry else None,
                "call_id": r[7],
                "goal_reached": r[9],
                "goal_reason": r[10] if r[9] else None,
                "included": bool(r[11]),
                "business_outcome_label": r[12],
                "waiting_reason": said_now(r[13], r[6], now=r[14]) if waiting else None,
                "number_gone": r[7] in gone,
                "waiting_until": r[6] if waiting and r[6] is not None and r[6] > r[14] else None,
                "details": contact_details_of(r[15]),
                "list_id": r[16],
                "list_name": r[17],
            }
        )
    switched = (
        await session.execute(
            text(
                "SELECT count(*) FILTER (WHERE included), count(*) FROM campaign_contacts "
                "WHERE campaign_id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).one()
    return ContactsPage(
        items=items,
        total=total,
        counts=counts,
        included=int(switched[0]),
        everyone=int(switched[1]),
    )


#: The most values one field's breakdown lists: every declared value, then the most common
#: undeclared ones (a schema edited after rows were captured) up to this many in all.
MAX_BREAKDOWN_VALUES = 20


async def _business_outcomes(session: AsyncSession, campaign_id: UUID) -> dict[str, Any]:
    """What the people reached came to in the agent's own outcome words (D-836): each
    outcome's count of people, by their latest answered call (D-913), under the label it
    was recorded with, most common first, and the people whose call came to none of them."""
    rows = (
        await session.execute(
            text(
                "SELECT business_outcome, max(business_outcome_label), count(*) "
                f"FROM ({_LATEST_ANSWERED_SQL}) p "
                "GROUP BY business_outcome ORDER BY count(*) DESC, business_outcome"
            ),
            {"cid": campaign_id},
        )
    ).all()
    items = [
        {"key": str(key), "label": str(label or key), "count": int(count)}
        for key, label, count in rows
        if key is not None
    ]
    unset = sum(int(count) for key, _, count in rows if key is None)
    return {"business_outcomes": items, "business_outcomes_unset": unset}


async def _goal_counts(session: AsyncSession, campaign_id: UUID) -> dict[str, int] | None:
    """The people answered, by whether their latest answered call reached the goal
    (`crm/goal_reached`, D-913 counting); None while the campaign has no goal."""
    row = (
        await session.execute(
            text(
                "SELECT c.goal IS NOT NULL, "
                "  count(p.id) FILTER (WHERE p.reached_goal), "
                "  count(p.id) FILTER (WHERE NOT p.reached_goal AND p.goal_reached = 'no'), "
                "  count(p.id) FILTER (WHERE NOT p.reached_goal AND p.goal_reached = 'unclear'), "
                "  count(p.id) FILTER (WHERE NOT p.reached_goal AND p.goal_reached IS NULL) "
                f"FROM campaigns c LEFT JOIN ({_LATEST_ANSWERED_SQL}) p ON true "
                "WHERE c.id = :cid GROUP BY c.goal"
            ),
            {"cid": campaign_id},
        )
    ).one()
    if not row[0]:
        return None
    return {
        "reached": int(row[1]),
        "not_reached": int(row[2]),
        "unclear": int(row[3]),
        "not_judged": int(row[4]),
    }


async def _field_breakdown(session: AsyncSession, campaign_id: UUID) -> list[dict[str, Any]]:
    """Each choice field the campaign notes (an `enum` of its own "What it notes" list,
    D-1028), counted over the people its answered calls reached: how many hold each value,
    and how many have none. Not its agent's: that is every list in the agent's voice, so
    another campaign's details would be broken down here. A person is counted once (D-913),
    through the lead of their latest answered call, whose values are that call's wherever it
    captured one."""
    from apps.api.crm import columns as lead_columns
    from apps.api.crm.service import lead_columns as schema_of

    fields = lead_columns.facetable(
        lead_columns.available(await schema_of(session, campaign_id=campaign_id))
    )
    if not fields:
        return []
    rows = (
        await session.execute(
            text(
                f"WITH people AS (SELECT DISTINCT l.id, l.data FROM ({_LATEST_ANSWERED_SQL}) k "
                "  JOIN leads l ON l.id = k.lead_id WHERE l.deleted_at IS NULL) "
                "SELECT f.key, nullif(btrim(p.data ->> f.key), ''), count(*) "
                "FROM people p CROSS JOIN unnest(CAST(:keys AS text[])) AS f(key) "
                "GROUP BY 1, 2"
            ),
            {"cid": campaign_id, "keys": [f.key for f in fields]},
        )
    ).all()
    counted: dict[str, dict[str | None, int]] = {}
    for key, value, count in rows:
        counted.setdefault(str(key), {})[value] = int(count)
    out = []
    for field in fields:
        seen = counted.get(field.key, {})
        # Declared values in their declared order, matched without regard to case, zero
        # included, so the screen shows every choice the agent offers.
        declared = {value.lower(): value for value in field.enum_values}
        totals: dict[str, int] = dict.fromkeys(field.enum_values, 0)
        for value, count in seen.items():
            if value is None:
                continue
            name = declared.get(value.lower(), value)
            totals[name] = totals.get(name, 0) + count
        extra = sorted(
            ((v, c) for v, c in totals.items() if v not in field.enum_values),
            key=lambda item: (-item[1], item[0]),
        )
        listed = [(v, totals[v]) for v in field.enum_values] + extra
        out.append(
            {
                "key": field.key,
                "label": field.label,
                "values": [{"value": v, "count": c} for v, c in listed[:MAX_BREAKDOWN_VALUES]],
                "not_captured": seen.get(None, 0),
            }
        )
    return out


async def summary(
    session: AsyncSession, *, campaign_id: UUID, include_spend: bool
) -> dict[str, Any]:
    """The campaign's totals: reach, how the conversations went, leads, and spend.

    `pickup_rate` is connected people over people tried at least once, None until somebody
    has been tried. Somebody on their first call is not counted yet: whether they picked up is
    not known, and counting them read "0%" while people were talking. `average_call_s` covers
    connected calls only, because an unanswered ring has no length worth averaging. Spend is
    None for a role that may not see billing.
    Calls, talk time and spend are totals over every call, call-backs included; what the
    conversations came to counts people (D-913, the module docstring).
    """
    from apps.api.campaigns import sorted_people

    await _campaign_status(session, campaign_id)
    counts = await _outcome_counts(session, campaign_id)
    # Somebody switched off or left out before a first try is on the list the people page shows,
    # and not among those the campaign calls (`service.ON_THE_LIST_SQL`), whom this counts.
    counts["not_called"] -= int(
        (
            await session.execute(
                text(
                    "SELECT count(*) FROM campaign_contacts cc WHERE cc.campaign_id = :cid "
                    f"AND NOT {ON_THE_LIST_SQL}"
                ),
                {"cid": campaign_id},
            )
        ).scalar()
        or 0
    )
    tried = int(
        (
            await session.execute(
                text(
                    "SELECT count(*) FROM campaign_contacts WHERE campaign_id = :cid "
                    "AND last_call_id IS NOT NULL AND NOT (status = 'dialing' AND attempts <= 1)"
                ),
                {"cid": campaign_id},
            )
        ).scalar()
        or 0
    )
    calls = (
        await session.execute(
            text(
                # A dial that rang nobody is no call: one waiting out busy lines writes a row a
                # minute.
                "SELECT count(*) FILTER (WHERE not_placed_reason IS NULL), "
                "  count(*) FILTER (WHERE status = 'completed'), "
                "  round(avg(duration_s) FILTER (WHERE status = 'completed')), "
                "  coalesce(sum(duration_s) FILTER (WHERE status = 'completed'), 0) "
                "FROM calls WHERE campaign_id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).one()
    answered = int(
        (
            await session.execute(
                text(f"SELECT count(*) FROM ({_LATEST_ANSWERED_SQL}) p"), {"cid": campaign_id}
            )
        ).scalar()
        or 0
    )
    tag_rows = (
        await session.execute(
            text(
                f"SELECT outcome_tag, count(*) FROM ({_LATEST_ANSWERED_SQL}) p "
                "WHERE outcome_tag IS NOT NULL GROUP BY outcome_tag"
            ),
            {"cid": campaign_id},
        )
    ).all()
    tags: dict[str, int] = {}
    for stored, count in tag_rows:
        word = normalise_outcome(stored)
        if word is not None:
            tags[word] = tags.get(word, 0) + int(count)
    sentiment_rows = (
        await session.execute(
            text(
                f"SELECT sentiment, count(*) FROM ({_LATEST_ANSWERED_SQL}) p "
                "WHERE sentiment IS NOT NULL GROUP BY sentiment"
            ),
            {"cid": campaign_id},
        )
    ).all()
    # Every person called gets a lead record, so `leads` is everyone reached by the list.
    # `interested_leads` is whom its calls left interested, as the campaign's own page sorts and
    # lists them; a campaign that plays a message sorts nobody, and counts who became a lead.
    interested = await sorted_people.interested_leads(session, campaign_id)
    theirs = (
        f"l.id IN (SELECT bl.id FROM {BECAME_LEADS_SQL} AS bl)"
        if interested is None
        else "l.id = ANY(CAST(:interested AS uuid[]))"
    )
    of_campaign = {
        "cid": campaign_id,
        **({} if interested is None else {"interested": [i for i in interested if i is not None]}),
    }
    leads = (
        await session.execute(
            text(
                "SELECT count(DISTINCT l.id), "
                f"count(DISTINCT l.id) FILTER (WHERE {theirs} AND l.id IN "
                f"  (SELECT g.id FROM {BECAME_LEADS_SQL} AS g WHERE g.reached_goal)), "
                f"count(DISTINCT l.id) FILTER (WHERE {theirs}) "
                "FROM calls k JOIN leads l ON l.id = k.lead_id "
                "WHERE k.campaign_id = :cid AND l.deleted_at IS NULL"
            ),
            of_campaign,
        )
    ).one()
    recent = (
        await session.execute(
            text(
                "SELECT l.id, l.name, l.status, max(l.updated_at) AS updated_at "
                "FROM calls k JOIN leads l ON l.id = k.lead_id "
                f"WHERE k.campaign_id = :cid AND l.deleted_at IS NULL AND {theirs} "
                "GROUP BY l.id, l.name, l.status "
                "ORDER BY (l.status = 'hot') DESC, updated_at DESC, l.id DESC LIMIT :limit"
            ),
            {**of_campaign, "limit": RECENT_LEADS},
        )
    ).all()
    optouts = int(
        (
            await session.execute(
                text(
                    # People, not withdrawals: one who said it on two calls is one.
                    "SELECT count(DISTINCT coalesce(k.to_e164, k.id::text)) "
                    "FROM consent_ledger cl JOIN calls k ON k.id = cl.call_id "
                    "WHERE k.campaign_id = :cid AND cl.status = 'withdrawn' "
                    "AND cl.purpose = :purpose"
                ),
                {"cid": campaign_id, "purpose": OPTOUT_PURPOSE},
            )
        ).scalar()
        or 0
    )
    spend_inr: Decimal | None = None
    if include_spend:
        spent = (
            await session.execute(
                text(
                    # The id is made text before the join: that cast may not run in an index
                    # condition under row security. No debit is older than its call, so the
                    # campaign's first call bounds the ledger.
                    "WITH placed AS MATERIALIZED (SELECT k.tenant_id, k.id::text AS ref, "
                    "LEAST(k.started_at, k.created_at) AS at FROM calls k "
                    "WHERE k.campaign_id = :cid) "
                    "SELECT coalesce(-sum(l.delta), 0) FROM placed k JOIN credit_ledger l "
                    "ON l.tenant_id = k.tenant_id AND l.reason = 'usage' AND l.ref = k.ref "
                    "WHERE l.delta < 0 AND l.occurred_at >= (SELECT min(at) FROM placed)"
                ),
                {"cid": campaign_id},
            )
        ).scalar()
        spend_inr = Decimal(spent or 0).quantize(Decimal("0.01"), rounding=ROUNDING)
    connected = counts["connected"]
    return {
        "contacts": sum(counts.values()),
        "outcomes": counts,
        "tried": tried,
        "pickup_rate": round(connected / tried, 3) if tried else None,
        "calls": int(calls[0]),
        "connected_calls": int(calls[1]),
        "people_answered": answered,
        "average_call_s": int(calls[2]) if calls[2] is not None else None,
        "talk_seconds": int(calls[3]),
        "outcome_tags": tags,
        "sentiment": {str(s): int(c) for s, c in sentiment_rows},
        "leads": int(leads[0]),
        "hot_leads": int(leads[1]),
        "interested_leads": int(leads[2]) if interested is None else len(interested),
        "recent_leads": [
            {"id": r[0], "name": r[1], "status": r[2], "updated_at": r[3]} for r in recent
        ],
        "opt_outs": optouts,
        "credits_spent_inr": spend_inr,
        "played": asdict(played)
        if (played := await played_results(session, campaign_id))
        else None,
        "goal": await _goal_counts(session, campaign_id),
        **await _business_outcomes(session, campaign_id),
        "fields": await _field_breakdown(session, campaign_id),
    }


#: How many detected caller questions and follow-up people one read names.
MAX_QUESTIONS = 8
MAX_FOLLOW_UPS = 10


async def unanswered_calls(session: AsyncSession, *, campaign_id: UUID) -> dict[str, Any]:
    """Why this campaign's calls did not reach anyone: every call that ended unanswered,
    counted by how it ended (`calls.status`), and the calls never placed by why
    (`calls.not_placed_reason`, D-842). Calls, not people: a retry is another try."""
    rows = (
        await session.execute(
            text(
                "SELECT status, not_placed_reason, count(*) FROM calls "
                "WHERE campaign_id = :cid AND status <> 'completed' "
                "GROUP BY status, not_placed_reason"
            ),
            {"cid": campaign_id},
        )
    ).all()
    by_status: dict[str, int] = {}
    not_placed: dict[str, int] = {}
    for status, reason, count in rows:
        if reason is not None:
            not_placed[str(reason)] = not_placed.get(str(reason), 0) + int(count)
        else:
            by_status[str(status)] = by_status.get(str(status), 0) + int(count)
    return {"by_status": by_status, "not_placed": not_placed}


async def caller_questions(
    session: AsyncSession, *, campaign_id: UUID, limit: int = MAX_QUESTIONS
) -> list[dict[str, Any]]:
    """What callers on this campaign's calls asked that the agent could not answer, as
    detected on the transcripts (`insights.KnowledgeGapOccurrence`, redacted quotes), by
    topic, most calls first. Empty when nothing was detected: never filled from the script."""
    rows = (
        await session.execute(
            text(
                "SELECT o.topic_label, count(DISTINCT o.call_id), "
                "  (array_agg(o.question_redacted ORDER BY o.created_at DESC))[1] "
                "FROM knowledge_gap_occurrences o JOIN calls k ON k.id = o.call_id "
                "WHERE k.campaign_id = :cid "
                "GROUP BY o.topic_label ORDER BY count(DISTINCT o.call_id) DESC, o.topic_label "
                "LIMIT :limit"
            ),
            {"cid": campaign_id, "limit": limit},
        )
    ).all()
    shown = await quotes_shown(session, [r[2] for r in rows])
    return [{"topic": r[0], "calls": int(r[1]), "example": quote(shown, r[2])} for r in rows]


async def answered_call_ids(
    session: AsyncSession, *, campaign_id: UUID, limit: int = MAX_QUESTIONS
) -> list[UUID]:
    """The campaign's answered calls with a transcript, newest first: where what callers
    actually said can be read."""
    rows = (
        await session.execute(
            text(
                "SELECT k.id FROM calls k WHERE k.campaign_id = :cid AND k.status = 'completed' "
                "AND EXISTS (SELECT 1 FROM transcript_turns t WHERE t.call_id = k.id) "
                "ORDER BY coalesce(k.started_at, k.created_at) DESC, k.id DESC LIMIT :limit"
            ),
            {"cid": campaign_id, "limit": limit},
        )
    ).scalars()
    return list(rows)


_ASKED_LAST_SQL: Final = (
    "coalesce((array_agg(k.callback_requested ORDER BY k.created_at DESC) "
    "FILTER (WHERE k.callback_requested IS NOT NULL))[1], false)"
)


async def follow_up_leads(
    session: AsyncSession, *, campaign_id: UUID, limit: int = MAX_FOLLOW_UPS
) -> list[dict[str, Any]]:
    """The people this campaign reached who are leads (`LEAD_BAND`), or asked for a call back on
    the last call read (one called back since has had it), furthest along first. Only the
    campaign's own calls count, so a test call (which has no campaign) never puts somebody here;
    `test_source` marks a lead the owner first made by testing their own agent, and `never_ring`
    one on the do-not-call list: they stay, as what they needed may still be owed."""
    rows = (
        await session.execute(
            text(
                "SELECT l.id, l.name, l.status, l.source, "
                f"  {_ASKED_LAST_SQL} AS asked_back, "
                "  count(k.id) AS calls, EXISTS (SELECT 1 FROM dnc_list d "
                "    WHERE d.phone_e164 = l.phone_e164) AS never_ring "
                "FROM calls k JOIN leads l ON l.id = k.lead_id "
                "WHERE k.campaign_id = :cid AND l.deleted_at IS NULL "
                "GROUP BY l.id, l.name, l.status, l.source, l.phone_e164 "
                # Not one whom only the business's own diary put there: it has seen to them.
                f"HAVING (l.status = ANY(:band) AND NOT {ONLY_THE_DESK_SQL}) "
                f"  OR {_ASKED_LAST_SQL} "
                "ORDER BY array_position(CAST(:order AS text[]), l.status), "
                "  max(l.updated_at) DESC, l.id DESC LIMIT :limit"
            ),
            {
                "cid": campaign_id,
                "band": list(LEAD_BAND),
                "order": ["won", "hot", "interested"],
                "limit": limit,
            },
        )
    ).all()
    return [
        {
            "id": r[0],
            "name": r[1],
            "status": r[2],
            "test_source": r[3] == "test_call",
            "asked_back": bool(r[4]),
            "calls": int(r[5]),
            "never_ring": bool(r[6]),
        }
        for r in rows
    ]


_OPT_OUT_COLUMNS: Final = (
    "SELECT cl.call_id, cl.captured_at, cl.evidence->>'matched', "
    "  (SELECT cc.name FROM campaign_contacts cc WHERE cc.campaign_id = k.campaign_id "
    "   AND cc.phone_e164 = k.to_e164 LIMIT 1) "
    "FROM consent_ledger cl JOIN calls k ON k.id = cl.call_id "
)
_OPT_OUTS_NEWEST: Final = (
    "AND cl.status = 'withdrawn' AND cl.purpose = :purpose "
    "ORDER BY cl.captured_at DESC, cl.id DESC LIMIT :limit"
)
_OPT_OUTS_SQL: Final = text(f"{_OPT_OUT_COLUMNS} WHERE k.campaign_id = :cid {_OPT_OUTS_NEWEST}")
_ACCOUNT_OPT_OUTS_SQL: Final = text(
    f"{_OPT_OUT_COLUMNS} WHERE k.direction = 'outbound' "
    "AND cl.captured_at > now() - make_interval(days => :days) "
    "AND EXISTS (SELECT 1 FROM campaigns c WHERE c.id = :cid AND c.status = 'paused' "
    "  AND c.auto_pause_reason = 'complaint_spike' AND c.complaint_reviewed_at IS NULL) "
    f"{_OPT_OUTS_NEWEST}"
)


async def opt_outs(session: AsyncSession, *, campaign_id: UUID, limit: int) -> list[dict[str, Any]]:
    """The people on this campaign who asked not to be called, newest first.

    What each said is the consent ledger's own evidence phrase, which was passed through
    the transcript redactor before it was stored (`compliance/optout.detect_opt_out`), so
    a number spoken inside it is already masked. Never the raw transcript.

    A campaign can be paused for a rise over ALL the account's outbound calls with none of it
    its own (`complaint_spike`, scope "sender"). Resume waits for the owner to have read them,
    so there the account's are what is listed: its own would be an empty page to confirm.
    """
    await _campaign_status(session, campaign_id)
    params = {"cid": campaign_id, "purpose": OPTOUT_PURPOSE, "limit": limit}
    rows = (await session.execute(_OPT_OUTS_SQL, params)).all()
    if not rows:
        rows = (
            await session.execute(
                _ACCOUNT_OPT_OUTS_SQL, {**params, "days": complaint_spike.SENDER_WINDOW_DAYS}
            )
        ).all()
    return [
        {"call_id": r[0], "at": r[1], "words_redacted": r[2], "contact_name": r[3]} for r in rows
    ]


__all__ = [
    "CONTACT_OUTCOMES",
    "MAX_FOLLOW_UPS",
    "MAX_OPTOUTS_LISTED",
    "MAX_QUESTIONS",
    "RECENT_LEADS",
    "ContactOutcome",
    "ContactsPage",
    "answered_call_ids",
    "caller_questions",
    "contacts_page",
    "follow_up_leads",
    "opt_outs",
    "summary",
    "unanswered_calls",
]
