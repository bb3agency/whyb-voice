/**
 * One action set up once, used by several agents, from one agent's page (D-1155): what it
 * says about the others, the question a save asks, and the WhatsApp form that needs no
 * template name, language code or phone number id.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Actions } from "@/app/c/[slug]/agents/actions/Actions";
import { NAME_BASE, toolTitle } from "@/app/c/[slug]/agents/actions/jobs";
import { namesOf, readyJobs } from "@/app/c/[slug]/agents/actions/sharing";
import { paramsFor } from "@/app/c/[slug]/agents/actions/WhatsAppMessage";
import type { ActionSetup, ActionsSettings, ActionTool, IntegrationCredential } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";

import { noneReady, notShared } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

type RouteTable = Parameters<typeof renderClientPage>[1];

const KIRAN = { id: "agent-2", name: "Kiran" };
const ACTIONS = "/v1/agents/agent-1/actions";

const LOOK_UP: ActionTool = {
  ...notShared,
  id: "tool-1",
  agent_id: "agent-1",
  kind: "custom_api",
  provider: null,
  name: "look_up_order",
  description: "Use this when the caller asks about an order.",
  enabled: true,
  trigger: "during_call",
  pre_call_message: null,
  credential_id: null,
  params: [],
  config: { method: "GET", url: "https://api.shop.in/orders" },
  setup_id: "setup-1",
  shared_with: [KIRAN],
  may_be_every_agent: true,
};

const READY: ActionSetup = {
  id: "setup-9",
  kind: "crm",
  provider: "zoho",
  name: "save_to_crm",
  description: "Save the caller.",
  trigger: "during_call",
  credential_id: "cred-z",
  params: [],
  config: { module: "Leads", fields: [] },
  used_by: [KIRAN],
};

const CREDS = [
  {
    id: "cred-w",
    kind: "meta_cloud",
    label: "Rytu Khata",
    last_four: "1234",
    version: 1,
    non_secret: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  },
] satisfies IntegrationCredential[];

function settings(over: Partial<ActionsSettings>): ActionsSettings {
  return { ...noneReady, api_actions_enabled: true, calendar_available: true, tools: [], ...over };
}

function Panel() {
  return <Actions agentId="agent-1" agentName="Varsha" session={useClientSession()} />;
}

function routes(over: RouteTable): RouteTable {
  return {
    "/v1/me": OWNER_ME,
    "/v1/integrations/credentials": CREDS,
    "/v1/agents/agent-1": { id: "agent-1", name: "Varsha", extraction_fields: [{ key: "village", label: "Village" }] },
    "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
    ...over,
  };
}

const TEMPLATE = {
  id: "t1",
  account_id: "wa-1",
  name: "app_link",
  language: "en",
  category: "UTILITY",
  body: "Hi {{1}}, here is the link: {{2}} Thank you.",
  variables: [
    { label: "Caller's name", example: "Ramesh" },
    { label: "Your app link", example: "www.rytukhata.com" },
  ],
  origin: "own",
  purpose: null,
  status: "approved",
  rejection_code: null,
  category_changed_to: null,
  submitted_at: null,
  decided_at: null,
};

describe("what one agent uses, and who else", () => {
  it("says what is shared, and asks for whom a change is, naming the others", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [LOOK_UP] }),
        [`${ACTIONS}/tool-1/log`]: [],
        [`PUT ${ACTIONS}/tool-1`]: { ...LOOK_UP, changed_agents: 2, kept: ["Anjali"], switched_off: [] },
      }),
    );
    expect(await screen.findByText(/Kiran too/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change Look up order" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Change look_up_order" }))[0]!);
    expect(await screen.findByRole("button", { name: "Save for Varsha" })).toBeTruthy();
    expect(screen.getByText("Kiran keeps it as it is.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /All my agents/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save for 2 agents" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")!.body ?? "{}")).toMatchObject({ scope: "all_agents" });
    expect(await screen.findByText(/Anjali kept the old settings/)).toBeTruthy();
  });

  it("offers the way back to the shared settings where an agent has its own", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [{ ...LOOK_UP, own_settings: ["config.url"] }] }),
        [`POST ${ACTIONS}/tool-1/use-shared`]: LOOK_UP,
      }),
    );
    expect(await screen.findByText("Only this agent")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the shared one" }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/tool-1/use-shared"))).toBe(true));
  });

  it("asks before an action goes on for every agent, and has no such switch for a message", async () => {
    const whatsapp: ActionTool = {
      ...LOOK_UP,
      id: "tool-2",
      kind: "whatsapp",
      provider: "meta_cloud",
      name: "send_whatsapp_message",
      credential_id: "cred-w",
      may_be_every_agent: false,
      config: { template: "app_link", language: "en" },
    };
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ tools: [LOOK_UP, whatsapp] }),
        [`${ACTIONS}/tool-1/log`]: [],
        [`${ACTIONS}/tool-2/log`]: [],
        "PUT /v1/action-setups/setup-1/every-agent": { every_agent: true, switched_on: 1, has_own: [], left: ["Anjali"] },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change Look up order" }));
    fireEvent.click(await screen.findByRole("switch", { name: /Every agent/ }));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Use it on every agent" }));
    expect(await screen.findByText(/Not switched on for Anjali/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "← All actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Change Send a WhatsApp message" }));
    expect(await screen.findByText("It reaches your customers, so you switch it on for each agent.")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: /Every agent/ })).toBeNull();
  });

  it("warns above the operator's number, and not at it", async () => {
    const tools = Array.from({ length: 4 }, (_, i) => ({ ...LOOK_UP, id: `t${i}`, name: `look_up_${i}x` }));
    await renderClientPage(<Panel />, routes({ [ACTIONS]: settings({ tools, warn_above: 3 }) }));
    expect(await screen.findByText("Varsha has 4 actions switched on")).toBeTruthy();
  });
});

describe("what it could use", () => {
  it("switches on what the business already has in one press, and offers no list that is elsewhere", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({ api_actions_enabled: false, ready: [READY] }),
        [`POST ${ACTIONS}/use/setup-9`]: { ...LOOK_UP, id: "tool-9" },
        [`PUT ${ACTIONS}/enabled`]: settings({}),
      }),
    );
    expect(await screen.findByRole("heading", { name: "Ready to switch on" })).toBeTruthy();
    expect(screen.getByText("Kiran uses this")).toBeTruthy();
    expect(screen.queryByText(/list below/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Let Varsha use/ }));
    await waitFor(() => expect(calls.some((c) => c.path === `${ACTIONS}/use/setup-9`)).toBe(true));
    // Its actions were off, so using one switches them on.
    await waitFor(() => expect(calls.some((c) => c.path === `${ACTIONS}/enabled`)).toBe(true));
  });

  it("says Connect where nothing is connected for a job", async () => {
    await renderClientPage(<Panel />, routes({ [ACTIONS]: settings({}) }));
    const jobs = await screen.findByRole("list", { name: "Things your agent can do" });
    expect(within(jobs).getByRole("button", { name: /Send a WhatsApp message.*Set up/ })).toBeTruthy();
    expect(within(jobs).getByRole("button", { name: /Save callers.*Connect/ })).toBeTruthy();
  });

  it("offers a booking only whole, and never beside the agent's own", () => {
    const half = (id: string, operation: string): ActionSetup => ({
      ...READY,
      id,
      kind: "calendar",
      provider: "google",
      config: { operation, duration_min: 30 },
    });
    expect(readyJobs([half("a", "check")], [])).toEqual([]);
    const both = [half("a", "check"), half("b", "book")];
    expect(readyJobs(both, []).map((j) => j.setups.map((s) => s.id))).toEqual([["a", "b"]]);
    const mine: ActionTool = { ...LOOK_UP, kind: "calendar", config: { operation: "book" } };
    expect(readyJobs(both, [mine])).toEqual([]);
  });

  it("names two or three agents and counts the rest", () => {
    expect(namesOf([])).toBe("");
    expect(namesOf(["A", "B", "C"])).toBe("A, B and C");
    expect(namesOf(["A", "B", "C", "D"])).toBe("A, B and 2 more");
  });
});

describe("a WhatsApp message", () => {
  it("asks for one thing when no WhatsApp is connected, and types only for another company's key", async () => {
    await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({}),
        "/v1/integrations/credentials": [],
        "/v1/whatsapp": { available: true, accounts: [] },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Send a WhatsApp message/ }));
    expect((await screen.findByRole("link", { name: "Connect WhatsApp" })).getAttribute("href")).toContain(
      "/integrations#whatsapp",
    );
    for (const typed of [/Template name/, /Template language/, /Phone number ID/, /Campaign name/]) {
      expect(screen.queryByLabelText(typed)).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "I use AiSensy or Interakt" }));
    expect(await screen.findByLabelText("Campaign name")).toBeTruthy();
  });

  it("is chosen, seen and filled in plain words, and saved under a name the server takes", async () => {
    const { calls } = await renderClientPage(
      <Panel />,
      routes({
        [ACTIONS]: settings({}),
        "/v1/whatsapp": { available: true, accounts: [{ id: "wa-1", status: "connected" }] },
        "/v1/whatsapp/templates": [
          TEMPLATE,
          { ...TEMPLATE, id: "t2", name: "waiting", status: "pending" },
          // Sent to callers by itself once the owner switches it on (D-1152), never by an agent.
          { ...TEMPLATE, id: "t3", name: "whyb_missed_call", purpose: "missed_call" },
        ],
        [`POST ${ACTIONS}`]: LOOK_UP,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Send a WhatsApp message/ }));
    const which = (await screen.findByLabelText("Which message?")) as HTMLSelectElement;
    expect(Array.from(which.options).map((o) => o.text)).toEqual(["Choose a message", "App link · English"]);
    fireEvent.change(which, { target: { value: "app_link|en" } });
    expect((await screen.findByRole("figure")).textContent).toContain("Hi Ramesh, here is the link: www.rytukhata.com Thank you.");
    fireEvent.change(await screen.findByLabelText("Caller's name"), { target: { value: "detail:field:village" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn it on" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === ACTIONS)).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "POST" && c.path === ACTIONS)!.body ?? "{}");
    expect(sent).toMatchObject({
      kind: "whatsapp",
      provider: "meta_cloud",
      name: "send_whatsapp_message",
      credential_id: "cred-w",
      config: {
        template: "app_link",
        language: "en",
        recipient_param: "recipient",
        body_params: ["caller_s_name", "your_app_link"],
      },
    });
    expect(sent.params[1]).toMatchObject({ source: "lead_var", lead_var: "field:village" });
    expect(sent.params[2]).toMatchObject({ source: "static", value: "www.rytukhata.com" });
  });

  it("never takes the name the server keeps for itself, and still reads an older one", () => {
    expect(NAME_BASE.whatsapp.replaceAll("_", "")).not.toBe("sendwhatsapp");
    expect(toolTitle({ kind: "whatsapp", name: "send_whatsapp_2" })).toBe("Send a WhatsApp message");
    expect(toolTitle({ kind: "whatsapp", name: "send_whatsapp_message" })).toBe("Send a WhatsApp message");
  });

  it("gives every blank its own name, whatever its label is written in", () => {
    const names = paramsFor({ body: "{{1}} {{2}} {{3}}", variables: [{ label: "పేరు" }, { label: "Price" }, { label: "Price" }] }).map((p) => p.name);
    expect(names).toEqual(["recipient", "blank_1", "price", "price_3"]);
  });
});
