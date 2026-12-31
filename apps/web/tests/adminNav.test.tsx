import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import { AdminCommandPalette } from "@/app/admin/AdminCommandPalette";
import { ADMIN_NAV, adminPlace } from "@/app/admin/adminNav";
import { ROLE_COPY } from "@/lib/api/adminOperators";
import AdminLayout from "@/app/admin/layout";
import { HOLDS_PATH } from "@/lib/api/holds";
import { ALERTS_PATH } from "@/lib/api/alerts";
import { BALANCES_PATH } from "@/lib/api/balances";
import { CLIENT_HEALTH_PATH } from "@/lib/api/clientHealth";
import { OPEN_CALL_LINE_REQUESTS_PATH } from "@/lib/api/callLines";
import { KYC_REVIEWS_PATH } from "@/lib/api/kycReview";

import { problem, renderAdminPage } from "./harness";

let pathname = "/admin";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

/**
 * Every admin screen, its name and the permission its routes ask for, whatever group it sits
 * in. Regrouping the sidebar must not touch this table; removing a row means the screen is gone.
 */
const SCREENS: [href: string, label: string, permission: string, hidden?: true][] = [
  ["/admin", "Clients", "admin:tenants"],
  ["/admin/health", "Client health", "org:read"],
  ["/admin/spend", "Money board", "billing:read"],
  ["/admin/payments", "Payments", "org:read"],
  ["/admin/holds", "Held accounts", "org:read"],
  ["/admin/kyc-reviews", "Identity reviews", "admin:tenants"],
  ["/admin/client-requests", "Client requests", "admin:tenants"],
  ["/admin/call-complaints", "Call complaints", "admin:tenants"],
  ["/admin/new-numbers", "New numbers", "admin:tenants"],
  ["/admin/calling-numbers", "Calling numbers", "org:read"],
  ["/admin/qa-sampling", "Call quality checks", "org:read"],
  ["/admin/announcements", "Announcements", "admin:tenants"],
  ["/admin/assistant", "Pip", "copilot:admin"],
  ["/admin/new", "New client", "admin:tenants"],
  ["/admin/ops", "Operations", "ops:manage"],
  ["/admin/ops/features", "Client features", "platform:config", true],
  ["/admin/ops/config", "Platform configuration", "platform:config", true],
  ["/admin/ops/voices", "Voices", "ops:manage"],
  ["/admin/ops/voice-comparison", "Voice comparison", "ops:manage", true],
  ["/admin/ops/how-agents-speak", "How agents speak", "ops:manage"],
  ["/admin/ops/maintenance", "Planned maintenance", "ops:manage"],
  ["/admin/ops/engine", "Switch engine", "platform:config"],
  ["/admin/ops/dnc", "Do-not-call list", "ops:manage"],
  ["/admin/ops/alerts", "Alerts", "ops:manage"],
  ["/admin/spend/cost-per-minute", "Cost per minute", "billing:read"],
  ["/admin/balances", "Balances", "org:read"],
  ["/admin/ops/healer", "Auto-healer", "ops:manage"],
  ["/admin/ops/reply-times", "Response time", "ops:manage"],
  ["/admin/ops/reply-speed", "Reply speed", "ops:manage"],
  ["/admin/ops/pip-quality", "Pip quality", "ops:manage"],
  ["/admin/ops/call-mistakes", "Call mistakes", "ops:manage"],
  ["/admin/ops/whatsapp", "Clients' WhatsApp", "admin:tenants"],
  ["/admin/operators", "Admin accounts", "admin:operators"],
];

const SUPERADMIN: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-0000000000a1",
  role: "superadmin",
  permissions: [...new Set(SCREENS.map(([, , permission]) => permission))],
};

const ROUTES = {
  [ADMIN_ME_PATH]: SUPERADMIN,
  [HOLDS_PATH]: [],
  [OPEN_CALL_LINE_REQUESTS_PATH]: [],
  [KYC_REVIEWS_PATH]: [],
  [`${ALERTS_PATH}?days=7`]: { open_by_severity: { page: 1, attention: 1, record: 5 }, episodes: [] },
  [CLIENT_HEALTH_PATH]: { accounts: [], computed_at: "2026-12-26T04:00:00Z" },
  [BALANCES_PATH]: { services: [], counts: {}, calls_stopped: null },
  "/v1/ops/platform": { outbound_halted: false },
  "/v1/admin/tenants": { rows: [], total: 0, limit: 25, offset: 0 },
};

const byHref = (a: readonly unknown[], b: readonly unknown[]) => String(a[0]).localeCompare(String(b[0]));

