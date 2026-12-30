import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import { lastCallWords } from "@/app/admin/lastCall";
import AdminClientsPage from "@/app/admin/page";
import TenantActivityPage from "@/app/admin/tenants/[tenantId]/activity/page";
import { ACTOR_LABELS } from "@/lib/api/adminAccount";
import { actionWords } from "@/app/admin/tenants/[tenantId]/activity/ActivityScreen";
import TenantReadinessPage from "@/app/admin/tenants/[tenantId]/readiness/page";
import type { TenantSummary } from "@/lib/api/admin";
import type { ActivityEntry, ReadinessRow } from "@/lib/api/adminAccount";

import { problem, renderAdminPage, stillLoading, type Routes } from "./harness";
import { NO_UNFINISHED } from "./businessProfileFixture";

/** A pager button that cannot be pressed: spinning (`aria-disabled`) or at the list's edge
 * (`disabled`). */
function held(button: HTMLElement): boolean {
  return (button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true";
}
import { renderAdminRoute, routeParams } from "./adminRoute";

/**
 * THE THREE OPERATOR SURFACES FOR ONE CLIENT ACCOUNT: the roster, what is holding an
 * account up, and what has been done to it.
 *
 * What each test pins is the decision that is OURS rather than the server's, because the
 * server's own answers are pinned on its side (`tests/admin_account_management_test.py`):
 *
 * 1. **The directory is a window, and it must say so.** Every count on a paged screen is
 *    a chance to describe 25 rows as if they were a platform. The header, the pager and
 *    the two empty states are the three places that can go wrong, and each is asserted
 *    against a page whose total is deliberately larger than its rows.
 * 2. **Narrowing returns to the first page.** A filter applied while on page four asks
 *    for rows that the narrowed set does not have, and the operator is shown an empty
 *    table over a count that says otherwise.
 * 3. **Readiness is grouped by WHOSE MOVE, because that is the decision being made.**
 *    Not by severity — there is none, every row is blocking.
 * 4. **An act done through view-as is marked.** D-587 lets an operator change a client's
 *    account from inside the client's console; a trail that rendered those the same as
 *    the client's own acts would answer "did they do this or did we" wrongly.
 */

const TENANT = "0192f0aa-7777-7000-8000-00000000ad01";
const DIRECTORY = "/v1/admin/tenants";
const READINESS = `/v1/admin/tenants/${TENANT}/readiness`;
const ACTIVITY = `/v1/admin/tenants/${TENANT}/activity`;

const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-00000000ad02",
  role: "operator",
  permissions: ["org:read", "admin:tenants"],
};

function tenant(over: Partial<TenantSummary> = {}): TenantSummary {
  return {
    id: TENANT,
    name: "Sri Traders",
    slug: "sri-traders",
    status: "active",
    plan_tier: "prepaid",
    vertical_template: "clinic",
    live_agents: 1,
    calls_7d: 4,
    leads: 9,
    last_call_at: null,
    holds: [],
    capped: false,
    ...over,
  };
}

function page(rows: TenantSummary[], total = rows.length, offset = 0) {
  return { rows, total, limit: 25, offset };
}

function readinessRow(over: Partial<ReadinessRow> = {}): ReadinessRow {
  return {
    rule: "kyc_missing",
    title: "Identity not verified",
    reason: "This account has no verification on file.",
    actor: "whyb",
    next_step: "Record the verification on the Identity screen.",
    ...over,
  };
}

function entry(over: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: "0192f0aa-7777-7000-8000-00000000ae01",
    at: "2026-09-19T06:30:00Z",
    action: "admin.plan_tier_changed",
    object_type: "organization",
    object_id: TENANT,
    actor_type: "admin",
    actor_id: ME.user_id,
    actor_label: "Ops Anand",
    via_grant_id: null,
    reason: null,
    ...over,
  };
}

const READINESS_ROUTES: Routes = {
  [ADMIN_ME_PATH]: ME,
  [`/v1/admin/tenants/${TENANT}`]: tenant(),
};

