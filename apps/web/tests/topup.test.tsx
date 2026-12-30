import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Me } from "@/lib/api/client";
import { CREDIT_POLL_MS, CREDIT_WAIT_MS, type Wallet } from "@/lib/api/wallet";
import { wholeMinutes } from "@/lib/money";
import { RAZORPAY_CHECKOUT_SRC } from "@/lib/razorpayCheckout";

import { expectNoA11yViolations } from "./a11y";
import { renderBillingHub } from "./billingHub";
import { expectTextCount, noReply, problem } from "./harness";
import { WALLET_LOTS_PATH } from "@/app/c/[slug]/billing/lots";
import { PLATFORM_FEE_OFF, walletLots } from "./fixtures/sharedReads";

/**
 * The top-up panel (D-98) — a control that must not exist unless it can work, and, since
 * the checkout landed, one that must take a payment all the way through.
 *
 * IT MOVED. The panel used to sit at the bottom of `/c/<slug>/usage`, behind
 * `billing:read`, so buying credit meant scrolling past a month's usage figures — and the
 * ledger, the receipts and a payment that had failed had nowhere at all. It is now the
 * "Add credit" card on `/c/<slug>/credits`; `tests/credits.test.tsx` holds that screen's
 * own states and this file follows the panel, unchanged.
 *
 * `tests/usage.test.tsx` holds the money formatting and the permission gate. This file
 * holds the capability states and the four ways a payment window can end, because each of
 * them is a different way this panel has been or could be wrong:
 *
 * 1. **Unavailable is a STATEMENT, not an empty state, and not an error.** This is the
 *    default configuration of every deployment (`PAYMENT_PROVIDER` unset), and the panel
 *    used to offer a form here whose only possible outcome was a red notice.
 * 2. **Loading is a skeleton** — never the form, and never the "not available" sentence,
 *    which would be an explanation about to be withdrawn (§52).
 * 3. **Failure is a refusal** — with no form under it, because a failed capability read
 *    means we do not know whether the form would work.
 * 4. **No order means no checkout.** The capability is a rendering HINT; the intent route
 *    is the authority, and when it answers with no order id the reference panel is the
 *    honest rendering however confident the hint was.
 * 5. **Every outcome of the payment window is distinct**, and exactly one of them may look
 *    like success. A dismissal is not a failure, a failure is not a refused signature, and
 *    a refused signature is not a payment.
 *
 * Money is asserted as the digit string the server sent, never as a number — and the paise
 * integer handed to the provider is asserted to be the server's own, because the failure
 * mode of arithmetic here is not a wrong pixel, it is a wrong charge.
 *
 * `window.Razorpay` is STUBBED throughout. No test here touches the network for it: the
 * script-load path is exercised by dispatching the events a real `<script>` would fire.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  // `wallet:read` is what the credits screen reads on and `org:manage` is what BUYING
  // needs — the founder's split (2 Sep 2026), and an owner holds both.
  permissions: ["billing:read", "wallet:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: {
    id: "o1",
    name: "Sri Clinic",
    slug: "acme",
    status: "active",
  },
};

/**
 * A PREPAID wallet with credit on it — the only shape that renders the "Add credit" card.
 *
 * Healthy on purpose: this file is about the PAYMENT WINDOW, and a stopped or low wallet
 * would put a banner above the panel that has nothing to do with what these tests drive.
 * `tests/credits.test.tsx` holds those states.
 */
function wallet(over: Partial<Wallet> = {}): Wallet {
  return {
    payment_disputed: false,
    tenant_id: "o1",
    prepaid: true,
    balance_inr: "1200.00",
    is_low: false,
    low_balance_threshold_inr: "200.00",
    low_balance_alert_chosen: false,
    granted_inr: "0.00",
    paid_inr: "2500.00",
    trial: null,
    outbound_stopped: false,
    runway: {
      basis: "projected",
      days: 9,
      daily_burn_inr: "130.00",
      history_days: 21,
      beyond_horizon: false,
      window_days: 30,
      min_history_days: 7,
      max_days: 365,
    },
    // Per QUALITY since D-547, because one balance divided by one live rate is a figure
    // that is wrong for every client whose lots were bought at anything but today's card.
    minutes_left: [
      { voice_tier: "clear", label: "Clear", minutes: 240 },
      { voice_tier: "studio", label: "Studio", minutes: 171 },
    ],
    drawdown: {
      calls_inr: "2730.00",
      ai_assist_inr: "0.00",
      number_rental_inr: "0.00",
      adjustments_inr: "0.00",
      spent_inr: "2730.00",
      added_inr: "3930.00",
      refunded_inr: "0.00",
      disputed_inr: "0.00",
      expired_inr: "0.00",
    },
    ...over,
  };
}

const WALLET = "/v1/billing/wallet";
const LEDGER = "/v1/billing/wallet/ledger?limit=50";
const ATTEMPTS = "/v1/billing/wallet/topups";

const CAPABILITY = "/v1/billing/topups/capability";
const PACKS = "/v1/billing/topups/packs";
const INTENT = "POST /v1/billing/topups/intent";
const CALLBACK = "POST /v1/billing/topups/callback";

/**
 * THE PACK RATE CARD, as the server sends it: six amounts, and one price a minute for each voice
 * whatever the amount (D-1182).
 *
 * All SIX packs, not a representative two, and that is the point of the fixture rather
 * than its size: the panel hardcodes no amount and no pack count, so the thing worth
 * pinning is that it renders whatever arrives. Every figure is the shape the server emits
 * — rupee amounts at 2dp, the rates at 4dp (a rate is not a rupee amount) — because the
 * panel formats digits and never parses them.
 *
 * The three DEPRECATED fields are here at the values the server actually sends for one
 * release (plan §10): `bonus_credits` / `bonus_pct` at zero, `effective_rate_inr_per_min`
 * and `talk_time_minutes` echoing the CHEAPER voice. They are in the fixture precisely so
 * a screen that went on reading them would be caught printing the wrong voice's figure as
 * though it were the pack's only one.
 *
 * `clear_tier_label` / `studio_tier_label` are what a CLIENT calls the two qualities.
 * They are the API's words (`billing/rates.py::VOICE_TIER_LABELS`) and the browser holds
 * no copy of them — which is why the panel is also driven WITHOUT them below, and asserted
 * to print no vendor name and no unattributed rate in that state.
 */
