import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import AlertsPage from "@/app/admin/ops/alerts/page";
import type { AlertEpisode } from "@/lib/api/alerts";

import { expectNoA11yViolations } from "./a11y";
import { renderAdminRoute } from "./adminRoute";

/**
 * What to do about an alarm stands in its row. Only the urgent kind is mailed, so for the rest the
 * founder had a code, and the words for it in a file on GitHub.
 */

const CLIENT = "0192f0aa-7777-7000-8000-0000000000bb";
const ME: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-8888-7000-8000-0000000000a2",
  role: "superadmin",
  permissions: ["ops:manage"],
};

const REFUND: AlertEpisode = {
  id: "0192f0aa-9999-7000-8000-000000000001",
  code: "razorpay_refund_failed",
  stage: "ROUTE_HANDLER",
  severity: "page",
  service: "api",
  detail: "A refund could not be processed by Razorpay.",
  ids: { tenant_id: CLIENT, refund_id: "rfnd_1" },
  headline: "A refund failed at the payment provider",
  what_to_do: [
    `Issue the refund again from \`/admin/tenants/${CLIENT}/credits\` (Fix or adjust).`,
    "Follow `runbooks/topup-payments.md` B4.",
    "Restart it with `systemctl restart x` or on `/admin/tenants/<id>/credits`.",
  ],
  first_seen_at: "2026-10-17T03:51:00Z",
  last_seen_at: "2026-10-17T04:51:00Z",
  occurrences: 1,
  emailed: true,
  emailed_at: "2026-10-17T03:51:05Z",
  cleared_at: null,
};

describe("an alarm's row", () => {
  it("says it in plain words, and what to do with the places as links", async () => {
    const { container } = await renderAdminRoute(<AlertsPage />, {
      [ADMIN_ME_PATH]: ME,
      "/v1/ops/alerts?days=7": {
        window_days: 7,
        episodes: [REFUND],
        open_by_severity: { page: 1 },
        open_unmailed_pages: 0,
        complete: true,
      },
    });
    const name = await screen.findByRole("button", { name: "A refund failed at the payment provider" });
    fireEvent.click(name);
    const row = within(name.closest("li") as HTMLElement);

    expect(row.getByRole("link", { name: `/admin/tenants/${CLIENT}/credits` }).getAttribute("href")).toBe(
      `/admin/tenants/${CLIENT}/credits`,
    );
    expect(row.getByRole("link", { name: "runbooks/topup-payments.md" }).getAttribute("href")).toBe(
      "https://github.com/bb3agency/whyb-voice/blob/production/runbooks/topup-payments.md",
    );
    // A command and an address with a blank in it are words, not links.
    expect(row.getByText("systemctl restart x")).toBeTruthy();
    expect(row.queryByRole("link", { name: /tenants$/ })).toBeNull();
    expect(row.getByText("razorpay_refund_failed")).toBeTruthy();
    await expectNoA11yViolations(container, "alerts: an alarm open");
  });
});