describe("the client directory scales", () => {
  it("comes back to the filter it was left on", async () => {
    const routes = { [ADMIN_ME_PATH]: ME, "/v1/admin/onboarding/unfinished": NO_UNFINISHED, [DIRECTORY]: page([tenant()]), [`${DIRECTORY}?status=suspended`]: page([tenant()]) };
    const first = renderAdminPage(<AdminClientsPage />, routes);
    fireEvent.click(await screen.findByRole("button", { name: "Suspended" }));
    first.unmount();
    const { calls } = renderAdminPage(<AdminClientsPage />, routes);
    expect((await screen.findByRole("button", { name: "Suspended" })).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(calls.some((call) => call.path.includes("status=suspended"))).toBe(true));
  });

  it("prints the matching total rather than the size of the page", async () => {
    const { container } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
    });

    await screen.findByText(/Sri Traders/);
    // The number an operator reads back on a call. 312, not 1.
    expect(container.textContent).toContain("Showing 1–1 of 312");
  });

  it("asks the server for the next page rather than slicing one it already has", async () => {
    const { calls } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
      [`${DIRECTORY}?offset=25&limit=25`]: page([tenant({ name: "Next Page Motors" })], 312, 25),
    });

    const next = await screen.findByRole("button", { name: /Next/ });
    fireEvent.click(next);

    await screen.findByText(/Next Page Motors/);
    expect(calls.some((call) => call.path.includes("offset=25"))).toBe(true);
  });

  it("marks the page it is leaving as loading and holds the pager until the next arrives", async () => {
    const { container } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
      [`${DIRECTORY}?offset=25&limit=25`]: stillLoading(),
    });

    fireEvent.click(await screen.findByRole("button", { name: /Next/ }));

    await waitFor(() => expect(container.textContent).toContain("Loading…"));
    // The rows of page one stay readable, marked as about to change, not presented as page two.
    expect(screen.getByText(/Sri Traders/).closest("[aria-busy='true']")).not.toBeNull();
    expect(held(screen.getByRole("button", { name: /Next/ }))).toBe(true);
    expect(held(screen.getByRole("button", { name: /Previous/ }))).toBe(true);
  });

  it("keeps what the one line does not say in the row's menu", async () => {
    renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([
        tenant({
          // 20:00 UTC on 2 Nov is already 3 Nov in India. It is what newest-first orders by.
          created_at: "2026-11-02T20:00:00Z",
          last_call_at: "2026-11-05T05:00:00Z",
          credit_inr: "3240.00",
          minutes_left: [
            { voice_tier: "clear", label: "Clear", minutes: 720 },
            { voice_tier: "studio", label: "Studio", minutes: 540 },
          ],
        }),
      ]),
    });

    expect(await screen.findByText("₹3,240")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More actions for Sri Traders" }));
    const menu = await screen.findByRole("menu");
    expect(menu.textContent?.replace("\u00a0", " ")).toContain("Clinic or health. Added 3 Nov 2026. Last call 5 Nov, 10:30 am");
    expect(menu.textContent).toContain("Credits. Clear 720 min or Studio 540 min");
    expect(screen.getByRole("menuitem", { name: "Credit" }).getAttribute("href")).toBe(`/admin/tenants/${TENANT}/credits`);
    expect(screen.getByRole("menuitem", { name: "View as client" })).toBeTruthy();
  });

  it("folds the pinned charts to a row that names them", async () => {
    renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()]),
      "/v1/admin/copilot/pins": { pins: [{ id: "p1", title: "Calls this week" }, { id: "p2", title: "Calls by day" }] },
      "/v1/admin/copilot/pins/p1/card": { refused: "Not for you." },
      "/v1/admin/copilot/pins/p2/card": { refused: "Not for you." },
    });
    expect(await screen.findByText("Calls this week, Calls by day")).toBeTruthy();
    const row = screen.getByRole("button", { name: "Your charts" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Remove “Calls by day”" })).toBeTruthy();
  });

  it("asks once for charts that did not load, and says so in their row", async () => {
    const calls = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()]),
      "/v1/admin/copilot/pins": problem(503, { title: "Service unavailable", retryable: false }),
    }).calls;
    fireEvent.click(await screen.findByRole("button", { name: "Your charts" }));
    expect(await screen.findByText("Your pinned charts did not load.")).toBeTruthy();
    expect(calls.filter((call) => call.path === "/v1/admin/copilot/pins")).toHaveLength(1);
  });

  it.each([
    [null, "No calls"],
    ["2026-12-26T05:00:00Z", "10:30 am"],
    ["2026-12-25T18:00:00Z", "Yesterday"],
    // 18:45 UTC on the 25th is already today in India.
    ["2026-12-25T18:45:00Z", "12:15 am"],
    ["2026-12-13T05:00:00Z", "13 Dec"],
    ["2025-12-13T05:00:00Z", "13 Dec 2025"],
  ])("says when a client last called: %s", (at, words) => {
    expect(lastCallWords(at, new Date("2026-12-26T06:00:00Z")).replace("\u00a0", " ")).toBe(words);
  });

  it("steps back to the last page when the set shrank under the one on screen", async () => {
    let shrunk = false;
    const { container } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: () =>
        shrunk ? page([tenant({ name: "Last Standing" })], 1) : page([tenant()], 30),
      [`${DIRECTORY}?offset=25&limit=25`]: () => {
        shrunk = true;
        return page([], 1, 25);
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: /Next/ }));

    await screen.findByText(/Last Standing/);
    expect(container.textContent).not.toContain("No clients yet");
    expect(container.textContent).not.toContain("Showing 26");
  });

  it("sends the search to the server and goes back to the first page", async () => {
    const { calls } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
      [`${DIRECTORY}?offset=25&limit=25`]: page([tenant()], 312, 25),
      [`${DIRECTORY}?q=motors`]: page([tenant({ name: "Deccan Motors" })], 1),
    });

    fireEvent.click(await screen.findByRole("button", { name: /Next/ }));
    await waitFor(() => expect(calls.some((c) => c.path.includes("offset=25"))).toBe(true));

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "motors" } });

    await screen.findByText(/Deccan Motors/);
    const searched = calls.filter((call) => call.path.includes("q=motors"));
    expect(searched).not.toHaveLength(0);
    // The whole point: no request combines the new search with the old offset.
    expect(searched.every((call) => !call.path.includes("offset="))).toBe(true);
  });

  it("says nothing matched rather than that there are no clients", async () => {
    const { container } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
      [`${DIRECTORY}?q=zzz`]: page([], 0),
    });

    await screen.findByText(/Sri Traders/);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });

    await screen.findByText(/No account matches this search/);
    // The sentence that would be a lie: this platform has 312 clients.
    expect(container.textContent).not.toContain("No clients yet");
  });

  it("narrows by state through the server", async () => {
    const { calls } = renderAdminPage(<AdminClientsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/admin/onboarding/unfinished": NO_UNFINISHED,
      [DIRECTORY]: page([tenant()], 312),
      [`${DIRECTORY}?status=suspended`]: page([tenant({ name: "Halted Traders" })], 1),
    });

    await screen.findByText(/Sri Traders/);
    fireEvent.click(screen.getByRole("button", { name: "Suspended" }));

    await screen.findByText(/Halted Traders/);
    expect(calls.some((call) => call.path.includes("status=suspended"))).toBe(true);
  });
});

