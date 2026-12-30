import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import NewClientPage from "@/app/admin/new/page";
import { KycReviewPanel } from "@/app/admin/tenants/[tenantId]/kyc/KycReviewPanel";
import TenantSpendPage from "@/app/admin/tenants/[tenantId]/spend/page";
import ViewAsStartPage from "@/app/admin/view-as/page";
import { HaltStrip } from "@/components/admin/haltStrip";
import { useBillingMonth, withMonth } from "@/components/monthField";
import type { TenantSummary } from "@/lib/api/admin";
import { causeCta, causeHref, signalCopy } from "@/lib/api/clientHealth";
import { currentISTMonth } from "@/lib/api/invoice";
import type { AdminKyc, KycReviewItem } from "@/lib/api/kycReview";
import { pageMemory } from "@/lib/pageMemory";

import { renderAdminRoute, routeParams } from "./adminRoute";
import { renderAdminPage, stillLoading, type Routes } from "./harness";

/** Where one operator page hands over to the next: the next page knows which client, which month and which step. */

const TENANT = "0192f0aa-7777-7000-8000-0000000000bb";
const NEXT = "0192f0aa-7777-7000-8000-0000000000cc";
const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-0000000000aa",
  role: "superadmin",
  permissions: ["org:read", "admin:tenants", "ops:manage", "billing:read"],
};
const CLIENT: TenantSummary = {
  id: TENANT,
  name: "Sri Traders",
  slug: "sri-traders",
  status: "active",
  plan_tier: "prepaid",
  vertical_template: "retail",
  live_agents: 0,
  calls_7d: 0,
  leads: 0,
  last_call_at: null,
  holds: [],
  capped: false,
};

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("a new client's next steps", () => {
  it("are there again after Back from one of them", async () => {
    window.history.replaceState(null, "", `/admin/new?made=${TENANT}`);
    renderAdminPage(<NewClientPage />, { [ADMIN_ME_PATH]: ME, [`/v1/admin/tenants/${TENANT}`]: CLIENT });
    expect(await screen.findByText("Sri Traders is ready.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What happens next" })).toBeTruthy();
    // A client pays from credit at the standard price (D-707): no agreement has to be recorded first.
    expect(document.body.textContent).toContain("Set our limits, if you agreed any");
    expect(screen.queryByLabelText(/^Business name/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add another client" }));
    expect(await screen.findByLabelText(/^Business name/)).toBeTruthy();
    expect(window.location.search).toBe("");
  });
});

describe("the billing month", () => {
  function Month() {
    const [month, setMonth] = useBillingMonth();
    return <button onClick={() => setMonth("2026-01")}>{month}</button>;
  }

  it("stays in the address, so the next money page and Back show the same one", () => {
    window.history.replaceState(null, "", "/admin/spend");
    renderAdminPage(<Month />, {});
    fireEvent.click(screen.getByRole("button", { name: currentISTMonth() }));
    expect(window.location.search).toBe("?month=2026-01");
    cleanup();
    renderAdminPage(<Month />, {});
    expect(screen.getByRole("button", { name: "2026-01" })).toBeTruthy();
    expect(withMonth("/admin/tenants/t/spend", "2026-01")).toBe("/admin/tenants/t/spend?month=2026-01");
    expect(withMonth("/admin/tenants/t/spend", currentISTMonth())).toBe("/admin/tenants/t/spend");
  });

  it("does not take one that has not begun, or is not a month", () => {
    for (const asked of ["9999-01", "2026-13", "x"]) {
      window.history.replaceState(null, "", `/admin/spend?month=${asked}`);
      renderAdminPage(<Month />, {});
      expect(screen.getByRole("button", { name: currentISTMonth() })).toBeTruthy();
      cleanup();
    }
  });

  it("is one month for a client's spend and its invoice", async () => {
    window.history.replaceState(null, "", "/?month=2026-01");
    const routes: Routes = {
      [ADMIN_ME_PATH]: ME,
      [`/v1/admin/tenants/${TENANT}`]: CLIENT,
      [`/v1/admin/tenants/${TENANT}/spend?month=2026-01`]: stillLoading(),
      [`/v1/admin/tenants/${TENANT}/invoice?month=2026-01`]: stillLoading(),
      [`/v1/admin/tenants/${TENANT}/spend?month=2026-02`]: stillLoading(),
      [`/v1/admin/tenants/${TENANT}/invoice?month=2026-02`]: stillLoading(),
    };
    const { calls } = await renderAdminRoute(<TenantSpendPage params={routeParams({ tenantId: TENANT })} />, routes);
    fireEvent.change(await screen.findByLabelText("Billing month"), { target: { value: "2026-02" } });
    await waitFor(() => {
      const asked = calls.map((call) => call.path);
      expect(asked).toContain(`/v1/admin/tenants/${TENANT}/spend?month=2026-02`);
      expect(asked).toContain(`/v1/admin/tenants/${TENANT}/invoice?month=2026-02`);
    });
  });
});

describe("what is wrong with a client", () => {
  it("opens the client's own console through the operator's door, which the other host asks for", () => {
    expect(signalCopy("deliveries_failing")?.screen(TENANT, "sri-traders")).toBe(
      "/admin/view-as?slug=sri-traders&path=%2Fintegrations",
    );
    expect(signalCopy("emails_bouncing")?.screen(TENANT, "sri-traders")).toBe(
      "/admin/view-as?slug=sri-traders&path=%2Fsettings%2Falerts",
    );
  });

  it("sends each money cause to the page that settles it", () => {
    const at = `/admin/tenants/${TENANT}`;
    expect(causeHref("no_credits", TENANT)).toBe(`${at}/credits`);
    expect(causeHref("spend_cap", TENANT)).toBe(`${at}/spend`);
    expect(causeHref("platform_fee_overdue", TENANT)).toBe(`${at}/commercials`);
    expect(causeHref("payment_dispute", TENANT)).toBe("/admin/payments");
    expect(causeCta("payment_dispute")).toBe("Open disputes");
    expect(causeHref("agreements_not_accepted", TENANT)).toBe(at);
  });
});

describe("viewing as a client", () => {
  it("takes its own start page out of Back's way", async () => {
    const replace = vi.fn();
    const search = "?slug=sri-traders&path=/calls";
    window.history.replaceState(null, "", `/admin/view-as${search}`);
    vi.stubGlobal("location", { ...window.location, search, replace });
    renderAdminPage(<ViewAsStartPage />, {
      "POST /v1/admin/impersonation-grants": { grant: "g", expires_at: "2099-01-01T00:00:00Z", renew: "r" },
    });
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(String(replace.mock.calls[0]![0])).toContain("/c/sri-traders/calls?view=admin#");
  });
});

describe("outgoing calls halted for every client", () => {
  const state = (halted: boolean) => ({ [ADMIN_ME_PATH]: ME, "/v1/ops/platform": { outbound_halted: halted } });

  it("is said over every other page, with the way to resume", async () => {
    renderAdminPage(<HaltStrip />, state(true));
    const strip = await screen.findByRole("status");
    expect(strip.textContent).toContain("Outgoing calls are halted");
    expect(strip.textContent).toContain("For every client");
    expect(within(strip).getByRole("link").getAttribute("href")).toBe("/admin/ops");
    cleanup();
    pageMemory.removeItem("whyb.last.admin.halted");
    const { calls } = renderAdminPage(<HaltStrip />, state(false));
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/ops/platform")).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks nothing for an admin who may not read it", async () => {
    const { calls } = renderAdminPage(<HaltStrip />, {
      [ADMIN_ME_PATH]: { ...ME, role: "operator", permissions: ["admin:tenants"] },
    });
    await waitFor(() => expect(calls.some((call) => call.path === ADMIN_ME_PATH)).toBe(true));
    expect(calls.some((call) => call.path === "/v1/ops/platform")).toBe(false);
  });
});

describe("an identity review", () => {
  const kyc: AdminKyc = {
    tenant_id: TENANT,
    recorded: true,
    status: "submitted",
    kyc_path: "digilocker",
    entity_type: null,
    legal_business_name: "Sri Traders",
    gst_registered: false,
    gstin: null,
    owner_name: "Owner Name",
    owner_id_type: null,
    owner_id_masked: null,
    owner_pan_checked: false,
    owner_pan_checked_at: null,
    owner_pan_checked_by: null,
    verified_name: null,
    name_match: null,
    verification_provider: null,
    verification_reference: null,
    rejection_reason: null,
    submitted_at: "2026-10-30T05:30:00Z",
    verified_at: null,
    is_verified: false,
    digilocker_required: false,
    digilocker_offered: true,
    digilocker_required_reason: null,
    digilocker_required_at: null,
    digilocker_verified_at: null,
    digilocker_outstanding: false,
    documents: [],
    pledge_accepted_version: 1,
    pledge_accepted_at: "2026-10-30T05:30:00Z",
    pledge_current_version: 1,
  };
  const item = (tenant_id: string, name: string): KycReviewItem => ({
    tenant_id,
    name,
    slug: "x",
    status: "submitted",
    kyc_path: "digilocker",
    owner_id_type: null,
    submitted_at: null,
    digilocker_required: false,
  });

  it("offers the next client in the queue once this one is decided, not before", async () => {
    const { calls } = renderAdminPage(
      <KycReviewPanel tenantId={TENANT} tenantName="Sri Traders" access={{ allowed: true, refused: false, reason: null }} />,
      {
        [ADMIN_ME_PATH]: ME,
        [`/v1/admin/tenants/${TENANT}/kyc`]: kyc,
        [`POST /v1/admin/tenants/${TENANT}/kyc/review`]: { ...kyc, status: "verified", is_verified: true },
        "/v1/admin/kyc/reviews": [item(TENANT, "Sri Traders"), item(NEXT, "Godavari Motors")],
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(screen.queryByRole("link", { name: /^Next/ })).toBeNull();
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    const next = await screen.findByRole("link", { name: "Next: Godavari Motors" });
    // The papers on the screen are named, so the server can refuse a decision on ones sent since.
    const sent = calls.find((call) => call.method === "POST" && call.path.endsWith("/kyc/review"));
    expect(sent?.body).toContain(`"submitted_at":"${kyc.submitted_at}"`);
    expect(next.getAttribute("href")).toBe(`/admin/tenants/${NEXT}/kyc`);
    expect(screen.getByText("1 more to review.")).toBeTruthy();
  });
});