async function renderShell(me: AdminMe = SUPERADMIN, routes: Record<string, unknown> = {}) {
  let result!: ReturnType<typeof renderAdminPage>;
  await act(async () => {
    result = renderAdminPage(
      <AdminLayout>
        <p>screen</p>
      </AdminLayout>,
      { ...ROUTES, ...routes, [ADMIN_ME_PATH]: me },
    );
  });
  await screen.findByRole("button", { name: `Your account: ${ROLE_COPY[me.role]!.label}` });
  return result;
}

const OPERATOR: AdminMe = { ...SUPERADMIN, role: "operator", permissions: ["admin:tenants", "org:read"] };

const menu = () => within(screen.getByRole("navigation", { name: "Main menu" }));
const tabs = (entry: string) => within(screen.getByRole("navigation", { name: `${entry}: pages` }));
/** What stands in a row, without how many wait there. */
const words = (row: HTMLElement) => row.textContent!.replace(/\d+\+?$/, "");

beforeEach(() => {
  pathname = "/admin";
  window.localStorage.clear();
});

describe("the admin menu", () => {
  it("holds every screen once, with its own name and permission", () => {
    const listed = ADMIN_NAV.flatMap((group) => group.items).map((item) =>
      item.hideUnlessAllowed
        ? [item.href, item.label, item.permission, true]
        : [item.href, item.label, item.permission],
    );
    expect(listed.sort(byHref)).toEqual([...SCREENS].sort(byHref));
  });

  it("is eight entries, each with a picture of its own", async () => {
    await renderShell();
    expect(menu().getAllByRole("link").map(words)).toEqual([
      "Clients", "To review", "Money", "Operations", "Call quality", "Voices", "Messages", "Settings",
    ]);
    const icons = ADMIN_NAV.map((group) => group.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it("reaches every screen: an entry, a tab of it, New client's button or Pip's", async () => {
    const reached = new Set<string>();
    for (const group of ADMIN_NAV.filter((each) => each.heading !== null)) {
      pathname = group.items[0]!.href;
      await renderShell();
      for (const link of tabs(group.heading!).getAllByRole("link")) reached.add(link.getAttribute("href")!);
      cleanup();
    }
    const left = SCREENS.map(([href]) => href).filter((href) => !reached.has(href));
    expect(left.sort()).toEqual(["/admin/assistant", "/admin/new"]);
  });

  it("offers every screen in the command palette", async () => {
    await act(async () => {
      renderAdminPage(<AdminCommandPalette />, ROUTES);
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find a client or page" })));
    const pages = within(await screen.findByRole("group", { name: "Pages" }));
    await pages.findByRole("option", { name: /Platform configuration/ });
    expect(pages.getAllByRole("option")).toHaveLength(SCREENS.length);
    for (const [, label] of SCREENS) {
      expect(pages.getAllByRole("option").some((row) => row.textContent?.startsWith(label)), label).toBe(true);
    }
  });

  it("lights the entry on each of its pages, and heads the page with the entry's word", async () => {
    pathname = "/admin/ops/how-agents-speak";
    await renderShell();
    expect(menu().getByRole("link", { name: "Voices" }).getAttribute("aria-current")).toBe("true");
    expect(tabs("Voices").getByRole("link", { name: "How agents speak" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Voices");
    // The browser's tab says which of them it is.
    expect(document.title).toContain("How agents speak");
  });

  it("has no tabs under a tab, and a way back on New client", async () => {
    expect(adminPlace("/admin/qa-sampling/0192")?.tabs).toBeNull();
    pathname = "/admin/new";
    await renderShell();
    expect(screen.queryByRole("navigation", { name: "Clients: pages" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("New client");
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("link", { name: "Clients" }).getAttribute("href")).toBe("/admin");
  });

  it("names a bare icon at once on the collapsed rail, and not beside its words", async () => {
    await renderShell();
    const money = menu().getByRole("link", { name: "Money" });
    fireEvent.focus(money);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.blur(money);
    fireEvent.click(screen.getByRole("button", { name: "Close the menu" }));
    fireEvent.focus(money);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Money");
  });
});

describe("an account that may not use a screen", () => {
  it("opens an entry at the first screen it may use, with the others closed among the tabs", async () => {
    await renderShell(OPERATOR);
    // The do-not-call list is the first screen of Messages, and is refused.
    expect(menu().getByRole("link", { name: "Messages" }).getAttribute("href")).toBe("/admin/ops/whatsapp");
    cleanup();

    pathname = "/admin/ops/whatsapp";
    await renderShell(OPERATOR);
    const refused = tabs("Messages").getByRole("button", { name: "Do not call" });
    expect(refused.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(refused);
    expect((await screen.findByRole("tooltip")).textContent).toContain("change the platform-wide do-not-call list. Ask a super admin.");
    expect(tabs("Messages").getByRole("link", { name: "Announcements" })).toBeTruthy();
  });

  it("finds an entry closed when every screen of it is refused, and which they are", async () => {
    await renderShell(OPERATOR);
    const entry = menu().getByRole("button", { name: "Operations" });
    expect(entry.getAttribute("aria-disabled")).toBe("true");
    const why = document.getElementById(entry.getAttribute("aria-describedby")!)!.textContent!;
    expect(why).toContain("Operations, Alerts, Auto-healer or Response time. Ask a super admin.");
    fireEvent.click(entry);
    expect((await screen.findByRole("tooltip")).textContent).toBe(why);
  });

  it("never sees that a hidden screen is there", async () => {
    pathname = "/admin/ops/voices";
    await renderShell(OPERATOR);
    expect(tabs("Voices").queryByText("Comparison")).toBeNull();
    for (const row of menu().getAllByRole("button"))
      expect(document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).not.toMatch(/Voice comparison|Platform configuration/);
  });

  it("still sees which page it is on", async () => {
    pathname = "/admin/ops/engine";
    await renderShell(OPERATOR);
    const here = tabs("Settings").getByRole("button", { name: "Switch engine" });
    expect(here.getAttribute("aria-current")).toBe("page");
    expect(here.getAttribute("aria-disabled")).toBe("true");
    expect(menu().getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps every entry a link when we could not find out who it is", async () => {
    await act(async () => {
      renderAdminPage(<AdminLayout><p>screen</p></AdminLayout>, { ...ROUTES, [ADMIN_ME_PATH]: problem(503) });
    });
    await waitFor(() => expect(menu().getAllByRole("link")).toHaveLength(8));
  });
});

describe("how many wait", () => {
  const HELD = [1, 2].map((n) => ({ tenant_id: `t${n}`, name: `Client ${n}`, slug: `c${n}`, signed_up_at: null, holds: [], waiting_on: "whyb" }));
  const REVIEWS = [{ tenant_id: "t9", name: "Client 9", submitted_at: null }];

  it("is summed on To review and stands on each tab", async () => {
    pathname = "/admin/holds";
    await renderShell(SUPERADMIN, { [HOLDS_PATH]: HELD, [KYC_REVIEWS_PATH]: REVIEWS });
    await waitFor(() => expect(menu().getByLabelText("3 waiting")).toBeTruthy());
    expect(tabs("To review").getByRole("link", { name: /^Held/ }).textContent).toBe("Held 2");
    expect(tabs("To review").getByRole("link", { name: /^Identity/ }).textContent).toBe("Identity 1");
  });

  it("has the complaints that need their proof and the disputes the bank wants answered", async () => {
    pathname = "/admin/holds";
    await renderShell(SUPERADMIN, {
      "/v1/admin/call-complaints": [
        { id: "u1", status: "open" },
        { id: "u2", status: "rejected" },
        { id: "u3", status: "submitted" },
      ],
      "/v1/admin/payments/disputes?limit=200&include_closed=false": [
        { dispute_id: "d1", status: "open", action_required: false },
        { dispute_id: "d2", status: "under_review", action_required: false },
      ],
    });
    await waitFor(() => expect(menu().getByRole("link", { name: /To review/ }).textContent).toBe("To review2"));
    expect(tabs("To review").getByRole("link", { name: /^Complaints/ }).textContent).toBe("Complaints 2");
    expect(menu().getByRole("link", { name: /Money/ }).textContent).toBe("Money1");
  });

  it("counts the alarms that ask for somebody, and not the ones only noted", async () => {
    pathname = "/admin/ops";
    await renderShell();
    await waitFor(() => expect(tabs("Operations").getByRole("link", { name: /Alerts/ }).textContent).toBe("Alerts 2"));
    expect(menu().getByLabelText("2 waiting").closest("a")?.getAttribute("href")).toBe("/admin/ops");
  });

  it("has the problems the healer gave to a person on the healer's own tab", async () => {
    pathname = "/admin/ops";
    await renderShell(SUPERADMIN, { "/v1/ops/healer": { escalated_incidents: 3 } });
    await waitFor(() => expect(tabs("Operations").getByRole("link", { name: /^Auto-healer/ }).textContent).toBe("Auto-healer 3"));
  });

  it("says nothing for a list that did not load: never a zero", async () => {
    pathname = "/admin/holds";
    await renderShell(SUPERADMIN, { [HOLDS_PATH]: problem(500), [KYC_REVIEWS_PATH]: problem(500) });
    expect(menu().getByRole("link", { name: /To review/ }).textContent).toBe("To review");
    expect(tabs("To review").getByRole("link", { name: /^Held/ }).textContent).toBe("Held");
  });
});
