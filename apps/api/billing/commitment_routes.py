"""Committed monthly usage over HTTP (D-1326). The rules are `commitments.py`.

GET  /v1/admin/tenants/{tenant_id}/commitment            where it stands, and what each step did
GET  /v1/admin/tenants/{tenant_id}/commitment/check      two prices against what a minute costs us
POST /v1/admin/tenants/{tenant_id}/commitment/offer      send an offer
POST /v1/admin/tenants/{tenant_id}/commitment/withdraw   take back an offer nobody answered
POST /v1/admin/tenants/{tenant_id}/commitment/end        end a running one
GET  /v1/billing/commitment                              the client's own view
POST /v1/billing/commitment/{commitment_id}/accept       the owner's yes
POST /v1/billing/commitment/{commitment_id}/decline      the owner's no

An offer below what a minute costs us is refused, with no way round it here: a commitment is a
promise for many minutes, and a price agreed below cost on purpose stays the operator's own act on
the client's price (`client_price_routes`).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.admin.service import tenant_exists
from apps.api.billing import commitments
from apps.api.billing.client_price import client_price_at, record_price
from apps.api.billing.client_price_routes import price_verdicts, standard_prices, stated_cost
from apps.api.billing.commitments import Commitment, Event, State
from apps.api.billing.display import exact_inr
from apps.api.billing.list_rates import exact_rate
from apps.api.billing.plans import IST
from apps.api.billing.rates import (
    PREMIUM_VOICE_TIER,
    PREPAID_TIERS,
    VALUE_VOICE_TIER,
    VOICE_TIERS,
    RateMargin,
    VoiceTier,
    voice_tier_label,
)
from apps.api.billing.service import (
    lock_tenant_credits,
    plan_tier_of,
    rate_to_display,
    to_paise,
)
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, record_admin_tenant_read, requires
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.core.stepup import StepUpGate
from apps.api.db.session import tenant_session
from apps.api.tenancy.client_requests import settle_with_offer, waiting_since
from apps.api.tenancy.closure import CLOSED_STATUS

router = APIRouter(prefix="/v1/admin/tenants/{tenant_id}/commitment", tags=["admin"])
client_router = APIRouter(prefix="/v1/billing/commitment", tags=["billing"])

AdminReader = Annotated[Principal, Depends(requires("billing:read", realm="admin"))]
Operator = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]
ClientReader = Annotated[Principal, Depends(requires("billing:read"))]
#: Agreeing to an amount is the owner's, like buying credit.
ClientOwner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]


def offer_confirmation(tenant_id: UUID, monthly: Decimal, clear: Decimal, studio: Decimal) -> str:
    """Bound to the client and every figure, so a captured header sends no other offer."""
    return (
        f"offer_commitment:{tenant_id}:{rate_to_display(monthly)}:"
        f"{rate_to_display(clear)}:{rate_to_display(studio)}"
    )


def end_confirmation(tenant_id: UUID) -> str:
    return f"end_commitment:{tenant_id}"


# --- what is said --------------------------------------------------------------------------


class CommittedVoiceOut(Strict):
    voice: VoiceTier
    label: str
    standard_inr_per_min: Decimal
    price_inr_per_min: Decimal


class CommitmentOut(Strict):
    """One agreement, offered or running, as both consoles read it."""

    id: UUID
    monthly_inr: Decimal
    voices: list[CommittedVoiceOut]
    offered_at: datetime
    #: The last IST day the offer can be accepted.
    open_until: date
    accepted_at: datetime | None
    accepted_by_name: str | None
    #: The month it is in, counted from the day it was accepted; null while it is an offer.
    month_first: date | None
    month_last: date | None
    #: Credit paid for in that month.
    added_inr: Decimal | None


class CommitmentStepOut(Strict):
    commitment_id: UUID
    event: Event
    at: datetime
    by_name: str | None
    reason: str | None
    #: The exact words the owner saw, on the step where they accepted.
    shown: str | None


class SuggestedPriceOut(Strict):
    from_inr: Decimal
    clear_inr_per_min: Decimal
    studio_inr_per_min: Decimal


class AdminCommitmentOut(Strict):
    state: State
    current: CommitmentOut | None
    #: When the client asked to talk about it, while that request waits, and what they wrote.
    asked_at: datetime | None
    asked_note: str | None
    #: What the client pays for a minute now: an offer is lower.
    pays: list[CommittedVoiceOut]
    suggestions: list[SuggestedPriceOut]
    offer_days: int
    #: Newest first.
    steps: list[CommitmentStepOut]
    #: Null when an offer can be sent; otherwise why this account has none.
    not_available: str | None


class VoiceCheckOut(Strict):
    voice: VoiceTier
    label: str
    price_inr_per_min: Decimal
    cost_inr_per_min: Decimal
    #: What is left of the price; below zero when it sells at a loss.
    keep_inr_per_min: Decimal
    margin_pct: str | None
    verdict: Literal["good", "thin", "below_cost"]


class CommitmentCheckOut(Strict):
    voices: list[VoiceCheckOut]


class ClientCommitmentOut(Strict):
    """What a client may do about a monthly amount: ask, answer an offer, or see the one it has."""

    state: State
    current: CommitmentOut | None
    #: From this much a month we talk about a lower price.
    from_inr: Decimal
    #: Said under an offer, and the line its owner ticks. Kept word for word with their yes.
    words: list[str]
    accept_line: str | None


class OfferIn(Strict):
    monthly_inr: Decimal = Field(gt=0, le=Decimal("99999999"), decimal_places=2)
    clear_inr_per_min: Decimal
    studio_inr_per_min: Decimal

    @field_validator("clear_inr_per_min", "studio_inr_per_min", mode="before")
    @classmethod
    def _exact(cls, value: object) -> Decimal:
        return exact_rate(value)


class EndCommitmentIn(Strict):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _said(cls, value: str) -> str:
        said = value.strip()
        if len(said) < 3:
            raise ValueError("say why this commitment is ending")
        return said


# --- reading -------------------------------------------------------------------------------


async def _user_names(session: AsyncSession, ids: set[UUID]) -> dict[UUID, str]:
    if not ids:
        return {}
    rows = await session.execute(
        text("SELECT id, COALESCE(name, email) FROM users WHERE id = ANY(:ids)"),
        {"ids": list(ids)},
    )
    return {UUID(str(row[0])): str(row[1]) for row in rows if row[1]}


async def _admin_names(session: AsyncSession, ids: set[UUID]) -> dict[UUID, str]:
    if not ids:
        return {}
    rows = await session.execute(
        text("SELECT id, COALESCE(name, email) FROM admin_users WHERE id = ANY(:ids)"),
        {"ids": list(ids)},
    )
    return {UUID(str(row[0])): str(row[1]) for row in rows if row[1]}


def _voices(
    prices: dict[VoiceTier, Decimal], standard: dict[VoiceTier, Decimal]
) -> list[CommittedVoiceOut]:
    return [
        CommittedVoiceOut(
            voice=voice,
            label=voice_tier_label(voice),
            standard_inr_per_min=standard[voice],
            # The published price may have fallen since: nobody pays more than it.
            price_inr_per_min=min(prices[voice], standard[voice]),
        )
        for voice in VOICE_TIERS
    ]


async def _commitment_out(
    session: AsyncSession, found: Commitment, *, tenant_id: UUID, at: datetime
) -> CommitmentOut:
    month = (
        None
        if found.accepted_at is None
        else commitments.month_holding(
            found.accepted_at.astimezone(IST).date(), at.astimezone(IST).date()
        )
    )
    names = await _user_names(session, {found.accepted_by} if found.accepted_by else set())
    return CommitmentOut(
        id=found.commitment_id,
        monthly_inr=found.monthly_inr,
        voices=_voices(found.prices, await standard_prices(session, at=at)),
        offered_at=found.offered_at,
        open_until=found.open_until,
        accepted_at=found.accepted_at,
        accepted_by_name=names.get(found.accepted_by) if found.accepted_by else None,
        month_first=None if month is None else month.first,
        month_last=None if month is None else month.last,
        added_inr=None
        if month is None
        else to_paise(await commitments.added_in(session, tenant_id=tenant_id, month=month)),
    )


async def _pays_now(
    session: AsyncSession, *, tenant_id: UUID, at: datetime
) -> tuple[dict[VoiceTier, Decimal], dict[VoiceTier, Decimal]]:
    """(the standard prices, what this client pays)."""
    standard = await standard_prices(session, at=at)
    own = await client_price_at(session, tenant_id=tenant_id, at=at)
    return standard, {v: rate if own is None else own.cap(v, rate) for v, rate in standard.items()}


async def _admin_out(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> AdminCommitmentOut:
    state, found = await commitments.in_force(session, tenant_id=tenant_id, at=at)
    steps = await commitments.history(session, tenant_id=tenant_id)
    admins = await _admin_names(session, {s.by_admin for s in steps if s.by_admin})
    people = await _user_names(session, {s.by_user for s in steps if s.by_user})
    standard, pays = await _pays_now(session, tenant_id=tenant_id, at=at)
    asked = await waiting_since(session, tenant_id=tenant_id, kind="commitment")
    invoiced = await plan_tier_of(session, tenant_id) not in PREPAID_TIERS
    return AdminCommitmentOut(
        state=state,
        current=None
        if found is None
        else await _commitment_out(session, found, tenant_id=tenant_id, at=at),
        asked_at=None if asked is None else asked.created_at,
        asked_note=None if asked is None else asked.note,
        pays=_voices(pays, standard),
        suggestions=[
            SuggestedPriceOut(
                from_inr=step.from_inr,
                clear_inr_per_min=step.prices[VALUE_VOICE_TIER],
                studio_inr_per_min=step.prices[PREMIUM_VOICE_TIER],
            )
            for step in commitments.price_steps()
        ],
        offer_days=get_settings().commitment_offer_days,
        steps=[
            CommitmentStepOut(
                commitment_id=step.commitment_id,
                event=step.event,
                at=step.at,
                by_name=admins.get(step.by_admin)
                if step.by_admin
                else people.get(step.by_user)
                if step.by_user
                else None,
                reason=step.reason,
                shown=step.shown,
            )
            for step in steps
        ],
        not_available=(
            "This account is invoiced on its own terms, not from credit." if invoiced else None
        ),
    )


async def _client_out(
    session: AsyncSession, *, tenant_id: UUID, at: datetime
) -> ClientCommitmentOut:
    state, found = await commitments.in_force(session, tenant_id=tenant_id, at=at)
    business = await _business(session, tenant_id)
    return ClientCommitmentOut(
        state=state,
        current=None
        if found is None
        else await _commitment_out(session, found, tenant_id=tenant_id, at=at),
        from_inr=get_settings().commitment_from_inr,
        words=[]
        if found is None
        else list(await commitments.offer_words(session, tenant_id=tenant_id)),
        accept_line=commitments.accept_line(business) if state == "offered" else None,
    )


async def _refuse_closed(session: AsyncSession, tenant_id: UUID) -> None:
    """Nobody can sign in to a closed account to answer, and its owner would be emailed an offer."""
    status = await session.scalar(
        text("SELECT status FROM organizations WHERE id = :tid"), {"tid": tenant_id}
    )
    if status == CLOSED_STATUS:
        raise ProblemError.conflict(
            "account_closed",
            "This account is closed, so it cannot be sent an offer.",
            remediation="Undo the closure on the client's page first, then send it.",
        )


async def _business(session: AsyncSession, tenant_id: UUID) -> str:
    name = await session.scalar(
        text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
    )
    return str(name)


# --- the operator's side -------------------------------------------------------------------


async def _assert_exists(session: AsyncSession, tenant_id: UUID) -> None:
    if not await tenant_exists(session, tenant_id):
        raise ProblemError.not_found("client")


def _operator_id(principal: Principal) -> UUID:
    if principal.user_id is None:
        raise ProblemError(
            kind="auth",
            code="commitment_actor_unknown",
            title="This session has no admin identity",
            detail="An offer has to be attributable to an operator.",
        )
    return principal.user_id


def _check(voice: VoiceTier, judged: RateMargin) -> VoiceCheckOut:
    cost = stated_cost(judged.cost)
    return VoiceCheckOut(
        voice=voice,
        label=voice_tier_label(voice),
        price_inr_per_min=judged.rate,
        cost_inr_per_min=cost,
        keep_inr_per_min=judged.rate - cost,
        margin_pct=None if judged.margin is None else f"{judged.margin * 100:.0f}",
        verdict="below_cost" if judged.below_cost else "thin" if judged.below_target else "good",
    )


@router.get(
    "",
    response_model=AdminCommitmentOut,
    openapi_extra=permission_meta("billing:read"),
    summary="This client's commitment to a monthly amount, and every step of it",
)
async def read_commitment(
    tenant_id: UUID, request: Request, principal: AdminReader
) -> AdminCommitmentOut:
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        out = await _admin_out(scoped, tenant_id=tenant_id, at=datetime.now(UTC))
        await record_admin_tenant_read(
            scoped, request=request, principal=principal, tenant_id=tenant_id
        )
    return out


@router.get(
    "/check",
    response_model=CommitmentCheckOut,
    openapi_extra=permission_meta("billing:read"),
    summary="What we would keep of a minute at these two prices",
)
async def check_commitment_prices(
    tenant_id: UUID,
    request: Request,
    principal: AdminReader,
    clear: Annotated[Decimal | None, Query(gt=0, le=1000, decimal_places=2)] = None,
    studio: Annotated[Decimal | None, Query(gt=0, le=1000, decimal_places=2)] = None,
) -> CommitmentCheckOut:
    """A price left out is the one the client pays now."""
    at = datetime.now(UTC)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        _standard, pays = await _pays_now(scoped, tenant_id=tenant_id, at=at)
        judged = await price_verdicts(
            scoped,
            {
                VALUE_VOICE_TIER: clear or pays[VALUE_VOICE_TIER],
                PREMIUM_VOICE_TIER: studio or pays[PREMIUM_VOICE_TIER],
            },
            at=at,
        )
        await record_admin_tenant_read(
            scoped, request=request, principal=principal, tenant_id=tenant_id
        )
    return CommitmentCheckOut(voices=[_check(voice, judged[voice]) for voice in VOICE_TIERS])


@router.post(
    "/offer",
    response_model=AdminCommitmentOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Offer this client a lower price for a monthly amount (step-up confirmed, audited)",
    description=(
        "The account's owner is emailed and accepts or declines it on their Billing page. Nothing "
        "changes until they accept. Both prices are at or below what the client pays now, and "
        "above what a minute costs us. Requires "
        "`X-Confirm-Action: offer_commitment:<tenant_id>:<monthly>:<clear>:<studio>`."
    ),
)
async def offer_commitment(
    tenant_id: UUID,
    payload: OfferIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> AdminCommitmentOut:
    prices: dict[VoiceTier, Decimal] = {
        VALUE_VOICE_TIER: payload.clear_inr_per_min,
        PREMIUM_VOICE_TIER: payload.studio_inr_per_min,
    }
    step_up.require(
        x_confirm_action,
        offer_confirmation(
            tenant_id, payload.monthly_inr, payload.clear_inr_per_min, payload.studio_inr_per_min
        ),
    )
    operator_id = _operator_id(principal)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        await lock_tenant_credits(scoped, tenant_id)
        await _refuse_closed(scoped, tenant_id)
        at = datetime.now(UTC)
        if await plan_tier_of(scoped, tenant_id) not in PREPAID_TIERS:
            raise ProblemError.business_rule(
                "commitment_not_prepaid",
                "This account is invoiced on its own terms, not from credit.",
                remediation="Change its terms under Money, Terms instead.",
            )
        await commitments.assert_none(scoped, tenant_id=tenant_id, at=at)
        _, pays = await _pays_now(scoped, tenant_id=tenant_id, at=at)
        _refuse_prices(prices, pays=pays, judged=await price_verdicts(scoped, prices, at=at))
        commitment_id = await commitments.offer(
            scoped,
            tenant_id=tenant_id,
            monthly_inr=payload.monthly_inr,
            prices=prices,
            at=at,
            by_admin=operator_id,
        )
        await settle_with_offer(scoped, tenant_id=tenant_id, admin_id=operator_id)
        await write_audit(
            scoped,
            action="commitment.offered",
            actor=principal,
            tenant_id=tenant_id,
            object_type="commitment",
            object_id=str(commitment_id),
            ip=client_request_ip(request),
            summary={
                "monthly_inr": str(payload.monthly_inr),
                "clear_inr_per_min": str(payload.clear_inr_per_min),
                "studio_inr_per_min": str(payload.studio_inr_per_min),
            },
        )
        return await _admin_out(scoped, tenant_id=tenant_id, at=at)


def _refuse_prices(
    prices: dict[VoiceTier, Decimal],
    *,
    pays: dict[VoiceTier, Decimal],
    judged: dict[VoiceTier, RateMargin],
) -> None:
    if prices[PREMIUM_VOICE_TIER] < prices[VALUE_VOICE_TIER]:
        raise ProblemError.business_rule(
            "commitment_studio_below_clear",
            "Studio cannot cost less than Clear.",
            remediation="Raise the Studio price, or lower the Clear one.",
        )
    dearer = [v for v in VOICE_TIERS if prices[v] > pays[v]]
    if dearer or prices == pays:
        raise ProblemError.business_rule(
            "commitment_not_lower",
            "They already pay "
            + " and ".join(f"{voice_tier_label(v)} {exact_inr(pays[v])}" for v in VOICE_TIERS)
            + " a minute.",
            remediation="An offer is lower than that on at least one voice, and higher on none.",
        )
    below = [
        f"{voice_tier_label(voice)} costs us {exact_inr(stated_cost(judged[voice].cost))} a minute"
        for voice in VOICE_TIERS
        if judged[voice].below_cost
    ]
    if below:
        raise ProblemError.business_rule(
            "commitment_below_cost",
            "That is less than a minute costs us: " + ", and ".join(below) + ".",
            remediation="Raise the price.",
        )


@router.post(
    "/withdraw",
    response_model=AdminCommitmentOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Take back an offer the client has not answered (audited)",
)
async def withdraw_commitment(
    tenant_id: UUID, request: Request, principal: Operator
) -> AdminCommitmentOut:
    operator_id = _operator_id(principal)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        commitment_id = await commitments.withdraw(
            scoped, tenant_id=tenant_id, at=at, by_admin=operator_id
        )
        await write_audit(
            scoped,
            action="commitment.withdrawn",
            actor=principal,
            tenant_id=tenant_id,
            object_type="commitment",
            object_id=str(commitment_id),
            ip=client_request_ip(request),
            summary={},
        )
        return await _admin_out(scoped, tenant_id=tenant_id, at=at)


@router.post(
    "/end",
    response_model=AdminCommitmentOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="End this client's commitment (step-up confirmed, audited)",
    description=(
        "New credit is at the standard price from now on. Credit already bought keeps its price. "
        "The account's owner is emailed. Requires `X-Confirm-Action: end_commitment:<tenant_id>`."
    ),
)
async def end_commitment(
    tenant_id: UUID,
    payload: EndCommitmentIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> AdminCommitmentOut:
    step_up.require(x_confirm_action, end_confirmation(tenant_id))
    operator_id = _operator_id(principal)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        commitment_id = await commitments.end(
            scoped, tenant_id=tenant_id, reason=payload.reason, at=at, by_admin=operator_id
        )
        await record_price(
            scoped,
            tenant_id=tenant_id,
            prices=None,
            reason=f"Commitment ended: {payload.reason}",
            operator_id=operator_id,
            at=at,
        )
        await write_audit(
            scoped,
            action="commitment.ended",
            actor=principal,
            tenant_id=tenant_id,
            object_type="commitment",
            object_id=str(commitment_id),
            ip=client_request_ip(request),
            summary={"reason": payload.reason},
        )
        return await _admin_out(scoped, tenant_id=tenant_id, at=at)


# --- the client's side ---------------------------------------------------------------------


@client_router.get(
    "",
    response_model=ClientCommitmentOut,
    openapi_extra=permission_meta("billing:read"),
    summary="Your commitment to a monthly amount, or the offer waiting for you",
)
async def my_commitment(principal: ClientReader) -> ClientCommitmentOut:
    assert principal.tenant_id is not None
    async with tenant_session(principal.tenant_id) as scoped:
        return await _client_out(scoped, tenant_id=principal.tenant_id, at=datetime.now(UTC))


def _person(principal: Principal) -> UUID:
    if principal.client_user_id is None:
        # An operator viewing the account would be agreeing with themselves.
        raise ProblemError.forbidden("Only the account's own owner can answer an offer.")
    return principal.client_user_id


@client_router.post(
    "/{commitment_id}/accept",
    response_model=ClientCommitmentOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Accept the offer (the account's owner)",
    description=(
        "Credit you buy from now on is at the offered prices. What you saw is kept with your "
        "answer. Only WHYB Voice can end a commitment."
    ),
)
async def accept_commitment(
    commitment_id: UUID, request: Request, principal: ClientOwner
) -> ClientCommitmentOut:
    assert principal.tenant_id is not None
    tenant_id, person = principal.tenant_id, _person(principal)
    async with tenant_session(tenant_id) as scoped:
        # Held to commit, so a payment arriving now is priced wholly before or after.
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        found = await commitments.accept(
            scoped,
            tenant_id=tenant_id,
            commitment_id=commitment_id,
            business=await _business(scoped, tenant_id),
            standard=await standard_prices(scoped, at=at),
            at=at,
            by_user=person,
        )
        assert found.offered_by is not None, "an offer is always an operator's"
        await record_price(
            scoped,
            tenant_id=tenant_id,
            prices=found.prices,
            reason=f"Committed to {exact_inr(found.monthly_inr)} a month",
            operator_id=found.offered_by,
            at=at,
        )
        await write_audit(
            scoped,
            action="commitment.accepted",
            actor=principal,
            tenant_id=tenant_id,
            object_type="commitment",
            object_id=str(commitment_id),
            ip=client_request_ip(request),
            summary={"monthly_inr": str(found.monthly_inr)},
        )
        return await _client_out(scoped, tenant_id=tenant_id, at=at)


@client_router.post(
    "/{commitment_id}/decline",
    response_model=ClientCommitmentOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Say no to the offer (the account's owner)",
)
async def decline_commitment(
    commitment_id: UUID, request: Request, principal: ClientOwner
) -> ClientCommitmentOut:
    assert principal.tenant_id is not None
    tenant_id, person = principal.tenant_id, _person(principal)
    async with tenant_session(tenant_id) as scoped:
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        await commitments.decline(
            scoped, tenant_id=tenant_id, commitment_id=commitment_id, at=at, by_user=person
        )
        await write_audit(
            scoped,
            action="commitment.declined",
            actor=principal,
            tenant_id=tenant_id,
            object_type="commitment",
            object_id=str(commitment_id),
            ip=client_request_ip(request),
            summary={},
        )
        return await _client_out(scoped, tenant_id=tenant_id, at=at)
