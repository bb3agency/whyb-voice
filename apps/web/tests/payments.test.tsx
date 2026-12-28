import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { focusManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import { StepUpPrompt } from "@/components/authn/stepUpPrompt";
import { PaymentsScreen } from "@/app/admin/payments/PaymentsScreen";
import { AutoRechargePanel } from "@/app/c/[slug]/billing/AutoRechargePanel";
import { refundConfirmationHeader } from "@/lib/api/refunds";
import { disputeConfirmation } from "@/lib/api/adminPayments";
import { useClientRealm } from "@/lib/api/session";

import { expectNoA11yViolations } from "./a11y";
import { RATE_CARD } from "./fixtures/rateCard";
import { noReply, problem, renderAdminPage, renderClientPage } from "./harness";

/**
 * D-699: the auto-recharge card (client) and the payments page (admin). Money arrives as
 * the server's digit strings and is printed as such.
 */

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["billing:read", "wallet:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

const SETTINGS = {
  enabled: false,
  threshold_inr: "500.00",
  amount_inr: "2000.00",
  monthly_cap_inr: "6000.00",
  mandate_status: "none",
  mandate_method: null,
  mandate_max_inr: null,
  consecutive_failures: 0,
  disabled_reason: null,
  month_charged_inr: "0.00",
  pending_charge_inr: null,
  max_debit_inr: "15000.00",
  suggested_threshold_inr: "700.00",
};

/** The credit term the panel reads beside its settings; none until the Terms that set it are accepted. */
const NO_TERM = { "/v1/billing/topups/packs": { packs: [], credit_expiry_months: null } };

/** Opens the box behind a value of a sentence, by what the value is of. */
const change = async (what: string) => fireEvent.click(await screen.findByRole("button", { name: `Change: ${what}` }));

function Panel({ available = true }: { available?: boolean }) {
  const { session } = useClientRealm();
  return <AutoRechargePanel session={session} available={available} />;
}

describe("auto top-up and the payment route it needs", () => {
  it("offers no payment method and no switch where online payment is off, and says why", async () => {
    const { container } = await renderClientPage(<Panel available={false} />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
    });
    expect(await screen.findByText(/Needs online payment, which isn't on yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve a payment method/ })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(container.textContent).not.toContain("UPI Autopay");
  });

  it("keeps an existing approval withdrawable but offers no switch while online payment is off", async () => {
    await renderClientPage(<Panel available={false} />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": {
        ...SETTINGS,
        mandate_status: "confirmed",
        mandate_method: "upi",
        mandate_max_inr: "15000.00",
      },
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Open: payment method" }));
    expect(screen.getByRole("button", { name: "Withdraw approval" })).toBeTruthy();
    expect(screen.getByText(/Needs online payment/)).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("sends an owner with no mobile number to where they add it (D-976)", async () => {
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      "POST /v1/billing/auto-recharge/mandate": problem(422, {
        kind: "business_rule",
        type: "urn:whyb:error/auto_recharge_needs_contact",
        title: "We cannot do that",
        detail: "Automatic payments need your email address and mobile number.",
        remediation: "Add your mobile number under Your account, then try again.",
      }),
      ...NO_TERM,
    });
    const approve = await screen.findByRole("button", { name: /Approve a payment method/ });
    // What the bank will be asked for, said before it is pressed.
    expect(screen.getByText(/^You approve up to ₹2,000 a time/)).toBeTruthy();
    fireEvent.click(approve);
    const add = await screen.findByRole("link", { name: "Add your mobile number" });
    expect(add.getAttribute("href")).toBe("/c/acme/account#mobile-number");
  });

  it("offers the method and the switch where online payment is on", async () => {
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
    });
    expect(await screen.findByRole("button", { name: /Approve a payment method/ })).toBeTruthy();
    expect(screen.getByRole("switch", { name: /Top up automatically/ })).toBeTruthy();
    expect(screen.queryByText(/needs online payment/i)).toBeNull();
    // What the folded row says is in `credits.test.tsx`.
  });
});

describe("auto-recharge card", () => {
  it("says how long a top-up takes, the per-payment limit and the suggested threshold", async () => {
    const { container } = await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
    });
    expect(await screen.findByText(/No automatic payment method yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "About auto top-up" }));
    expect(screen.getByText(/one to two days\s+later/)).toBeTruthy();
    await change("When credit falls below");
    expect(screen.getByText(/at least ₹700/)).toBeTruthy();
    await change("Top up by");
    expect(screen.getByText(/At most ₹15,000/)).toBeTruthy();
    // One box open at a time while nothing in it is changed.
    expect(screen.queryByText(/at least ₹700/)).toBeNull();
    expect(screen.getByRole("button", { name: /Approve a payment method/ })).toBeTruthy();
    await expectNoA11yViolations(container, "auto-recharge card");
  });

  it("states the approved per-top-up limit, not the platform ceiling, once a method is approved (Y5-01)", async () => {
    // `save_settings` refuses switching on an amount over `mandate_max_inr`
    // (auto_recharge_over_mandate), so the ceiling hint must be the approved one.
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": {
        ...SETTINGS,
        mandate_status: "confirmed",
        mandate_method: "upi",
        mandate_max_inr: "2000.00",
      },
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
    });
    await change("Top up by");
    expect(screen.getByText(/At most ₹2,000 each time/)).toBeTruthy();
    expect(screen.queryByText(/At most ₹15,000/)).toBeNull();
  });

  it("explains a paused approval and why auto-recharge went off", async () => {
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": {
        ...SETTINGS,
        mandate_status: "paused",
        mandate_method: "upi",
        disabled_reason: "The automatic payment approval was paused in your UPI app.",
      },
      ...NO_TERM,
      "/v1/billing/auto-recharge/charges?limit=20": [
        {
          amount_inr: "2000.00",
          status: "failed",
          failure_code: "insufficient_funds",
          created_at: "2026-10-09T05:00:00Z",
          settled_at: "2026-10-09T06:00:00Z",
        },
      ],
    });
    expect(await screen.findByText(/Resume it there/)).toBeTruthy();
    expect(screen.getByText("The automatic payment approval was paused in your UPI app.")).toBeTruthy();
    expect(screen.getByText(/did not go through/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open: payment method" }));
    expect(screen.getByRole("button", { name: "Withdraw approval" })).toBeTruthy();
  });

  it("states how long the credit an automatic top-up adds lasts", async () => {
    // E2E audit OB-18 (D-840: the term is stated wherever credit is sold).
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
      "/v1/billing/topups/packs": { ...RATE_CARD, credit_expiry_months: 12 },
    });
    expect(await screen.findByText("Each top-up lasts 12 months from the day it is added.")).toBeTruthy();
  });

  it("shows a refused approval start in words rather than dropping it", async () => {
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
      "POST /v1/billing/auto-recharge/mandate": problem(409, {
        title: "Conflict",
        detail: "Auto-recharge cannot be approved right now.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /Approve a payment method/ }));
    expect(await screen.findByText(/Auto-recharge cannot be approved right now./)).toBeTruthy();
  });
});

