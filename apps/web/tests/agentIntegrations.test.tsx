/**
 * AN AGENT'S PAGE DECIDES ONE THING ABOUT AN INTEGRATION: whether the agent may use it
 * (D-1178). Everything the business has set up is listed, booking as one row, each with a
 * switch; nothing here adds, edits or removes one.
 */

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Actions } from "@/app/c/[slug]/agents/actions/Actions";
import type { ActionSetup, ActionTool, ActionsSettings } from "@/lib/api/actions";
import type { Me } from "@/lib/api/client";
import { useClientSession } from "@/lib/api/session";

import { noneReady, notShared, unusedSetup } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, stillLoading } from "./harness";

type RouteTable = Parameters<typeof renderClientPage>[1];

const ACTIONS = "/v1/agents/agent-1/actions";
const GOOGLE = {
  id: "cred-g",
  kind: "google_calendar",
  label: "shop@example.in",
  last_four: "e.in",
  non_secret: null,
  version: 1,
  created_at: "2026-09-01T04:00:00Z",
  updated_at: "2026-09-01T04:00:00Z",
};
const DIWALI = { kind: "campaign", id: "camp-1", name: "Diwali offer" } as const;
const DESK = { kind: "line", id: "line-1", name: "Front desk" } as const;

const LOOK_UP: ActionTool = {
  ...notShared,
  id: "tool-1",
  agent_id: "agent-1",
  kind: "custom_api",
  provider: null,
  name: "look_up_an_order",
  description: "Finds the caller's order by its number.",
  trigger: "during_call",
  enabled: true,
  params: [],
  config: { method: "GET", url: "https://api.shop.in/orders" },
  credential_id: null,
  pre_call_message: null,
  setup_id: "setup-1",
};

const half = (operation: "check" | "book", over: Partial<ActionTool> = {}): ActionTool => ({
  ...LOOK_UP,
  id: `tool-${operation}`,
  setup_id: `setup-${operation}`,
  kind: "calendar",
  provider: "google",
  name: operation === "check" ? "find_free_times" : "book_the_time",
  credential_id: GOOGLE.id,
  config: { operation, calendar_id: "primary", duration_min: 30, opens: "09:00", closes: "18:00", open_days: [1, 2, 3, 4, 5, 6] },
  ...over,
});

const READY: ActionSetup = {
  ...unusedSetup,
  id: "setup-9",
  kind: "custom_api",
  provider: null,
  name: "check_stock",
  description: "Checks what is in stock.",
  credential_id: null,
  params: [],
  config: { method: "GET", url: "https://api.shop.in/stock" },
};

const settings = (over: Partial<ActionsSettings>): ActionsSettings => ({
  ...noneReady,
  api_actions_enabled: true,
  calendar_available: true,
  tools: [],
  ...over,
});

function Panel() {
  return <Actions agentId="agent-1" agentName="Varsha" session={useClientSession()} />;
}

const routes = (over: RouteTable): RouteTable => ({
  "/v1/me": OWNER_ME,
  "/v1/integrations/credentials": [GOOGLE],
  "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
  // What each did lately, in its details.
  [`${ACTIONS}/tool-1/log`]: [],
  [`${ACTIONS}/tool-book/log`]: [],
  ...over,
});

const isOn = (name: string) => (screen.getByRole("switch", { name }) as HTMLInputElement).checked;

