"""The agent calls some of a campaign's people again, with something to do this time (D-1413).

There is no second way to ring anybody: each person is one row of `scheduled_callbacks`, as a call
a member books for a lead is (`callbacks.CLIENT_SCHEDULE_PREFIX`), and the tick dials it through the
gate, the hours, the do-not-call list, the credit and the lines every call back passes. One try
each: a call nobody answers ends its row. The row's note is the aim.

WHAT THE AGENT IS TOLD (`told`) is everything it needs to go on rather than start over: what the
campaign is for, what was said on the call this follows and when, where it stopped, what was left
to do, what stood in the person's way, and what to do now. It is that one call and no other, so it
is no caller memory: that stays the owner's switch, and refused where it is refused.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, ist_wall_clock

from apps.api.agents.dial_through import dial_through
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import sorted_people
from apps.api.campaigns.brief import BriefLineError, campaign_call_reason, clean_brief_line
from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.scheduling import MAX_HORIZON, first_dial_not_before
from apps.api.compliance.call_purpose import ScriptPart, lint
from apps.api.compliance.service import PERSON_LEVEL_REFUSALS, check_dispatch
from apps.api.compliance.trial_access import refuse_on_trial
from apps.api.core.errors import ProblemError
from apps.api.crm.swipe import STANDING_REFUSALS
from apps.api.crm.why_call import followed_call, whole_sentences
from apps.api.db.base import uuid7
from apps.api.ingest.lead_policy import business_holidays

#: The most people one press calls again.
MAX_AT_ONCE: Final = 1_000
AIM_MIN: Final = 3
AIM_MAX: Final = callbacks.MAX_NOTE
#: The most of a question they asked that is told.
QUESTION_CHARS: Final = 160

When = Literal["asked", "day"]


def clean_aim(raw: str) -> str:
    """What the agent is to do this time, as one plain line. Refused where a campaign's own words
    would be: a voice reads it, and it may not turn the call into a sales offer."""
    try:
        aim = clean_brief_line(raw, what="aim", low=AIM_MIN, high=AIM_MAX)
    except BriefLineError as exc:
        raise ProblemError.business_rule("campaign_aim_invalid", str(exc)) from exc
    if aim is None:
        raise ProblemError.business_rule(
            "campaign_aim_missing", "Say what your agent should do on these calls."
        )
    if lint([ScriptPart("Aim", aim, "instruction")]).blocks_launch:
        raise ProblemError.business_rule(
            "campaign_aim_promotional",
            "This reads as a sales offer, which a service call may not make.",
            remediation="Say what to ask or answer instead.",
        )
    return aim


@dataclass(frozen=True, slots=True)
class Booked:
    people: int
    #: Asked for and not called: booked already, being called, with a colleague, or may not be.
    left_out: int
    first_day: date
    last_day: date


async def _hours(session: AsyncSession, campaign_id: UUID) -> dict[str, Any] | None:
    """The campaign's calling hours, its row held: two presses at once take turns, and the second
    finds the first one's people booked."""
    held = await session.execute(
        text(
            f"SELECT {effective_hours_sql('c')} FROM campaigns c WHERE c.id = :cid "
            "FOR NO KEY UPDATE OF c"
        ),
        {"cid": campaign_id},
    )
    hours = held.scalar_one()
    return hours if isinstance(hours, dict) else None


def _opening(day: date, now: datetime) -> datetime:
    """The start of `day` in India, or now when it is today."""
    return max(datetime(day.year, day.month, day.day, tzinfo=IST).astimezone(UTC), now)


async def _refuse_what_waiting_cannot_lift(
    session: AsyncSession, *, tenant_id: UUID, campaign: sorted_people.Campaign, phone: str
) -> None:
    """What the gate would refuse every one of these calls for, said now and once. A refusal about
    one person is that person's, at the time of their call."""
    await refuse_on_trial(session, tenant_id=tenant_id, locked="campaigns")
    via = await dial_through(session, agent_id=campaign.agent_id, campaign_id=campaign.id)
    decision = await check_dispatch(
        session,
        tenant_id=tenant_id,
        agent_id=campaign.agent_id,
        phone_e164=phone,
        campaign_id=via.campaign_id,
        number_id=via.number_id,
        line=via.line,
    )
    if not decision.allowed and decision.rule in STANDING_REFUSALS - PERSON_LEVEL_REFUSALS:
        raise ProblemError.business_rule(
            str(decision.rule), decision.reason or "These calls cannot be placed."
        )


