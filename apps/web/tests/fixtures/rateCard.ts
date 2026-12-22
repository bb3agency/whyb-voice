import type { PublicRateCard } from "@/lib/api/rateCard";

/**
 * The public rate card, as `GET /v1/public/rate-card` sends it (D-545, reshaped by D-547).
 *
 * ONE fixture, imported by every suite that renders a marketing page, because those pages
 * are async server components now: they await the card, and a suite that does not stub it
 * renders the honest "could not be loaded" state instead of the page under test. Two
 * copies of this would drift the day the ladder moves, and the drift would show up as a
 * marketing test failing for a reason that has nothing to do with marketing.
 *
 * ⚠ **IT WAS FIVE PACKS AT ONE RATE UNTIL 7 SEP 2026, AND IT KEPT PASSING AFTER THE CARD
 * CHANGED.** The pack discount stopped being bonus credits at a single list rate and became
 * TWO per-minute rates per pack (`docs/PLAN-CREDIT-LOTS-AND-VOICE-TIERS.md` §2.2), with a
 * sixth rung at ₹15,000 — and this fixture went on describing the old card, because the
 * deprecated fields it matched on (`bonus_pct`, `effective_rate_inr_per_min`,
 * `talk_time_minutes`) were deliberately kept alive on the wire for one release (plan §10).
 * A fixture that only exercises the fields on their way out is a fixture that tests the
 * previous release. Hence `satisfies PublicRateCard` below: the compiler now holds this
 * body to the generated wire type, so the next reshape breaks here rather than in six
 * months.
 *
 * The figures are the REAL ones, copied from `rate_card_out()`'s own output rather than
 * rounded by hand — rates at the 4dp the API sends (`NUMERIC(12,4)`), talk time floored the
 * way `_pack_out` floors it. `tests/public_rate_card_test.py` is what pins the server's
 * arithmetic; this is only the shape the browser is handed.
 *
 * THE CARD IS THE ONE ON SALE (D-728): Clear ₹4.50 and Studio ₹6.00 on every pack. Every
 * pack sells a minute at the same price (D-1182), so no two rows may differ here either.
 *
 * The two tier LABELS are values the API sends, not names the web knows: no client-facing
 * surface names a vendor as a product tier (founder, 7 Sep 2026), so a page may only print
 * a name that arrived in this response — which `marketingPages.test.tsx` proves by handing
 * a page a card with different labels and requiring THOSE on screen.
 */
export const RATE_CARD = {
  list_rate_inr_per_min: "4.5000",
  from_inr_per_min: "4.5000",
  from_clear_inr_per_min: "4.5000",
  from_studio_inr_per_min: "6.0000",
  clear_tier_label: "Clear",
  studio_tier_label: "Studio",
  voice_not_offered: "clear",
  voice_not_offered_notice:
    "Not open yet: we are still confirming what this voice costs to run. Credit you buy today keeps its rate, and moving an agent onto it later costs nothing.",
  billing_step_seconds: 30,
  packs: [
    { pack_id: "starter", amount_inr: "2000.00", paid_credits: "2000.00", bonus_credits: "0.00", total_credits: "2000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 444, studio_minutes: 333, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 444, best_value: false },
    { pack_id: "growth", amount_inr: "5000.00", paid_credits: "5000.00", bonus_credits: "0.00", total_credits: "5000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 1111, studio_minutes: 833, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 1111, best_value: false },
    { pack_id: "scale", amount_inr: "10000.00", paid_credits: "10000.00", bonus_credits: "0.00", total_credits: "10000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 2222, studio_minutes: 1666, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 2222, best_value: false },
    { pack_id: "plus", amount_inr: "15000.00", paid_credits: "15000.00", bonus_credits: "0.00", total_credits: "15000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 3333, studio_minutes: 2500, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 3333, best_value: false },
    { pack_id: "pro", amount_inr: "25000.00", paid_credits: "25000.00", bonus_credits: "0.00", total_credits: "25000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 5555, studio_minutes: 4166, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 5555, best_value: false },
    { pack_id: "max", amount_inr: "50000.00", paid_credits: "50000.00", bonus_credits: "0.00", total_credits: "50000.00", bonus_pct: "0", clear_inr_per_min: "4.5000", studio_inr_per_min: "6.0000", clear_minutes: 11111, studio_minutes: 8333, effective_rate_inr_per_min: "4.5000", talk_time_minutes: 11111, best_value: true },
  ],
  // `worked_month_out` on this card: Clear is not offered, no number price is attested, so
  // the month is Studio's talk time alone, at the first pack covering 3,000 Studio minutes.
  worked_month: {
    minutes: 3000,
    numbers: 1,
    number_inr_per_month: null,
    platform_fee_inr_per_month: null,
    registered_buyer_note:
      "If your business is registered for GST: we charge no GST, so there is no input tax credit to claim on what you pay us. Compare our price with another supplier's price before GST, not with the total you pay them.",
    voices: [
      { voice: "studio", pack_id: "pro", inr_per_min: "6.00", talk_inr: "18000.00", total_inr: null, all_in_inr_per_min: null },
    ],
  },
} satisfies PublicRateCard;

/** The route map to hand `stubApi` so an awaited marketing page gets its card. */
export const RATE_CARD_ROUTES = { "/v1/public/rate-card": RATE_CARD };
