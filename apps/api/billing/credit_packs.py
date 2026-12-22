"""Prepaid CREDIT PACKS, all selling a minute at the same two rates (D-547, D-1182).

A credit pack is a PRICING SHAPE on top of the wallet (`credit_ledger`): the client pays a
fixed amount and gets that many credits (**1 credit = ₹1**, always, `CREDIT_INR`). Packs
differ in amount only: **a minute costs the same whichever pack bought it** (founder, 23 Dec
2026, D-1182), one price on Clear and one on Studio, and `card_refusals` refuses a card where
two packs differ.

The rates still sit on each pack rather than on the card as a whole, because the lot a
purchase opens freezes its own copy of them: a later price change never reprices credit
already bought (`billing/lots.py`).

THE MODEL, in one paragraph
---------------------------
Every pack carries `clear_inr_per_min` and `studio_inr_per_min`. Which one prices a call
is a property of the AGENT that took it — its voice tier, derived from the voice's provider
(`rates.VoiceTier`, plan §2.3.7) — never of the wallet. So the same 15,000 credits buy
3,333 minutes on a Clear agent and 2,500 on a Studio one, and the wallet screen quotes
both (plan Q7). `bonus_pct` is zero on every pack and is retained ONLY as the deprecated
field named in §10; nothing sets it and nothing new may read it.

WHY A STATIC CODE CATALOGUE, NOT A TABLE
----------------------------------------
The catalogue is six founder-set prices that hold a cost-floor invariant checked in CI. It
is NOT operator-editable: a pack whose rate an operator could lower from a console is a
pack whose margin guard an operator could silently break, and the whole point of
`tests/credit_packs_test.py` is that moving a rate is a code change a reviewer sees and CI
scores. A DB table would move the numbers out of the guard's reach for nothing gained —
there is no per-tenant pack, no scheduling, no A/B. So this is code (D-39: a migration is
built only when the schema genuinely needs one, and a static pricing constant does not).
`platform_list_rates` still records WHEN a card came into force (`billing/list_rates.
record_card`) — that is history, not an edit surface.

THE MARGIN INVARIANT — TWO FLOORS, AND IT IS A COST FLOOR, NOT A TARGET
----------------------------------------------------------------------
Each of a pack's two rates is judged against ITS OWN voice's cost floor ON THE ENGINE THE
DEPLOYMENT RUNS (`rates.cost_floor_inr_per_min(voice, engine=...)`, D-681), because the
Studio floor is the dearer one and a minute costs us different amounts on different engines.
The verdict shape is `rates.rate_margin`, shared with the committed-bundle guard (D-469) so
a screen and a test cannot disagree about what "thin" means:

* **below cost is a REFUSAL** — `card_refusals` names it, `tests/credit_packs_test.py`
  fails on it, and the ops console will not write a card containing it.
* **below `MIN_GROSS_MARGIN` is a WARNING.** The founder's card of 11 Oct 2026 (D-728:
  Clear ₹4.50, Studio ₹6.00, flat) is judged against the floor of the engine in use, struck
  from the published parts of its minute (`own_stack_costs`), so the margins move with them.
  Nothing is below COST. The thin cells are a deliberate opening price, not a defect.
  ⚠ **DO NOT "FIX" A THIN CELL BY MOVING A RATE** — that is a pricing decision, not a test
  failure.

Two more refusals: Studio may not cost less than Clear (invariant 6, plan §2.3), and every
pack must sell a minute at one price (D-1182).
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Final

from apps.api.billing.rates import (
    MIN_GROSS_MARGIN,
    MONEY_Q,
    PREMIUM_VOICE_TIER,
    ROUNDING,
    VALUE_VOICE_TIER,
    VOICE_TIERS,
    FloorInputs,
    RateMargin,
    VoiceTier,
    cost_floor_inr_per_min,
    gateway_fee_inr_per_min,
    rate_margin,
)
from apps.api.core.settings import get_settings

# The gross-margin floor and its formula are HOISTED to `billing/rates.py` and imported
# here (D-469): the committed-volume bundle plans check the SAME invariant against the
# SAME cost floor, and one constant in the lowest money module is the only way the two
# guards cannot drift. Re-exported through this module's `__all__` so
# `from billing.credit_packs import MIN_GROSS_MARGIN` — the spelling
# `tests/credit_packs_test.py` uses — keeps working unchanged.

# 1 credit = ₹1. A named constant rather than a bare `1` so the identity is greppable and
# every derivation that assumes it (paid_credits, the talk-time algebra) points here.
CREDIT_INR: Final[Decimal] = Decimal("1")

# The `meta.kind` every bonus ledger entry carries, mirroring `service.ADJUSTMENT_META_KIND`:
# the ledger `reason` is the coarse enum ('bonus'), and this names the exact promotion so an
# auditor reading the row knows it was a pack bonus and which pack funded it.
#
# ⚠ NOTHING WRITES A NEW ONE. No pack carries a bonus since D-547; this constant and its
# clawback twin stay for the rows already on the append-only ledger and for the reversal
# path that still has to be able to recognise them (hard rule 8's two-step: the writer goes
# in Phase B, the reason and these kinds in release 2, plan §10).
PACK_BONUS_META_KIND: Final[str] = "credit_pack_bonus"

# The `meta.kind` on the entry that takes a pack bonus BACK when the purchase that earned it
# is refunded. Its own kind rather than a flag on the grant's, because the grant row is on an
# append-only ledger and cannot be annotated (hard rule 4) — and because "how much of this
# pack's bonus has already been reversed" has to be a query, which it is only if the rows
# that reverse it are recognisable without reading their sign.
PACK_BONUS_CLAWBACK_META_KIND: Final[str] = "credit_pack_bonus_clawback"

#: The client's words for the two rows above. Both are `reason = 'bonus'`, so without these
#: the clawback would read as a bonus with a minus sign, which says nothing about why.
PACK_BONUS_LABEL: Final[str] = "Bonus credit with your pack"
PACK_BONUS_CLAWBACK_LABEL: Final[str] = "Pack bonus taken back after a refund"


@dataclass(frozen=True, slots=True)
class CreditPack:
    """One purchasable pack: an amount, and one per-minute rate per voice tier.

    Both rates are the founder-approved card of 14 Sep 2026 and are stated in the card's own
    unit (₹/min at `MONEY_Q` precision), so the constant a reviewer reads is the constant
    the guard scores and the constant a lot freezes.
    """

    #: Stable identifier carried through the payment provider's `notes` and stamped on the
    #: lot the purchase opens. Never reused or renumbered: a historical `usage_events` /
    #: `credit_ledger` row read back must always resolve to the pack that produced it.
    pack_id: str
    #: What the client pays, in rupees. Equal to the credits granted (1 credit = ₹1).
    amount_inr: Decimal
    #: ₹/min for a call taken by an agent on the CLEAR rung. A pack sells a RUNG — which
    #: vendor speaks it is ours to change — so the field is documented by what the client
    #: bought.
    clear_inr_per_min: Decimal
    #: ₹/min for a call taken by an agent on the STUDIO rung (Cartesia Sonic 3.5 today).
    #: Never below the Clear rate — invariant 6, checked by `card_refusals`.
    studio_inr_per_min: Decimal
    #: The single "best value" badge (the deepest pack). Exactly one pack carries it; pinned
    #: by `tests/credit_packs_test.py`.
    best_value: bool = False
    #: ⚠ **DEPRECATED, ZERO ON EVERY PACK, AND SCHEDULED FOR REMOVAL (plan §10).** The
    #: volume bonus as a percent, before D-547 replaced it with the two rates above. It
    #: survives one release because `billing/payments.py::_grant_pack_bonus` — Phase B's
    #: file, not this one — still reads `bonus_credits`, and hard rule 8 forbids deleting a
    #: field in the same release that stops writing it. Nothing new may read it.
    bonus_pct: Decimal = Decimal("0")

    def inr_per_min(self, voice: VoiceTier) -> Decimal:
        """This pack's rate for one voice tier. THE ONE DOOR to a pack's rate.

        Total over the `VoiceTier` Literal and raising on anything else: a lookup that
        defaulted to the cheaper column would undercharge for a Cartesia minute silently,
        which is the one direction this rate must never fail in.
        """
        if voice == VALUE_VOICE_TIER:
            return self.clear_inr_per_min
        if voice == PREMIUM_VOICE_TIER:
            return self.studio_inr_per_min
        raise ValueError(f"{voice!r} is not a voice tier this card prices")

    @property
    def paid_credits(self) -> Decimal:
        """Credits bought outright. 1 credit = ₹1, so this is the amount paid."""
        return (self.amount_inr * CREDIT_INR).quantize(MONEY_Q, rounding=ROUNDING)

    @property
    def bonus_credits(self) -> Decimal:
        """⚠ DEPRECATED, ₹0 on every pack. See `bonus_pct`; retained for one release
        because `billing/payments.py` still calls it and returns early on a zero."""
        return (self.paid_credits * self.bonus_pct / Decimal(100)).quantize(
            MONEY_Q, rounding=ROUNDING
        )

    @property
    def total_credits(self) -> Decimal:
        """Everything the wallet receives for this pack. Equal to `paid_credits` now that
        no pack carries a bonus, and still written as the sum so the one reader that has
        not moved yet (`billing/payments.py`) keeps its arithmetic."""
        return self.paid_credits + self.bonus_credits


def one_price_card(
    amounts: tuple[tuple[str, Decimal], ...], *, clear: Decimal, studio: Decimal
) -> tuple[CreditPack, ...]:
    """The packs of these amounts, every one selling a minute at the same two prices."""
    largest = max(amount for _, amount in amounts)
    return tuple(
        CreditPack(
            pack_id=pack_id,
            amount_inr=amount,
            clear_inr_per_min=clear,
            studio_inr_per_min=studio,
            best_value=amount == largest,
        )
        for pack_id, amount in amounts
    )


#: THE RATE CARD (D-728, founder 11 Oct 2026, replacing the 14 Sep card of Clear ₹4.00 and
#: Studio ₹7.00 → ₹5.50). Six packs from ₹2,000 to ₹50,000, every one at **Clear ₹4.50** and
#: **Studio ₹6.00** a minute, and no pack may ever be sold at another price (D-1182).
#:
#: * **Why Studio does not fall yet.** Clear has no monthly allotment to amortise, so a falling
#:   Clear rate would be a discount against a cost that never falls. Studio's Cartesia leg
#:   IS a monthly plan whose per-minute cost falls with volume, but with no paying client
#:   yet the volume is unknown; the founder's rule is that Studio may come down towards
#:   ₹5.00 only once Studio volume fills a Cartesia plan (about 14,000 Studio minutes a
#:   month on Scale), through the ops console's scheduled card with its 30-day notice.
#: * **The margins, before fixed costs**, are read off the ops rate card, which strikes them
#:   at the engine in use; Studio's turn negative just after each Cartesia plan upgrade.
#: * Nothing is below COST (`card_refusals` refuses that); a cell under 20% warns only.
#:
#: ⚠ **THE BONUS PERCENTAGES ARE GONE, NOT SET TO ZERO BY OVERSIGHT.** They were the margin
#: model until D-547 (`effective = list / (1 + bonus)`); the rates below ARE the margin
#: model now, and `card_refusals` scores them directly against `rates.cost_floor_inr_per_min`
#: for each voice rather than against a derived effective rate.
PACK_CATALOGUE: Final[tuple[CreditPack, ...]] = one_price_card(
    (
        ("starter", Decimal("2000")),
        ("growth", Decimal("5000")),
        ("scale", Decimal("10000")),
        ("plus", Decimal("15000")),
        ("pro", Decimal("25000")),
        ("max", Decimal("50000")),
    ),
    clear=Decimal("4.50"),
    studio=Decimal("6.00"),
)
_BY_ID: Final[dict[str, CreditPack]] = {pack.pack_id: pack for pack in PACK_CATALOGUE}


def pack_by_id(pack_id: str) -> CreditPack | None:
    """The pack for this id, or None. Total and never raising: a `pack_id` read back off a
    historical ledger/notes value that this build no longer offers must resolve to "unknown"
    rather than blow up a crediting or rendering path (the same client-favouring asymmetry
    `rates.is_surchargeable_llm_model` applies to a forgotten model)."""
    return _BY_ID.get(pack_id)


def pack_paid_for(pack_id: str | None, amount_inr: Decimal) -> CreditPack | None:
    """The pack a payment of `amount_inr` actually bought, or None.

    A pack's rates and bonus are the price of paying the PACK's amount, so a payment is
    honoured as a pack only when it paid exactly that. The id alone is not evidence: it
    arrives in the provider's `notes`, which the browser authors whenever no server-side
    order exists (`create_topup_intent` hands the notes to the checkout), so without this
    check ₹100 carrying the ₹50,000 pack's id opened a lot at that pack's minute rate.
    Anything else is a free amount and is priced by what was paid
    (`service.RateCard.for_amount`), which can never beat the pack the client did not buy.
    """
    pack = pack_by_id(pack_id) if pack_id is not None else None
    if pack is None or pack.amount_inr != amount_inr:
        return None
    return pack


def pack_talk_time_minutes(pack: CreditPack, *, voice: VoiceTier) -> Decimal:
    """How many minutes of calling this pack's credits buy on one voice, EXACT.

    ``total_credits / rate``. Unquantized; callers that display it round once with the
    money layer's explicit mode (`payment_routes._pack_out` floors, because a client does
    not buy a fraction of a minute and rounding UP would advertise talk time the credits
    do not cover).
    """
    return pack.total_credits / pack.inr_per_min(voice)


def deployment_engine() -> str:
    """The engine this deployment runs (`Settings.engine`), whose floors a card is judged at."""
    return get_settings().engine


def pack_rate_margin(
    pack: CreditPack,
    *,
    voice: VoiceTier,
    engine: str | None = None,
    own_model_prompt_tokens: int | None = None,
    inputs: FloorInputs | None = None,
) -> RateMargin:
    """The margin verdict for one pack on one voice, against THAT voice's cost floor.

    The cost comes from `rates.cost_floor_inr_per_min(voice)` rather than being passed in,
    which is the opposite of what this function's predecessor did — and deliberately. With
    one floor a caller could not get it wrong; with two, a caller passing the cost is a
    caller that can pass the Clear floor for a Studio rate, and that mistake always
    passes (the Clear floor is the lower one). The pairing is made here, once.

    `engine` defaults to the one this deployment runs, whose floors the card is sold at.
    `inputs` are the floor's moving inputs (`billing/floor_inputs.floor_inputs`), required on
    an engine on our own keys; the payment gateway's fee on the minute's price is added to the
    floor here, because it is a fraction of the sale and only this function holds the rate
    (D-840).
    """
    rate = pack.inr_per_min(voice)
    floor = cost_floor_inr_per_min(
        voice,
        engine=engine or deployment_engine(),
        own_model_prompt_tokens=own_model_prompt_tokens,
        inputs=inputs,
    )
    cost = (floor + gateway_fee_inr_per_min(rate, inputs)).quantize(MONEY_Q, rounding=ROUNDING)
    return rate_margin(rate, cost=cost)


def card_margins(
    card: tuple[CreditPack, ...] = PACK_CATALOGUE,
    *,
    engine: str | None = None,
    own_model_prompt_tokens: int | None = None,
    inputs: FloorInputs | None = None,
) -> tuple[tuple[str, VoiceTier, RateMargin], ...]:
    """Every `(pack_id, voice, verdict)` on a card, in card order then voice order.

    THE PREVIEW. The ops console renders it before writing a card
    (`ops/config_routes._record_card`) and `tests/credit_packs_test.py` asserts over it, so
    the twelve numbers an operator is shown are the twelve numbers CI scored.
    `own_model_prompt_tokens` is the deployment's own-model prompt basis
    (`billing/own_model_prompt.floor_prompt_basis`), which a route reads and passes.
    """
    judged_at = engine or deployment_engine()
    return tuple(
        (
            pack.pack_id,
            voice,
            pack_rate_margin(
                pack,
                voice=voice,
                engine=judged_at,
                own_model_prompt_tokens=own_model_prompt_tokens,
                inputs=inputs,
            ),
        )
        for pack in card
        for voice in VOICE_TIERS
    )


def card_refusals(
    card: tuple[CreditPack, ...] = PACK_CATALOGUE,
    *,
    engine: str | None = None,
    own_model_prompt_tokens: int | None = None,
    inputs: FloorInputs | None = None,
) -> list[str]:
    """Why this card may not be sold — empty when it may. Each string names one break.

    THREE KINDS, refusals rather than warnings because each means the card is wrong rather
    than thin:

    1. **A rate below its voice's cost floor.** Selling a minute for less than it costs us
       is not a pricing decision, it is a leak; `MIN_GROSS_MARGIN` is a target and being
       under it is reported by `card_margins`, not refused (see the module docstring).
    2. **Studio cheaper than Clear** (invariant 6, plan §2.3.6): the dearer voice sold at
       the lower price.
    3. **Two packs selling a minute at different prices** (D-1182).
    """
    # One sentence per price: packs sharing a price share its verdict.
    below = {
        f"a {voice} minute at ₹{verdict.rate} is below its ₹{verdict.cost} cost floor"
        for _, voice, verdict in card_margins(
            card, engine=engine, own_model_prompt_tokens=own_model_prompt_tokens, inputs=inputs
        )
        if verdict.below_cost
    }
    failures = sorted(below)
    failures += [
        # NAMED FOR THE RUNGS, not for the vendors serving them — this sentence read
        # "prices Cartesia ... and Sarvam" until 19 Sep 2026, and by then Sarvam did not
        # synthesise at all (D-629) while the operator's console, the wire and the lot
        # columns all said `clear` / `studio` (D-630). A refusal an operator has to
        # translate is a refusal they cannot act on.
        f"pack {pack.pack_id!r} prices Studio at ₹{pack.studio_inr_per_min} and Clear "
        f"at ₹{pack.clear_inr_per_min}: the dearer rung may not be the cheaper rate "
        "(invariant 6)"
        for pack in card
        if pack.studio_inr_per_min < pack.clear_inr_per_min
    ]
    for voice in VOICE_TIERS:
        prices = sorted({pack.inr_per_min(voice) for pack in card})
        if len(prices) > 1:
            failures.append(
                f"a {voice} minute costs {' and '.join(f'₹{price}' for price in prices)} on "
                "different packs: every pack sells a minute at one price"
            )
    return failures


__all__ = [
    "CREDIT_INR",
    "MIN_GROSS_MARGIN",
    "PACK_BONUS_CLAWBACK_LABEL",
    "PACK_BONUS_CLAWBACK_META_KIND",
    "PACK_BONUS_LABEL",
    "PACK_BONUS_META_KIND",
    "PACK_CATALOGUE",
    "CreditPack",
    "card_margins",
    "card_refusals",
    "deployment_engine",
    "one_price_card",
    "pack_by_id",
    "pack_paid_for",
    "pack_rate_margin",
    "pack_talk_time_minutes",
]