describe("what an agent may use", () => {
  it("lists what the business set up, booking as one row, with where each is on", async () => {
    await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({
          tools: [half("check", { used_in: [DIWALI, DESK] }), half("book", { used_in: [DIWALI, DESK] })],
          ready: [READY],
        }),
      }),
    );
    expect(await screen.findByRole("heading", { name: "What Varsha may use on calls" })).toBeTruthy();
    expect(screen.getAllByRole("switch").map((s) => s.getAttribute("aria-label") ?? s.closest("label")?.textContent)).toHaveLength(2);
    expect(isOn("Take bookings")).toBe(true);
    expect(isOn("Check stock")).toBe(false);
    expect(screen.getByText("Google · shop@example.in · 30 minutes · 9am – 6pm · Mon – Sat")).toBeTruthy();
    expect(screen.getByText("On in Diwali offer and Front desk")).toBeTruthy();
    // Adding and changing are the business's, on Integrations.
    expect(screen.getByRole("link", { name: "Add or change" }).getAttribute("href")).toContain("/integrations#used-on-calls");
    expect(screen.queryByRole("button", { name: /^(Change|Remove)/ })).toBeNull();
  });

  it("shows every one off while the agent's integrations are switched off as a whole", async () => {
    await renderClientPage(<Panel />, routes({ [ACTIONS]: settings({ api_actions_enabled: false, tools: [LOOK_UP] }) }));
    await screen.findByRole("switch", { name: "Look up an order" });
    expect(isOn("Look up an order")).toBe(false);
  });

  it("switches on one the agent never had, and says it is off where campaigns and lines exist", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ ready: [READY] }),
        [`POST ${ACTIONS}/use/setup-9`]: { ...LOOK_UP, id: "tool-9", name: "check_stock", setup_id: "setup-9" },
      }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Check stock" }));
    await waitFor(() => expect(calls.some((c) => c.path === `${ACTIONS}/use/setup-9`)).toBe(true));
    expect(await screen.findByText("Check stock is on for Varsha")).toBeTruthy();
    // The next step is a press away, in the row that was switched.
    expect(screen.getByRole("link", { name: "campaigns" }).getAttribute("href")).toContain("/campaigns");
    expect(screen.getByRole("link", { name: "Inbound lines" }).getAttribute("href")).toContain("/inbound");
  });

  it("names the campaigns and lines that lose it before it is switched off", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [half("check", { used_in: [DIWALI, DESK] }), half("book", { used_in: [DIWALI] })] }),
        [`PUT ${ACTIONS}/tool-check/enabled`]: half("check", { enabled: false }),
        [`PUT ${ACTIONS}/tool-book/enabled`]: half("book", { enabled: false }),
      }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Take bookings" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch off Take bookings for Varsha?" });
    expect(within(dialog).getByText("Diwali offer (campaign)")).toBeTruthy();
    expect(within(dialog).getByText("Front desk (Inbound line)")).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch it off" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PUT").map((c) => [c.path, c.body])).toEqual([
        [`${ACTIONS}/tool-check/enabled`, '{"enabled":false}'],
        [`${ACTIONS}/tool-book/enabled`, '{"enabled":false}'],
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks nothing where no campaign or line uses it", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({ [ACTIONS]: settings({ tools: [LOOK_UP] }), [`PUT ${ACTIONS}/tool-1/enabled`]: { ...LOOK_UP, enabled: false } }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Look up an order" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds the switches until the list shows the new position", async () => {
    let reads = 0;
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: () => (++reads === 1 ? settings({ tools: [{ ...LOOK_UP, enabled: false }] }) : stillLoading()),
        [`PUT ${ACTIONS}/tool-1/enabled`]: LOOK_UP,
      }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Look up an order" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => {});
    expect(screen.getByRole("switch", { name: /^Look up an order/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("holds only the switch that was pressed, so the next one can be pressed at once", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({
          tools: [LOOK_UP, { ...LOOK_UP, id: "tool-2", name: "check_stock", setup_id: "setup-2" }],
        }),
        [`PUT ${ACTIONS}/tool-1/enabled`]: stillLoading(),
        [`PUT ${ACTIONS}/tool-2/enabled`]: stillLoading(),
      }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Look up an order" }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: /^Look up an order/ }).getAttribute("aria-disabled")).toBe("true"),
    );
    const other = screen.getByRole("switch", { name: "Check stock" });
    expect(other.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(other);
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
  });

  it("says the server's reason when a switch is refused", async () => {
    await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [half("check"), half("book")] }),
        [`PUT ${ACTIONS}/tool-check/enabled`]: problem(403, { title: "Not now", detail: "Switching it off is the owner's to do." }),
      }),
    );
    fireEvent.click(await screen.findByRole("switch", { name: "Take bookings" }));
    expect(await screen.findByText(/Switching it off is the owner's to do\./)).toBeTruthy();
  });

  it("takes an agent with settings of its own back to the shared ones in one press", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [{ ...LOOK_UP, own_settings: ["config.url"] }] }),
        [`POST ${ACTIONS}/tool-1/use-shared`]: LOOK_UP,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Look up an order" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Use the shared settings for Look up an order" }));
    // Nothing is thrown away on the first press.
    const ask = await screen.findByRole("dialog", { name: "Use the shared settings for Look up an order?" });
    expect(calls.some((c) => c.path.endsWith("/tool-1/use-shared"))).toBe(false);
    fireEvent.click(within(ask).getByRole("button", { name: "Use the shared settings" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/tool-1/use-shared"))).toBe(true));
  });

  it("warns above the operator's number, and not at it", async () => {
    const tools = Array.from({ length: 4 }, (_, i) => ({ ...LOOK_UP, id: `t${i}`, name: `look_up_${i}x` }));
    await renderClientPage(<Panel />, routes({ [ACTIONS]: settings({ tools, warn_above: 3 }) }));
    expect(await screen.findByText("Varsha can use 4 integrations")).toBeTruthy();
  });

  it("points a business with nothing set up to Integrations", async () => {
    await renderClientPage(<Panel />, routes({ [ACTIONS]: settings({}) }));
    expect((await screen.findByRole("link", { name: "Set up an integration" })).getAttribute("href")).toContain(
      "/integrations#used-on-calls",
    );
    expect(screen.getByRole("link", { name: /send results to a sheet or CRM/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /follow up after a call/ }).getAttribute("href")).toContain("/follow-ups");
  });

  it("gives staff no switch the server would refuse, and says why", async () => {
    const staff: Me = { ...OWNER_ME, role: "staff", permissions: ["agents:read", "org:read"] };
    await renderClientPage(<Panel />, routes({ "/v1/me": staff, [ACTIONS]: settings({ tools: [LOOK_UP] }) }));
    expect(await screen.findByText("Only an account owner can change what this agent can do mid-call.")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Look up an order" }).matches(":disabled")).toBe(true);
    // What it does stays readable; only the owner may run it.
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Look up an order" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Details Look up an order" }));
    const drawer = await screen.findByRole("dialog", { name: "Look up an order" });
    expect(within(drawer).getByText("Only an account owner can try it.")).toBeTruthy();
    expect(within(drawer).queryByRole("button", { name: "Run test" })).toBeNull();
  });
});

