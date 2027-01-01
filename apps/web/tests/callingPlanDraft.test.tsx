import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import LeadSourcesPage from "@/app/c/[slug]/lead-sources/page";

import { LEAD_CALLING_DEFAULT, LEAD_CALLING_ROUTES } from "./fixtures/leadCalling";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import { problem, renderClientPage, stillLoading } from "./harness";
import { askedFor } from "./fixtures/dates";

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
        [`/v1/analytics/speed-to-lead?${askedFor(30)}`]: stillLoading(),
        "/v1/lead-sources/activity?limit=50": { items: [] },
        "/v1/lead-sources": { items: [] },
        "/v1/agents": [],
        "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
        ...LEAD_CALLING_ROUTES,
        "/v1/lead-calling": () => plan,
      },
      "acme",
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change when we call" }));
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

  it("names the plan the change began from, and puts it onto somebody else's", async () => {
    const theirs = { ...LEAD_CALLING_DEFAULT, digest: "plan-2", hours_end: "19:00:00", holidays: ["2027-01-26"] };
    let plan: unknown = LEAD_CALLING_DEFAULT;
    let refused = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { calls } = await renderClientPage(
      <LeadSourcesPage />,
      {
        "/v1/me": OWNER,
        [`/v1/analytics/speed-to-lead?${askedFor(30)}`]: stillLoading(),
        "/v1/lead-sources/activity?limit=50": { items: [] },
        "/v1/lead-sources": { items: [] },
        "/v1/agents": [],
        "/v1/lead-fields": LEAD_FIELDS_CORE_ONLY,
        ...LEAD_CALLING_ROUTES,
        "/v1/lead-calling": () => plan,
        "PUT /v1/lead-calling": () => {
          if (refused) return { ...theirs, digest: "plan-3", hours_start: "10:00:00" };
          refused = true;
          return problem(409, {
            type: "https://whybvoice.com/problems/lead_calling_changed_elsewhere",
            title: "Conflict",
            status: 409,
            kind: "conflict",
            detail: "Someone else changed these calling settings while you were editing.",
          });
        },
      },
      "acme",
      client,
    );
    const puts = () => calls.filter((c) => c.method === "PUT").map((c) => JSON.parse(c.body ?? "{}"));
    fireEvent.click(await screen.findByRole("button", { name: "Change when we call" }));
    const start = (await screen.findByLabelText("Start calling at")) as HTMLSelectElement;
    fireEvent.change(start, { target: { value: "10:00" } });
    // Somebody else saves, and this screen reads the plan again behind the change.
    plan = theirs;
    await act(async () => void (await client.invalidateQueries({ queryKey: ["lead-calling"] })));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone else changed these calling settings/)).toBeTruthy();
    expect(puts()[0].expected_digest).toBe("plan-1");

    fireEvent.click(screen.getByRole("button", { name: "Load the latest" }));
    await waitFor(() => expect((screen.getByLabelText("Stop calling at") as HTMLSelectElement).value).toBe("19:00"));
    expect(start.value).toBe("10:00");
    fireEvent.click(screen.getByRole("button", { name: /^(Save|Try again)$/ }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({
      hours_start: "10:00",
      hours_end: "19:00",
      holidays: ["2027-01-26"],
      expected_digest: "plan-2",
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull());
  });
});
