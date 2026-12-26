import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ComponentType } from "react";

import { ADMIN_ME_PATH } from "@/app/admin/access";
import TenantLayout from "@/app/admin/tenants/[tenantId]/layout";
import { TENANT_TABS, tenantBase } from "@/app/admin/tenants/[tenantId]/tenantSections";

import { openRow, renderAdminRoute, routeParams } from "./adminRoute";
import { problem, type Routes } from "./harness";

/**
 * One client's pages are six tabs of rows (D-1205). Every address that was a page of its own still
 * opens what it was, because emails, alerts, runbooks and other screens link to all of them.
 */

const TENANT = "0192f0aa-7777-7000-8000-0000000000d5";
const TENANT_PATH = `/v1/admin/tenants/${TENANT}`;
const ME = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-0000000000aa",
  role: "superadmin",
  permissions: ["org:read", "admin:tenants", "ops:manage", "billing:read", "billing:comp"],
};
const CLIENT = {
  id: TENANT,
  name: "Sri Traders",
  slug: "sri-traders",
  status: "active",
  plan_tier: "prepaid",
  vertical_template: "retail",
  live_agents: 1,
  calls_7d: 0,
  leads: 0,
  last_call_at: null,
  holds: [],
  capped: false,
};

type Page = ComponentType<{ params: Promise<{ tenantId: string }> }>;

async function visit(path: string, routes: Routes = {}, search = "") {
  window.history.replaceState(null, "", `${tenantBase(TENANT)}${path}${search}`);
  // A template import takes one variable part, so a page is found by the folder it stands in.
  const { default: Shown } = (await import(`@/app/admin/tenants/[tenantId]/${path.slice(1)}/page.tsx`)) as { default: Page };
  // In its layout, whose read of the client the closing address relies on.
  const params = routeParams({ tenantId: TENANT });
  const ui = (
    <TenantLayout params={params}>
      <Shown params={params} />
    </TenantLayout>
  );
  const result = await renderAdminRoute(ui, {
    [ADMIN_ME_PATH]: ME,
    [TENANT_PATH]: CLIENT,
    ...routes,
  });
  await waitFor(() => expect(document.querySelector("[data-fold-row]")).not.toBeNull());
  return result;
}

/** The rows that stand open, by element id. */
const openRows = () =>
  [...document.querySelectorAll("[data-fold-row]")]
    .filter((row) => row.querySelector("h2 button")?.getAttribute("aria-expanded") === "true")
    .map((row) => row.id);

beforeEach(() => window.localStorage.clear());
afterEach(() => window.history.replaceState(null, "", "/"));

describe("the old addresses", () => {
  const rows = TENANT_TABS.flatMap((tab) => tab.items).filter((item) => item.opens && item.path !== "/numbers");

  it.each(rows.map((item) => [item.path, item.opens]))("%s opens its row and no other", async (path, opens) => {
    await visit(path);
    expect(openRows().sort()).toEqual([...(opens ?? [])].sort());
  });

  it("opens the row a remembered fold had closed", async () => {
    window.localStorage.setItem(`whyb:fold:${tenantBase(TENANT)}/activity:activity`, "closed");
    await visit("/activity");
    expect(openRows()).toEqual(["activity"]);
  });

  it.each(["/money", "/compliance", "/account", "/agents"])("%s is its tab with every row folded", async (path) => {
    await visit(path);
    expect(document.querySelectorAll("[data-fold-row]").length).toBeGreaterThan(3);
    expect(openRows()).toEqual([]);
  });

  it("opens the control the bell and the emails ask for by ?focus=", async () => {
    await visit("/numbers", {}, "?focus=call-lines");
    expect(openRows()).toEqual(["call-lines"]);
  });

  it("opens the spending limit first for a client it has stopped", async () => {
    await visit("/spend", { [TENANT_PATH]: { ...CLIENT, capped: true } });
    expect(openRows().sort()).toEqual(["spending-limit", "where-it-went"]);
  });
});

describe("a row", () => {
  it("draws what it holds only once it is opened", async () => {
    await visit("/account");
    expect(screen.queryByLabelText("Why")).toBeNull();
    await openRow("Account state");
    expect(screen.getByLabelText("Why")).toBeTruthy();
  });

  it("keeps what was typed when it is folded, and when a link opens another row of the tab", async () => {
    await visit("/account");
    await openRow("Account state");
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Not paid since May" } });
    fireEvent.click(screen.getByRole("button", { name: "Account state" }));
    expect(openRows()).toEqual([]);
    expect((screen.getByLabelText("Why") as HTMLTextAreaElement).value).toBe("Not paid since May");

    // The link is a real address, taken on the page itself: no second draw of the tab.
    await openRow("Account state");
    const link = screen.getByRole("link", { name: "Close the account" });
    expect(link.getAttribute("href")).toBe(`${tenantBase(TENANT)}/closure`);
    await act(async () => {
      fireEvent.click(link);
    });
    expect(openRows()).toEqual(["account-state", "close-the-account"]);
    expect(window.location.hash).toBe("#close-the-account");
    expect((screen.getByLabelText("Why") as HTMLTextAreaElement).value).toBe("Not paid since May");
  });

  it("says on its folded line that its read failed", async () => {
    await visit("/account", { [`${TENANT_PATH}/closure`]: problem(503, { title: "Down", detail: "Try later." }) });
    const row = document.getElementById("close-the-account");
    await waitFor(() => expect(row?.textContent).toContain("Did not load"));
    expect(row?.textContent).not.toContain("Not closing");
  });

  it("says on its folded line that the account is suspended, with the way back", async () => {
    await visit("/account", { [TENANT_PATH]: { ...CLIENT, status: "suspended" } });
    const row = document.getElementById("account-state");
    expect(row?.textContent).toContain("Suspended");
    expect(row?.textContent).toContain("Outgoing calls are stopped");
    fireEvent.click(screen.getByRole("button", { name: "Reactivate the account…" }));
    await waitFor(() => expect(openRows()).toEqual(["account-state"]));
    // Opening it changes nothing by itself: the act is the row's own button.
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeTruthy();
  });
});
