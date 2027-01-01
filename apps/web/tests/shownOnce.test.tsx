import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import DevelopersPage from "@/app/c/[slug]/integrations/developers/page";
import LeadSourcesPage from "@/app/c/[slug]/lead-sources/page";

import { LEAD_CALLING_ROUTES } from "./fixtures/leadCalling";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import { WHATSAPP_OFF_ROUTES } from "./fixtures/whatsapp";
import { noReply, renderClientPage, stillLoading } from "./harness";
import { everyRowOpen } from "./rows";
import { askedFor } from "./fixtures/dates";

everyRowOpen();

/**
 * A key or a signing secret is shown once, in the answer to the press that made it. Closing
 * the drawer while that answer was on its way made the key and lost it: it worked for whoever
 * had it, which was nobody.
 */

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["agents:read", "calls:read", "leads:read", "org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Traders", slug: "acme", status: "active" },
};

/** A route whose answer the test gives when it is ready. */
function held() {
  let give: (body: unknown) => void = () => undefined;
  return {
    route: () => new Promise((resolve) => (give = resolve)),
    answer: (body: unknown) => act(async () => give(body)),
  };
}

/** Every way out of the drawer, pressed while its save is being sent. */
async function tryToLeave(): Promise<void> {
  const drawer = screen.getByRole("dialog");
  await waitFor(() =>
    expect((within(drawer).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true),
  );
  fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
  fireEvent.keyDown(drawer, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
}

describe("what is shown once is never lost", () => {
  it("an API key: the drawer stays until the key is on screen", async () => {
    const make = held();
    await renderClientPage(<DevelopersPage />, {
      "/v1/me": OWNER,
      "/v1/agents": [],
      "/v1/api-keys": { keys: [], api_versions: [], grantable_scopes: [] },
      "/v1/api-keys/activity": { requests: [] },
      "POST /v1/api-keys": make.route,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Make a key" }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Website" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the key" }));
    await tryToLeave();
    await make.answer({ key: { id: "k1", name: "Website" }, secret: "whyb_live_onlyonce" });
    expect(await screen.findByText("whyb_live_onlyonce")).toBeTruthy();
  });

  it("a destination's signing secret: neither closing nor another kind takes it away", async () => {
    const make = held();
    await renderClientPage(<IntegrationsPage />, {
      "/v1/me": OWNER,
      "/v1/integrations/credentials": [],
      ...WHATSAPP_OFF_ROUTES,
      "/v1/integrations/connections/status": { google_calendar: false, zoho_crm: false, hubspot: false, sheets_share_with: null },
      "/v1/integrations/endpoints": [],
      "/v1/integrations/events": { events: ["lead.created"], sheets_delivery_available: false },
      "/v1/integrations/deliveries": [],
      "POST /v1/integrations/endpoints": make.route,
    });
    const add = await screen.findByRole("button", { name: "Send results somewhere" });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
    fireEvent.click(await screen.findByRole("radio", { name: /Your own system/ }));
    fireEvent.change(await screen.findByLabelText("Where should we send them?"), {
      target: { value: "https://crm.example/hook" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send to this address" }));
    await tryToLeave();
    expect((screen.getByRole("radio", { name: /LeadSquared/ }) as HTMLInputElement).disabled).toBe(true);
    await make.answer({ id: "e1", secret: "whsec_onlyonce" });
    expect(await screen.findByText("whsec_onlyonce")).toBeTruthy();
  });

  it("a lead source's secret: the drawer stays, and a reload asks first until it is copied", async () => {
    const make = held();
    await renderClientPage(<LeadSourcesPage />, {
      "/v1/me": OWNER,
      [`/v1/analytics/speed-to-lead?${askedFor(30)}`]: stillLoading(),
      "/v1/lead-sources/activity?limit=50": { items: [] },
      "/v1/lead-sources": { items: [] },
      "POST /v1/lead-sources": make.route,
      "/v1/agents": [],
      "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
      ...LEAD_CALLING_ROUTES,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add your first source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save source" }));
    await tryToLeave();
    await make.answer({
      id: "s1",
      source: "website_form",
      ingest_path: "/hooks/v1/ingest/s1",
      secret: "source_onlyonce",
      secret_header: "X-Ingest-Secret",
    });
    expect(await screen.findByText("source_onlyonce")).toBeTruthy();
    const reload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);
  });

  it("says what to do when no answer came, so that nobody makes a second key", async () => {
    await renderClientPage(<DevelopersPage />, {
      "/v1/me": OWNER,
      "/v1/agents": [],
      "/v1/api-keys": { keys: [], api_versions: [], grantable_scopes: [] },
      "/v1/api-keys/activity": { requests: [] },
      "POST /v1/api-keys": noReply(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Make a key" }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Website" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the key" }));
    expect(await screen.findByText(/revoke it and make another/)).toBeTruthy();
    // Answered, though not with a key: the drawer can be closed again.
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