const PACK_CARD = {
  list_rate_inr_per_min: "4.50",
  from_inr_per_min: "4.50",
  from_clear_inr_per_min: "4.50",
  from_studio_inr_per_min: "6.00",
  clear_tier_label: "Clear",
  studio_tier_label: "Studio",
  voice_not_offered: null,
  voice_not_offered_notice: null,
  packs: [
    {
      pack_id: "starter",
      amount_inr: "2000.00",
      paid_credits: "2000.00",
      bonus_credits: "0.00",
      total_credits: "2000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 444,
      studio_minutes: 333,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 444,
      best_value: false,
    },
    {
      pack_id: "growth",
      amount_inr: "5000.00",
      paid_credits: "5000.00",
      bonus_credits: "0.00",
      total_credits: "5000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 1111,
      studio_minutes: 833,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 1111,
      best_value: false,
    },
    {
      pack_id: "scale",
      amount_inr: "10000.00",
      paid_credits: "10000.00",
      bonus_credits: "0.00",
      total_credits: "10000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 2222,
      studio_minutes: 1666,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 2222,
      best_value: false,
    },
    {
      pack_id: "plus",
      amount_inr: "15000.00",
      paid_credits: "15000.00",
      bonus_credits: "0.00",
      total_credits: "15000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 3333,
      studio_minutes: 2500,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 3333,
      best_value: false,
    },
    {
      pack_id: "pro",
      amount_inr: "25000.00",
      paid_credits: "25000.00",
      bonus_credits: "0.00",
      total_credits: "25000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 5555,
      studio_minutes: 4166,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 5555,
      best_value: false,
    },
    {
      pack_id: "max",
      amount_inr: "50000.00",
      paid_credits: "50000.00",
      bonus_credits: "0.00",
      total_credits: "50000.00",
      bonus_pct: "0",
      clear_inr_per_min: "4.5000",
      studio_inr_per_min: "6.0000",
      clear_minutes: 11111,
      studio_minutes: 8333,
      effective_rate_inr_per_min: "4.5000",
      talk_time_minutes: 11111,
      best_value: false,
    },
  ],
};

/** The same card from an API build that has not started sending the two tier names. */
const UNNAMED_CARD = {
  ...PACK_CARD,
  clear_tier_label: undefined,
  studio_tier_label: undefined,
};

/**
 * An intent with a REAL order behind it — the shape a deployment holding the API secret
 * returns, and the only one that can open a payment window.
 *
 * ₹2,500.10 / 250010 paise deliberately: the amount whose last paisa a `Number()` drops.
 */
const ORDER_INTENT = {
  tenant_id: "o1",
  receipt: "whv_abc123",
  amount_inr: "2500.10",
  amount_paise: 250010,
  currency: "INR",
  notes: { whyb_tenant_id: "o1" },
  key_id: "rzp_test_publishable",
  provider_order_id: "order_TESTONLY0001",
  provider_order_pending: false,
  pack_id: null,
};

/** The three fields Checkout hands back, plus one the vendor might add tomorrow. */
const CHECKOUT_RESPONSE = {
  razorpay_order_id: "order_TESTONLY0001",
  razorpay_payment_id: "pay_TESTONLY0001",
  razorpay_signature: "b4d51gnatur3",
  razorpay_new_field_the_vendor_added: "surprise",
};

function routes(over: Record<string, unknown> = {}) {
  return {
    "/v1/me": ME,
    "/v1/billing/platform-fee": PLATFORM_FEE_OFF,
    [WALLET]: wallet(),
    // Both are read by the screen AROUND the panel. Routed with the emptiest honest
    // answer, because an unrouted request throws in this harness — a hole in a test's
    // premise should say so rather than render an error state that happens to contain
    // the string it was looking for.
    [LEDGER]: { entries: [], payments: [] },
    [ATTEMPTS]: [],
    "POST /v1/billing/topups/window-closed": null,
    // The wallet's ₹1,200 as one open lot at the published card's starter rates.
    [WALLET_LOTS_PATH]: walletLots({
      tiers: [
        { voice_tier: "clear", label: "Clear", minutes_left: "300" },
        { voice_tier: "studio", label: "Studio", minutes_left: "171" },
      ],
      lots: [{ ...walletLots().lots[0], credits_remaining: "1200.0000" }],
    }),
    [CAPABILITY]: {
      online_payments_available: true,
      provider_orders_available: true,
      min_topup_inr: "100.00",
      max_topup_inr: "100000.00",
    },
    [PACKS]: PACK_CARD,
    // Asked once credit has landed: a first payment opens the go-live guide.
    "/v1/go-live": { owed_at: null, finished_at: null, current: "verify" },
    ...over,
  };
}

/**
 * The provider's global, as a stub that RECORDS rather than one that pretends.
 *
 * Every assertion about what we handed Checkout reads off `options` here, which is the
 * only place in this console where the amount actually charged is decided. The callbacks
 * are held rather than invoked, so each test drives the outcome it is about — which is the
 * only way to reach three of the four, none of which a real browser would produce on
 * demand.
 */
interface OpenedCheckout {
  options: {
    key: string;
    amount: number;
    currency: string;
    order_id: string;
    name: string;
    description: string;
    notes: Record<string, string>;
    handler: (response: Record<string, string>) => void;
    modal: { ondismiss: () => void };
    theme: { color: string };
  };
  onPaymentFailed: ((response: unknown) => void) | null;
  opens: number;
}

function stubRazorpay(): OpenedCheckout[] {
  const opened: OpenedCheckout[] = [];
  function FakeCheckout(options: OpenedCheckout["options"]) {
    const record: OpenedCheckout = { options, onPaymentFailed: null, opens: 0 };
    opened.push(record);
    return {
      open: () => {
        record.opens += 1;
      },
      on: (_event: string, handler: (response: unknown) => void) => {
        record.onPaymentFailed = handler;
      },
    };
  }
  window.Razorpay = FakeCheckout as unknown as typeof window.Razorpay;
  return opened;
}

afterEach(() => {
  // Module-scoped in the browser too: a stub left on `window` would let the NEXT test's
  // "the script did not load" case find a constructor and pass for the wrong reason.
  delete window.Razorpay;
  document.head.querySelectorAll("script[src]").forEach((tag) => tag.remove());
});

/** The figure at the top of the drawer, which is the box for any amount. */
const amountBox = () => screen.findByLabelText("You add");

/** What the shown amount buys, voice by voice, as a reader sees it. */
function buys(): string {
  const [list] = screen.getAllByText(/^(Clear|Studio)$/, { selector: "[role=dialog] dt" }).map((name) => name.closest("dl"));
  return [...(list?.children ?? [])].map((voice) => [...voice.children].map((line) => line.textContent).join(", ")).join("; ");
}

/** Start a ₹2,500.10 top-up from the custom amount and wait for the intent to land. */
async function payCustomAmount(): Promise<void> {
  const field = await amountBox();
  fireEvent.change(field, { target: { value: "2500.10" } });
  fireEvent.click(screen.getByRole("button", { name: "Pay ₹2,500.10" }));
}

