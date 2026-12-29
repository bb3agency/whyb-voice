"""A client that commits to a monthly amount pays less for a minute (D-1326, founder 29 Dec 2026).

    asked (a client request) ─▶ offered ─┬─▶ accepted ─▶ ended
                                         ├─▶ declined
                                         ├─▶ withdrawn
                                         └─▶ lapsed, when nobody answers by `open_until`

The founder's rules: a person of ours talks to the client first, an operator writes the offer, the
account's owner accepts it in their own console, and only we can end it. `commitment_events` holds
each step as a row that is never changed, the accepted one with the exact words the owner saw.

What a minute costs is not decided here. Accepting writes the client's own price
(`billing/client_price`), which every way of buying credit already reads, and ending writes the
return to the standard one, so there is one answer to what a client pays. While a commitment runs,
that price is changed only through it (`assert_price_is_free`).

A month of a commitment runs from the day it was accepted, so nobody owes a whole month's amount for
the last three days of a calendar one. Falling short changes nothing by itself: we are told
(`workers/commitments.check_commitment_months`) and call the client.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import commitment_prices

from apps.api.billing.credit_expiry import credit_expiry_months_for
from apps.api.billing.display import exact_inr
from apps.api.billing.models import PAID_CREDIT_REASONS
from apps.api.billing.number_rental import add_months
from apps.api.billing.plans import IST
from apps.api.billing.rates import (
    PREMIUM_VOICE_TIER,
    ROUNDING,
    VALUE_VOICE_TIER,
    VoiceTier,
    voice_tier_label,
)
from apps.api.billing.service import PAID_AT_SQL, PAYMENT_REF_SQL, payments_left_inr
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox_once

Event = Literal["offered", "accepted", "declined", "withdrawn", "ended"]
State = Literal["none", "offered", "active"]

#: The ARQ name of `workers/commitments.tell_about_commitment`.
COMMITMENT_NOTICE_JOB: Final = "tell_about_commitment"

#: How many steps the admin screen lists: several agreements' worth.
HISTORY_LIMIT: Final = 40
#: An amount as a person reads it: whole paise.
_PAISE: Final = Decimal("0.01")


@dataclass(frozen=True, slots=True)
class PriceStep:
    """From this amount a month, the two prices we suggest."""

    from_inr: Decimal
    prices: dict[VoiceTier, Decimal]


def price_steps() -> tuple[PriceStep, ...]:
    """The console's list, smallest amount first."""
    return tuple(
        PriceStep(amount, {VALUE_VOICE_TIER: clear, PREMIUM_VOICE_TIER: studio})
        for amount, clear, studio in commitment_prices.parse(get_settings().commitment_prices)
    )


def suggested(monthly_inr: Decimal, steps: tuple[PriceStep, ...]) -> PriceStep | None:
    """The highest step this amount reaches."""
    return next((step for step in reversed(steps) if monthly_inr >= step.from_inr), None)


@dataclass(frozen=True, slots=True)
class Step:
    """One row of the history."""

    commitment_id: UUID
    event: Event
    at: datetime
    reason: str | None
    by_admin: UUID | None
    by_user: UUID | None
    shown: str | None


@dataclass(frozen=True, slots=True)
class Commitment:
    """One agreement, as its rows leave it."""

    commitment_id: UUID
    monthly_inr: Decimal
    prices: dict[VoiceTier, Decimal]
    offered_at: datetime
    offered_by: UUID | None
    open_until: date
    accepted_at: datetime | None
    accepted_by: UUID | None
    #: Declined, taken back or ended.
    closed: bool

    def state(self, today: date) -> State:
        if self.closed:
            return "none"
        if self.accepted_at is not None:
            return "active"
        return "offered" if today <= self.open_until else "none"


_LATEST: Final = (
    "SELECT o.commitment_id, o.monthly_inr, o.clear_inr_per_min, o.studio_inr_per_min, o.at, "
    "o.by_admin, o.open_until, a.at, a.by_user, "
    "EXISTS (SELECT 1 FROM commitment_events e WHERE e.tenant_id = o.tenant_id "
    "AND e.commitment_id = o.commitment_id AND e.event IN ('declined', 'withdrawn', 'ended')) "
    "FROM commitment_events o LEFT JOIN commitment_events a ON a.tenant_id = o.tenant_id "
    "AND a.commitment_id = o.commitment_id AND a.event = 'accepted' "
    "WHERE o.tenant_id = :tid AND o.event = 'offered' "
    "AND o.commitment_id = COALESCE(CAST(:cid AS uuid), o.commitment_id) "
    "ORDER BY o.at DESC, o.id DESC LIMIT 1"
)


