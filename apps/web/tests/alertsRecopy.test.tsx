import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import AlertsPage from "@/app/admin/ops/alerts/page";
import type { AlertEpisode, AlertReport, RecordingRecopy } from "@/lib/api/alerts";

import { renderAdminRoute } from "./adminRoute";
import { keptFrom } from "./fixtures/dates";

/**
 * The recording alarms' one action (D-808): a `recording_copy_*` episode names calls, and
 * its open row asks for each call's recording to be copied again. Pinned here: the button is
 * offered only on those alarms and only for a call named with its client, one per listed call
 * (`call_<n>` = `<tenant>:<call>`, D-809), each posts to its own client's call, and the
 * server's sentence is what the operator reads.
 */

const TENANT = "0192f0aa-7777-7000-8000-0000000000bb";
const CALL = "0192f0aa-7777-7000-8000-0000000000c1";
const RECOPY_PATH = `/v1/ops/tenants/${TENANT}/calls/${CALL}/recording/recopy`;
const OTHER_TENANT = "0192f0aa-7777-7000-8000-0000000000cc";
const OTHER_CALL = "0192f0aa-7777-7000-8000-0000000000c2";
const OTHER_PATH = `/v1/ops/tenants/${OTHER_TENANT}/calls/${OTHER_CALL}/recording/recopy`;

const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-8888-7000-8000-0000000000a2",
  role: "superadmin",
  permissions: ["ops:manage"],
};

function episode(over: Partial<AlertEpisode>): AlertEpisode {
  return {
    id: "0192f0aa-9999-7000-8000-000000000001",
    code: "recording_copy_at_risk",
    stage: "WORKER_DELIVERY",
    severity: "page",
    service: "workers",
    detail: "1 call(s) with no recording copy are within 7 days of the voice platform deleting theirs",
    ids: { tenant_id: TENANT, call_id: CALL, call_1: `${TENANT}:${CALL}` },
    first_seen_at: "2026-10-17T03:51:00Z",
    last_seen_at: "2026-10-17T04:51:00Z",
    occurrences: 2,
    emailed: true,
    emailed_at: "2026-10-17T03:51:05Z",
    cleared_at: null,
    ...over,
  };
}

function report(episodes: AlertEpisode[]): AlertReport {
  return {
    window_days: 7,
    kept_from: keptFrom(90),
    episodes,
    open_by_severity: { page: 1, attention: 1 },
    open_unmailed_pages: 0,
    complete: true,
  };
}

const QUEUED: RecordingRecopy = {
  tenant_id: TENANT,
  call_id: CALL,
  queued: true,
  outcome: "queued",
  note: "Queued. The recording is copied from the voice platform within a few minutes.",
};

function routes(episodes: AlertEpisode[], extra: Record<string, unknown> = {}) {
  return {
    [ADMIN_ME_PATH]: ME,
    "/v1/ops/alerts?days=7": report(episodes),
    ...extra,
  };
}

/** The row says the code in words; the code itself is inside for the runbook. */
const asWords = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).replaceAll("_", " ");

