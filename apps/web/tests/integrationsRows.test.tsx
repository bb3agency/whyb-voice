import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { rowState } from "@/app/c/[slug]/integrations/whatsapp/steps";
import { automationOf } from "@/app/c/[slug]/integrations/automations";
import IntegrationsPage from "@/app/c/[slug]/integrations/page";

import { ACCOUNT, WHATSAPP_OFF_ROUTES } from "./fixtures/whatsapp";
import { problem, renderClientPage, type Routes } from "./harness";

/**
 * THE INTEGRATIONS PAGE AS BOXES AND ROWS (D-1205): a row says what it holds, a connection that is
 * broken is said while its row is folded, and a link that names a part of the page opens it.
 */

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage", "calls:read_raw", "recordings:play"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

const ENDPOINT = {
  id: "0192f0aa-5555-7000-8000-000000000001",
  kind: "webhook",
  url: "https://crm.example.com/hook",
  events: ["lead.created"],
  active: true,
  paused_at: null,
  include_raw_phone: false,
  secret_fingerprint: "ab12",
  previous_secret_expires_at: null,
  created_at: "2026-12-01T09:00:00Z",
};

const CALENDAR = {
  id: "cal-1",
  kind: "google_calendar",
  label: "clinic@example.com",
  last_four: "x",
  version: 1,
  non_secret: {},
  created_at: "2026-12-01T00:00:00Z",
};

function render(over: Partial<Routes> = {}) {
  return renderClientPage(<IntegrationsPage />, {
    "/v1/me": OWNER,
    "/v1/integrations/credentials": [CALENDAR],
    ...WHATSAPP_OFF_ROUTES,
    "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
    "/v1/integrations/endpoints": [ENDPOINT],
    "/v1/integrations/deliveries": [],
    "/v1/integrations/events": { events: ["lead.created"], sheets_delivery_available: true },
    ...over,
  });
}

async function row(name: string) {
  const button = await screen.findByRole("button", { name });
  return { button, line: button.closest("section")!.firstElementChild as HTMLElement };
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/c/acme/integrations");
});

describe("the rows", () => {
  it("say what each holds, with the API keys a page of their own", async () => {
    await render();
    const { button, line } = await row("Results go to");
    await waitFor(() => expect(line.textContent).toContain("1 web address"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: /^Stop sending events to/ })).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: /^Stop sending events to/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /For developers/ }).getAttribute("href")).toBe("/c/acme/integrations/developers");
  });

  it("say while folded that a destination is paused, on it and on what it did not send", async () => {
    await render({ "/v1/integrations/endpoints": [{ ...ENDPOINT, paused_at: "2026-12-10T09:00:00Z" }] });
    expect(await within((await row("Results go to")).line).findByText("1 paused")).toBeTruthy();
    expect(await within((await row("Deliveries")).line).findByText("Paused")).toBeTruthy();
  });

  it("say while folded that a sheet has no account to be written with", async () => {
    await render({ "/v1/integrations/endpoints": [{ ...ENDPOINT, kind: "google_sheets", url: "sheet-1", secret_fingerprint: null }] });
    const { line } = await row("Results go to");
    expect(await within(line).findByText("Not connected")).toBeTruthy();
  });

  it("say that a read failed", async () => {
    await render({ "/v1/integrations/deliveries": problem(503, { title: "Unavailable" }) });
    const { line } = await row("Deliveries");
    await waitFor(() => expect(line.textContent).toContain("Did not load"));
  });
});

