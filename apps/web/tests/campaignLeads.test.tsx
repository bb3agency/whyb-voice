import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { Lead, LeadList } from "@/lib/api/leads";

import { FIXTURE_CAMPAIGN_ID, campaignPage, detailRoutes, progressFixture, resultsFixture } from "./campaignFixtures";
import { csv, renderClientPage, stubDownloads, type ApiCall, type Routes } from "./harness";

/** The Leads tab on a campaign's page (D-1310): the account's own list, held to one campaign. */

const PATH = "/v1/leads/search";
const LAUNCHED = { status: "running" as const, launched_at: "2026-12-14T04:30:00Z", total: 25 };

const COLUMNS: LeadList["columns"] = [
  { key: "name", label: "Name", kind: "fixed", type: "text" },
  { key: "phone", label: "Phone", kind: "fixed", type: "text" },
  { key: "status", label: "Stage", kind: "fixed", type: "text" },
  { key: "owner", label: "Owner", kind: "fixed", type: "text" },
  { key: "crop", label: "Crop", kind: "extraction", type: "text" },
  { key: "created_at", label: "Created", kind: "fixed", type: "date" },
];

const PERSON: Lead = {
  id: "lead-a",
  name: "Ramesh Kumar",
  phone_e164: "+919800000001",
  status: "interested",
  source: "campaign",
  status_set_by: "system",
  data: { crop: "Cotton" },
  schema_version: 1,
  call_count: 1,
  is_repeat_caller: false,
  last_call_id: null,
  created_at: "2026-12-20T06:00:00Z",
  updated_at: "2026-12-20T06:30:00Z",
  assigned_to: null,
  assigned_to_name: null,
};

const list = (items: Lead[]): LeadList => ({
  items,
  columns: COLUMNS,
  available_columns: COLUMNS,
  dropped_column_keys: [],
  total: items.length,
  limit: 100,
  offset: 0,
  status_counts_matching_search: { new: 0, contacted: 0, interested: items.length, hot: 0, won: 0, lost: 0 },
  semantic_truncated: false,
});

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage", "leads:read", "leads:write", "leads:dispatch", "calls:read", "calls:read_raw", "calls:place"],
  impersonating: false,
  organization: { id: "t1", name: "Acme", slug: "acme" },
};

const routes = (over: Routes = {}): Routes => ({
  "/v1/me": ME,
  ...detailRoutes(),
  "/v1/campaigns/numbers": [],
  "/v1/campaigns/templates": [],
  [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}`]: progressFixture(LAUNCHED),
  [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/launch-check`]: { ready: true, blockers: [] },
  [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/results`]: resultsFixture({ leads: 25, interested_leads: 1 }),
  "/v1/agents": [],
  "/v1/members": [],
  "/v1/leads/views": { items: [] },
  "/v1/leads/facets": { facets: [], omitted_field_count: 0 },
  "/v1/lead-fields": { need_key: "need", fields: [], jobs: [] },
  [`POST ${PATH}`]: list([PERSON]),
  "POST /v1/leads/export.csv": csv("Name,Phone"),
  ...over,
});

const asked = (calls: ApiCall[], path = PATH) =>
  calls.filter((call) => call.path === path && call.body).map((call) => JSON.parse(String(call.body)) as Record<string, unknown>);

async function openLeads(over: Routes = {}) {
  const page = await renderClientPage(campaignPage(), routes(over));
  fireEvent.click(await screen.findByRole("tab", { name: /^Leads/ }));
  return page;
}

stubDownloads();

describe("the Leads tab of a campaign", () => {
  beforeEach(() => window.history.replaceState(null, "", `/c/acme/campaigns/${FIXTURE_CAMPAIGN_ID}`));

  it("shows this campaign's leads with what it notes, and counts them on the tab", async () => {
    const { calls } = await openLeads();
    expect(screen.getByRole("tab", { name: "Leads 1" })).toBeTruthy();
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ramesh Kumar")).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: /Crop/ })).toBeTruthy();
    expect(within(table).getByText("Cotton")).toBeTruthy();
    // The columns every account has and this list does not need stay in Choose columns.
    expect(within(table).queryByRole("columnheader", { name: /Owner/ })).toBeNull();
    expect(asked(calls)[0]).toMatchObject({ campaign_id: FIXTURE_CAMPAIGN_ID, leads_only: true });
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("leads");
  });

  it("shows everyone it called when asked, still this campaign's only", async () => {
    const { calls } = await openLeads();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("radio", { name: /^Everyone called/ }));
    await waitFor(() => expect(asked(calls).at(-1)?.leads_only).toBeUndefined());
    expect(asked(calls).at(-1)?.campaign_id).toBe(FIXTURE_CAMPAIGN_ID);
  });

  it("downloads exactly the rows on screen, with every column", async () => {
    const { calls } = await openLeads();
    await screen.findByRole("table");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    });
    await waitFor(() => expect(asked(calls, "/v1/leads/export.csv")).toHaveLength(1));
    expect(asked(calls, "/v1/leads/export.csv")[0]).toEqual({ campaign_id: FIXTURE_CAMPAIGN_ID, leads_only: true });
  });

  it("says when there are none yet, with the way to everyone it called", async () => {
    const { calls } = await openLeads({
      [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/results`]: resultsFixture({ leads: 25, interested_leads: 0 }),
      [`POST ${PATH}`]: list([]),
    });
    expect(await screen.findByText("No leads from this campaign yet.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Download CSV" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "See everyone it called" }));
    await waitFor(() => expect(asked(calls).at(-1)?.leads_only).toBeUndefined());
  });
});