describe("auto top-up keeps what the owner typed", () => {
  type Handler = (response: Record<string, string>) => void;

  afterEach(() => {
    delete window.Razorpay;
  });

  it("approves the amount the row says, and never while a new one waits to be saved", async () => {
    // The owner raises "Top up by", approves a method for that amount, then switches it on. An
    // approval asked for the old amount would then refuse the new one (`auto_recharge_over_mandate`).
    const raised = { ...SETTINGS, amount_inr: "3000.00" };
    const opened: { handler: Handler }[] = [];
    function FakeCheckout(options: { handler: Handler }) {
      opened.push(options);
      return { open: () => undefined, on: () => undefined };
    }
    window.Razorpay = FakeCheckout as unknown as typeof window.Razorpay;
    const { calls } = await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": SETTINGS,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
      "POST /v1/billing/auto-recharge/mandate": {
        key_id: "rzp_test_ONLYFORTESTS",
        order_id: "order_MANDATETEST1",
        customer_id: "cust_TEST1",
        amount_paise: 0,
        notes: {},
      },
      "POST /v1/billing/auto-recharge/mandate/confirm": {
        ...raised,
        mandate_status: "confirmed",
        mandate_method: "upi",
        mandate_max_inr: "3000.00",
      },
      "PUT /v1/billing/auto-recharge": (body: unknown) => ({ ...raised, ...(body as object) }),
    });
    await change("Top up by");
    const topUpBy = screen.getByRole("textbox", { name: /Top up by/ });
    fireEvent.change(topUpBy, { target: { value: "3000" } });
    fireEvent.blur(topUpBy);
    expect(screen.getByText("Save the amount above first.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("You approve up to ₹3,000 a time.");
    fireEvent.click(screen.getByRole("button", { name: /Approve a payment method/ }));
    await waitFor(() => expect(opened).toHaveLength(1));
    const asked = calls.find((call) => call.path.endsWith("/mandate"));
    expect(JSON.parse(asked?.body ?? "{}").max_debit_inr).toBe("3000.00");
    await act(async () => {
      opened[0]!.handler({
        razorpay_order_id: "order_MANDATETEST1",
        razorpay_payment_id: "pay_MANDATETEST1",
        razorpay_signature: "s1gnature",
      });
    });
    await screen.findByText("Approved");
    fireEvent.click(screen.getByRole("switch", { name: /Top up automatically/ }));
    const puts = () => calls.filter((call) => call.method === "PUT").map((call) => JSON.parse(call.body ?? "{}"));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toEqual({ enabled: true, threshold_inr: "500.00", amount_inr: "3000.00", monthly_cap_inr: "6000.00" });
  });

  it("switches off with the saved amounts, whatever is being typed", async () => {
    // An amount the server refuses, or an empty box, once kept the switch from going off, and
    // the next debit would still have been taken.
    const on = { ...SETTINGS, enabled: true, mandate_status: "confirmed", mandate_method: "upi", mandate_max_inr: "2000.00" };
    const { calls } = await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": on,
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
      "PUT /v1/billing/auto-recharge": { ...on, enabled: false },
    });
    await change("Top up by");
    fireEvent.change(screen.getByRole("textbox", { name: /Top up by/ }), { target: { value: "9" } });
    const off = screen.getByRole("switch", { name: /Top up automatically/ }) as HTMLButtonElement;
    expect(off.disabled).toBe(false);
    fireEvent.click(off);
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PUT")?.body ?? "{}")).toEqual({
      enabled: false,
      threshold_inr: "500.00",
      amount_inr: "2000.00",
      monthly_cap_inr: "6000.00",
    });
  });

  it("offers no second approval when the check of the first got no answer", async () => {
    const opened: { handler: Handler }[] = [];
    function FakeCheckout(options: { handler: Handler }) {
      opened.push(options);
      return { open: () => undefined, on: () => undefined };
    }
    window.Razorpay = FakeCheckout as unknown as typeof window.Razorpay;
    let started = false;
    await renderClientPage(<Panel />, {
      "/v1/me": ME,
      "/v1/billing/auto-recharge": () => ({ ...SETTINGS, mandate_status: started ? "pending" : "none" }),
      "/v1/billing/auto-recharge/charges?limit=20": [],
      ...NO_TERM,
      "POST /v1/billing/auto-recharge/mandate": () => {
        started = true;
        return {
          key_id: "rzp_test_ONLYFORTESTS",
          order_id: "order_MANDATETEST1",
          customer_id: "cust_TEST1",
          amount_paise: 0,
          notes: {},
        };
      },
      "POST /v1/billing/auto-recharge/mandate/confirm": noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: /Approve a payment method/ }));
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0]!.handler({
        razorpay_order_id: "order_MANDATETEST1",
        razorpay_payment_id: "pay_MANDATETEST1",
        razorpay_signature: "s1gnature",
      });
    });
    expect(await screen.findByText("Do not approve again yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve a payment method|Try again/ })).toBeNull();
  });

  it("never says nothing was set up once an approval was sent, and offers no second one", async () => {
    // The payment window reports a close after a payment too. "Nothing was set up" over an
    // approval the bank already holds sends the owner to approve a second one.
    const opened: { handler: Handler; modal: { ondismiss: () => void } }[] = [];
    function FakeCheckout(options: { handler: Handler; modal: { ondismiss: () => void } }) {
      opened.push(options);
      return { open: () => undefined, on: () => undefined };
    }
    window.Razorpay = FakeCheckout as unknown as typeof window.Razorpay;
    let status = "none";
    await renderClientPage(
      <ToastProvider>
        <Panel />
      </ToastProvider>,
      {
        "/v1/me": ME,
        "/v1/billing/auto-recharge": () => ({ ...SETTINGS, mandate_status: status }),
        "/v1/billing/auto-recharge/charges?limit=20": [],
        ...NO_TERM,
        "POST /v1/billing/auto-recharge/mandate": {
          key_id: "rzp_test_ONLYFORTESTS",
          order_id: "order_MANDATETEST1",
          customer_id: "cust_TEST1",
          amount_paise: 0,
          notes: {},
        },
        "POST /v1/billing/auto-recharge/mandate/confirm": () => {
          status = "pending";
          return { ...SETTINGS, mandate_status: status };
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Approve a payment method/ }));
    await waitFor(() => expect(opened).toHaveLength(1));
    await act(async () => {
      opened[0]!.handler({
        razorpay_order_id: "order_MANDATETEST1",
        razorpay_payment_id: "pay_MANDATETEST1",
        razorpay_signature: "s1gnature",
      });
      opened[0]!.modal.ondismiss();
    });
    expect(await screen.findByText("Sent to your bank or UPI app")).toBeTruthy();
    expect(screen.queryByText(/Nothing was set up/)).toBeNull();
    expect(screen.queryByText("Payment method approved")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve a payment method/ })).toBeNull();
  });
});