async def latest(
    session: AsyncSession, *, tenant_id: UUID, commitment_id: UUID | None = None
) -> Commitment | None:
    """The newest agreement, or the one named, whatever became of it. The tenant's own session."""
    row = (await session.execute(text(_LATEST), {"tid": tenant_id, "cid": commitment_id})).first()
    if row is None:
        return None
    return Commitment(
        commitment_id=UUID(str(row[0])),
        monthly_inr=Decimal(str(row[1])).quantize(_PAISE, rounding=ROUNDING),
        prices={
            VALUE_VOICE_TIER: Decimal(str(row[2])),
            PREMIUM_VOICE_TIER: Decimal(str(row[3])),
        },
        offered_at=row[4],
        offered_by=None if row[5] is None else UUID(str(row[5])),
        open_until=row[6],
        accepted_at=row[7],
        accepted_by=None if row[8] is None else UUID(str(row[8])),
        closed=bool(row[9]),
    )


async def in_force(
    session: AsyncSession, *, tenant_id: UUID, at: datetime
) -> tuple[State, Commitment | None]:
    """What stands now: an offer waiting, a commitment running, or nothing."""
    found = await latest(session, tenant_id=tenant_id)
    state: State = "none" if found is None else found.state(at.astimezone(IST).date())
    return state, None if state == "none" else found


