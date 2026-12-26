import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreditStrip } from "@/app/c/[slug]/ClientTopHeader";

import { renderClientPage } from "./harness";
import { OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";

/**
 * THE CREDIT WARNING ON A PHONE. The bar's credit chip is hidden under `sm` for want of
 * room, so on a phone the same warning is a notice with one button, on every client screen
 * but the dashboard, where "Next steps" says it already, and Billing, which says it itself.
 */

const where = vi.hoisted(() => ({ pathname: "/c/acme/leads" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => where.pathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

const strip = <CreditStrip slug="acme" />;

/** The window's width decides whether it is drawn at all: the notices are counted by what stands. */
function width(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes("max-width"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}
const original = window.matchMedia;

describe("the phone credit notice", () => {
  beforeEach(() => width(true));
  afterEach(() => {
    window.matchMedia = original;
  });

  it("says calls have stopped, with Add credit as the one button", async () => {
    where.pathname = "/c/acme/leads";
    await renderClientPage(strip, {
      "/v1/me": OWNER_ME,
      "/v1/billing/wallet": prepaidWallet({ balance_inr: "0.00", is_low: true, outbound_stopped: true }),
    });
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Calls in and out stopped");
    const action = screen.getByRole("link", { name: "Add credit" });
    expect(action.getAttribute("href")).toBe("/c/acme/billing?tab=credits");
  });

  it("is not drawn on a wide window, where the bar's chip carries it", async () => {
    width(false);
    where.pathname = "/c/acme/leads";
    const { calls } = await renderClientPage(strip, {
      "/v1/me": OWNER_ME,
      "/v1/billing/wallet": prepaidWallet({ is_low: true }),
    });
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/billing/wallet")).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells someone who may not add credit who can, with no button to a page that has none", async () => {
    where.pathname = "/c/acme/leads";
    await renderClientPage(strip, {
      "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["leads:read", "wallet:read"] },
      "/v1/billing/wallet": prepaidWallet({ is_low: true }),
    });
    expect((await screen.findByRole("status")).textContent).toContain("Ask the account owner to add credit.");
    expect(screen.queryByRole("link", { name: "Add credit" })).toBeNull();
  });

  it("says credit is low", async () => {
    where.pathname = "/c/acme/agents";
    await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/billing/wallet": prepaidWallet({ is_low: true }) });
    expect((await screen.findByRole("status")).textContent).toContain("Credit is low");
  });

  it("says nothing on a healthy balance, an invoiced account, the dashboard or Billing", async () => {
    where.pathname = "/c/acme/leads";
    const { calls, unmount } = await renderClientPage(strip, { "/v1/me": OWNER_ME, "/v1/billing/wallet": prepaidWallet() });
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/billing/wallet")).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
    unmount();

    const invoiced = await renderClientPage(strip, {
      "/v1/me": OWNER_ME,
      "/v1/billing/wallet": prepaidWallet({ prepaid: false, is_low: true, outbound_stopped: true }),
    });
    await waitFor(() => expect(invoiced.calls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("status")).toBeNull();
    invoiced.unmount();

    for (const pathname of ["/c/acme", "/c/acme/billing"]) {
      where.pathname = pathname;
      const page = await renderClientPage(strip, {
        "/v1/me": OWNER_ME,
        "/v1/billing/wallet": prepaidWallet({ balance_inr: "0.00", is_low: true, outbound_stopped: true }),
      });
      await waitFor(() => expect(page.calls.length).toBeGreaterThan(0));
      expect(screen.queryByRole("status")).toBeNull();
      page.unmount();
    }
  });
});