describe("the top-up panel", () => {
  it("states the bank-transfer path instead of offering a form that cannot work", async () => {
    // The DEFAULT configuration of every deployment. The form used to be offered here
    // and could only ever answer `payments_not_configured` — a control whose single
    // possible outcome is a red notice.
    const { container } = await renderBillingHub(
      routes({
        [CAPABILITY]: {
          online_payments_available: false,
          provider_orders_available: false,
          min_topup_inr: "100.00",
          max_topup_inr: "100000.00",
        },
      }),
      "Credits",
    );

    // Awaited on the SENTENCE, not on the card around it: the panel renders a skeleton
    // until the capability lands, so asserting after the card would judge the loading
    // state and pass or fail on timing.
    await screen.findByText("Pay by bank transfer");
    // The picker still answers "what does it buy", but nothing can start a payment.
    expect(screen.queryByRole("button", { name: "Get payment details" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull();
    // Not an error either: this deployment is configured, not broken.
    expect(screen.queryByRole("alert")).toBeNull();

    // ...AND THE PRICES ARE STILL THERE. This branch used to `return` before the rate
    // card, so a client opening "Add credit" on any deployment without a provider account
    // — which is all of them until one exists — got a single sentence and no idea what
    // anything cost. They cannot decide what to transfer without knowing what a pack
    // buys. Removing the BUTTON must not remove the PRICE LIST: the catalogue reads no
    // tenant and no provider state, so it is exactly as true on a bank-transfer
    // deployment as on a card one.
    expect(
      screen.getByRole("radio", { name: /^₹50,000/ }),
      "the rate card is gone",
    ).toBeTruthy();
    // Every pack sells the minute at one rate (D-728), so no pack is called the best value.
    expect(container.textContent).not.toMatch(/best value/i);
    // BOTH RATES AND BOTH TALK TIMES, each under the name a client reads for that quality
    // (D-547). A pack is no longer one price: what a minute costs depends on the voice the
    // agent that takes the call speaks with, and a card that showed one number would be
    // showing the cheaper one to somebody who may choose the dearer voice.
    expect(buys()).toBe("Clear, 444 min, ₹4.50 a min; Studio, 333 min, ₹6.00 a min");
    // THE "EXTRA CREDIT" COLUMN IS GONE, not emptied. `bonus_pct` and `bonus_credits` are
    // still on the wire at zero for one release, and a card that went on rendering them
    // would keep a retired idea on the screen a client buys from.
    expect(container.textContent).not.toContain("credits free");
    expect(container.textContent?.toLowerCase()).not.toContain("bonus");
    // Each pack is a radio named by its own amount, so a screen reader can tell them
    // apart; choosing one still offers no way to start a payment.
    fireEvent.click(screen.getByRole("radio", { name: /^₹50,000/ }));
    expect(buys()).toBe("Clear, 11,111 min, ₹4.50 a min; Studio, 8,333 min, ₹6.00 a min");
    expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull();
  });

  it("gives the bank-transfer path a button that asks us for the bank details", async () => {
    await renderBillingHub(
      routes({
        [CAPABILITY]: {
          online_payments_available: false,
          provider_orders_available: false,
          min_topup_inr: "100.00",
          max_topup_inr: "100000.00",
        },
      }),
      "Credits",
    );

    await screen.findByText("Pay by bank transfer");
    const ask = screen.getByRole("link", { name: "Ask for bank details" });
    const href = ask.getAttribute("href") ?? "";
    // The support mailbox for accounts and billing (`SUPPORT_EMAIL`), the channel every
    // other "contact us" button on the client screens uses.
    expect(href).toMatch(/^mailto:[^?]+@[^?]+\?subject=/);
    expect(decodeURIComponent(href)).toContain("Bank details for a top-up");
  });

  it("never names which of our secrets is missing", async () => {
    // `reason` is OUR configuration state and stays server-side. A client cannot act on
    // "no_webhook_secret" and telling them is an internals leak.
    const { container } = await renderBillingHub(
      routes({
        [CAPABILITY]: {
          online_payments_available: false,
          provider_orders_available: false,
          min_topup_inr: "100.00",
          max_topup_inr: "100000.00",
        },
      }),
      "Credits",
    );

    await screen.findByText("Pay by bank transfer");
    const leaks = [
      "no_webhook_secret",
      "no_publishable_key",
      "no_payment_provider",
      "razorpay",
    ];
    for (const leak of leaks) {
      expect(container.textContent?.toLowerCase()).not.toContain(leak);
    }
  });

  it("refuses rather than guessing when the capability cannot be read", async () => {
    // We do not know whether payment works, so we offer nothing and say so. Rendering
    // the form optimistically would produce a refusal after the click; rendering the
    // "not available" sentence would state a fact we do not have.
    const { container } = await renderBillingHub(
      routes({ [CAPABILITY]: problem(503, { title: "Service unavailable" }) }),
      "Credits",
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByLabelText("You add")).toBeNull();
    expect(container.textContent).not.toContain("Pay by bank transfer");
  });

  it("offers the form and prices the top-up in the digits the server sent", async () => {
    // A deployment that can RECEIVE payments but cannot create orders (`no_api_secret`,
    // the state of every deployment before a Razorpay account exists). The label is the
    // consequence: this click produces a reference, not a payment window.
    const { container, calls } = await renderBillingHub(
      routes({
        [CAPABILITY]: {
          online_payments_available: true,
          provider_orders_available: false,
          min_topup_inr: "100.00",
          max_topup_inr: "100000.00",
        },
        [INTENT]: {
          ...ORDER_INTENT,
          provider_order_id: null,
          provider_order_pending: true,
        },
      }),
      "Credits",
    );

    const field = await amountBox();
    fireEvent.change(field, { target: { value: "2500.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Get payment details" }));

    await screen.findByText(/nothing charged yet/);
    // The paise the server priced, on screen exactly as sent. `Number("2500.10")` on the
    // way past is how ₹2,500.10 becomes ₹2,500.1 beside a bank transfer it must match.
    //
    // COUNTED, not merely present, and this is the assertion's whole strength: the panel
    // prints the amount TWICE — once as the headline and once inside the transfer
    // instruction — so `toContain` was satisfied by either of them and a float in the
    // other went unnoticed. A sabotage of the headline alone proved that. Both, or neither.
    expectTextCount(container, "₹2,500.10", 2);
    // The two shapes a `Number()` leaves behind: the dropped trailing paisa, and the
    // ungrouped digits.
    expect(container.textContent).not.toMatch(/2,?500\.1(?!0)/);
    expect(container.textContent).not.toContain("2500.1");
    expect(container.textContent).toContain("whv_abc123");
    // The amount left as a STRING on the way out, too (hard rule 7).
    const sent = calls.find((c) => c.path === "/v1/billing/topups/intent");
    expect(sent?.body).toBe(JSON.stringify({ amount_inr: "2500.10" }));
  });

  it("renders an order id as a reference when the intent minted no order", async () => {
    // The capability said orders were available and the INTENT — which is the authority —
    // answered with none. The hint being stale costs a reference panel and can never cost
    // a payment: no window opens and no constructor is touched.
    const opened = stubRazorpay();
    const { container } = await renderBillingHub(
      routes({
        [INTENT]: {
          ...ORDER_INTENT,
          provider_order_id: null,
          provider_order_pending: true,
        },
      }),
      "Credits",
    );

    await payCustomAmount();

    await screen.findByText(/nothing charged yet/);
    expect(container.textContent).toContain(
      "by bank transfer quoting the reference",
    );
    expect(opened, "no checkout without an order").toHaveLength(0);
  });

  it("renders the pack rate card and starts an intent priced by pack, not amount", async () => {
    stubRazorpay();
    const { container, calls } = await renderBillingHub(
      routes({
        [INTENT]: {
          ...ORDER_INTENT,
          receipt: "whv_pack_max",
          amount_inr: "50000.00",
          amount_paise: 5000000,
          notes: { whyb_tenant_id: "o1", whyb_pack_id: "max" },
          pack_id: "max",
        },
      }),
      "Credits",
    );

    // WHATEVER THE SERVER SENDS, however many: six rungs arrive and six radios render,
    // each named by its own amount.
    await screen.findByRole("radio", { name: /^₹50,000/ });
    expect(screen.getAllByRole("radio", { name: /^₹/ })).toHaveLength(6);
    // The smallest stands there first, so the one button works from the start.
    expect((screen.getByRole("radio", { name: /^₹2,000/ }) as HTMLInputElement).checked).toBe(true);
    expect(buys()).toBe("Clear, 444 min, ₹4.50 a min; Studio, 333 min, ₹6.00 a min");
    expect((screen.getByRole("button", { name: "Pay ₹2,000" }) as HTMLButtonElement).disabled).toBe(false);

    // Selecting a pack posts its id — never an amount — so the catalogue is the price.
    fireEvent.click(screen.getByRole("radio", { name: /^₹50,000/ }));
    expect((screen.getByLabelText("You add") as HTMLInputElement).value).toBe("50,000");
    expect(buys()).toBe("Clear, 11,111 min, ₹4.50 a min; Studio, 8,333 min, ₹6.00 a min");
    expect(container.ownerDocument.body.textContent).toContain("Balance after₹51,200");
    fireEvent.click(screen.getByRole("button", { name: "Pay ₹50,000" }));

    await screen.findByText(/^Finish in the payment window|^Opening the payment window/);
    const sent = calls.find((c) => c.path === "/v1/billing/topups/intent");
    expect(sent?.body).toBe(JSON.stringify({ pack_id: "max" }));
  });

  it("counts only the minutes left after what is owed, as the balance will show them", async () => {
    await renderBillingHub(
      routes({
        [WALLET]: { ...wallet(), balance_inr: "-800.00", is_low: true, outbound_stopped: true },
        "/v1/billing/wallet/lots": walletLots({ lots: [], overdraft_inr: "800.00" }),
      }),
      "Credits",
    );
    await screen.findByRole("radio", { name: /^₹2,000/ });
    // ₹1,200 of the ₹2,000 opens as credit.
    expect(buys()).toBe("Clear, 266 min, ₹4.50 a min; Studio, 200 min, ₹6.00 a min");
    const drawer = screen.getByRole("dialog");
    expect(drawer.textContent).toContain("Balance after₹1,200");
    expect(drawer.textContent).toContain("You owe ₹800. Your next top-up clears this first.");
    // Less than the debt opens none.
    fireEvent.change(await amountBox(), { target: { value: "500" } });
    expect(buys()).toBe("Clear, 0 min, ₹4.50 a min; Studio, 0 min, ₹6.00 a min");
  });

  it("says once what a minute will cost when a scheduled rate card starts", async () => {
    const dearer = PACK_CARD.packs.map((pack) => ({ ...pack, clear_inr_per_min: "5.0000", studio_inr_per_min: "6.5000" }));
    const { container } = await renderBillingHub(
      routes({ [PACKS]: { ...PACK_CARD, next_change: { effective_from: "2027-01-31T20:00:00Z", packs: dearer } } }),
      "Credits",
    );
    await screen.findByRole("radio", { name: /^₹50,000/ });
    // The day is India's: 8pm UTC on the 31st is already the 1st.
    const notice = "From 1 Feb 2027: ₹5.00 a minute on Clear, ₹6.50 on Studio";
    expect(container.textContent?.split(notice)).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: /^₹50,000/ }));
    expect(container.textContent?.split(notice)).toHaveLength(2);
  });

  it("says nothing about a scheduled card that keeps the price of a minute", async () => {
    const { container } = await renderBillingHub(
      routes({ [PACKS]: { ...PACK_CARD, next_change: { effective_from: "2027-01-31T20:00:00Z", packs: PACK_CARD.packs } } }),
      "Credits",
    );
    await screen.findByRole("radio", { name: /^₹50,000/ });
    expect(container.textContent).not.toContain("1 Feb 2027");
  });

  it("tells a client the voice is theirs to pick, on the screen they pay on", async () => {
    // ⚠ THIS ASSERTED `/tell us/i` AND WAS PINNING AN EXPIRED CLAIM.
    // It cited D-21; **D-586 (11 Sep 2026) supersedes D-21 for the `live` lane** — `PATCH
    // /v1/agents/{agent_id}/voice` is a client-realm door, `agents:write` is on `owner`
    // and `staff`, and the picker is mounted at
    // `app/c/[slug]/agents/panels/delivery.tsx:165`. D-586's own closing note ("the client
    // console has no picker or cap field on these two doors yet") is the state this copy
    // described, and it has since been closed.
    //
    // This screen is where the claim costs the most: a buyer is about to pay for the
    // difference between the two voices, and was being told they must ask a person to
    // exercise the choice they are paying for.
    const { container } = await renderBillingHub(routes(), "Credits");
    await screen.findByText(/Your credit works on both voices/);
    // Per-agent is the load-bearing half and survives the correction.
    expect(container.textContent).toMatch(/you choose the voice on each agent/i);
    expect(container.textContent).not.toMatch(/(tell|ask) us (which|what|the) voice/i);
  });

  it("lands the reader on a pack from the minutes they call, and starts no order", async () => {
    // Matched on the DEARER voice, the only direction that cannot mislead: a pack covering a
    // month of Studio calling covers it on Clear too.
    const { calls } = await renderBillingHub(routes(), "Credits");
    fireEvent.click(await screen.findByRole("button", { name: "Not sure? Tell us your minutes" }));
    const suggestion = () => screen.getByRole("status", { name: "Which pack covers your month" }).textContent ?? "";
    const field = screen.getByLabelText("Minutes you call in a month") as HTMLInputElement;
    // It opens on what the shown amount buys, to the lower 50.
    expect(field.value).toBe("300");
    expect(suggestion()).toContain("This covers it₹2,000");

    // 400 minutes fits the entry pack on the cheaper voice (444) and not on the dearer (333).
    fireEvent.change(field, { target: { value: "400" } });
    expect(suggestion()).toContain("This covers it₹5,000");
    expect(suggestion()).toContain("833 min on Studio");
    fireEvent.click(screen.getByRole("button", { name: "Fewer minutes" }));
    expect(field.value).toBe("350");
    fireEvent.click(screen.getByRole("button", { name: "More minutes" }));
    expect(field.value).toBe("400");

    // More than the largest pack holds is said, and names something that exists (D-707).
    fireEvent.change(field, { target: { value: "40000" } });
    expect(suggestion()).toContain("Our largest amount₹50,000");
    expect(suggestion()).toContain("auto top-up");

    // Emptied to type afresh: it stays empty, and there is nothing to use.
    fireEvent.change(field, { target: { value: "lots" } });
    expect(field.value).toBe("");
    expect(suggestion()).toBe("");
    expect((screen.getByRole("button", { name: "Use this amount" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(field, { target: { value: "1,200" } });
    fireEvent.click(screen.getByRole("button", { name: "Use ₹10,000" }));
    expect((screen.getByRole("radio", { name: /^₹10,000/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Pay ₹10,000" })).toBeTruthy();
    expect(calls.some((call) => call.path === "/v1/billing/topups/intent")).toBe(false);
  });

  it("says why paying is unavailable for an amount outside the range, while still typing (Y5-04)", async () => {
    await renderBillingHub(routes(), "Credits");
    const field = await amountBox();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "50" } });
    expect(await screen.findByText("Enter ₹100 to ₹1,00,000")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Pay" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "500" } });
    await waitFor(() => expect(screen.queryByText("Enter ₹100 to ₹1,00,000")).toBeNull());
  });

  it("holds an amount to the band the server sends, not one of its own (D-1064)", async () => {
    await renderBillingHub(
      routes({
        [CAPABILITY]: {
          online_payments_available: true,
          provider_orders_available: true,
          min_topup_inr: "500.00",
          max_topup_inr: "20000.00",
        },
      }),
      "Credits",
    );
    const field = await amountBox();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "300" } });
    expect(await screen.findByText("Enter ₹500 to ₹20,000")).toBeTruthy();
  });

  it("prices the minutes of a typed amount as the server does, and takes a pack's own sum as that pack", async () => {
    const { calls } = await renderBillingHub(routes({ [INTENT]: ORDER_INTENT }), "Credits");
    const field = await amountBox();
    fireEvent.change(field, { target: { value: "7500" } });
    expect(buys()).toBe("Clear, 1,666 min, ₹4.50 a min; Studio, 1,250 min, ₹6.00 a min");
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    // Every pack typed by hand buys what its own button says.
    for (const pack of PACK_CARD.packs) {
      expect([wholeMinutes(pack.amount_inr, pack.clear_inr_per_min), wholeMinutes(pack.amount_inr, pack.studio_inr_per_min)]).toEqual([
        pack.clear_minutes,
        pack.studio_minutes,
      ]);
    }
    stubRazorpay();
    fireEvent.change(field, { target: { value: "5000" } });
    expect((screen.getByRole("radio", { name: /^₹5,000/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Pay ₹5,000" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/v1/billing/topups/intent")?.body).toBe(JSON.stringify({ pack_id: "growth" })));
  });

  it("quotes only a voice that is open, in the amounts and in the helper", async () => {
    const closed = (voice: "clear" | "studio") =>
      routes({ [PACKS]: { ...PACK_CARD, voice_not_offered: voice, voice_not_offered_notice: "Not open yet." } });
    const { unmount } = await renderBillingHub(closed("studio"), "Credits");
    fireEvent.click(await screen.findByRole("radio", { name: /^₹50,000/ }));
    expect(buys()).toBe("Clear, 11,111 min, ₹4.50 a min");
    // There is no voice to choose, so the page does not talk of choosing one.
    expect(document.body.textContent).not.toContain("Your credit works on both voices");
    // The helper starts from, and matches on, the minutes this account can spend.
    fireEvent.click(screen.getByRole("button", { name: "Not sure? Tell us your minutes" }));
    fireEvent.change(await screen.findByLabelText("Minutes you call in a month"), { target: { value: "1100" } });
    const match = screen.getByRole("status", { name: "Which pack covers your month" });
    expect(match.textContent).toContain("₹5,000");
    expect(match.textContent).toContain("1,111 min on Clear");
    expect(match.textContent).not.toContain("Studio");
    unmount();

    await renderBillingHub(closed("clear"), "Credits");
    fireEvent.click(await screen.findByRole("radio", { name: /^₹50,000/ }));
    expect(buys()).toBe("Studio, 8,333 min, ₹6.00 a min");
  });

  it("prints no rate and no vendor name when the card carries no tier names", async () => {
    // THE NAMES ARE THE SERVER'S AND THERE IS NO FALLBACK. An API build that does not send
    // `clear_tier_label` / `studio_tier_label` leaves this panel with two rupee figures
    // it cannot attribute — and a reader shown an unnamed pair assigns the cheaper one to
    // whichever voice they had in mind. So the prices go, and the vendor's word is never
    // borrowed to keep them.
    const { container } = await renderBillingHub(
      routes({ [PACKS]: UNNAMED_CARD }),
      "Credits",
    );

    await screen.findByRole("radio", { name: /^₹50,000/ });
    // The packs still render — a client can still buy — and every amount is still there.
    expect(screen.getAllByRole("radio", { name: /^₹/ })).toHaveLength(6);
    fireEvent.click(screen.getByRole("radio", { name: /^₹50,000/ }));
    expect(container.ownerDocument.body.textContent).toContain("50,000 credits of calling");
    // What is gone is every per-minute figure, on the cards and in the explainer. The lot
    // panel's rates are excluded: they are frozen on the client's own purchases and arrive
    // on a different read, labelled by it.
    const outsideLots = container.cloneNode(true) as HTMLElement;
    const purchases = outsideLots.querySelector("#credit-by-purchase");
    expect(purchases?.textContent).toMatch(/left from .*a minute\./);
    purchases?.remove();
    // The folded row says the oldest purchase's own pair, off the same read.
    outsideLots.querySelector("#rates > [data-place]")?.remove();
    expect(outsideLots.textContent).not.toMatch(/\/min|₹[\d.]+ a minute/);
    for (const vendor of ["sarvam", "cartesia", "Sarvam", "Cartesia"]) {
      expect(container.textContent).not.toContain(vendor);
    }
  });
});

describe("the payment window", () => {
  it("opens with the server's own values and charges no amount this browser computed", async () => {
    const opened = stubRazorpay();
    await renderBillingHub(routes({ [INTENT]: ORDER_INTENT }), "Credits");

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    const { options, opens } = opened[0];

    // THE ASSERTION THIS FILE EXISTS FOR. `amount` is the integer the SERVER created the
    // order with, passed through untouched — identity, not equality-after-arithmetic. A
    // browser-side `Math.round(Number("2500.10") * 100)` returns 250010 here as well,
    // which is exactly why the guard is on the SOURCE of the number rather than on its
    // value: `toBe(ORDER_INTENT.amount_paise)` fails the moment anyone recomputes it from
    // a different field, and the two shapes below fail on the classic slips.
    expect(options.amount).toBe(ORDER_INTENT.amount_paise);
    expect(options.amount).not.toBe(2500.1); // rupees leaked through as the "amount"
    expect(options.amount).not.toBe(250010.00000000003); // the float route to paise
    expect(Number.isInteger(options.amount)).toBe(true);

    expect(options.key).toBe(ORDER_INTENT.key_id);
    expect(options.order_id).toBe(ORDER_INTENT.provider_order_id);
    expect(options.currency).toBe(ORDER_INTENT.currency);
    expect(options.notes).toEqual(ORDER_INTENT.notes);
    expect(options.description).toContain(ORDER_INTENT.receipt);
    expect(opens).toBe(1);

    // Prefill nothing we were not given: no email, no phone, no name of a person.
    expect(Object.keys(options)).not.toContain("prefill");
  });

  it("keeps looking until the webhook's credit lands, then re-reads what it moved", async () => {
    // The callback credits nothing; the webhook does, after it. The refetch made on the
    // callback therefore read the state from before the credit, and nothing re-read it
    // while the client stayed on the page: "Payment received" sat above the same payment
    // listed as "Still settling", and the balance and the credit lots never moved.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let phase: "before" | "paid" | "credited" = "before";
      const opened = stubRazorpay();
      const { calls } = await renderBillingHub(
        routes({
          [ATTEMPTS]: () =>
            phase === "before"
              ? []
              : [
                  {
                    id: "0192f0aa-1111-7000-8000-000000000001",
                    receipt: ORDER_INTENT.receipt,
                    amount_inr: "2500.10",
                    pack_id: null,
                    outcome: phase === "credited" ? "captured" : "settling",
                    started_at: "2026-09-26T04:00:00Z",
                  },
                ],
          [INTENT]: ORDER_INTENT,
          [CALLBACK]: {
            verified: true,
            payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
            order_id: CHECKOUT_RESPONSE.razorpay_order_id,
            credit_pending: true,
          },
        }),
        "Credits",
      );

      await payCustomAmount();
      await waitFor(() => expect(opened).toHaveLength(1));
      phase = "paid";
      await act(async () => {
        opened[0].options.handler(CHECKOUT_RESPONSE);
      });
      await screen.findByText("Payment approved");
      expect(await screen.findByText("Still settling")).toBeTruthy();
      const walletReadsBefore = calls.filter((c) => c.path === WALLET).length;

      phase = "credited";
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CREDIT_POLL_MS);
      });

      expect(await screen.findByText("It is on your balance now.")).toBeTruthy();
      await waitFor(() => expect(screen.queryByText("Still settling")).toBeNull());
      await waitFor(() =>
        expect(calls.filter((c) => c.path === WALLET).length).toBeGreaterThan(walletReadsBefore),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the wait when the credit is on the ledger though the attempt never learnt its order", async () => {
    // E2E audit OB-19: the attempt row is settled by order id, and a lost order id left the
    // page waiting on a credit that had already landed.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let credited = false;
      const opened = stubRazorpay();
      await renderBillingHub(
        routes({
          [ATTEMPTS]: [],
          [LEDGER]: () => ({
            entries: credited
              ? [
                  {
                    id: "0192f0aa-2222-7000-8000-000000000001",
                    delta_inr: "2500.10",
                    reason: "topup",
                    ref: CHECKOUT_RESPONSE.razorpay_payment_id,
                    balance_after_inr: "2500.10",
                    occurred_at: "2026-09-26T04:00:30Z",
                    payment_ref: CHECKOUT_RESPONSE.razorpay_payment_id,
                    label: null,
                    lots: [],
                  },
                ]
              : [],
            payments: [],
          }),
          [INTENT]: ORDER_INTENT,
          [CALLBACK]: {
            verified: true,
            payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
            order_id: CHECKOUT_RESPONSE.razorpay_order_id,
            credit_pending: true,
          },
          "/v1/go-live": { owed_at: "2026-09-26T04:00:30Z", finished_at: null, current: "verify" },
        }),
        "Credits",
      );

      await payCustomAmount();
      await waitFor(() => expect(opened).toHaveLength(1));
      await act(async () => {
        opened[0].options.handler(CHECKOUT_RESPONSE);
      });
      expect(await screen.findByText("Payment approved")).toBeTruthy();
      expect(screen.getByText("Adding your credit…")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();

      credited = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CREDIT_POLL_MS);
      });
      expect(await screen.findByText("It is on your balance now.")).toBeTruthy();
      // A first payment opens the go-live guide, so that is the next step rather than "Done".
      const onward = await screen.findByRole("link", { name: "Continue going live" });
      expect(onward.getAttribute("href")).toBe("/c/acme/go-live");
      expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the payment is still settling once the wait is up, never 'within a minute' for ever", async () => {
    // E2E audit OB-17.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const opened = stubRazorpay();
      await renderBillingHub(
        routes({
          [INTENT]: ORDER_INTENT,
          [CALLBACK]: {
            verified: true,
            payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
            order_id: CHECKOUT_RESPONSE.razorpay_order_id,
            credit_pending: true,
          },
        }),
        "Credits",
      );
      await payCustomAmount();
      await waitFor(() => expect(opened).toHaveLength(1));
      await act(async () => {
        opened[0].options.handler(CHECKOUT_RESPONSE);
      });
      await screen.findByText("Payment approved");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(CREDIT_WAIT_MS + CREDIT_POLL_MS);
      });
      expect(await screen.findByText("Taking longer than usual")).toBeTruthy();
      expect(screen.getByText("It shows under Unfinished payments until it lands.")).toBeTruthy();
      expect(screen.queryByText(/within about a minute/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("posts exactly the three signature fields and never asserts a balance itself", async () => {
    const opened = stubRazorpay();
    const { container, calls } = await renderBillingHub(
      routes({
        [INTENT]: ORDER_INTENT,
        [CALLBACK]: {
          verified: true,
          payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
          order_id: CHECKOUT_RESPONSE.razorpay_order_id,
          credit_pending: true,
        },
      }),
      "Credits",
    );

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.handler(CHECKOUT_RESPONSE);
    });

    await screen.findByText("Payment approved");

    // THE THREE, in the server's own field names, and NOTHING ELSE. `CheckoutCallbackIn`
    // forbids extra keys, so forwarding the provider's object whole would turn a vendor
    // adding a field into a 422 that reads, on this screen, like a payment that could not
    // be verified.
    const callback = calls.find(
      (c) => c.path === "/v1/billing/topups/callback",
    );
    expect(callback?.method).toBe("POST");
    expect(callback?.body).toBe(
      JSON.stringify({
        razorpay_order_id: CHECKOUT_RESPONSE.razorpay_order_id,
        razorpay_payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
        razorpay_signature: CHECKOUT_RESPONSE.razorpay_signature,
      }),
    );
    expect(callback?.body).not.toContain("razorpay_new_field_the_vendor_added");

    // The balance is REFETCHED, never computed: `credit_pending` is true on every
    // successful callback, so the only honest number is the server's next one.
    //
    // ASSERTED ON THE WALLET, which is the screen the panel now lives on. It used to
    // assert `/v1/usage`, and when the panel moved that assertion kept passing against a
    // read this screen does not make while the balance beside the button went stale — the
    // defect `useConfirmTopUp` now names in its own header.
    await waitFor(() =>
      expect(calls.filter((c) => c.path === WALLET).length).toBeGreaterThan(1),
    );
    // The unfinished-payments list is re-read too: the attempt just completed must stop
    // being listed as outstanding.
    expect(calls.filter((c) => c.path === ATTEMPTS).length).toBeGreaterThan(1);
    // ₹1,200.00 is the balance the fixture keeps returning. Nothing on screen may claim
    // ₹3,700.10 — the sum this browser could have worked out and has no right to.
    expect(container.textContent).not.toContain("₹3,700.10");
  });

  it("treats a dismissal as a cancellation, not a failure, and keeps the same order", async () => {
    const opened = stubRazorpay();
    const { container, calls } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT }),
      "Credits",
    );

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.modal.ondismiss();
    });

    // A closed window is not a payment to verify.
    expect(calls.some((c) => c.path === "/v1/billing/topups/callback")).toBe(
      false,
    );
    // The server is told which, and asks the provider whether anything was paid (D-1187).
    await waitFor(() =>
      expect(
        calls.filter((c) => c.path === "/v1/billing/topups/window-closed").map((c) => JSON.parse(c.body ?? "{}")),
      ).toEqual([{ receipt: ORDER_INTENT.receipt }]),
    );
    // Not an error, and not a spinner: the panel is usable and the SAME order is still
    // payable, so an accidental close does not mint a second order.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent).not.toContain("did not go through");
    const retry = await screen.findByRole("button", {
      name: "Pay ₹2,500.10 now",
    });
    expect((retry as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(retry);
    await waitFor(() => expect(opened).toHaveLength(2));
    expect(opened[1].options.order_id).toBe(ORDER_INTENT.provider_order_id);
    // One intent, two openings — the order was reused, not replaced.
    expect(
      calls.filter((c) => c.path === "/v1/billing/topups/intent"),
    ).toHaveLength(1);
  });

  it("opens no payment window for an order that arrives after the drawer was closed", async () => {
    const opened = stubRazorpay();
    let answer: (order: unknown) => void = () => undefined;
    await renderBillingHub(
      routes({ [INTENT]: () => new Promise((resolve) => (answer = resolve)) }),
      "Credits",
    );

    await payCustomAmount();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    const discard = screen.queryByRole("button", { name: "Discard changes" });
    if (discard) fireEvent.click(discard);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => answer(ORDER_INTENT));

    expect(opened).toHaveLength(0);
    // Asked for again, the picker is there with the choice still made.
    fireEvent.click(screen.getAllByRole("button", { name: "Add credit" })[0]!);
    expect(await screen.findByRole("button", { name: /^Pay ₹/ })).toBeTruthy();
  });

  it("does not say to try again under 'Do not pay again' when the check got no answer", async () => {
    const opened = stubRazorpay();
    const { container } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT, [CALLBACK]: noReply() }),
      "Credits",
    );
    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => opened[0].options.handler(CHECKOUT_RESPONSE));

    expect(await screen.findByText("Do not pay again")).toBeTruthy();
    expect(container.ownerDocument.body.textContent).not.toMatch(/try again/i);
    expect(screen.getByText(ORDER_INTENT.receipt)).toBeTruthy();
  });

  it("does not call a paid window closed, though it closes after the payment too", async () => {
    const opened = stubRazorpay();
    const { calls } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT, [CALLBACK]: noReply() }),
      "Credits",
    );
    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.handler(CHECKOUT_RESPONSE);
      opened[0].options.modal.ondismiss();
    });
    expect(await screen.findByText("Do not pay again")).toBeTruthy();
    expect(calls.some((c) => c.path === "/v1/billing/topups/window-closed")).toBe(false);
  });

  it("withdraws the order when the amount is changed, so the old figure cannot be paid", async () => {
    const opened = stubRazorpay();
    await renderBillingHub(routes({ [INTENT]: ORDER_INTENT }), "Credits");
    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.modal.ondismiss();
    });
    await screen.findByRole("button", { name: "Pay ₹2,500.10 now" });

    // The order takes the packs' place; going back drops it, with the amount still typed.
    fireEvent.click(screen.getByRole("button", { name: "Change amount" }));
    expect(screen.queryByRole("button", { name: /^Pay .* now$/ })).toBeNull();
    expect((screen.getByLabelText("You add") as HTMLInputElement).value).toBe("2,500.10");
    fireEvent.change(screen.getByLabelText("You add"), { target: { value: "6000" } });
    expect((screen.getByRole("button", { name: "Pay ₹6,000" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("reports a failed payment in our words, never the provider's string", async () => {
    const opened = stubRazorpay();
    const { container, calls } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT }),
      "Credits",
    );

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].onPaymentFailed?.({
        error: {
          code: "BAD_REQUEST_ERROR",
          description:
            "Your payment failed. Try another method — VENDOR SENTENCE.",
          source: "customer",
          step: "payment_authentication",
        },
      });
    });

    // `ProblemNotice` renders an `ApiProblem`'s DETAIL as its headline (the `message` the
    // constructor builds from it), which is why the detail is written to stand alone.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The payment was not completed");
    expect(alert.textContent).toContain(
      "no credit has been added to your account",
    );
    expect(alert.textContent).toContain(
      "Try again with the same or a different payment method",
    );
    // The vendor's sentence and its error code are a third party's wording rendered to a
    // client of a client — the same judgement the server makes about `reason` codes.
    expect(container.textContent).not.toContain("VENDOR SENTENCE");
    expect(container.textContent).not.toContain("BAD_REQUEST_ERROR");
    expect(container.textContent).not.toContain("payment_authentication");
    // A failed attempt is not a payment to verify.
    expect(calls.some((c) => c.path === "/v1/billing/topups/callback")).toBe(
      false,
    );
  });

  it("does not report a refused signature as success", async () => {
    // The one outcome that must never look like a payment. The client's money may well
    // have moved, which is why the sentence about the webhook has to be here and has to
    // be accurate: the wallet is credited by the signed webhook, not by this page.
    const opened = stubRazorpay();
    const { container } = await renderBillingHub(
      routes({
        [INTENT]: ORDER_INTENT,
        [CALLBACK]: problem(401, {
          type: "urn:whyb:auth/payment_signature_invalid",
          title: "Payment could not be verified",
          detail: "We could not confirm this payment was genuine.",
          remediation:
            "Do not retry the payment. Contact us if it was debited.",
          kind: "auth",
          retryable: false,
        }),
      }),
      "Credits",
    );

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.handler(CHECKOUT_RESPONSE);
    });

    // One notice, with the focus, and nothing under it that says the opposite about the money.
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("We could not confirm this payment was genuine.")).toBeTruthy();
    expect(container.textContent).not.toContain("nothing charged yet");
    expect(container.textContent).not.toContain("Nothing has been charged");
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Do not pay again"));
    // The server owns this wording; a paraphrase would be a second implementation of it.
    expect(container.textContent).toContain(
      "Do not retry the payment. Contact us if it was debited.",
    );
    expect(container.textContent).toContain("Do not pay again");
    expect(container.textContent).toContain(
      "the credit is added when the payment is confirmed",
    );
    // Nothing that reads as a completed payment.
    expect(screen.queryByText("Payment approved")).toBeNull();
    expect(container.textContent).not.toContain("— paid.");
    // The money may have moved, so no payment can be started from here.
    expect(screen.queryByRole("button", { name: /^(Continue|Pay|Try again|Add more|Change amount)/ })).toBeNull();

    // Closed and opened again, the warning and the reference are still there.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText("Do not pay again")).toBeNull());
    fireEvent.click(screen.getAllByRole("button", { name: "Add credit" })[0]!);
    expect(await screen.findByText("Do not pay again")).toBeTruthy();
    expect(screen.getByText(ORDER_INTENT.receipt)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay ₹/ })).toBeNull();
  });

  it("lists the payment on the page once the window has answered, even when the check is refused", async () => {
    const opened = stubRazorpay();
    let reads = 0;
    await renderBillingHub(
      routes({
        [INTENT]: ORDER_INTENT,
        [ATTEMPTS]: () => {
          reads += 1;
          return [];
        },
        [CALLBACK]: problem(503, { title: "Service unavailable", detail: "Try again in a moment." }),
      }),
      "Credits",
    );
    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    const before = reads;
    await act(async () => {
      opened[0].options.handler(CHECKOUT_RESPONSE);
    });
    await screen.findByText("Do not pay again");
    await waitFor(() => expect(reads).toBeGreaterThan(before));
  });

  it("ends a paid top-up with Done, and starts another only when asked", async () => {
    const opened = stubRazorpay();
    await renderBillingHub(
      routes({
        [INTENT]: ORDER_INTENT,
        [CALLBACK]: {
          verified: true,
          payment_id: CHECKOUT_RESPONSE.razorpay_payment_id,
          order_id: CHECKOUT_RESPONSE.razorpay_order_id,
          credit_pending: true,
        },
      }),
      "Credits",
    );
    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0].options.handler(CHECKOUT_RESPONSE);
      // The window reports a close after every payment too.
      opened[0].options.modal.ondismiss();
    });
    await screen.findByText("Payment approved");
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay ₹/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add more" }));
    expect(((await amountBox()) as HTMLInputElement).value).toBe("2,000");
    expect(screen.queryByText("Payment approved")).toBeNull();
  });

  it("says so when the provider's script will not load, and offers a way through", async () => {
    // No `window.Razorpay`, so the loader really injects a tag; the `error` a blocked or
    // dropped request would fire is dispatched onto it. Nothing here reaches the network.
    const { calls } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT }),
      "Credits",
    );

    await payCustomAmount();

    const tag = await waitFor(() => {
      const found = document.head.querySelector(
        `script[src="${RAZORPAY_CHECKOUT_SRC}"]`,
      );
      expect(
        found,
        "checkout.js is fetched from the click, not from a layout",
      ).toBeTruthy();
      return found as HTMLScriptElement;
    });
    // Lazy, and lazy is the point: nothing loaded it before the client asked to pay.
    expect(document.head.querySelectorAll("script[src]")).toHaveLength(1);

    await act(async () => {
      tag.dispatchEvent(new Event("error"));
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "The payment window did not open",
    );
    expect(alert.textContent).toContain("nothing has been charged");
    // The way through that does not depend on this browser at all.
    expect(alert.textContent).toContain("bank transfer");
    expect(calls.some((c) => c.path === "/v1/billing/topups/callback")).toBe(
      false,
    );
    // The dead tag is removed so a retry gets a fresh one — an errored `<script>` never
    // fires again, so leaving it would make every retry silent.
    expect(
      document.head.querySelector(`script[src="${RAZORPAY_CHECKOUT_SRC}"]`),
    ).toBeNull();
  });

  it("keeps no secret in the browser and passes the accessibility floor", async () => {
    const opened = stubRazorpay();
    const { container } = await renderBillingHub(
      routes({ [INTENT]: ORDER_INTENT }),
      "Credits",
    );

    await payCustomAmount();
    await waitFor(() => expect(opened).toHaveLength(1));
    // Back from the open window, which is the state a client spends time looking at: the
    // rate card, the form and a live pay control all on screen at once.
    await act(async () => {
      opened[0].options.modal.ondismiss();
    });
    await screen.findByRole("button", { name: "Pay ₹2,500.10 now" });

    // `key_id` is the PUBLISHABLE id and belongs in the browser. The key secret and the
    // webhook secret are the server's alone and must not be reachable from any surface
    // this screen renders or sends.
    const wire = JSON.stringify(opened[0].options);
    for (const secret of [
      "key_secret",
      "razorpay_api_secret",
      "webhook_secret",
    ]) {
      expect(wire).not.toContain(secret);
      expect(container.textContent).not.toContain(secret);
    }

    // The panel in its most-rendered state: the rate card, the form and the live pay
    // control. The sweep in `a11y.test.tsx` renders rather than drives, so it cannot
    // reach this state at all.
    // The top-up lives in the Add credit drawer (round-2), portalled to <body>; the
    // `container` here IS the body so the secret check above reads the whole document, and
    // the accessibility sweep is aimed at the drawer — the dialog this flow happens in.
    await expectNoA11yViolations(
      screen.getByRole("dialog", { name: "Add credit" }),
      "c/[slug]/usage — top-up with a live order",
    );
  });
});
