import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import { computerAllows, type AlertPreferences } from "@/lib/api/alertPreferences";
import { ALERT_KINDS } from "@/lib/desktopAlerts";

import { EMPTY_NOTIFICATIONS, NOTIFICATIONS_PATH, OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

const SHEET = "https://docs.google.com/spreadsheets/d/1AbcdefGhijklmnopQrstuvwxyz/edit";

/** FAILS IF: an owner told that few free times are left cannot open the sheet from there. */
it("few free times left opens the sheet, in a tab of its own", async () => {
  const { default: AttentionPage } = await import("@/app/c/[slug]/attention/page");
  await renderClientPage(<AttentionPage params={Promise.resolve({ slug: "acme" })} />, {
    "/v1/me": OWNER_ME,
    [NOTIFICATIONS_PATH]: EMPTY_NOTIFICATIONS,
    "/v1/attention": {
      total: 1,
      counts: { few_times: 1 },
      items: [
        {
          kind: "few_times",
          id: "sheet-1:1798800000",
          title: "4 free times left in “Villa visit times”",
          detail: "Add more rows. With none left, your agent can only note the time a caller wants.",
          rule: null,
          occurred_at: "2027-01-02T05:00:00Z",
          href: "/attention",
          opens: SHEET,
        },
      ],
    },
  });
  const row = (await screen.findByText("4 free times left in “Villa visit times”")).closest("li")!;
  const links = within(row).getAllByRole("link");
  expect(links).toHaveLength(1);
  expect(links[0]!.textContent).toContain("Open the sheet");
  expect(links[0]!.getAttribute("href")).toBe(SHEET);
  expect(links[0]!.getAttribute("target")).toBe("_blank");
  expect(within(row).getByText("Running low")).toBeTruthy();
});

it("pops up on the computer unless its owner switched that off", () => {
  expect(ALERT_KINDS.has("few_times")).toBe(true);
  const prefs = (computer: "on" | "off"): AlertPreferences => ({
    kinds: [
      {
        key: "few_times",
        label: "Few free times left to book",
        always: false,
        why: null,
        cells: { bell: "on", computer, phone: "on", email: "on", whatsapp: "none" },
      },
    ],
    quiet_enabled: false,
    quiet_start_hour: 21,
    quiet_end_hour: 8,
    daily_cap: 12,
    governs_account: true,
    account_editable: true,
  });
  expect(computerAllows(prefs("on"), "few_times")).toBe(true);
  expect(computerAllows(prefs("off"), "few_times")).toBe(false);
});