describe("readiness, as an operator reads it", () => {
  it("groups what is ours to clear apart from what is theirs, and counts ours", async () => {
    const { container } = await renderAdminRoute(
      <TenantReadinessPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [READINESS]: {
          tenant_id: TENANT,
          may_operate: false,
          blocked_on_whyb: 1,
          rows: [
            readinessRow(),
            readinessRow({
              rule: "agreements_not_accepted",
              title: "Agreements not accepted",
              reason: "The account owner has not accepted the agreements.",
              actor: "client",
              next_step: "The owner accepts them on their own readiness screen.",
            }),
          ],
        },
      },
    );

    await screen.findByText("Ours to clear");
    expect(container.textContent).toContain("Theirs to clear");
    expect(container.textContent).toContain("1 for us, 1 for them");
    // The gate's own sentence, carried rather than paraphrased.
    expect(container.textContent).toContain("This account has no verification on file.");
    // And the row links to the screen that clears it.
    const link = screen.getByRole("link", { name: /Record verification/ });
    expect(link.getAttribute("href")).toBe(`/admin/tenants/${TENANT}/kyc`);
  });

  it("files the national scrub as nobody's to clear, with no button, and keeps codes behind a tap", async () => {
    // A7-17 and A7-22.
    const { container } = await renderAdminRoute(
      <TenantReadinessPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [READINESS]: {
          tenant_id: TENANT,
          may_operate: false,
          blocked_on_whyb: 0,
          rows: [
            readinessRow({
              rule: "national_dnd_scrub_missing",
              title: "Promotional campaigns are not available yet",
              reason: "1 promotional campaign has no current scrub.",
              actor: "outside",
              next_step: "Reminders can go out as a service campaign.",
            }),
          ],
        },
      },
    );

    await screen.findByText("Not available yet");
    expect(container.textContent).not.toContain("Ours to clear");
    expect(screen.queryByRole("link", { name: /Record the scrub/ })).toBeNull();
    expect(screen.queryByText("national_dnd_scrub_missing")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "About Promotional campaigns are not available yet" }),
    );
    expect(await screen.findByText("national_dnd_scrub_missing")).toBeTruthy();
  });

  it("says plainly when nothing is in the way", async () => {
    const { container } = await renderAdminRoute(
      <TenantReadinessPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [READINESS]: {
          tenant_id: TENANT,
          may_operate: true,
          blocked_on_whyb: 0,
          rows: [],
        },
      },
    );

    expect((await screen.findAllByText(/Nothing is in the way/)).length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("Ours to clear");
  });

  it("never renders a failed read as a clear account", async () => {
    const { container } = await renderAdminRoute(
      <TenantReadinessPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [READINESS]: problem(503, { title: "Service unavailable", retryable: true }),
      },
    );

    await screen.findByText(/Service unavailable/);
    // The sentence that would send an operator to tell a client they are clear to dial.
    expect(container.textContent).not.toContain("Nothing is in the way");
  });
});

