import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import LeadSourcesPage from "@/app/c/[slug]/lead-sources/page";

import { LEAD_CALLING_DEFAULT, LEAD_CALLING_ROUTES } from "./fixtures/leadCalling";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import { renderClientPage, stillLoading } from "./harness";

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["agents:read", "calls:read", "leads:read", "org:read", "org:manage"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Traders", slug: "acme", status: "active" },
};

describe("the calling plan being changed", () => {
  it("keeps the new hours when the plan's own read changes for another reason", async () => {
    // A Follow-up paused elsewhere arrives in the same answer, and used to put the saved hours back.
    let plan: unknown = LEAD_CALLING_DEFAULT;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await renderClientPage(
      <LeadSourcesPage />,
      {
        "/v1/me": OWNER,
        "/v1/analytics/speed-to-lead?period=7d": stillLoading(),
        "/v1/lead-sources/activity": { items: [] },
        "/v1/lead-sources": { items: [] },
        "/v1/agents": [],
        "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
        ...LEAD_CALLING_ROUTES,
        "/v1/lead-calling": () => plan,
      },
      "acme",
      client,
    );
    const start = (await screen.findByLabelText("Start calling at")) as HTMLSelectElement;
    fireEvent.change(start, { target: { value: "10:00" } });
    plan = {
      ...LEAD_CALLING_DEFAULT,
      new_leads_follow_up: { ...LEAD_CALLING_DEFAULT.new_leads_follow_up, status: "paused" },
    };
    await act(async () => void client.invalidateQueries());
    expect(await screen.findByText("Call new leads is paused")).toBeTruthy();
    expect(start.value).toBe("10:00");
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeTruthy();
  });
});