async def offer_waits(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Is there an offer the client can answer now?"""
    state, _ = await in_force(session, tenant_id=tenant_id, at=datetime.now(UTC))
    return state == "offered"


async def history(session: AsyncSession, *, tenant_id: UUID) -> list[Step]:
    """Newest first."""
    rows = await session.execute(
        text(
            "SELECT commitment_id, event, at, reason, by_admin, by_user, shown "
            "FROM commitment_events WHERE tenant_id = :tid ORDER BY at DESC, id DESC LIMIT :limit"
        ),
        {"tid": tenant_id, "limit": HISTORY_LIMIT},
    )
    return [
        Step(
            commitment_id=UUID(str(row[0])),
            event=row[1],
            at=row[2],
            reason=row[3],
            by_admin=None if row[4] is None else UUID(str(row[4])),
            by_user=None if row[5] is None else UUID(str(row[5])),
            shown=row[6],
        )
        for row in rows
    ]


async def assert_price_is_free(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> None:
    """Refuse a change of the client's own price while a commitment decides it."""
    state, _ = await in_force(session, tenant_id=tenant_id, at=at)
    if state == "active":
        raise ProblemError.business_rule(
            "client_price_is_committed",
            "This client's price comes from their monthly commitment.",
            remediation="End the commitment first, under Committed usage.",
        )


async def assert_no_offer_waits(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> None:
    """Refuse a new price of the client's own while an offer waits: a yes to it would put the
    offered price in place of a lower one given since, and so raise what they pay."""
    state, _ = await in_force(session, tenant_id=tenant_id, at=at)
    if state == "offered":
        raise ProblemError.business_rule(
            "client_price_offer_waiting",
            "This client has an offer waiting, with prices of its own.",
            remediation="Take that offer back first, under Committed usage.",
        )


# --- the words -----------------------------------------------------------------------------


async def offer_words(session: AsyncSession, *, tenant_id: UUID) -> tuple[str, ...]:
    """What the offer says besides its figures. Founder-approved, 29 Dec 2026. How long the credit
    lasts is this client's own term, as Add credit says it: one that has not accepted the Terms
    stating an expiry has none."""
    months = await credit_expiry_months_for(session, tenant_id=tenant_id)
    credit = (
        "The credit is yours and does not expire."
        if months is None
        else f"The credit is yours and lasts {months} months."
    )
    return (
        credit,
        "If a month falls short, we call you before the price changes.",
        "To stop, contact us. We end it for you.",
    )


def accept_line(business: str) -> str:
    return f"I accept this commitment for {business}."


def shown_text(
    found: Commitment, *, words: Sequence[str], business: str, standard: Mapping[VoiceTier, Decimal]
) -> str:
    """The offer as the owner saw it, kept with their yes: where the standard price has fallen below
    an offered one since, the screen says the standard."""
    figures = [f"You add every month: {exact_inr(found.monthly_inr)}"]
    figures += [
        f"{voice_tier_label(voice)}: {exact_inr(min(price, standard[voice]))} a minute"
        for voice, price in found.prices.items()
    ]
    return "\n".join([*figures, *words, accept_line(business)])


# --- the steps -----------------------------------------------------------------------------


async def _write(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    commitment_id: UUID,
    event: Event,
    at: datetime,
    monthly_inr: Decimal | None = None,
    prices: dict[VoiceTier, Decimal] | None = None,
    open_until: date | None = None,
    shown: str | None = None,
    reason: str | None = None,
    by_admin: UUID | None = None,
    by_user: UUID | None = None,
) -> UUID:
    row_id = uuid7()
    try:
        async with session.begin_nested():
            await session.execute(
                text(
                    "INSERT INTO commitment_events (id, tenant_id, commitment_id, event, "
                    "monthly_inr, clear_inr_per_min, studio_inr_per_min, open_until, shown, "
                    "reason, by_admin, by_user, at) VALUES (:id, :tid, :cid, :event, :monthly, "
                    ":clear, :studio, :until, :shown, :reason, :admin, :user, :at)"
                ),
                {
                    "id": row_id,
                    "tid": tenant_id,
                    "cid": commitment_id,
                    "event": event,
                    "monthly": monthly_inr,
                    "clear": None if prices is None else prices[VALUE_VOICE_TIER],
                    "studio": None if prices is None else prices[PREMIUM_VOICE_TIER],
                    "until": open_until,
                    "shown": shown,
                    "reason": reason,
                    "admin": by_admin,
                    "user": by_user,
                    "at": at,
                },
            )
    except IntegrityError as exc:
        if "ux_commitment_events" not in str(exc.orig):
            raise
        raise _moved_on() from exc
    return row_id


async def _is_theirs(session: AsyncSession, tenant_id: UUID, commitment_id: UUID) -> bool:
    """Whether this client was ever offered it: a neighbour's id is not found, not "moved on"."""
    return (
        await session.scalar(
            text(
                "SELECT 1 FROM commitment_events "
                "WHERE tenant_id = :tenant AND commitment_id = :id LIMIT 1"
            ),
            {"tenant": tenant_id, "id": commitment_id},
        )
        is not None
    )


def _moved_on() -> ProblemError:
    return ProblemError.conflict(
        "commitment_moved_on",
        "This offer has already been answered.",
        remediation="Reload the page to see where it stands.",
    )


async def assert_none(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> None:
    """Refuse a second offer beside one that waits, or beside a commitment that runs."""
    state, _ = await in_force(session, tenant_id=tenant_id, at=at)
    if state == "active":
        raise ProblemError.business_rule(
            "commitment_already_there",
            "This client has a commitment running.",
            remediation="End it first.",
        )
    if state == "offered":
        raise ProblemError.business_rule(
            "commitment_already_there",
            "This client has an offer waiting.",
            remediation="Take that offer back first.",
        )


async def offer(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    monthly_inr: Decimal,
    prices: dict[VoiceTier, Decimal],
    at: datetime,
    by_admin: UUID,
) -> UUID:
    """A new offer. The caller holds the client's credit lock, has judged the prices and asked
    `assert_none`."""
    commitment_id = uuid7()
    until = at.astimezone(IST).date() + timedelta(days=get_settings().commitment_offer_days)
    await _write(
        session,
        tenant_id=tenant_id,
        commitment_id=commitment_id,
        event="offered",
        at=at,
        monthly_inr=monthly_inr,
        prices=prices,
        open_until=until,
        by_admin=by_admin,
    )
    await owe_notice(session, tenant_id=tenant_id, commitment_id=commitment_id, event="offered")
    return commitment_id


async def _waiting(
    session: AsyncSession, *, tenant_id: UUID, commitment_id: UUID | None, at: datetime
) -> Commitment:
    state, found = await in_force(session, tenant_id=tenant_id, at=at)
    if (
        state != "offered"
        or found is None
        or (commitment_id is not None and found.commitment_id != commitment_id)
    ):
        if commitment_id is not None and not await _is_theirs(session, tenant_id, commitment_id):
            raise ProblemError.not_found("offer")
        raise _moved_on()
    return found


async def accept(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    commitment_id: UUID,
    business: str,
    standard: Mapping[VoiceTier, Decimal],
    at: datetime,
    by_user: UUID,
) -> Commitment:
    """The owner's yes, with the words they saw. The caller writes the price beside it."""
    found = await _waiting(session, tenant_id=tenant_id, commitment_id=commitment_id, at=at)
    await _write(
        session,
        tenant_id=tenant_id,
        commitment_id=commitment_id,
        event="accepted",
        at=at,
        shown=shown_text(
            found,
            words=await offer_words(session, tenant_id=tenant_id),
            business=business,
            standard=standard,
        ),
        by_user=by_user,
    )
    await owe_notice(session, tenant_id=tenant_id, commitment_id=commitment_id, event="accepted")
    return found


async def decline(
    session: AsyncSession, *, tenant_id: UUID, commitment_id: UUID, at: datetime, by_user: UUID
) -> None:
    await _waiting(session, tenant_id=tenant_id, commitment_id=commitment_id, at=at)
    await _write(
        session,
        tenant_id=tenant_id,
        commitment_id=commitment_id,
        event="declined",
        at=at,
        by_user=by_user,
    )
    await owe_notice(session, tenant_id=tenant_id, commitment_id=commitment_id, event="declined")


async def withdraw(session: AsyncSession, *, tenant_id: UUID, at: datetime, by_admin: UUID) -> UUID:
    """Take back an offer nobody has answered. The client is not told: it simply goes."""
    found = await _waiting(session, tenant_id=tenant_id, commitment_id=None, at=at)
    await _write(
        session,
        tenant_id=tenant_id,
        commitment_id=found.commitment_id,
        event="withdrawn",
        at=at,
        by_admin=by_admin,
    )
    return found.commitment_id


async def end(
    session: AsyncSession, *, tenant_id: UUID, reason: str, at: datetime, by_admin: UUID
) -> UUID:
    """End a running commitment. The caller puts the client back on the standard price."""
    state, found = await in_force(session, tenant_id=tenant_id, at=at)
    if state != "active" or found is None:
        raise ProblemError.business_rule(
            "commitment_not_running",
            "This client has no commitment to end.",
            remediation="Reload the page to see where it stands.",
        )
    await _write(
        session,
        tenant_id=tenant_id,
        commitment_id=found.commitment_id,
        event="ended",
        at=at,
        reason=reason,
        by_admin=by_admin,
    )
    await owe_notice(session, tenant_id=tenant_id, commitment_id=found.commitment_id, event="ended")
    return found.commitment_id


async def owe_notice(
    session: AsyncSession, *, tenant_id: UUID, commitment_id: UUID, event: Event
) -> None:
    """Promise the email about one step, in the transaction that made it."""
    await enqueue_outbox_once(
        session,
        job=COMMITMENT_NOTICE_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "commitment_id": str(commitment_id),
            "event": event,
        },
        dedupe_key=f"commitment:{commitment_id}:{event}",
    )


# --- the month -----------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Month:
    """One month of a commitment, in IST days. `last` is its last day."""

    first: date
    last: date


def month_holding(accepted_on: date, day: date) -> Month:
    """The commitment's month that `day` falls in, counted from the day it was accepted."""
    months = max((day.year - accepted_on.year) * 12 + day.month - accepted_on.month, 0)
    if add_months(accepted_on, months) > day:
        months -= 1
    first = add_months(accepted_on, months)
    return Month(first, add_months(accepted_on, months + 1) - timedelta(days=1))


async def added_in(session: AsyncSession, *, tenant_id: UUID, month: Month) -> Decimal:
    """Credit the client paid for in that month and we still hold. A gift is not theirs, and money
    given back to them, disputed or typed in by mistake was not added (`payments_left_inr`). An
    online payment counts on the day they paid it, though its report reached us the next day."""
    rows = await session.execute(
        text(
            f"SELECT {PAYMENT_REF_SQL}, SUM(delta) FROM credit_ledger WHERE tenant_id = :tid "
            "AND reason = ANY(CAST(:paid AS text[])) AND delta > 0 "
            # No payment is credited before it is paid, so the first line only bounds the read.
            "AND occurred_at >= CAST(:first AS date)::timestamp AT TIME ZONE 'Asia/Kolkata' "
            f"AND {PAID_AT_SQL} >= CAST(:first AS date)::timestamp AT TIME ZONE 'Asia/Kolkata' "
            f"AND {PAID_AT_SQL} < (CAST(:last AS date) + 1)::timestamp "
            "AT TIME ZONE 'Asia/Kolkata' "
            "GROUP BY 1"
        ),
        {
            "tid": tenant_id,
            "paid": list(PAID_CREDIT_REASONS),
            "first": month.first,
            "last": month.last,
        },
    )
    landed = {row[0]: Decimal(str(row[1])) for row in rows}
    left = await payments_left_inr(
        session, tenant_id=tenant_id, payment_refs=[ref for ref in landed if ref is not None]
    )
    # A payment corrected upwards in a later month holds more than landed in this one.
    return sum(
        (
            amount if ref is None else min(amount, max(left[ref], Decimal(0)))
            for ref, amount in landed.items()
        ),
        Decimal(0),
    )


__all__ = [
    "COMMITMENT_NOTICE_JOB",
    "Commitment",
    "Event",
    "Month",
    "PriceStep",
    "State",
    "Step",
    "accept",
    "accept_line",
    "added_in",
    "assert_no_offer_waits",
    "assert_none",
    "assert_price_is_free",
    "decline",
    "end",
    "history",
    "in_force",
    "latest",
    "month_holding",
    "offer",
    "offer_waits",
    "offer_words",
    "owe_notice",
    "price_steps",
    "shown_text",
    "suggested",
    "withdraw",
]