describe("the activity log", () => {
  it.each([
    ["agent.published", "Agent published"],
    ["kb.link_added", "Knowledge link added"],
    ["dnc.removed", "Do-not-call removed"],
    ["admin.plan_tier_changed", "Plan tier changed"],
    ["billing.low_balance_alert.set", "Billing low balance alert set"],
    ["admin.tenant_read", "Looked at this client"],
    ["admin.invitation_revoked:staff", "Invitation revoked: staff"],
    ["admin.member_role_changed:staff->owner", "Member role changed: staff to owner"],
  ])("says %s in words", (action, words) => {
    expect(actionWords(action)).toBe(words);
  });

  it("names the client's own API key, which acts for them", async () => {
    const entry = { id: "0192f0aa-7777-7000-8000-0000000000a9", at: "2026-12-27T00:00:00Z", action: "contact.added", object_type: null, object_id: null, actor_type: "api_key", actor_id: null, actor_label: null, via_grant_id: null } as const;
    expect(ACTOR_LABELS[entry.actor_type]).toBe("This client's API key");
  });

  it("names the operator and marks an act done through view-as", async () => {
    const { container } = await renderAdminRoute(
      <TenantActivityPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [`${ACTIVITY}?limit=25&offset=0`]: {
          tenant_id: TENANT,
          total: 2,
          limit: 25,
          offset: 0,
          entries: [
            entry(),
            entry({
              id: "0192f0aa-7777-7000-8000-00000000ae02",
              action: "leads.status_changed",
              via_grant_id: "0192f0aa-7777-7000-8000-00000000ae03",
            }),
          ],
        },
      },
    );

    await screen.findByText("Plan tier changed");
    expect(container.textContent).toContain("Ops Anand");
    // "One of us did this wearing the client's face" is a different fact from either
    // "we did this" or "they did this", and it has to be visible as one.
    expect(container.textContent).toContain("As the client");
  });

  it("keeps the trail and its pager on screen while an older page loads", async () => {
    const { container } = await renderAdminRoute(
      <TenantActivityPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [`${ACTIVITY}?limit=25&offset=0`]: {
          tenant_id: TENANT,
          total: 60,
          limit: 25,
          offset: 0,
          entries: [entry()],
        },
        [`${ACTIVITY}?limit=25&offset=25`]: stillLoading(),
      },
    );

    fireEvent.click(await screen.findByRole("button", { name: /Older/ }));

    await waitFor(() => expect(container.textContent).toContain("Loading…"));
    expect(screen.getByText("Plan tier changed").closest("[aria-busy='true']")).not.toBeNull();
    expect(held(screen.getByRole("button", { name: /Older/ }))).toBe(true);
  });

  it("asks the server to narrow by who acted", async () => {
    const { calls } = await renderAdminRoute(
      <TenantActivityPage params={routeParams({ tenantId: TENANT })} />,
      {
        ...READINESS_ROUTES,
        [`${ACTIVITY}?limit=25&offset=0`]: {
          tenant_id: TENANT,
          total: 1,
          limit: 25,
          offset: 0,
          entries: [entry()],
        },
        [`${ACTIVITY}?limit=25&offset=0&actor_type=user`]: {
          tenant_id: TENANT,
          total: 0,
          limit: 25,
          offset: 0,
          entries: [],
        },
      },
    );

    await screen.findByText("Plan tier changed");
    // A segmented control (D-655: one filter over one list), so its options are radios.
    fireEvent.click(screen.getByRole("radio", { name: "Client" }));

    await screen.findByText(/Nothing matches this filter/);
    expect(calls.some((call) => call.path.includes("actor_type=user"))).toBe(true);
  });
});
