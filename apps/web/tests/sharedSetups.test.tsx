/**
 * AN INTEGRATION SET UP ONCE FOR THE BUSINESS, on the Integrations page (D-1178): adding one,
 * changing it for everyone who uses it, and choosing which agents may.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { JOBS, NAME_BASE, toolTitle } from "@/app/c/[slug]/agents/actions/jobs";
import { asIntegrations, changedWords } from "@/app/c/[slug]/agents/actions/rows";
import { namesOf } from "@/app/c/[slug]/agents/actions/sharing";
import { paramsFor } from "@/app/c/[slug]/agents/actions/WhatsAppMessage";
import { SharedSetups } from "@/app/c/[slug]/integrations/SharedSetups";
import type { ActionSetup, IntegrationCredential } from "@/lib/api/actions";
import { useClientSession } from "@/lib/api/session";

import { unusedSetup } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

type RouteTable = Parameters<typeof renderClientPage>[1];

const SETUPS = "/v1/action-setups";
const VARSHA = { id: "agent-1", name: "Varsha" };
const KIRAN = { id: "agent-2", name: "Kiran" };

const account = (id: string, kind: string, label: string): IntegrationCredential => ({
  id,
  kind,
  label,
  last_four: "1234",
  version: 1,
  non_secret: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
});
const CREDS = [account("cred-w", "meta_cloud", "Rytu Khata"), account("cred-g", "google_calendar", "sri@example.in")];

const LOOK_UP: ActionSetup = {
  ...unusedSetup,
  id: "setup-1",
  kind: "custom_api",
  provider: null,
  name: "look_up_an_order",
  description: "Use this when the caller asks about an order.",
  pre_call_message: "One moment…",
  credential_id: null,
  params: [{ name: "order_id", source: "ai", description: "The order number", type: "string", required: true }],
  config: { method: "GET", url: "https://api.shop.in/orders", query: [], body: [] },
};

function Shared() {
  return <SharedSetups session={useClientSession()} canWrite />;
}

const routes = (over: RouteTable): RouteTable => ({
  "/v1/me": OWNER_ME,
  "/v1/integrations/credentials": CREDS,
  "/v1/agents": [VARSHA, KIRAN],
  "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
  ...over,
});

const bodyOf = (calls: { method: string; path: string; body?: string | null }[], method: string, path: string) =>
  JSON.parse(calls.find((c) => c.method === method && c.path === path)?.body ?? "null");

async function add(name: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: "Add an integration" }));
  fireEvent.click(await screen.findByRole("button", { name }));
}

describe("adding an integration", () => {
  it("offers each kind in its own order, without the retired sheet", async () => {
    await renderClientPage(<Shared />, routes({}));
    fireEvent.click(await screen.findByRole("button", { name: "Add an integration" }));
    const list = await screen.findByRole("list", { name: "Things your agents can do" });
    expect(Array.from(list.querySelectorAll("button .font-emphasis")).map((t) => t.textContent)).toEqual([
      "Know who is calling",
      "Take bookings",
      "Send a WhatsApp message",
      "Send a payment link",
      "Save callers to Zoho or HubSpot",
      "Use your own API",
    ]);
    expect(within(list).getByRole("button", { name: /Send a WhatsApp message.*Set up/ })).toBeTruthy();
    expect(within(list).getByRole("button", { name: /Save callers.*Connect/ })).toBeTruthy();
    expect(JOBS.map((j) => j.id)).toContain("sheets");
  });

  it("makes both halves of booking from a few plain settings, then asks who may use it", async () => {
    let held: ActionSetup[] = [];
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        [SETUPS]: () => held,
        [`POST ${SETUPS}`]: () => {
          const next = held.length === 0 ? "check" : "book";
          const made = { ...LOOK_UP, id: `s-${next}`, kind: "calendar", provider: "google", name: next, config: { operation: next }, params: [] };
          held = [...held, made];
          return made;
        },
        // A new one starts from the business profile's hours.
        "/v1/business-profile": {
          hours: [
            { day: "mon", opens: "10:00", closes: "19:00", closed: false },
            { day: "tue", opens: "10:00", closes: "19:00", closed: false },
            { day: "sun", opens: null, closes: null, closed: true },
          ],
        },
      }),
    );
    await add(/Take bookings/);
    expect(await screen.findByText("Google · sri@example.in")).toBeTruthy();
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
    await waitFor(() => expect((screen.getByLabelText("Bookings from") as HTMLSelectElement).value).toBe("10"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Agents that may use it")).toBeTruthy();
    expect(screen.getByText("Saved. Now choose who may use it.")).toBeTruthy();
    const sent = calls.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body ?? "{}"));
    expect(sent.map((b) => [b.name, b.config.operation])).toEqual([
      ["find_free_times", "check"],
      ["book_the_time", "book"],
    ]);
    const day = { opens: "10:00", closes: "19:00" };
    expect(sent[1].config.hours).toEqual({ mon: day, tue: day });
  });

  it("says that it could not check, and never asks to connect, when the WhatsApp read fails", async () => {
    await renderClientPage(
      <Shared />,
      routes({ "/v1/integrations/credentials": [], "/v1/whatsapp": problem(500, { title: "Down", detail: "We could not load this.", code: "internal" }) }),
    );
    await add(/Send a WhatsApp message/);
    expect(await screen.findByText("We could not check your WhatsApp.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connect WhatsApp" })).toBeNull();
  });

  it("asks for one thing when no WhatsApp is connected, and types only for another company's key", async () => {
    await renderClientPage(
      <Shared />,
      routes({ "/v1/integrations/credentials": [], "/v1/whatsapp": { available: true, accounts: [] } }),
    );
    await add(/Send a WhatsApp message/);
    expect((await screen.findByRole("link", { name: "Connect WhatsApp" })).getAttribute("href")).toContain(
      "/integrations#whatsapp",
    );
    for (const typed of [/Template name/, /Template language/, /Phone number ID/, /Campaign name/]) {
      expect(screen.queryByLabelText(typed)).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "I use AiSensy or Interakt" }));
    expect(await screen.findByLabelText("Campaign name")).toBeTruthy();
  });

  it("takes a WhatsApp message chosen, seen and filled in plain words", async () => {
    const template = {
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
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        "/v1/whatsapp": { available: true, accounts: [{ id: "wa-1", status: "connected" }] },
        "/v1/whatsapp/templates": [
          template,
          { ...template, id: "t2", name: "waiting", status: "pending" },
          // Sent to callers by itself once the owner switches it on (D-1152), never by an agent.
          { ...template, id: "t3", name: "whyb_missed_call", purpose: "missed_call" },
        ],
        [`POST ${SETUPS}`]: LOOK_UP,
      }),
    );
    await add(/Send a WhatsApp message/);
    const which = (await screen.findByLabelText("Which message?")) as HTMLSelectElement;
    expect(Array.from(which.options).map((o) => o.text)).toEqual(["Choose a message", "App link · English"]);
    fireEvent.change(which, { target: { value: "app_link|en" } });
    expect((await screen.findByRole("figure")).textContent).toContain("Hi Ramesh, here is the link: www.rytukhata.com Thank you.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodyOf(calls, "POST", SETUPS)).not.toBeNull());
    expect(bodyOf(calls, "POST", SETUPS)).toMatchObject({
      kind: "whatsapp",
      provider: "meta_cloud",
      name: "send_whatsapp_message",
      credential_id: "cred-w",
      config: { template: "app_link", language: "en", recipient_param: "recipient", body_params: ["caller_s_name", "your_app_link"] },
    });
  });
});

describe("a link to another part of the same page", () => {
  it("closes the drawer that covers it", async () => {
    window.history.replaceState(null, "", "/c/acme/integrations");
    await renderClientPage(<Shared />, routes({ "/v1/integrations/credentials": [], "/v1/whatsapp": { available: true, accounts: [] } }));
    await add(/Send a WhatsApp message/);
    fireEvent.click(await screen.findByRole("link", { name: "Connect WhatsApp" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("one that is set up", () => {
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Open Look up an order" }));

  it("says who uses it, and saves a change for all of them", async () => {
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        [SETUPS]: [{ ...LOOK_UP, used_by: [VARSHA, KIRAN] }],
        [`PUT ${SETUPS}/setup-1`]: { ...LOOK_UP, changed_agents: 2, kept: ["Anjali"], switched_off: [] },
      }),
    );
    expect(await screen.findByText("Used by Varsha and Kiran")).toBeTruthy();
    await open();
    // One somebody uses is not offered for deletion.
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const url = (await screen.findByLabelText("Secure address (https)")) as HTMLInputElement;
    expect(url.value).toBe("https://api.shop.in/orders");
    fireEvent.change(url, { target: { value: "https://api.shop.in/v2/orders" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for Varsha and Kiran" }));
    expect(await screen.findByText(/Anjali kept the old settings/)).toBeTruthy();
    expect(bodyOf(calls, "PUT", `${SETUPS}/setup-1`)).toMatchObject({
      kind: "custom_api",
      name: "look_up_an_order",
      pre_call_message: "One moment…",
      config: { method: "GET", url: "https://api.shop.in/v2/orders", query: [{ key: "order_id", param: "order_id" }] },
      params: [{ name: "order_id", source: "ai", required: true, type: "string" }],
    });
  });

  it("goes on for one agent, or for every agent where it may", async () => {
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        [SETUPS]: [{ ...LOOK_UP, used_by: [VARSHA], may_be_every_agent: true }],
        "POST /v1/agents/agent-2/actions/use/setup-1": {},
        [`PUT ${SETUPS}/setup-1/every-agent`]: { every_agent: true, switched_on: 1, has_own: [], left: ["Anjali"] },
      }),
    );
    await open();
    fireEvent.click(await screen.findByRole("switch", { name: "Kiran" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/agents/agent-2/actions/use/setup-1")).toBe(true));
    fireEvent.click(screen.getByRole("switch", { name: "Every agent, new ones too" }));
    expect(await screen.findByText(/Anjali could not take it/)).toBeTruthy();
  });

  it("goes off for one agent in the same place, after saying where it stops", async () => {
    const held = {
      id: "tool-1",
      setup_id: "setup-1",
      used_in: [{ id: "c-1", kind: "campaign", name: "Festival offer" }],
    };
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        [SETUPS]: [{ ...LOOK_UP, used_by: [VARSHA] }],
        "/v1/agents/agent-1/actions": { api_actions_enabled: true, tools: [held], ready: [], warn_above: 5 },
        "PUT /v1/agents/agent-1/actions/tool-1/enabled": {},
      }),
    );
    await open();
    fireEvent.click(await screen.findByRole("switch", { name: "Varsha" }));
    expect(await screen.findByText("Festival offer (campaign)")).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Switch it off" }));
    await waitFor(() =>
      expect(bodyOf(calls, "PUT", "/v1/agents/agent-1/actions/tool-1/enabled")).toEqual({ enabled: false }),
    );
  });

  it("offers no switch for every agent where it reaches customers", async () => {
    await renderClientPage(<Shared />, routes({ [SETUPS]: [LOOK_UP] }));
    await open();
    expect(await screen.findByText("Agents that may use it")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Every agent, new ones too" })).toBeNull();
  });

  it("is deleted only after a second press, when nobody uses it", async () => {
    const { calls } = await renderClientPage(<Shared />, routes({ [SETUPS]: [LOOK_UP], [`DELETE ${SETUPS}/setup-1`]: {} }));
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const question = (await screen.findByText("Delete this integration?")).closest("[role=dialog],[role=alertdialog]") as HTMLElement;
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === `${SETUPS}/setup-1`)).toBe(true));
  });

  it("joins two that are the same into one", async () => {
    const { calls } = await renderClientPage(
      <Shared />,
      routes({
        [SETUPS]: [{ ...LOOK_UP, twins: [{ id: "setup-2", used_by: [KIRAN] }] }],
        [`POST ${SETUPS}/setup-2/merge/setup-1`]: LOOK_UP,
      }),
    );
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Keep this one, remove the other" }));
    await waitFor(() => expect(calls.some((c) => c.path === `${SETUPS}/setup-2/merge/setup-1`)).toBe(true));
    // The notice stays a moment with its tick, so the press is seen to have worked.
    expect((await screen.findAllByText("Done")).length).toBeGreaterThan(0);
  });

  it("moves an older after-call CRM record into the call in one press, and sends WhatsApp to Follow-ups", async () => {
    const crm: ActionSetup = { ...LOOK_UP, id: "s-crm", kind: "crm", provider: "zoho", name: "save_to_crm", trigger: "after_call", config: { module: "Leads", fields: [] } };
    const whatsapp: ActionSetup = { ...LOOK_UP, id: "s-wa", kind: "whatsapp", provider: "aisensy", name: "send_whatsapp", trigger: "after_call", config: {} };
    const { calls } = await renderClientPage(
      <Shared />,
      routes({ [SETUPS]: [crm, whatsapp], [`PUT ${SETUPS}/s-crm`]: { ...crm, changed_agents: 0, kept: [], switched_off: [] } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Open Save callers/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Run it during the call" }));
    await waitFor(() => expect(bodyOf(calls, "PUT", `${SETUPS}/s-crm`)).toMatchObject({ trigger: "during_call", name: "save_to_crm" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Close/ })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Open Send a WhatsApp message" }));
    expect((await screen.findByRole("link", { name: "Make a Follow-up" })).getAttribute("href")).toContain("/follow-ups");
  });
});

describe("how it is worded", () => {
  it("shows booking's halves as one, even while only one is stored", () => {
    const half = (id: string, operation: string): ActionSetup => ({ ...LOOK_UP, id, kind: "calendar", provider: "google", config: { operation } });
    expect(asIntegrations([half("a", "check"), LOOK_UP, half("b", "book")]).map((r) => r.map((s) => s.id))).toEqual([["a", "b"], ["setup-1"]]);
    expect(asIntegrations([half("a", "check")]).map((r) => r.map((s) => s.id))).toEqual([["a"]]);
  });

  it("names two or three agents and counts the rest", () => {
    expect(namesOf([])).toBe("");
    expect(namesOf(["A", "B", "C"])).toBe("A, B and C");
    expect(namesOf(["A", "B", "C", "D"])).toBe("A, B and 2 more");
  });

  it("says what changed in the owner's words, without what the form writes by itself", () => {
    expect(changedWords(["config.hours", "config.duration_min", "description", "params", "config.summary_param"], "calendar")).toBe(
      "hours and length",
    );
    expect(changedWords(["config.spreadsheet_id", "config.worksheet", "credential_id"], "sheets")).toBe("sheet and account");
    expect(changedWords(["config.something_new"], "crm")).toBe("settings");
  });

  it("never takes the name the server keeps for itself, and still reads an older one", () => {
    expect(NAME_BASE.whatsapp.replaceAll("_", "")).not.toBe("sendwhatsapp");
    expect(toolTitle({ kind: "whatsapp", name: "send_whatsapp_2" })).toBe("Send a WhatsApp message");
  });

  it("gives every blank its own name, whatever its label is written in", () => {
    const names = paramsFor({ body: "{{1}} {{2}} {{3}}", variables: [{ label: "పేరు" }, { label: "Price" }, { label: "Price" }] }).map((p) => p.name);
    expect(names).toEqual(["recipient", "blank_1", "price", "price_3"]);
  });
});

describe("a link to one set-up", () => {
  it("opens it on its form, once", async () => {
    window.history.replaceState(null, "", "#setup-setup-1");
    await renderClientPage(<Shared />, routes({ [SETUPS]: [LOOK_UP] }));
    expect(await screen.findByDisplayValue("https://api.shop.in/orders")).toBeTruthy();
    // A reload would otherwise open it again.
    expect(window.location.hash).toBe("#used-on-calls");
    window.history.replaceState(null, "", window.location.pathname);
  });
});