describe("one integration, opened", () => {
  it("shows where it is on and a safe try, with its settings a link away", async () => {
    await renderClientPage(
      <Panel />,
      routes({ [ACTIONS]: settings({ tools: [half("check", { used_in: [DIWALI] }), half("book", { used_in: [DIWALI] })] }) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Take bookings" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Details Take bookings" }));
    const drawer = await screen.findByRole("dialog", { name: "Take bookings" });
    expect(within(drawer).getByRole("link", { name: "Diwali offer" }).getAttribute("href")).toContain("/campaigns/camp-1");
    expect(within(drawer).getByRole("link", { name: "Change" }).getAttribute("href")).toContain("/integrations#used-on-calls");
    expect(within(drawer).getByRole("button", { name: "Check this time" })).toBeTruthy();
  });

  it("names a failed try and the one thing to do, with the raw answer behind Details", async () => {
    const sheet: ActionTool = {
      ...LOOK_UP,
      kind: "sheets",
      provider: "google",
      name: "save_call",
      credential_id: "cred-s",
      config: { operation: "record", spreadsheet_id: "a".repeat(44), worksheet: "Calls", columns: [] },
    };
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        "/v1/integrations/credentials": [{ ...GOOGLE, id: "cred-s", kind: "google_sheets" }],
        [ACTIONS]: settings({ tools: [sheet] }),
        [`POST ${ACTIONS}/tool-1/test`]: {
          ok: false,
          status: "sheet_not_shared",
          payload: { error: "sheet_not_shared", status_code: 403 },
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^More actions for / }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Details / }));
    fireEvent.click(await screen.findByRole("button", { name: "Run test" }));
    // It writes a real row, so it asks before it runs.
    expect(calls.some((call) => call.path.endsWith("/test"))).toBe(false);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Run this test for real?" })).getByRole("button", { name: "Run it" }));
    expect(await screen.findByText("Sheet not chosen for WHYB Voice")).toBeTruthy();
    expect(screen.getByText("Choose the spreadsheet again in Google's file picker.")).toBeTruthy();
  });
});
