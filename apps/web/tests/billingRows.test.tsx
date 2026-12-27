import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Caps } from "@/lib/api/caps";
import type { PlatformFee } from "@/lib/api/platformFee";

import { renderBillingHub } from "./billingHub";
import { PLATFORM_FEE_OFF, prepaidWallet } from "./fixtures/sharedReads";
import { problem, stillLoading } from "./harness";

/**
 * THE OVERVIEW'S ROWS (D-1205). Each part of billing is folded to one line, so the line has to say
 * what the part holds, and what waits on the reader or has stopped may never be behind a quiet one.
 */

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["wallet:read", "billing:read", "org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

const CAPS: Caps = {
  capped: false,
  trial_active: false,
  month: "2026-12",
  minutes_used: "120.5",
  spend_used_inr: "300.00",
  client_cap_minutes: null,
  client_cap_spend_inr: "4500.00",
  effective_cap_minutes: null,
  effective_cap_spend_inr: "4500.00",
  plan_cap_minutes: null,
  plan_cap_spend_inr: null,
};

const FEE = {
  enabled: true,
  amount_inr: "999.00",
  exemption: null,
  outbound_paused: false,
  grace_days: 7,
  charges: [
    {
      id: "0192f0aa-7777-7000-8000-0000000000f1",
      period: "2026-12",
      amount_inr: "999.00",
      issued_at: "2026-12-01T00:00:00Z",
      grace_ends_at: "2026-12-08T00:00:00Z",
      status: "paid",
      paid_at: "2026-12-02T00:00:00Z",
      payment_method: "upi",
    },
  ],
} satisfies PlatformFee;

function routes(over: Record<string, unknown> = {}) {
  return {
    "/v1/me": ME,
    "/v1/billing/platform-fee": PLATFORM_FEE_OFF,
    "/v1/billing/wallet": prepaidWallet(),
    "/v1/billing/wallet/ledger?limit=50": { entries: [], payments: [] },
    "/v1/billing/wallet/topups": [],
    "/v1/billing/topups/packs": stillLoading(),
    "/v1/billing/caps": CAPS,
    ...over,
  };
}

/** A row's line and whether it is open. */
async function row(name: string) {
  const button = await screen.findByRole("button", { name });
  return { button, line: button.closest("section")!.firstElementChild as HTMLElement };
}

describe("the rows of the billing Overview", () => {
  it("stands beside Payments and Statements, with AI usage a page of its own", async () => {
    await renderBillingHub(routes());
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Overview", "Payments", "Statements"]);
    expect(screen.getByRole("link", { name: "AI usage" }).getAttribute("href")).toBe("/c/acme/ai-assist");
  });

  it("says the limit on its folded row, and opens to the sums that change it", async () => {
    await renderBillingHub(routes());
    const { button, line } = await row("Spending limit");
    await waitFor(() => expect(line.textContent).toContain("₹4,500 a month"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Save limit" })).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Change: Spend a month" }));
    // The Save waits for something to save.
    expect(screen.queryByRole("button", { name: "Save limit" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: /Spend a month/ }), { target: { value: "200" } });
    const stops = "You have already used this much. Outgoing calls stop when you save.";
    expect(screen.getByText(stops)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save limit" })).toBeTruthy();
  });

  it("keeps the other limit as it stands now, not as this tab last read it", async () => {
    let held = CAPS;
    const rendered = await renderBillingHub(
      routes({ "/v1/billing/caps": () => held, "PUT /v1/billing/caps": () => held }),
    );
    const { button } = await row("Spending limit");
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Spend a month" }));
    // Another tab sets the minutes meanwhile.
    held = { ...CAPS, client_cap_minutes: 900 };
    fireEvent.change(screen.getByRole("textbox", { name: /Spend a month/ }), { target: { value: "20000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() => {
      const sent = rendered.calls.find((call) => call.method === "PUT");
      expect(JSON.parse(sent?.body ?? "{}")).toEqual({ cap_minutes: 900, cap_spend_inr: "20000.00" });
    });
  });

  it("warns that a limit of exactly what is used, 0 in a new month too, stops the calls", async () => {
    await renderBillingHub(routes({ "/v1/billing/caps": { ...CAPS, spend_used_inr: "0.0000", minutes_used: "0" } }));
    const { button } = await row("Spending limit");
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Spend a month" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Spend a month/ }), { target: { value: "0" } });
    expect(screen.getByText("You have already used this much. Outgoing calls stop when you save.")).toBeTruthy();
  });

  it.each([
    [{ ...CAPS, spend_used_inr: "4100.00" }, "Near your limit"],
    [{ ...CAPS, spend_used_inr: "4600.00" }, "Limit reached"],
    [{ ...CAPS, capped: true }, "Limit reached"],
  ])("says on the folded row that the limit is near or reached", async (caps, word) => {
    await renderBillingHub(routes({ "/v1/billing/caps": caps }));
    const { line } = await row("Spending limit");
    expect(await within(line).findByText(word)).toBeTruthy();
  });

  it("says on the folded row that a read failed, with the way to ask again inside", async () => {
    await renderBillingHub(routes({ "/v1/billing/caps": problem(503, { title: "Service unavailable" }) }));
    const { button, line } = await row("Spending limit");
    await waitFor(() => expect(line.textContent).toContain("Did not load"));
    fireEvent.click(button);
    expect(await screen.findByText("Your spending limit did not load.")).toBeTruthy();
  });

  it("keeps an amount half typed while another tab is looked at", async () => {
    await renderBillingHub(routes(), "Overview");
    fireEvent.click(await screen.findByRole("button", { name: "Change: Spend a month" }));
    const box = screen.getByRole("textbox", { name: /Spend a month/ });
    fireEvent.change(box, { target: { value: "7000" } });
    fireEvent.click(screen.getByRole("tab", { name: "Payments" }));
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect((screen.getByRole("textbox", { name: /Spend a month/ }) as HTMLInputElement).value).toBe("7,000");
  });

  it("has a paid monthly fee as a row, and one that is owed over the tabs on every view", async () => {
    await renderBillingHub(routes({ "/v1/billing/platform-fee": FEE }));
    const { line } = await row("Monthly fee");
    await waitFor(() => expect(line.textContent).toContain("₹999 a month, December 2026 paid"));
    expect(screen.queryByRole("heading", { name: "Monthly platform fee" })).toBeNull();
  });

  it("keeps a fee that is owed in sight, folded behind nothing", async () => {
    const owed = { ...FEE, charges: [{ ...FEE.charges[0]!, status: "due" as const, paid_at: null }] };
    await renderBillingHub(routes({ "/v1/billing/platform-fee": owed }), "Statements");
    expect(await screen.findByRole("button", { name: "Pay ₹999" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(screen.getByRole("button", { name: "Pay ₹999" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Monthly fee" })).toBeNull();
  });
});
