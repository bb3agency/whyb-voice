/**
 * An agent checking public facts on a call (D-1164): the owner's one switch and what it says, and
 * the operator's panel over the settings.
 */

import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PublicLookupsPanel } from "@/app/admin/ops/PublicLookupsPanel";
import { Actions } from "@/app/c/[slug]/agents/actions/Actions";
import type { PublicLookups, PublicLookupsState } from "@/lib/api/publicLookups";
import { useClientSession } from "@/lib/api/session";

import { noneReady } from "./fixtures/actions";
import { OWNER_ME } from "./fixtures/sharedReads";
import { renderAdminPage, renderClientPage } from "./harness";

type RouteTable = Parameters<typeof renderClientPage>[1];
const PATH = "/v1/agents/agent-1/public-lookups";

const READY: PublicLookups = {
  enabled: false,
  available: true,
  web: true,
  weather: true,
  per_call: 2,
  per_month: 300,
  used_this_month: 14,
};

const STATE: PublicLookupsState = {
  enabled: true,
  web_ready: true,
  weather_ready: true,
  test_accounts: 0,
  engine_offers_it: true,
  missing: [],
  month: "2026-12",
  web_lookups: 212,
  weather_lookups: 340,
  web_cost_inr: "101.7600",
  month_cap_inr: "1000.00",
  cap_reached: false,
  weather_plan_inr: "2755.00",
};

function Page() {
  return <Actions agentId="agent-1" agentName="Varsha" session={useClientSession()} />;
}

function routes(lookups: PublicLookups, over: RouteTable = {}): RouteTable {
  return {
    "/v1/me": OWNER_ME,
    "/v1/integrations/credentials": [],
    "/v1/integrations/connections/status": { google_calendar: true, google_sheets: true, zoho_crm: true, hubspot: true },
    "/v1/agents/agent-1/actions": { ...noneReady, api_actions_enabled: true, calendar_available: true, tools: [] },
    [`GET ${PATH}`]: lookups,
    ...over,
  };
}

describe("the owner's switch", () => {
  it("says its limits and that it costs nothing, and switches with one press", async () => {
    const { calls } = await renderClientPage(
      <Page />,
      routes(READY, { [`PUT ${PATH}`]: { ...READY, enabled: true } }),
    );
    const on = await screen.findByRole("switch", { name: /Check the weather and the web for callers/ });
    expect(screen.getByText("14 of 300 used this month by all your agents.")).toBeTruthy();
    fireEvent.click(on);
    await waitFor(() => expect((on as HTMLInputElement).checked).toBe(true));
    expect(calls.find((call) => call.method === "PUT")?.body).toBe(JSON.stringify({ enabled: true }));
  });

  it("is not there for an account that cannot use it", async () => {
    await renderClientPage(<Page />, routes({ ...READY, available: false }));
    await screen.findByText("After a call, follow up");
    expect(screen.queryByRole("switch", { name: /Check/ })).toBeNull();
  });

  it("stays to be switched off when it stopped being available", async () => {
    await renderClientPage(<Page />, routes({ ...READY, available: false, enabled: true }));
    const on = await screen.findByRole("switch", { name: /Check live information/ });
    expect((on as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText(/Not working just now/)).toBeTruthy();
  });

  it("names no company", async () => {
    const { container } = await renderClientPage(<Page />, routes(READY));
    await screen.findByRole("switch", { name: /Check the weather/ });
    fireEvent.click(screen.getByRole("button", { name: "About live information" }));
    await screen.findByText(/No extra charge/);
    expect(container.textContent).not.toMatch(/brave|meteo/i);
  });
});

describe("the operator's panel", () => {
  const show = (state: PublicLookupsState) =>
    renderAdminPage(<PublicLookupsPanel access={{ allowed: true, reason: null }} />, {
      "/v1/ops/public-lookups": state,
    });

  it("shows the month's use, its cost and where it stops", async () => {
    show(STATE);
    expect(await screen.findByText("₹101.76")).toBeTruthy();
    expect(screen.getByText(/Stops at ₹1,000/)).toBeTruthy();
    expect(screen.getByText("On for every client")).toBeTruthy();
    expect(screen.getByText("340")).toBeTruthy();
  });

  it("lists what is missing, and says when it stopped itself", async () => {
    show({ ...STATE, enabled: false, missing: ["Record that clients have been told."], cap_reached: true });
    expect(await screen.findByText("Record that clients have been told.")).toBeTruthy();
    expect(screen.getByText("Stopped at the limit")).toBeTruthy();
  });
});
