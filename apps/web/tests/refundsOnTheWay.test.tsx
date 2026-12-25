import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { RefundInFlight } from "@/lib/api/wallet";

import { stillLoading } from "./harness";
import { hubUsageIdle, renderBillingHub } from "./billingHub";
import { prepaidWallet } from "./fixtures/sharedReads";

/** Refunds asked for and not yet processed, on the client's billing screen. */

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["wallet:read", "billing:read", "org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

function routes(refunds: RefundInFlight[]) {
  return {
    ...hubUsageIdle(),
    "/v1/me": ME,
    "/v1/billing/wallet": prepaidWallet(),
    "/v1/billing/wallet/ledger?limit=50": { entries: [], payments: [] },
    "/v1/billing/wallet/topups": [],
    "/v1/billing/topups/packs": { packs: [] },
    "/v1/billing/wallet/refunds": refunds,
  };
}

describe("refunds on the way", () => {
  it("shows each refund in flight with the amount to the paisa and when it reaches the client", async () => {
    const { container } = await renderBillingHub(
      routes([
        {
          amount_inr: "1178.50",
          requested_at: "2026-12-10T06:30:00Z",
          reaches_you_within_working_days: 7,
          set_aside: true,
        },
      ]), "Overview");
    expect(await screen.findByRole("heading", { name: "Refund" })).toBeTruthy();
    expect(container.textContent).toContain("₹1,178.50");
    expect(container.textContent).toContain("Set aside from your balance.");
    expect(container.textContent).toContain("Reaches you within 7 working days.");
  });

  it("does not claim a refund asked for before refunds were held is set aside", async () => {
    const { container } = await renderBillingHub(
      routes([
        {
          amount_inr: "500.00",
          requested_at: "2026-12-10T06:30:00Z",
          reaches_you_within_working_days: 7,
          set_aside: false,
        },
      ]), "Overview");
    expect(await screen.findByRole("heading", { name: "Refund" })).toBeTruthy();
    expect(container.textContent).not.toContain("Set aside from your balance.");
  });

  it("shows the newest of several, and the rest on request", async () => {
    const refund = (amount_inr: string) => ({
      amount_inr,
      requested_at: "2026-12-10T06:30:00Z",
      reaches_you_within_working_days: 7,
      set_aside: true,
    });
    const { container } = await renderBillingHub(routes([refund("300.00"), refund("211.00")]), "Overview");
    const more = await screen.findByRole("button", { name: "Show all 2 refunds" });
    expect(container.textContent).not.toContain("₹211");
    fireEvent.click(more);
    expect(container.textContent).toContain("₹211");
  });

  it("says on the folded row that a refund is on its way", async () => {
    const refund = (amount_inr: string) => ({ amount_inr, requested_at: "2026-12-10T06:30:00Z", reaches_you_within_working_days: 7, set_aside: true });
    await renderBillingHub(routes([refund("300.00"), refund("211.00")]));
    const row = (await screen.findByRole("heading", { name: "Refunds" })).closest("section") as HTMLElement;
    expect(within(row).getByRole("button", { name: "Refunds" }).getAttribute("aria-expanded")).toBe("false");
    expect(row.textContent).toContain("₹300 and 1 more");
    expect(within(row).getAllByText("On its way")[0]!.closest("[hidden]")).toBeNull();
  });

  it("keeps it in sight over the other views, which have no rows", async () => {
    await renderBillingHub(
      routes([{ amount_inr: "300.00", requested_at: "2026-12-10T06:30:00Z", reaches_you_within_working_days: 7, set_aside: true }]),
      "Statements",
    );
    expect(await screen.findByRole("heading", { name: "Refunds on the way" })).toBeTruthy();
  });

  it("holds the views until it is known, so a late refund never pushes them down", async () => {
    await renderBillingHub({ ...routes([]), "/v1/billing/wallet/refunds": stillLoading() });
    await screen.findByText("Calling credit");
    expect(screen.queryByRole("tab", { name: "Statements" })).toBeNull();
    // An answer that never comes does not hide them for good.
    expect(await screen.findByRole("tab", { name: "Statements" }, { timeout: 6_000 })).toBeTruthy();
  }, 10_000);

  it("draws nothing when no refund is in flight", async () => {
    await renderBillingHub(routes([]));
    await screen.findByText("Calling credit");
    expect(screen.queryByRole("heading", { name: /Refund/ })).toBeNull();
  });
});