/** The row opens in place, and the runbook's code for the alarm is in it. */
async function openRow(code: string): Promise<HTMLElement> {
  const name = await screen.findByRole("button", { name: asWords(code) });
  expect(name.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(name);
  const row = name.closest("li");
  if (!row) throw new Error("the alarm is not a row");
  expect(within(row).getByText(code)).toBeTruthy();
  return row;
}

describe("copying a missing recording again from its alarm", () => {
  it("posts to the call the alarm names and prints the server's answer", async () => {
    const { calls } = await renderAdminRoute(
      <AlertsPage />,
      routes([episode({})], { [`POST ${RECOPY_PATH}`]: QUEUED }),
    );

    const row = await openRow("recording_copy_at_risk");
    fireEvent.click(within(row).getByRole("button", { name: "Copy recording again" }));

    await waitFor(() => expect(within(row).getByText(QUEUED.note)).toBeTruthy());
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.path)).toEqual([RECOPY_PATH]);
    // On its way, so the same press is greyed; it stays, and keeps the focus.
    await waitFor(() =>
      expect(
        within(row).getByRole("button", { name: /Copy recording again/ }).getAttribute("aria-disabled"),
      ).toBe("true"),
    );
  });

  it("offers one re-copy per listed call, each to its own client's call", async () => {
    const ids = {
      tenant_id: TENANT,
      call_id: CALL,
      // Out of order on purpose: the stored map's key order is not the alarm's order.
      call_2: `${OTHER_TENANT}:${OTHER_CALL}`,
      call_1: `${TENANT}:${CALL}`,
    };
    const other: RecordingRecopy = {
      ...QUEUED,
      tenant_id: OTHER_TENANT,
      call_id: OTHER_CALL,
      queued: false,
      outcome: "already_copied",
      note: "Already copied. Nothing to do.",
    };
    const { calls } = await renderAdminRoute(
      <AlertsPage />,
      routes([episode({ ids })], {
        [`POST ${RECOPY_PATH}`]: QUEUED,
        [`POST ${OTHER_PATH}`]: other,
      }),
    );

    const row = await openRow("recording_copy_at_risk");
    expect(within(row).getByRole("heading", { name: "Recordings of 2 calls" })).toBeTruthy();
    const rows = within(row).getAllByRole("listitem");
    expect(rows.map((call) => call.textContent)).toEqual([
      expect.stringContaining(CALL),
      expect.stringContaining(OTHER_CALL),
    ]);
    const [first, second] = rows;
    if (!first || !second) throw new Error("expected two rows");
    fireEvent.click(within(second).getByRole("button", { name: "Copy recording again" }));

    await waitFor(() => expect(within(second).getByText(other.note)).toBeTruthy());
    expect(within(first).queryByText(QUEUED.note)).toBeNull();
    // A final answer: nothing is left to press on that call, and the answer has the focus.
    expect(within(second).queryByRole("button", { name: /Copy recording again/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(second).getByRole("status")));
    expect(within(first).getByRole("button", { name: "Copy recording again" })).toBeTruthy();
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.path)).toEqual([OTHER_PATH]);
  });

  it("prints each listed call once, with its client's name and a link to the call", async () => {
    await renderAdminRoute(
      <AlertsPage />,
      routes([episode({ ids: { agent: "a-9", tenant_id: TENANT, call_id: CALL, call_1: `${TENANT}:${CALL}` } })], {
        [ADMIN_ME_PATH]: { ...ME, permissions: ["ops:manage", "admin:tenants"] },
        "/v1/admin/tenants?limit=100": { rows: [{ id: TENANT, slug: "sri-clinic", name: "Sri Clinic" }], total: 1 },
      }),
    );
    const row = await openRow("recording_copy_at_risk");
    const client = await within(row).findByRole("link", { name: "Sri Clinic" });
    expect(client.getAttribute("href")).toBe(`/admin/tenants/${TENANT}`);
    const call = within(row).getByRole("link", { name: `Call ${CALL}` });
    expect(call.getAttribute("href")).toContain("sri-clinic");
    expect(call.getAttribute("href")).toContain(CALL);
    expect(row.textContent?.split(CALL)).toHaveLength(2);
    // Any other id the alarm carries is still there.
    expect(row.textContent).toContain("agent=a-9");
  });

  it("offers the one call a missing-copy alarm names", async () => {
    await renderAdminRoute(
      <AlertsPage />,
      routes([
        episode({
          code: "recording_copy_missing",
          severity: "attention",
          ids: { tenant_id: TENANT, call_id: CALL },
        }),
      ]),
    );

    const row = await openRow("recording_copy_missing");
    expect(within(row).getByRole("heading", { name: "Recording of this call" })).toBeTruthy();
    expect(within(row).getAllByRole("button", { name: "Copy recording again" })).toHaveLength(1);
  });

  it("is not offered on an alarm that is not about a missing recording", async () => {
    await renderAdminRoute(
      <AlertsPage />,
      routes([episode({ code: "recording_copy_failed", severity: "attention" })]),
    );

    const row = await openRow("recording_copy_failed");
    expect(within(row).queryByRole("button", { name: "Copy recording again" })).toBeNull();
    // Whose account it is, by name.
    const client = within(within(row).getByText("Client").parentElement!).getByRole("link");
    expect(client.getAttribute("href")).toMatch(/^\/admin\/tenants\/.+/);
  });

  it("is not offered when the alarm names no client", async () => {
    /* The sweep that reached no tenant still alarms, with no ids: there is no call to copy. */
    await renderAdminRoute(
      <AlertsPage />,
      routes([episode({ code: "recording_copy_missing", severity: "attention", ids: {} })]),
    );

    const row = await openRow("recording_copy_missing");
    expect(within(row).queryByRole("button", { name: "Copy recording again" })).toBeNull();
  });
});
