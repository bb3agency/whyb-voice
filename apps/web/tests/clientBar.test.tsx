import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClientTopHeader } from "@/app/c/[slug]/ClientTopHeader";

import { problem, renderClientPage, type Routes } from "./harness";
import { CLIENT_SHELL_ROUTES, OWNER_ME, prepaidWallet } from "./fixtures/sharedReads";

/**
 * THE BAR OVER EVERY SCREEN (D-1205): whose console it is, Find, the calls and the credit in one box, New,
 * Pip, help, the bell and the person.
 */

const ME = { ...OWNER_ME, name: "Meera Rao", organization: { ...OWNER_ME.organization, name: "Sri Clinic" } };
const TWO = {
  accounts: [
    { slug: "acme", name: "Sri Clinic", role: "owner" },
    { slug: "dental", name: "Sri Dental Care", role: "staff" },
  ],
};
const MY_ACCOUNTS_PATH = "/v1/auth/client/accounts";
const WALLET = "/v1/billing/wallet";

async function bar(routes: Routes = {}) {
  return renderClientPage(<ClientTopHeader slug="acme" onMenuToggle={() => undefined} />, {
    ...CLIENT_SHELL_ROUTES,
    "/v1/me": ME,
    [MY_ACCOUNTS_PATH]: { accounts: TWO.accounts.slice(0, 1) },
    ...routes,
  });
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const menu = () => within(screen.getByRole("menu"));
/** A wide window, as `useMediaQuery` asks for it. */
const wide = (yes: boolean) =>
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({ matches: query.includes("min-width") ? yes : !yes, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList,
  );

afterEach(() => vi.restoreAllMocks());

describe("whose console it is", () => {
  it("names the business, with nothing to press while the login has one", async () => {
    await bar();
    expect((await screen.findAllByText("Sri Clinic")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Switch business/ })).toBeNull();
  });

  it("switches between the businesses of one login from the name", async () => {
    await bar({ [MY_ACCOUNTS_PATH]: TWO });
    await screen.findByRole("button", { name: "Switch business. Open now: Sri Clinic" });
    press(/Switch business/);
    expect(menu().getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Sri ClinicOpen now", "Sri Dental CareStaff"]);
  });
});

describe("the calls and the credit", () => {
  it("says how many calls there were today while none is in progress, and what is left", async () => {
    await bar({ "/v1/me": { ...ME, permissions: [...ME.permissions, "billing:read"] } });
    expect(await screen.findByRole("link", { name: "9 calls today" })).toBeTruthy();
    const left = screen.getAllByRole("link").find((link) => link.getAttribute("href")?.endsWith("/billing"));
    expect(left?.textContent).toMatch(/left$/);
  });

  it("turns amber with Add credit when it is low, and red when calls have stopped", async () => {
    const { unmount } = await bar({ [WALLET]: { ...prepaidWallet(), is_low: true } });
    const low = await screen.findByRole("link", { name: /Add credit$/ });
    expect(low.className).toContain("bg-warn-soft");
    expect(low.getAttribute("href")).toBe("/c/acme/billing?tab=credits");
    unmount();
    await bar({ [WALLET]: { ...prepaidWallet(), outbound_stopped: true } });
    const stopped = await screen.findByRole("link", { name: "Calls stopped. Add credit" });
    expect(stopped.className).toContain("bg-danger-soft");
  });

  it("never reads a failed check as no calls", async () => {
    await bar({ "/v1/calls?status=in_progress&limit=20": problem(500) });
    expect(await screen.findByRole("link", { name: "Live calls: could not check. Open Calls to try again." })).toBeTruthy();
    expect(screen.queryByText(/today$/)).toBeNull();
  });
});

describe("New", () => {
  it("offers what an owner starts, each on its own page", async () => {
    await bar({ "/v1/me": { ...ME, permissions: [...ME.permissions, "org:manage", "leads:dispatch", "calls:place", "kb:write"] } });
    await screen.findByRole("button", { name: "New" });
    press("New");
    const items = menu().getAllByRole("menuitem");
    expect(items.map((item) => [item.getAttribute("aria-label"), item.getAttribute("href")])).toEqual([
      ["Campaign", "/c/acme/campaigns/new"],
      ["Call", "/c/acme/make-a-call"],
      ["Knowledge", "/c/acme/knowledge?teach=1"],
      ["Agent", "/c/acme/agents/new"],
    ]);
  });

  it("offers a staff member no agent to make: only an owner may, and the page would refuse", async () => {
    // What `core/rbac.ROLE_PERMISSIONS["staff"]` holds.
    const staff = ["agents:read", "agents:write", "calls:read", "copilot:use", "leads:read", "leads:write", "org:read", "wallet:read"];
    await bar({ "/v1/me": { ...ME, role: "staff", permissions: staff } });
    await screen.findByRole("button", { name: "Your account: Meera Rao" });
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
  });

  it("leaves out what this person may not start, and itself when that is everything", async () => {
    const { unmount } = await bar({ "/v1/me": { ...ME, permissions: ["org:read", "kb:write"] } });
    await screen.findByRole("button", { name: "New" });
    press("New");
    expect(menu().getAllByRole("menuitem")).toHaveLength(1);
    unmount();
    await bar({ "/v1/me": { ...ME, permissions: ["org:read"] } });
    await screen.findByRole("button", { name: "Your account: Meera Rao" });
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
  });
});

describe("the person", () => {
  it("opens their account, this page as a phone shows it, and the way out", async () => {
    wide(true);
    await bar({ [MY_ACCOUNTS_PATH]: TWO });
    await screen.findByRole("button", { name: "Your account: Meera Rao" });
    press(/Your account/);
    expect(menu().getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Your account", "See this page on a phone", "Sign out"]);
    expect(menu().getByRole("menuitem", { name: "Your account" }).getAttribute("href")).toBe("/c/acme/account");
    expect(menu().getByText("Owner, Sri Clinic")).toBeTruthy();
  });

  it("shows the page in a phone's frame, and Escape comes back to the bar", async () => {
    wide(true);
    await bar();
    await screen.findByRole("button", { name: "Your account: Meera Rao" });
    press(/Your account/);
    await act(async () => {
      fireEvent.click(menu().getByRole("menuitem", { name: "See this page on a phone" }));
    });
    const dialog = await screen.findByRole("dialog", { name: "Phone view" });
    expect(within(dialog).getByTitle("This page on a phone").getAttribute("src")).toBe(window.location.href);
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog", { name: "Phone view" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Your account/ })));
  });

  it("holds the other businesses and Help on a phone, whose bar has no room for them", async () => {
    wide(false);
    await bar({ [MY_ACCOUNTS_PATH]: TWO });
    await screen.findByRole("button", { name: "Your account: Meera Rao" });
    press(/Your account/);
    const names = menu().getAllByRole("menuitem").map((item) => item.getAttribute("aria-label") ?? item.textContent);
    expect(names).toEqual(expect.arrayContaining(["Your account", "Sri Dental Care", "How WHYB Voice works", "Show me around", "Sign out"]));
    expect(names).not.toContain("See this page on a phone");
  });
});

describe("finding from the keyboard", () => {
  it("opens one box, though the bar draws its opener twice", async () => {
    await bar();
    await screen.findByRole("link", { name: "9 calls today" });
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    });
    expect(await screen.findAllByRole("dialog")).toHaveLength(1);
  });
});