describe("a link to one part of the page", () => {
  it("opens it on arrival", async () => {
    window.history.replaceState(null, "", "/c/acme/integrations#keys");
    await render();
    await waitFor(async () => expect((await row("Keys")).button.getAttribute("aria-expanded")).toBe("true"));
    expect((await row("Deliveries")).button.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens it when the link is on this page", async () => {
    await render();
    const manage = await screen.findByRole("link", { name: "Connect WhatsApp" });
    expect((await row("WhatsApp number")).button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(manage);
    expect((await row("WhatsApp number")).button.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("a connected service", () => {
  it("keeps its box, and opens its accounts and their buttons under it", async () => {
    await render();
    const box = (await screen.findByText("Google Calendar")).closest("li") as HTMLElement;
    expect(within(box).getByText("Connected")).toBeTruthy();
    expect(within(box).queryByText("clinic@example.com")).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Manage Google Calendar" }));
    expect(box.textContent).toContain("clinic@example.com");
    for (const name of ["Test clinic@example.com", "Disconnect clinic@example.com", "Connect another"]) {
      expect(within(box).getByRole("button", { name })).toBeTruthy();
    }
  });
});

describe("what the folded WhatsApp row says", () => {
  it("says what would otherwise be only on a notice inside it", () => {
    const word = (over: Partial<typeof ACCOUNT>) => rowState({ ...ACCOUNT, ...over })?.text ?? null;
    expect(word({ token_state: "invalid" })).toBe("Reconnect needed");
    expect(word({ token_state: "expiring" })).toBe("Reconnect soon");
    expect(word({ last_send_error: "131049", last_send_error_at: "2026-12-10T09:00:00Z", last_delivered_at: null })).toBe("Last message failed");
    expect(word({ profile_error: "whatsapp_profile_refused" })).toBe("Details not saved");
  });
});

describe("Zapier, Make and Pabbly (D-1222)", () => {
  const LINK = "https://hooks.zapier.com/hooks/catch/123456/abcde/";

  it("connects Zapier from its own box with the link it gives, and offers a test", async () => {
    const { calls } = await render({
      "/v1/integrations/endpoints": [],
      "/v1/integrations/events": { events: ["lead.created", "call.completed"], sheets_delivery_available: true },
      "POST /v1/integrations/endpoints": { id: "ep-9", secret: "whsec_x", secret_fingerprint: "ab", url: LINK },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Connect Zapier" }));
    const drawer = await screen.findByRole("dialog", { name: "Connect Zapier" });
    // The box already said which place, so nothing asks again.
    expect(within(drawer).queryByRole("radio", { name: /Make/ })).toBeNull();
    expect(within(drawer).getByText("Start a Zap with “Webhooks by Zapier”.")).toBeTruthy();
    const box = within(drawer).getByLabelText("Your Zapier link");
    const connect = within(drawer).getByRole("button", { name: "Connect Zapier" });

    // Another service's address is said to be one, and nothing is sent.
    fireEvent.change(box, { target: { value: "https://crm.example.com/hook" } });
    fireEvent.click(connect);
    expect((await within(drawer).findByRole("alert")).textContent).toContain("This is not a link from Zapier.");
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    fireEvent.change(box, { target: { value: LINK } });
    fireEvent.click(connect);
    expect(await screen.findByText("Zapier is connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send a test" })).toBeTruthy();
    // Zapier checks no signature, so nobody is asked to save a secret for it.
    expect(screen.queryByText("Your signing secret")).toBeNull();
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/integrations/endpoints");
    expect(JSON.parse(sent!.body!)).toMatchObject({ url: LINK, events: ["lead.created", "call.completed"] });
  });

  it("names a connected one in its box, in the list and on the folded row", async () => {
    await render({ "/v1/integrations/endpoints": [{ ...ENDPOINT, url: LINK }] });
    const manage = await screen.findByRole("link", { name: "Manage Zapier" });
    expect(manage.getAttribute("href")).toBe("#send-results");
    expect(screen.queryByRole("button", { name: "Connect Zapier" })).toBeNull();
    expect(screen.getByRole("button", { name: "Connect Make" })).toBeTruthy();
    const { button, line } = await row("Results go to");
    expect(line.textContent).toContain("Zapier");
    fireEvent.click(button);
    const list = screen.getByRole("list", { name: "Your destinations" });
    fireEvent.click(within(list).getByRole("button", { name: /^About what is sent to / }));
    expect(list.textContent).toContain("What happens next is set in Zapier");
  });

  it("tells a link's service by its host alone", () => {
    expect(automationOf("https://hook.eu1.make.com/abc")?.kind).toBe("make");
    expect(automationOf("https://connect.pabbly.com/x")?.kind).toBe("pabbly");
    expect(automationOf("https://notzapier.com/x")).toBeNull();
    expect(automationOf("https://crm.example.com/?to=zapier.com")).toBeNull();
    expect(automationOf("not a link")).toBeNull();
  });

  it("offers every place results can go while there is none yet", async () => {
    await render({ "/v1/integrations/endpoints": [] });
    expect(await screen.findByText("Send your leads and call results to:")).toBeTruthy();
    for (const name of ["Google Sheet", "Zapier", "Make", "Pabbly Connect", "LeadSquared", "Your own system"]) {
      expect(screen.getByRole("button", { name, hidden: true })).toBeTruthy();
    }
  });
});
