import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import DevelopersPage from "@/app/c/[slug]/integrations/developers/page";
import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import { FindByMeaning } from "@/app/c/[slug]/knowledge/KnowledgeNotices";
import { AddCallLine } from "@/app/c/[slug]/phone-number/AddCallLine";
import { useClientRealm } from "@/lib/api/session";

import { problem, renderClientPage } from "./harness";
import { WHATSAPP_OFF_ROUTES } from "./fixtures/whatsapp";
import { everyRowOpen } from "./rows";

everyRowOpen();

/**
 * An operator viewing an account (D-22) moves between Integrations and its API keys screen
 * without losing the view: a link that drops `view=admin` lands on a page that builds a
 * CLIENT session the operator does not hold, and the client sign-in follows.
 */

const OPERATOR = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage"],
  impersonating: true,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

function AddCallLineInSession() {
  return <AddCallLine session={useClientRealm().session} />;
}

function viewAs(link: HTMLElement): string | null {
  return new URL(link.getAttribute("href") ?? "", "https://app.whybvoice.com").searchParams.get("view");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/c/acme/integrations?view=admin");
});

describe("integrations links in an operator's view-as session", () => {
  it("keeps the view on the way to the API keys", async () => {
    await renderClientPage(<IntegrationsPage />, {
      "/v1/me": OPERATOR,
      "/v1/integrations/credentials": [],
      ...WHATSAPP_OFF_ROUTES,
      "/v1/integrations/connections/status": {
        google_calendar: false,
        google_sheets: false,
        zoho_crm: false,
        hubspot: false,
      },
      "/v1/integrations/endpoints": [],
      "/v1/integrations/deliveries": [],
      "/v1/integrations/events": { events: ["call.completed"], sheets_delivery_available: false },
    });
    const link = await screen.findByRole("link", { name: /^For developers/ });
    expect(viewAs(link)).toBe("admin");
  });

  it("keeps the view on the way back from the API keys", async () => {
    await renderClientPage(<DevelopersPage />, {
      "/v1/me": OPERATOR,
      "/v1/api-keys": { keys: [], api_versions: [], grantable_scopes: [] },
      "/v1/api-keys/activity": { requests: [] },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Show it/ }));
    for (const name of ["Integrations", "Webhooks"]) {
      const link = await screen.findByRole("link", { name });
      expect(viewAs(link), name).toBe("admin");
    }
  });
});

/** Routes the server gives to the client signed in as themselves (`realm="client"`): an operator
 *  holds the permission, and the press could only be refused. */
describe("what stays the client's in an operator's view-as session", () => {
  it("holds sending results somewhere, with why", async () => {
    await renderClientPage(<IntegrationsPage />, {
      "/v1/me": OPERATOR,
      "/v1/integrations/credentials": [],
      ...WHATSAPP_OFF_ROUTES,
      "/v1/integrations/connections/status": {
        google_calendar: false,
        google_sheets: false,
        zoho_crm: false,
        hubspot: false,
      },
      "/v1/integrations/endpoints": [],
      "/v1/integrations/deliveries": [],
      "/v1/integrations/events": { events: ["call.completed"], sheets_delivery_available: false },
    });
    const add = await screen.findByRole("button", { name: "Send results somewhere" });
    await waitFor(() => expect(add.getAttribute("title")).toMatch(/^This stays with the client, so you cannot change where results go/));
    expect(add.hasAttribute("disabled")).toBe(true);
  });

  it("shows the API keys, and offers to make, renew or stop none", async () => {
    await renderClientPage(<DevelopersPage />, {
      "/v1/me": OPERATOR,
      "/v1/api-keys": { keys: [], api_versions: [], grantable_scopes: [] },
      "/v1/api-keys/activity": { requests: [] },
    });
    expect(await screen.findByText(/^This stays with the client, so you cannot make or stop API keys/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make a key" })).toBeNull();
  });

  it("asks nothing about Pip, which an operator has no part in here", async () => {
    const { calls } = await renderClientPage(<FindByMeaning />, {
      "/v1/me": OPERATOR,
      "/v1/copilot/consent": problem(403, { title: "Not available in a view-as session" }),
    });
    await act(async () => {});
    expect(calls.filter((call) => call.path === "/v1/copilot/consent")).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("holds adding calls at once", async () => {
    await renderClientPage(<AddCallLineInSession />, {
      "/v1/me": OPERATOR,
      "/v1/call-lines": {
        call_lines: 2, max_lines: 10, self_serve_up_to: 5, on_trial: false, extra_line_inr_per_month: "500.0000", calls_on_now: 0, request: null,
      },
    });
    const add = await screen.findByRole("button", { name: /^Add a line/ });
    await waitFor(() => expect(add.getAttribute("title")).toMatch(/^This stays with the client/));
    expect(add.hasAttribute("disabled")).toBe(true);
  });
});

describe("the API keys screen for someone who is not the owner", () => {
  it("says who can open it once, and asks for nothing the server refuses", async () => {
    window.history.replaceState(null, "", "/c/acme/integrations/developers");
    const { calls } = await renderClientPage(<DevelopersPage />, {
      "/v1/me": { ...OPERATOR, role: "staff", permissions: ["org:read"], impersonating: false },
    });
    expect(await screen.findByText("Only an account owner can make or stop API keys.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.filter((call) => call.path.startsWith("/v1/api-keys"))).toEqual([]);
  });
});
