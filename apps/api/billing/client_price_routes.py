"""Setting one client's own price per minute (D-1183). The rule itself is `client_price.py`.

Three things an operator decides, and one request carries them: the two prices, the reason, and
whether the credit the client already holds takes the new price too. Held credit can only get
cheaper (`service.reprice_lot`), so the answer to the last one never costs the client anything.

A price above the standard one is refused, because we publish a price and charge nobody more.
One below what a minute costs us is allowed only when the request says so: the cost is an
estimate made from the dearest inputs, and a price agreed with one client is the founder's call,
unlike the standard card, which the same estimate refuses outright (`credit_packs.card_refusals`).
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import Field, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.admin.service import tenant_exists
from apps.api.billing.client_price import ClientPrice, client_price_at, price_history
from apps.api.billing.credit_packs import card_margins, deployment_engine, one_price_card
from apps.api.billing.display import display_inr
from apps.api.billing.floor_inputs import floor_inputs
from apps.api.billing.list_rates import card_at, card_with_rates, exact_rate
from apps.api.billing.lots import read_open_lots
from apps.api.billing.own_model_prompt import floor_prompt_basis, tokens_of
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
    LotRates,
    lock_tenant_credits,
    plan_tier_of,
    rate_to_display,
    reprice_lot,
)
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, record_admin_tenant_read, requires
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.stepup import StepUpGate
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session

router = APIRouter(prefix="/v1/admin/tenants/{tenant_id}/client-price", tags=["admin"])

AdminReader = Annotated[Principal, Depends(requires("billing:read", realm="admin"))]
Operator = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]


def set_price_confirmation(tenant_id: UUID, clear: Decimal, studio: Decimal) -> str:
    """Bound to the client and both figures, so a captured header sets no other price."""
    return f"set_client_price:{tenant_id}:{rate_to_display(clear)}:{rate_to_display(studio)}"


def end_price_confirmation(tenant_id: UUID) -> str:
    return f"end_client_price:{tenant_id}"


class VoicePriceOut(Strict):
    voice: VoiceTier
    label: str
    standard_inr_per_min: Decimal
    #: The special price an operator set, or null while there is none.
    special_inr_per_min: Decimal | None
    #: What the client pays: the lower of the two.
    pays_inr_per_min: Decimal
    #: Our estimate of what one more minute costs us, made from the dearest inputs.
    cost_inr_per_min: Decimal


class PriceChangeOut(Strict):
    #: Null on both means the client went back to the standard price.
    clear_inr_per_min: Decimal | None
    studio_inr_per_min: Decimal | None
    reason: str
    set_at: datetime
    set_by_name: str | None


class ClientPriceOut(Strict):
    voices: list[VoicePriceOut]
    special: bool
    #: Newest first.
    history: list[PriceChangeOut]
    #: Credit the client holds that costs more per minute than they pay now.
    held_above_price_inr: Decimal
    #: Null when a price can be set; otherwise why this account has none.
    not_available: str | None


class SetClientPriceIn(Strict):
    clear_inr_per_min: Decimal
    studio_inr_per_min: Decimal
    reason: str = Field(min_length=3, max_length=500)
    #: Also lower the price of the credit the client already holds.
    include_held_credit: bool
    #: Required true when a price is below our estimated cost.
    accept_below_cost: bool = False

    @field_validator("clear_inr_per_min", "studio_inr_per_min", mode="before")
    @classmethod
    def _exact(cls, value: object) -> Decimal:
        return exact_rate(value)

    @field_validator("reason")
    @classmethod
    def _said(cls, value: str) -> str:
        return _reason(value)


class EndClientPriceIn(Strict):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _said(cls, value: str) -> str:
        return _reason(value)


def _reason(value: str) -> str:
    trimmed = value.strip()
    if len(trimmed) < 3:
        raise ValueError("say why this client's price is changing")
    return trimmed


async def _standard(session: AsyncSession, *, at: datetime) -> dict[VoiceTier, Decimal]:
    """The standard price of a minute on each voice: every pack has the same (D-1182)."""
    first = card_with_rates(await card_at(session, at=at))[0]
    return {voice: first.inr_per_min(voice) for voice in VOICE_TIERS}


async def _verdicts(
    session: AsyncSession, prices: dict[VoiceTier, Decimal], *, at: datetime
) -> dict[VoiceTier, RateMargin]:
    """Each price against what a minute costs us, by the arithmetic the card is judged with."""
    card = one_price_card(
        (("client", Decimal("1")),),
        clear=prices[VALUE_VOICE_TIER],
        studio=prices[PREMIUM_VOICE_TIER],
    )
    judged = card_margins(
        card,
        own_model_prompt_tokens=tokens_of(await floor_prompt_basis()),
        inputs=await floor_inputs(session, engine=deployment_engine(), at=at),
    )
    return {voice: verdict for _, voice, verdict in judged}


async def _out(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> ClientPriceOut:
    standard = await _standard(session, at=at)
    own = await client_price_at(session, tenant_id=tenant_id, at=at)
    pays = {v: rate if own is None else own.cap(v, rate) for v, rate in standard.items()}
    special = {
        VALUE_VOICE_TIER: own.clear_inr_per_min if own else None,
        PREMIUM_VOICE_TIER: own.studio_inr_per_min if own else None,
    }
    costs = await _verdicts(session, pays, at=at)
    history = await price_history(session, tenant_id=tenant_id, at=at)
    names = {
        UUID(str(row[0])): str(row[1])
        for row in await session.execute(
            text("SELECT id, name FROM admin_users WHERE id = ANY(:ids)"),
            {"ids": list({row.set_by for row in history})},
        )
    }
    held = sum(
        (
            lot.credits_remaining
            for lot in await read_open_lots(session, tenant_id=tenant_id)
            if lot.clear_inr_per_min > pays[VALUE_VOICE_TIER]
            or lot.studio_inr_per_min > pays[PREMIUM_VOICE_TIER]
        ),
        Decimal("0"),
    )
    invoiced = await plan_tier_of(session, tenant_id) not in PREPAID_TIERS
    return ClientPriceOut(
        voices=[
            VoicePriceOut(
                voice=voice,
                label=voice_tier_label(voice),
                standard_inr_per_min=standard[voice],
                special_inr_per_min=special[voice],
                pays_inr_per_min=pays[voice],
                cost_inr_per_min=costs[voice].cost,
            )
            for voice in VOICE_TIERS
        ],
        special=own is not None,
        history=[
            PriceChangeOut(
                clear_inr_per_min=row.clear_inr_per_min,
                studio_inr_per_min=row.studio_inr_per_min,
                reason=row.reason,
                set_at=row.set_at,
                set_by_name=names.get(row.set_by),
            )
            for row in history
        ],
        held_above_price_inr=held,
        not_available=(
            "This account is invoiced on its own terms, not from credit." if invoiced else None
        ),
    )


def _refuse_price(
    prices: dict[VoiceTier, Decimal],
    *,
    standard: dict[VoiceTier, Decimal],
    current: ClientPrice | None,
    include_held_credit: bool,
) -> None:
    dearer = [
        f"{voice_tier_label(voice)} {display_inr(prices[voice])} against {display_inr(rate)}"
        for voice, rate in standard.items()
        if prices[voice] > rate
    ]
    if dearer:
        raise ProblemError.business_rule(
            "client_price_above_standard",
            "A special price cannot be higher than the standard one: " + ", ".join(dearer) + ".",
            remediation="Type a price at or below the standard one for each voice.",
        )
    if prices[PREMIUM_VOICE_TIER] < prices[VALUE_VOICE_TIER]:
        raise ProblemError.business_rule(
            "client_price_studio_below_clear",
            "Studio cannot cost less than Clear.",
            remediation="Raise the Studio price, or lower the Clear one.",
        )
    if prices == standard:
        raise ProblemError.business_rule(
            "client_price_is_standard",
            "Those are the standard prices, so there is nothing special to save.",
            remediation="To end a special price, go back to the standard price instead.",
        )
    if (
        current is not None
        and not include_held_credit
        and prices
        == {
            VALUE_VOICE_TIER: current.clear_inr_per_min,
            PREMIUM_VOICE_TIER: current.studio_inr_per_min,
        }
    ):
        raise ProblemError.business_rule(
            "client_price_unchanged",
            "This client already has those prices.",
            remediation="Nothing was changed.",
        )


async def _record(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    prices: dict[VoiceTier, Decimal] | None,
    reason: str,
    operator_id: UUID,
    at: datetime,
) -> UUID:
    row_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO client_prices (id, tenant_id, clear_inr_per_min, studio_inr_per_min, "
            "reason, set_by, set_at) VALUES (:id, :tid, :clear, :studio, :reason, :by, :at)"
        ),
        {
            "id": row_id,
            "tid": tenant_id,
            "clear": None if prices is None else prices[VALUE_VOICE_TIER],
            "studio": None if prices is None else prices[PREMIUM_VOICE_TIER],
            "reason": reason,
            "by": operator_id,
            "at": at,
        },
    )
    return row_id


async def _lower_held_credit(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    prices: dict[VoiceTier, Decimal],
    reason: str,
    operator_id: UUID,
) -> tuple[int, Decimal]:
    """Every open purchase that costs more on a voice, taken down to the new price on it."""
    lowered, credit = 0, Decimal("0")
    for lot in await read_open_lots(session, tenant_id=tenant_id):
        rates = LotRates(
            clear_inr_per_min=min(lot.clear_inr_per_min, prices[VALUE_VOICE_TIER]),
            studio_inr_per_min=min(lot.studio_inr_per_min, prices[PREMIUM_VOICE_TIER]),
        )
        if (rates.clear_inr_per_min, rates.studio_inr_per_min) == (
            lot.clear_inr_per_min,
            lot.studio_inr_per_min,
        ):
            continue
        await reprice_lot(
            session,
            tenant_id=tenant_id,
            lot_id=lot.lot_id,
            rates=rates,
            reason=reason,
            operator_id=operator_id,
        )
        lowered += 1
        credit += lot.credits_remaining
    return lowered, credit


def _operator_id(principal: Principal) -> UUID:
    if principal.user_id is None:
        raise ProblemError(
            kind="auth",
            code="client_price_actor_unknown",
            title="This session has no admin identity",
            detail="A client's price has to be attributable to an operator.",
        )
    return principal.user_id


async def _assert_exists(session: AsyncSession, tenant_id: UUID) -> None:
    if not await tenant_exists(session, tenant_id):
        raise ProblemError.not_found("client")


@router.get(
    "",
    response_model=ClientPriceOut,
    openapi_extra=permission_meta("billing:read"),
    summary="What this client pays for a minute, beside the standard price",
)
async def read_client_price(
    tenant_id: UUID, request: Request, principal: AdminReader
) -> ClientPriceOut:
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        out = await _out(scoped, tenant_id=tenant_id, at=datetime.now(UTC))
        await record_admin_tenant_read(
            scoped, request=request, principal=principal, tenant_id=tenant_id
        )
    return out


@router.post(
    "",
    response_model=ClientPriceOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Give this client a special price per minute (step-up confirmed, audited)",
    description=(
        "Every rupee of credit the client buys or is given from now on is priced at these two "
        "figures, however it arrives. Prices are exact decimal strings, at or below the "
        "standard price. With `include_held_credit`, credit they already hold is lowered to "
        "them too. A price under our estimated cost needs `accept_below_cost`. Requires "
        "`X-Confirm-Action: set_client_price:<tenant_id>:<clear>:<studio>`."
    ),
)
async def set_client_price(
    tenant_id: UUID,
    payload: SetClientPriceIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> ClientPriceOut:
    prices: dict[VoiceTier, Decimal] = {
        VALUE_VOICE_TIER: payload.clear_inr_per_min,
        PREMIUM_VOICE_TIER: payload.studio_inr_per_min,
    }
    step_up.require(
        x_confirm_action,
        set_price_confirmation(tenant_id, payload.clear_inr_per_min, payload.studio_inr_per_min),
    )
    operator_id = _operator_id(principal)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        # Held to commit, so a payment arriving now is priced wholly before or after.
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        if await plan_tier_of(scoped, tenant_id) not in PREPAID_TIERS:
            raise ProblemError.business_rule(
                "client_price_not_prepaid",
                "This account is invoiced on its own terms, not from credit.",
                remediation="Change its terms under Commercials instead.",
            )
        before = await client_price_at(scoped, tenant_id=tenant_id, at=at)
        _refuse_price(
            prices,
            standard=await _standard(scoped, at=at),
            current=before,
            include_held_credit=payload.include_held_credit,
        )
        below = [
            f"{voice_tier_label(voice)} costs us about {display_inr(verdict.cost)} a minute"
            for voice, verdict in (await _verdicts(scoped, prices, at=at)).items()
            if verdict.below_cost
        ]
        if below and not payload.accept_below_cost:
            raise ProblemError.business_rule(
                "client_price_below_cost",
                "That is less than a minute costs us: " + ", and ".join(below) + ".",
                remediation="Raise the price, or confirm that you mean to sell below cost.",
            )
        row_id = await _record(
            scoped,
            tenant_id=tenant_id,
            prices=prices,
            reason=payload.reason,
            operator_id=operator_id,
            at=at,
        )
        lowered, credit = (
            await _lower_held_credit(
                scoped,
                tenant_id=tenant_id,
                prices=prices,
                reason=payload.reason,
                operator_id=operator_id,
            )
            if payload.include_held_credit
            else (0, Decimal("0"))
        )
        await write_audit(
            scoped,
            action="credit.client_price_set",
            actor=principal,
            tenant_id=tenant_id,
            object_type="client_prices",
            object_id=str(row_id),
            ip=client_request_ip(request),
            summary={
                "previous_clear_inr_per_min": _said_price(before, VALUE_VOICE_TIER),
                "previous_studio_inr_per_min": _said_price(before, PREMIUM_VOICE_TIER),
                "clear_inr_per_min": str(payload.clear_inr_per_min),
                "studio_inr_per_min": str(payload.studio_inr_per_min),
                "below_cost": bool(below),
                "purchases_lowered": lowered,
                "credit_lowered_inr": str(credit),
                "reason": payload.reason,
            },
        )
        return await _out(scoped, tenant_id=tenant_id, at=at)


@router.post(
    "/end",
    response_model=ClientPriceOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Put this client back on the standard price (step-up confirmed, audited)",
    description=(
        "New credit is priced at the standard price again. Credit already bought keeps the "
        "price it has. Requires `X-Confirm-Action: end_client_price:<tenant_id>`."
    ),
)
async def end_client_price(
    tenant_id: UUID,
    payload: EndClientPriceIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> ClientPriceOut:
    step_up.require(x_confirm_action, end_price_confirmation(tenant_id))
    operator_id = _operator_id(principal)
    async with tenant_session(tenant_id) as scoped:
        await _assert_exists(scoped, tenant_id)
        await lock_tenant_credits(scoped, tenant_id)
        at = datetime.now(UTC)
        before = await client_price_at(scoped, tenant_id=tenant_id, at=at)
        if before is None:
            raise ProblemError.business_rule(
                "client_price_not_set",
                "This client already pays the standard price.",
                remediation="Nothing was changed.",
            )
        row_id = await _record(
            scoped,
            tenant_id=tenant_id,
            prices=None,
            reason=payload.reason,
            operator_id=operator_id,
            at=at,
        )
        await write_audit(
            scoped,
            action="credit.client_price_ended",
            actor=principal,
            tenant_id=tenant_id,
            object_type="client_prices",
            object_id=str(row_id),
            ip=client_request_ip(request),
            summary={
                "previous_clear_inr_per_min": _said_price(before, VALUE_VOICE_TIER),
                "previous_studio_inr_per_min": _said_price(before, PREMIUM_VOICE_TIER),
                "reason": payload.reason,
            },
        )
        return await _out(scoped, tenant_id=tenant_id, at=at)


def _said_price(price: ClientPrice | None, voice: VoiceTier) -> str | None:
    if price is None:
        return None
    value = {
        VALUE_VOICE_TIER: price.clear_inr_per_min,
        PREMIUM_VOICE_TIER: price.studio_inr_per_min,
    }[voice]
    return str(value)


__all__ = ["end_price_confirmation", "router", "set_price_confirmation"]
