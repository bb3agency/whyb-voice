import { focusManager } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import AlertsPage from "@/app/admin/ops/alerts/page";
import type { AlertEpisode, AlertReport } from "@/lib/api/alerts";

import { warnings } from "./balancesData";
import { problem, renderAdminPage } from "./harness";
import { keptFrom } from "./fixtures/dates";

/** Frontend audit round 5, lane Y8 (admin operations): cases not owned by another suite. */

const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-8888-7000-8000-0000000000a8",
  role: "superadmin",
  permissions: ["ops:manage"],
};

const STOPPED: AlertEpisode = {
  id: "0192f0aa-9999-7000-8000-0000000000y8",
  code: "webhook_delivery_failed",
  stage: "WORKER_DELIVERY",
  severity: "attention",
  service: "workers",
  detail: null,
  ids: {},
  first_seen_at: "2026-11-09T03:51:00Z",
  last_seen_at: "2026-11-09T04:51:00Z",
  occurrences: 3,
  emailed: false,
  emailed_at: null,
  cleared_at: "2026-11-09T05:51:00Z",
};

const QUIET: AlertReport = {
  window_days: 7,
  kept_from: keptFrom(90),
  episodes: [STOPPED],
  open_by_severity: {},
  open_unmailed_pages: 0,
  complete: true,
};

afterEach(() => focusManager.setFocused(undefined));

/** Make every query refetch, as the board's own poll or a returning tab does. */
function refocus() {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
}

describe("the alert board when a later read fails", () => {
  it("withdraws its all-clear instead of showing the last answer as current", async () => {
    let failing = false;
    renderAdminPage(<AlertsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/ops/alerts?days=7": () =>
        failing
          ? problem(503, { title: "Service unavailable", detail: "The alert store is not reachable.", retryable: true })
          : QUIET,
    });
    await screen.findByText(/Nothing is happening right now/);

    failing = true;
    refocus();

    await screen.findByText("The alert store is not reachable.");
    // An alarm may have started since the last good read; "nothing is happening" and a row
    // of zeroes are claims the board can no longer make.
    expect(screen.queryByText(/Nothing is happening right now/)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("the alert board's words", () => {
  const ALARM: AlertEpisode = {
    ...STOPPED,
    id: "0192f0aa-6666-7000-8000-0000000000e2",
    severity: "page",
    cleared_at: null,
    emailed: false,
    emailed_at: null,
  };

  it("calls the loudest kind Urgent, and says on the folded row that its email did not go", async () => {
    renderAdminPage(<AlertsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/ops/alerts?days=7": { ...QUIET, episodes: [ALARM], open_by_severity: { page: 1 }, open_unmailed_pages: 1 },
    });
    expect((await screen.findAllByText("Urgent")).length).toBeGreaterThan(0);
    expect(screen.getByText("Email not sent")).toBeTruthy();
    expect(screen.queryByText("Emailed")).toBeNull();
    expect(screen.getByText(/^1 urgent alarm was not emailed/)).toBeTruthy();
    // The notice leads to the mailbox it talks about.
    expect(screen.getByRole("link", { name: "Check the mailbox" }).getAttribute("href")).toBe(
      "/admin/ops/config?setting=alerts_email",
    );
  });

  it("says an alarm went on WhatsApp when its email did not go", async () => {
    renderAdminPage(<AlertsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/ops/alerts?days=7": {
        ...QUIET,
        episodes: [{ ...ALARM, whatsapp_sent_at: "2026-12-31T09:08:00Z" }],
        open_by_severity: { page: 1 },
        open_unmailed_pages: 1,
      },
    });
    expect(await screen.findByText("Sent on WhatsApp")).toBeTruthy();
    expect(screen.queryByText("Email not sent")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Webhook delivery failed/ }));
    expect(await screen.findByText(/On WhatsApp 31 Dec/)).toBeTruthy();
  });

  it("says whether urgent alarms can go to WhatsApp, and what stops them", async () => {
    const board = { [ADMIN_ME_PATH]: ME, "/v1/ops/alerts?days=7": QUIET };
    const shut = renderAdminPage(<AlertsPage />, { ...board, "/v1/ops/warnings": warnings({ alarm_backup: "waiting" }) });
    expect(await screen.findByText(/cannot go to WhatsApp\. Meta has not approved the message yet\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open WhatsApp set-up" }).getAttribute("href")).toBe("/admin/balances");
    shut.unmount();
    const open = renderAdminPage(<AlertsPage />, { ...board, "/v1/ops/warnings": warnings() });
    expect(await screen.findByText("If our email goes down, urgent alarms go to the admins on WhatsApp.")).toBeTruthy();
    open.unmount();
    renderAdminPage(<AlertsPage />, {
      ...board,
      "/v1/ops/warnings": () => problem(500, { title: "Failed", detail: "No.", retryable: false }),
    });
    expect(await screen.findByText("Whether urgent alarms can go to WhatsApp did not load.")).toBeTruthy();
  });

  it("sorts the alarms, the loudest first until somebody asks otherwise", async () => {
    const often: AlertEpisode = { ...STOPPED, id: "0192f0aa-6666-7000-8000-0000000000e3", code: "backup_old", occurrences: 40 };
    renderAdminPage(<AlertsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/ops/alerts?days=7": { ...QUIET, episodes: [ALARM, often], open_by_severity: { page: 1 } },
    });
    const names = () => screen.getAllByRole("heading", { level: 3 }).map((name) => name.textContent);
    await screen.findByText("Backup old");
    expect(names()).toEqual(["Webhook delivery failed", "Backup old"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort" }), { target: { value: "times" } });
    expect(names()).toEqual(["Backup old", "Webhook delivery failed"]);
  });

  it("draws no row of zeroes when nothing is happening", async () => {
    renderAdminPage(<AlertsPage />, { [ADMIN_ME_PATH]: ME, "/v1/ops/alerts?days=7": QUIET });
    await screen.findByText(/Nothing is happening right now/);
    expect(screen.queryByRole("heading", { name: "Still happening" })).toBeNull();
  });
});