describe("payments page", () => {
  const STATUS = {
    provider: "razorpay",
    mode: "live",
    key_id_mode: "test",
    key_id_set: true,
    key_secret_set: true,
    webhook_secret_set: true,
    online_payments_available: false,
    provider_orders_available: false,
    unavailable_reason: "payment_mode_mismatch",
    webhook_path: "/hooks/v1/razorpay",
    subscribed_events: ["payment.captured", "order.paid"],
    alarms: [],
  };

  it("names a key from the wrong mode and lists an open dispute with its hold", async () => {
    renderAdminPage(<PaymentsScreen />, {
      "/v1/admin/me": {
        user_id: "admin-1",
        realm: "admin",
        role: "superadmin",
        permissions: ["org:read", "admin:tenants"],
        impersonating: false,
      },
      "/v1/admin/payments/status": STATUS,
      "/v1/admin/payments/disputes?limit=200&include_closed=false": [
        {
          tenant_id: "t1",
          tenant_name: "Sri Clinic",
          dispute_id: "disp_1",
          kept_numbers: 0,
          payment_id: "pay_1",
          amount_inr: "390.00",
          hold_inr: "390.00",
          status: "open",
          phase: "chargeback",
          reason_code: "chargeback",
          respond_by: "2026-10-20T00:00:00Z",
          action_required: false,
          created_at: "2026-10-09T00:00:00Z",
        },
      ],
    });
    expect(await screen.findByText(/belongs to test mode, not live/)).toBeTruthy();
    const row = within(await screen.findByRole("list", { name: "Disputes" })).getByRole("listitem");
    // The amount stands on its own, not joined to the name.
    expect(within(row).getByRole("link", { name: "Sri Clinic" }).getAttribute("href")).toBe("/admin/tenants/t1/credits");
    // The bank's date has gone by, so it is not asked for as if it were still to come.
    expect(within(row).getByText(/Answer was due 20 Oct/)).toBeTruthy();
    expect(within(row).getByText("₹390.00")).toBeTruthy();
    expect(row.textContent).toContain("Chargeback. ");
    expect(within(row).getByText("₹390.00 held.")).toBeTruthy();
    expect(row.textContent).toContain("Payment pay_1");
    fireEvent.click(screen.getByRole("button", { name: "Accept and refund" }));
    // The client paid us, so the money goes back to the client and not to a customer of theirs.
    expect(await screen.findByText(/₹390.00 goes back to Sri Clinic through their bank/)).toBeTruthy();
  });

  const PAY_ME = { user_id: "admin-1", realm: "admin", role: "superadmin", permissions: ["org:read", "admin:tenants"], impersonating: false };
  const READY = { ...STATUS, key_id_mode: "live", online_payments_available: true, provider_orders_available: true, unavailable_reason: null };
  const OPEN_LIST = "/v1/admin/payments/disputes?limit=200&include_closed=false";
  const row = (name: string) => screen.getByRole("button", { name }).closest("section")!;

  it("folds a finished set-up, and opens one with a piece missing by itself", async () => {
    const { unmount } = renderAdminPage(<PaymentsScreen />, { "/v1/admin/me": PAY_ME, "/v1/admin/payments/status": READY, [OPEN_LIST]: [] });
    expect((await screen.findAllByText("Taking payments in live mode")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Razorpay" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Razorpay" }));
    expect(within(row("Razorpay")).getByRole("button", { name: "Copy webhook URL" })).toBeTruthy();
    unmount();
    window.localStorage.clear();
    renderAdminPage(<PaymentsScreen />, { "/v1/admin/me": PAY_ME, "/v1/admin/payments/status": STATUS, [OPEN_LIST]: [] });
    // The state is on the row whether or not it is open.
    expect(await screen.findByText("Not taking payments")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Razorpay" }).getAttribute("aria-expanded")).toBe("true"));
    window.localStorage.clear();
  });

  it("reads the resolved disputes only when they are asked for", async () => {
    const lost = {
      tenant_id: "t2", tenant_name: "Godavari Motors", dispute_id: "disp_2", payment_id: "pay_2", amount_inr: "500.00", hold_inr: "0",
      status: "lost", phase: "chargeback", reason_code: "goods_not_received", respond_by: null, action_required: false, created_at: "2026-09-09T00:00:00Z",
    };
    const every = "/v1/admin/payments/disputes?limit=200&include_closed=true";
    const { calls } = renderAdminPage(<PaymentsScreen />, { "/v1/admin/me": PAY_ME, "/v1/admin/payments/status": READY, [OPEN_LIST]: [], [every]: [lost] });
    expect(await screen.findByText("None to answer now")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Older disputes" }));
    expect(calls.some((c) => c.path === every)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show resolved disputes" }));
    const item = within(await screen.findByRole("list", { name: "Older disputes" })).getByRole("listitem");
    expect(item.textContent).toContain("Goods not received. Payment pay_2");
    expect(within(item).getByText("₹500.00")).toBeTruthy();
    expect(screen.getByText("1 lost")).toBeTruthy();
    window.localStorage.clear();
  });

  it("runs the match from its row, and opens the row on what it found", async () => {
    const found = {
      payments_seen: 4, refunds_seen: 1, window_days: 3, credited_late: [], refunds_recorded_late: [], disputes_recorded_late: [],
      unexplained: ["pay_9"], settlements: 2, settled_inr: "1200.00",
    };
    renderAdminPage(<PaymentsScreen />, {
      "/v1/admin/me": PAY_ME, "/v1/admin/payments/status": READY, [OPEN_LIST]: [], "POST /v1/admin/payments/reconcile": found,
    });
    const run = await screen.findByRole("button", { name: "Run now" });
    await waitFor(() => expect(run.matches(":disabled")).toBe(false));
    fireEvent.click(run);
    expect(await screen.findByText("1 not explained")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Match with our records" }).getAttribute("aria-expanded")).toBe("true");
    expect(within(row("Match with our records")).getByText("pay_9")).toBeTruthy();
    window.localStorage.clear();
  });

  it("says what became of a dispute accepted with the answer lost, and sends nothing twice", async () => {
    const dispute = {
      tenant_id: "t1", tenant_name: "Sri Clinic", dispute_id: "disp_1", payment_id: "pay_1", amount_inr: "390.00", hold_inr: "390.00",
      status: "open", phase: "chargeback", reason_code: "chargeback", respond_by: null, action_required: false, created_at: "2026-10-09T00:00:00Z",
    };
    let open = [dispute];
    const { calls } = renderAdminPage(<ToastProvider><PaymentsScreen /></ToastProvider>, {
      "/v1/admin/me": { user_id: "admin-1", realm: "admin", role: "superadmin", permissions: ["org:read", "admin:tenants"], impersonating: false },
      "/v1/admin/payments/status": STATUS,
      "/v1/admin/payments/disputes?limit=200&include_closed=false": () => open,
      "POST /v1/admin/payments/disputes/disp_1/accept": noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Accept and refund" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept and refund" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Check whether it did before you try again");
    open = [];
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((done) => setTimeout(done, 20));
    });
    focusManager.setFocused(undefined);
    expect(await screen.findByText("Sri Clinic: the dispute is not open any more")).toBeTruthy();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("says when the recent payments it lists are only the newest slice", async () => {
    const payments = Array.from({ length: 50 }, (_, index) => ({
      payment_id: `pay_${index}`,
      status: "captured",
      amount_inr: "500.00",
      method: "upi",
      international: false,
      tenant_id: "t1",
      created_at: 1791504000,
    }));
    renderAdminPage(<PaymentsScreen />, {
      "/v1/admin/me": {
        user_id: "admin-1",
        realm: "admin",
        role: "superadmin",
        permissions: ["org:read", "admin:tenants"],
        impersonating: false,
      },
      "/v1/admin/payments/status": STATUS,
      "/v1/admin/payments/disputes?limit=200&include_closed=false": [],
      "/v1/admin/payments/recent?limit=50": payments,
      "/v1/admin/tenants?limit=100": { rows: [{ id: "t1", slug: "sri-clinic", name: "Sri Clinic" }], total: 1 },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Load 3 days" }));
    expect(await screen.findByText(/The newest 50 are shown/)).toBeTruthy();
    // The amount stands in its own column, and the day and method are said in words.
    const paid = within(screen.getByRole("list", { name: "Recent payments" })).getAllByRole("listitem")[0]!;
    expect(within(paid).getByText("₹500.00")).toBeTruthy();
    expect(within(paid).getByText("UPI")).toBeTruthy();
    expect(within(paid).getByText(/9 Oct/)).toBeTruthy();
    // Who paid is said by name, as a link to its page, not as a raw id.
    expect((await screen.findAllByRole("link", { name: "Sri Clinic" }))[0]?.getAttribute("href")).toBe("/admin/tenants/t1/credits");
    expect(screen.queryByText(/client t1/)).toBeNull();
    expect(within(paid).getAllByText("Paid").length).toBeGreaterThan(0);
  });

  it("takes at most five evidence files and says so before anything is uploaded", async () => {
    const { calls } = renderAdminPage(<PaymentsScreen />, {
      "/v1/admin/me": {
        user_id: "admin-1",
        realm: "admin",
        role: "superadmin",
        permissions: ["org:read", "admin:tenants"],
        impersonating: false,
      },
      "/v1/admin/payments/status": STATUS,
      "/v1/admin/payments/disputes?limit=200&include_closed=false": [
        {
          tenant_id: "t1",
          tenant_name: "Sri Clinic",
          dispute_id: "disp_1",
          kept_numbers: 0,
          payment_id: "pay_1",
          amount_inr: "390.00",
          hold_inr: "390.00",
          status: "open",
          phase: "chargeback",
          reason_code: "chargeback",
          respond_by: "2026-10-20T00:00:00Z",
          action_required: false,
          created_at: "2026-10-09T00:00:00Z",
        },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Contest" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Summary for the bank"));
    expect(screen.getByText("Write at least 10 characters for the bank, and add a file.")).toBeTruthy();
    // Cancel asks before it throws a written answer away.
    fireEvent.change(screen.getByLabelText("Summary for the bank"), { target: { value: "They got the goods" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("dialog", { name: "Close without saving?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Summary for the bank") as HTMLTextAreaElement).value).toBe("They got the goods");
    expect(screen.getByText("Up to 5 files, PDF, JPEG or PNG, 5 MB each.")).toBeTruthy();
    // The route refuses a longer summary, after the evidence has been uploaded.
    // Accept does not take the place of the button just pressed.
    expect(screen.queryByRole("button", { name: "Accept and refund" })).toBeNull();
    expect((screen.getByLabelText("Summary for the bank") as HTMLTextAreaElement).maxLength).toBe(1000);
    const six = Array.from(
      { length: 6 },
      (_, i) => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], `proof-${i + 1}.pdf`, { type: "application/pdf" }),
    );
    fireEvent.change(screen.getByLabelText("Evidence documents"), { target: { files: six } });
    expect(await screen.findByText(/at most 5 files, so 1 file was not added/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove proof-5.pdf" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove proof-6.pdf" })).toBeNull();
    expect(screen.getByText("5 of 5 files chosen. Remove one to add another.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("asks for a code when accepting a dispute needs a fresh second factor, then retries", async () => {
    const acceptPath = "/v1/admin/payments/disputes/disp_1/accept";
    let refuse = true;
    const { calls } = renderAdminPage(
      <>
        <StepUpPrompt />
        <PaymentsScreen />
      </>,
      {
        "/v1/admin/me": {
          user_id: "admin-1",
          realm: "admin",
          role: "superadmin",
          permissions: ["org:read", "admin:tenants"],
          impersonating: false,
        },
        "/v1/admin/payments/status": STATUS,
        "/v1/admin/payments/disputes?limit=200&include_closed=false": [
          {
            tenant_id: "t1",
            tenant_name: "Sri Clinic",
            dispute_id: "disp_1",
            kept_numbers: 0,
            payment_id: "pay_1",
            amount_inr: "390.00",
            hold_inr: "390.00",
            status: "open",
            phase: "chargeback",
            reason_code: "chargeback",
            respond_by: "2026-10-20T00:00:00Z",
            action_required: false,
            created_at: "2026-10-09T00:00:00Z",
          },
        ],
        [`POST ${acceptPath}`]: () =>
          refuse
            ? problem(403, {
                type: "https://whybvoice.com/problems/reauthentication_required",
                title: "Confirm it is still you",
                detail: "This action needs a second factor proved in the last 30 minutes.",
                kind: "permission",
              })
            : { dispute_id: "disp_1", status: "lost" },
        "POST /v1/auth/admin/step-up": {},
        "POST /v1/auth/admin/step-up/verify": {
          realm: "admin",
          subject_id: "admin-1",
          mfa_complete: true,
          email_verified: true,
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Accept and refund" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Accept and refund" }));
    expect(await screen.findByText(/Accepting this dispute and refunding the customer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /email me a code/i }));
    await waitFor(() => {
      expect(calls.some((call) => call.path === "/v1/auth/admin/step-up")).toBe(true);
    });
    refuse = false;
    fireEvent.change(screen.getByLabelText(/six-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /^confirm$/i }));
    await waitFor(() => {
      expect(calls.filter((call) => call.path === acceptPath)).toHaveLength(2);
    });
    const sent = calls.filter((call) => call.path === acceptPath);
    expect(sent[1]?.headers["X-Confirm-Action"]).toBe("dispute_accept:disp_1");
  });

  it("binds each step-up confirmation to its payment or dispute", () => {
    expect(refundConfirmationHeader("t1", " pay_9 ")).toBe("refund_payment:t1:pay_9");
    expect(disputeConfirmation("disp_1", "accept")).toBe("dispute_accept:disp_1");
    expect(disputeConfirmation("disp_1", "contest")).toBe("dispute_contest:disp_1");
  });
});
