import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ClientRealmLayout from "@/app/c/[slug]/layout";
import { SETTINGS_PAGES } from "@/app/c/[slug]/settings/SettingsScreen";
import { clientNavigation, showsTrialNav, sidebarEntries, trialNavigation, TRIAL_AGENTS_LABEL } from "@/lib/clientNav";
import { placeOnScreen } from "@/lib/placeTabs";

import { NOT_ON_TRIAL, problem, stillLoading, stubApi, type Routes } from "./harness";
import { CLIENT_SHELL_ROUTES, LEGAL_READY } from "./fixtures/sharedReads";

/*
 * THE CLIENT SIDEBAR: six entries and "Show everything" on a trial with no test minute used, the
 * thirteen entries for everyone else (D-1205), and never a hidden screen on a guess.
 */

const nav = vi.hoisted(() => ({ pathname: "/c/acme" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: "acme" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

const OWNER = {
  organization: { name: "Acme" },
  role: "owner",
  permissions: ["org:read", "org:manage", "leads:read", "leads:write"],
};

const FRESH_TRIAL = { ...NOT_ON_TRIAL, on_trial: true, minutes_used: 0, free_minutes: 15, minutes_left: 15 };

/** A first run not started yet: due, nothing written, nothing building. */
const FIRST_RUN_DUE = {
  due: true,
  jobs: [],
  documents: [],
  questions: { status: "ready", items: [], disclosure: null },
  build: { status: "none", steps: [], disclosure: null, builds_left: 3 },
};

async function renderShell(routes: Routes) {
  stubApi({
    ...CLIENT_SHELL_ROUTES,
    "/v1/me": OWNER,
    "/v1/legal/readiness": { ...LEGAL_READY, outstanding_documents: 4 },
    ...routes,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <ClientRealmLayout params={Promise.resolve({ slug: "acme" })}>
          <p>screen</p>
        </ClientRealmLayout>
      </QueryClientProvider>,
    );
  });
}

const sidebar = () => document.querySelector<HTMLElement>("nav.custom-scrollbar") as HTMLElement;
const linkNames = () =>
  within(sidebar())
    .queryAllByRole("link")
    .filter((link) => !link.closest("[inert]"))
    .map((link) => link.textContent?.trim());

beforeEach(() => {
  nav.pathname = "/c/acme";
  window.localStorage.clear();
});

describe("which sidebar an account gets", () => {
  it("is the short list only on a trial with no test minute used", () => {
    expect(showsTrialNav(FRESH_TRIAL)).toBe(true);
    expect(showsTrialNav({ ...FRESH_TRIAL, minutes_used: 1 })).toBe(false);
    expect(showsTrialNav(NOT_ON_TRIAL)).toBe(false);
    expect(showsTrialNav(undefined)).toBe(false);
  });

  it("takes the six trial entries from the one navigation list, in order", () => {
    const items = trialNavigation(clientNavigation("acme"), "acme").map((item) => item.label);
    expect(items).toEqual(["Dashboard", TRIAL_AGENTS_LABEL, "Make a call", "Calls", "Pip", "Billing"]);
  });
});

describe("the trial sidebar", () => {
  it("shows six entries and Show everything, and no agreements count", async () => {
    await renderShell({ "/v1/trial": FRESH_TRIAL, "/v1/first-run": problem(404, { title: "Not found" }) });
    await screen.findByRole("button", { name: "Show everything" });
    expect(linkNames().slice(0, 6)).toEqual(["Dashboard", "Your agent", "Make a call", "Calls", "Pip", "Billing"]);
    expect(screen.queryByLabelText("4 outstanding")).toBeNull();
    expect(linkNames()).not.toContain("Settings");
  });

  it("opens every other screen in place, and remembers it", async () => {
    await renderShell({ "/v1/trial": FRESH_TRIAL, "/v1/first-run": problem(404, { title: "Not found" }) });
    const more = await screen.findByRole("button", { name: "Show everything" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      fireEvent.click(more);
    });
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
    expect(linkNames()).toContain("Settings");
    expect(linkNames().filter((name) => name === "Dashboard")).toHaveLength(1);
    expect(window.localStorage.getItem("whyb:sidebar-show-everything")).toBe("1");
  });

  it("leads Your agent to Meet your agent while the first run is due", async () => {
    await renderShell({ "/v1/trial": FRESH_TRIAL, "/v1/first-run": FIRST_RUN_DUE });
    const agent = await screen.findByRole("link", { name: "Your agent" });
    await vi.waitFor(() => expect(agent.getAttribute("href")).toBe("/c/acme/agents/first"));
  });

  it("opens the rest by itself on a screen outside the six", async () => {
    nav.pathname = "/c/acme/settings/team";
    await renderShell({ "/v1/trial": FRESH_TRIAL, "/v1/first-run": problem(404, { title: "Not found" }) });
    const settings = await within(sidebar()).findByRole("link", { name: "Settings" });
    expect(settings.getAttribute("aria-current")).toBe("true");
    expect(settings.closest("[inert]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show everything" })).toBeNull();
  });
});

describe("the full sidebar", () => {
  const ALL_ENTRIES = [
    "Dashboard", "Needs attention", "Agents", "Phone numbers", "Knowledge", "Campaigns", "Inbound",
    "Calls", "Leads", "Performance", "Integrations", "Billing", "Settings",
  ];

  it("shows while the trial read is in flight, so no screen hides on a guess", async () => {
    await renderShell({ "/v1/trial": stillLoading(), "/v1/legal/readiness": LEGAL_READY });
    // The account's own word for its people arrives a moment after the shell.
    await vi.waitFor(() => expect(linkNames()).toEqual(ALL_ENTRIES));
    expect(screen.queryByRole("button", { name: "Show everything" })).toBeNull();
  });

  it("is thirteen entries, with the agreements count on Settings", async () => {
    await renderShell({ "/v1/trial": { ...FRESH_TRIAL, minutes_used: 3 } });
    const count = await screen.findByLabelText("4 outstanding");
    expect(count.closest("a")?.getAttribute("href")).toBe("/c/acme/settings");
    expect(within(sidebar()).getAllByRole("link").map((link) => link.getAttribute("href")?.split("/").pop())).toEqual([
      "acme", "attention", "agents", "phone-number", "knowledge", "campaigns", "inbound", "calls", "leads", "performance", "integrations", "billing", "settings",
    ]);
  });

  it("lights the entry a screen sits under, and calls it this page only on its own screen", async () => {
    nav.pathname = "/c/acme/callbacks";
    await renderShell({ "/v1/callbacks?limit=200&open_only=true": [] });
    const entry = within(sidebar()).getByRole("link", { name: "Calls" });
    expect(entry.getAttribute("aria-current")).toBe("true");
    expect(sidebar().querySelectorAll("[aria-current]")).toHaveLength(1);
    // The row of tabs says which page of Calls this is.
    const tabs = within(screen.getByRole("navigation", { name: "Calls: pages" }));
    expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual(["All calls", "Call-backs"]);
    expect(tabs.getByRole("link", { name: "Call-backs" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Calls");
  });
});

/*
 * NOTHING BEHIND A DEAD END (founder, 26 Dec 2026: "none of the current features and functionalities
 * should go hidden"): every screen the console has is an entry, a tab, a row of Settings or a button
 * of its place.
 */
describe("every screen can be reached", () => {
  const groups = clientNavigation("acme");
  const entries = sidebarEntries(groups);
  const screens = groups.flatMap((group) => group.items);

  it.each(screens.map((item) => [item.label, item.href] as const))("%s", (_label, href) => {
    if (entries.some((entry) => entry.href === href)) return;
    const path = href.replace("/c/acme", "");
    // Ask Pip in the bar opens Pip, whose panel leads to its page; Calls has a button for one call.
    if (path === "/assistant" || path === "/make-a-call") return;
    const home = entries.find((entry) => entry.screens.some((each) => each.href === href));
    expect(home, href).toBeTruthy();
    if (home!.href === "/c/acme/settings") expect(SETTINGS_PAGES).toContain(path.split("/").pop());
    else expect(placeOnScreen(groups, home!.href)?.tabs?.map((tab) => tab.href)).toContain(href);
  });
});