async def book(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    group: sorted_people.PeopleGroup | None,
    reason: str | None,
    contact_ids: Collection[UUID] | None,
    aim: str | None,
    when: When,
    day: date | None,
    now: datetime | None = None,
) -> Booked:
    """Book one call to each of the chosen people, on the day they asked for or on one day."""
    moment = now or datetime.now(UTC)
    hours = await _hours_or_404(session, campaign_id)
    campaign = await sorted_people.campaign_of(session, campaign_id)
    if campaign.archived or campaign.status not in ("running", "paused", "completed"):
        raise ProblemError.business_rule(
            "campaign_not_calling",
            "This campaign does not call anybody now, so nobody can be called again from it.",
        )
    note = None if aim is None and group == "not_reached" else clean_aim(aim or "")
    today = ist_wall_clock(moment).date()
    if when == "day" and (day is None or not today <= day <= today + MAX_HORIZON):
        raise ProblemError.business_rule(
            "campaign_again_day", f"Pick a day from today, up to {MAX_HORIZON.days} days ahead."
        )
    people, left_out = await sorted_people.chosen(
        session, campaign, group=group, reason=reason, contact_ids=contact_ids, limit=MAX_AT_ONCE
    )
    # Somebody booked by an earlier press is called once, for what that press said.
    waiting = await _booked_again(session, [p.phone_e164 for p in people])
    left_out += len(people)
    people = [p for p in people if p.phone_e164 not in waiting]
    left_out -= len(people)
    if not people:
        raise ProblemError.business_rule(
            "campaign_nobody_to_call",
            "Everybody you picked is being called already, or may not be.",
        )
    await _refuse_what_waiting_cannot_lift(
        session, tenant_id=tenant_id, campaign=campaign, phone=people[0].phone_e164
    )
    holidays = await business_holidays(session)
    batch, days = uuid7(), []
    for person in people:
        asked = person.call_on if when == "asked" else day
        at = _opening(asked, moment) if asked is not None else moment
        if when == "asked" and person.call_back_at is not None:
            # The very time they gave, kept by the call back this one takes the place of.
            at = max(person.call_back_at, moment)
        at = first_dial_not_before(at, hours, holidays)
        days.append(ist_wall_clock(at).date())
        await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=campaign.agent_id,
            source_call_id=person.call_id,
            source_execution_id=f"{callbacks.AGAIN_PREFIX}{batch}:{person.id}",
            lead_id=person.lead_id,
            phone_e164=person.phone_e164,
            requested_at=at,
            booked_at=moment,
            note=note,
            language=None,
        )
    await callbacks.taken_over(
        session, campaign_id=campaign_id, phones=[p.phone_e164 for p in people]
    )
    return Booked(len(people), left_out, min(days), max(days))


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
    campaign = await sorted_people.campaign_of(session, campaign_id)
    row = (
        await session.execute(
            text(
                f"{sorted_people.PEOPLE_SQL} SELECT p.phone_e164, p.lead_id, p.call_id, "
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


async def book_one(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    contact_id: UUID,
    person: Standing,
    aim: str,
    at: datetime,
    now: datetime,
) -> None:
    """One more call to somebody who asked for it themselves (`campaigns/forms`), from `at`. The
    gate is asked when it rings, as for every call booked here."""
    hours = await _hours(session, campaign_id)
    await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant_id,
        agent_id=person.agent_id,
        source_call_id=person.call_id,
        source_execution_id=f"{callbacks.AGAIN_FOR_FORM_PREFIX}{uuid7()}:{contact_id}",
        lead_id=person.lead_id,
        phone_e164=person.phone_e164,
        requested_at=first_dial_not_before(at, hours, await business_holidays(session)),
        booked_at=now,
        note=aim,
        language=None,
    )


async def _hours_or_404(session: AsyncSession, campaign_id: UUID) -> dict[str, Any] | None:
    if not await session.scalar(
        text("SELECT EXISTS (SELECT 1 FROM campaigns WHERE id = :cid)"), {"cid": campaign_id}
    ):
        raise ProblemError.not_found("Campaign")
    return await _hours(session, campaign_id)


async def _booked_again(session: AsyncSession, phones: Sequence[str]) -> set[str]:
    rows = await session.execute(
        text(
            "SELECT phone_e164 FROM scheduled_callbacks WHERE phone_e164 = ANY(:phones) "
            "AND status IN ('scheduled', 'dialing') "
            "AND left(source_execution_id, length(:prefix)) = :prefix"
        ),
        {"phones": list(phones), "prefix": callbacks.AGAIN_PREFIX},
    )
    return {str(phone) for (phone,) in rows}


_TOLD_SQL: Final = text(
    "SELECT g.purpose, g.goal, ce.campaign_answer ->> 'why' AS why, k.callback_requested, "
    "(SELECT COALESCE(q.question, o.question_redacted) FROM knowledge_gap_occurrences o "
    " LEFT JOIN teach_questions q ON q.question_key = o.topic_key "
    " WHERE o.call_id = k.id ORDER BY o.created_at, o.id LIMIT 1) AS question "
    "FROM calls k JOIN campaigns g ON g.id = k.campaign_id "
    "LEFT JOIN call_extractions ce ON ce.call_id = k.id WHERE k.id = :call"
)


async def told(session: AsyncSession, callback: callbacks.DueCallback) -> callbacks.WhyWeRing:
    """Why this call is placed and all the agent is told of it. Every part is a whole sentence
    within its own room, so `CALL_REASON_MAX` holds them all and nothing is cut at the end, where
    the aim stands."""
    row: Any = (await session.execute(_TOLD_SQL, {"call": callback.source_call_id})).first()
    call = await followed_call(session, callback.source_call_id)
    why = call.why if call is not None else None
    asked = bool(row is not None and row.callback_requested)
    parts = [
        campaign_call_reason(row.purpose, row.goal) if row is not None else None,
        "They asked to be called again." if asked else callbacks.our_own_call(why),
        call.told if call is not None else None,
        _said("Where they stood", row.why) if row is not None else None,
        _said("They asked", whole_sentences(row.question, QUESTION_CHARS))
        if row is not None and row.question
        else None,
        _said("What to do on this call", callback.note),
    ]
    return callbacks.WhyWeRing("asked" if asked else why, " ".join(filter(None, parts)))


def _said(label: str, words: str | None) -> str | None:
    said = " ".join((words or "").split())
    return None if not said else f"{label}: {said}{'' if said[-1] in '.!?' else '.'}"


__all__ = [
    "AIM_MAX",
    "AIM_MIN",
    "MAX_AT_ONCE",
    "Booked",
    "Standing",
    "When",
    "book",
    "book_one",
    "clean_aim",
    "standing",
    "told",
]
