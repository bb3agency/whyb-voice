import { fireEvent, render as renderPlain, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import IntegrationsPage from "@/app/c/[slug]/integrations/page";
import { AuthHeading } from "@/components/authPage";

import { problem, renderClientPage, type Routes } from "./harness";
import { WHATSAPP_OFF_ROUTES } from "./fixtures/whatsapp";
import { everyRowOpen } from "./rows";

everyRowOpen();

/**
 * What the Integrations screen shows around its lists: one question per service row, a
 * named failure in every panel whose read failed, one refusal per failed card, and no
 * filters over a log that has nothing to filter.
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

function render(over: Partial<Routes> = {}) {
  return renderClientPage(<IntegrationsPage />, {
    "/v1/me": OWNER,
    "/v1/integrations/credentials": [],
    ...WHATSAPP_OFF_ROUTES,
    "/v1/integrations/connections/status": {
      google_calendar: false,
      google_sheets: true,
      zoho_crm: true,
      hubspot: false,
    },
    "/v1/integrations/endpoints": [ENDPOINT],
    "/v1/integrations/deliveries": [],
    "/v1/integrations/events": { events: ["lead.created"], sheets_delivery_available: true },
    ...over,
  });
}

const FAILED = problem(503, { title: "Unavailable", detail: "Try again." });

describe("the accounts list", () => {
  it("offers to connect only a service that is on, and asks us for the others", async () => {
    await render();
    const list = (await screen.findByText("Google Calendar")).closest("ul");
    expect(list).not.toBeNull();
    const rows = within(list as HTMLElement).getAllByRole("listitem");
    const offered = rows.map((row) => within(row).queryAllByRole("button", { name: /^Connect / }).map((b) => b.getAttribute("aria-label")));
    // WhatsApp, first, is a link: its button opens its own row. A box whose service is off, and the last one, ask us.
    expect(offered).toEqual([[], [], ["Connect Google Sheets"], ["Connect Zoho CRM"], [], ["Connect Zapier"], ["Connect Make"], ["Connect Pabbly Connect"], []]);
    expect(within(rows[0]!).getByRole("link", { name: "Connect WhatsApp" }).getAttribute("href")).toBe("#whatsapp");
    expect(within(rows[1]!).getByText("Not available yet")).toBeTruthy();
    // What we do in the account is behind its (i).
    fireEvent.click(within(rows[2]!).getByRole("button", { name: "About Google Sheets" }));
    expect(await screen.findByText(/We open only the sheets you pick/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Ask us for / }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Ask us for Google Calendar",
      "Ask us for HubSpot",
      "Ask us for another service",
    ]);
  });
});

describe("the keys panel", () => {
  it("names a failed read instead of standing empty", async () => {
    await render({ "/v1/integrations/credentials": FAILED });
    expect(await screen.findByText("Your keys did not load.")).toBeTruthy();
    expect(screen.queryByText("No keys yet.")).toBeNull();
  });
});

describe("send results to", () => {
  it("says a failure once when the destinations and the event list both fail", async () => {
    await render({ "/v1/integrations/endpoints": FAILED, "/v1/integrations/events": FAILED });
    const card = (await screen.findByRole("heading", { name: "Results go to" })).closest("section");
    expect(card).not.toBeNull();
    await within(card as HTMLElement).findByText("Try again.");
    expect(within(card as HTMLElement).getAllByText("Try again.")).toHaveLength(1);
  });
});

describe("recent deliveries", () => {
  it("shows no filters while there is no destination to filter by", async () => {
    await render({ "/v1/integrations/endpoints": [] });
    expect(await screen.findByText("Nothing sent yet.")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
  });

  it("keeps the filters once a destination exists", async () => {
    await render();
    expect(await screen.findByRole("combobox", { name: "Result" })).toBeTruthy();
  });
});

describe("a link to what one place missed", () => {
  const path = `/v1/integrations/deliveries?endpoint_id=${ENDPOINT.id}&status=failed&limit=200`;
  const missed = Array.from({ length: 5 }, (_, at) => ({
    id: `d${at}`,
    event_type: "lead.created",
    status: "failed",
    attempts: 8,
    first_at: "2026-12-29T09:00:00Z",
    last_at: "2026-12-30T09:00:00Z",
    payload_stored: true,
    next_attempt_at: null,
    resendable: true,
    is_test: false,
    endpoint_id: ENDPOINT.id,
    why: "Your endpoint answered HTTP 503 each time (we tried 8 times).",
  }));
  afterEach(() => window.history.replaceState(null, "", window.location.pathname));

  it("opens the log on every one of them, from Needs attention", async () => {
    window.history.replaceState(null, "", `#missed-${ENDPOINT.id}`);
    await render({ [path]: missed });
    const log = await screen.findByRole("list", { name: "Delivery log" });
    expect(within(log).getAllByRole("button", { name: /^Send again/ })).toHaveLength(5);
    // A reload must not undo a filter chosen since.
    await waitFor(() => expect(window.location.hash).toBe("#deliveries"));
  });

  it("opens it from the bell too, on the page itself", async () => {
    await render({ [path]: missed });
    await screen.findByRole("combobox", { name: "Result" });
    renderPlain(
      <a href={`${window.location.pathname}#missed-${ENDPOINT.id}`} onClick={(event) => event.preventDefault()}>
        5 updates did not reach your system
      </a>,
    );
    fireEvent.click(screen.getByText("5 updates did not reach your system"));
    const log = await screen.findByRole("list", { name: "Delivery log" });
    expect(within(log).getAllByRole("button", { name: /^Send again/ })).toHaveLength(5);
  });
});

describe("an auth heading", () => {
  it("keeps a hyphenated word on one line without changing the words", () => {
    renderPlain(<AuthHeading title="Google sign-in was cancelled" />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Google sign-in was cancelled");
    expect(within(heading).getByText("sign-in").className).toContain("whitespace-nowrap");
  });
});
