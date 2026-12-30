import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SETTINGS_ROWS, SettingsScreen } from "@/app/c/[slug]/settings/SettingsScreen";
import { clientNavigation } from "@/lib/clientNav";

import { problem, renderClientPage } from "./harness";
import { BILLING_ADDRESS, LEGAL_READY, NOTES_LANGUAGE, OWNER_ME } from "./fixtures/sharedReads";

/**
 * SETTINGS, ONE ROW A PAGE (D-1205). A row says what its page holds now, or nothing: a figure that
 * was not read, or that this person may not see, is never a "0" or an all-clear.
 */

const READS = {
  "/v1/me": OWNER_ME,
  "/v1/billing-address": BILLING_ADDRESS,
  "/v1/organization/notes-language": NOTES_LANGUAGE,
  "/v1/business-profile": problem(500),
  "/v1/members": problem(403, { title: "Not allowed" }),
  "/v1/invitations": problem(403, { title: "Not allowed" }),
  "/v1/team-alerts/contacts": { contacts: [], max_contacts: 10, whatsapp_accounts: [] },
  "/v1/organization/call-notices": { ai_disclosure_enabled: true, recording_notice_enabled: false },
  "/v1/organization/llm-defaults": problem(500),
  "/v1/dnc?limit=500": [],
  "/v1/legal/readiness": { ...LEGAL_READY, outstanding_documents: 2 },
  "/v1/compliance/kyc": problem(500),
  "/v1/compliance/outbound-pledge": problem(500),
  "/v1/compliance/rights-requests?limit=100": { items: [], open: 3, due_soon: 1, overdue: 1, reminder_days: 7, response_days: 90 },
};

const row = (title: string) => screen.getAllByRole("link").find((link) => link.textContent?.startsWith(title));

describe("the Settings page", () => {
  it.each([
    ["accepted", "On", "Turn Pip off"],
    ["withdrawn", "Off", "Turn on Pip"],
  ])("has Pip's switch, where our Terms say it is: %s", async (status, value, button) => {
    await renderClientPage(<SettingsScreen />, {
      ...READS,
      "/v1/copilot/consent": {
        status,
        can_accept: status !== "accepted",
        can_withdraw: status === "accepted",
        accepted_at: null,
        withdrawn_at: null,
      },
    });
    const head = await screen.findByRole("button", { name: /^Pip/ });
    expect(head.closest("section")?.textContent).toMatch(new RegExp(`^Pip${value}`));
    if (head.getAttribute("aria-expanded") !== "true") fireEvent.click(head);
    expect(await screen.findByRole("button", { name: button })).toBeTruthy();
  });

  it("has a row for every page under Settings in the menu, and one for Business details", async () => {
    await renderClientPage(<SettingsScreen />, READS);
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    const under = clientNavigation("acme").find((group) => group.heading === "Settings")!.items.slice(1).map((item) => item.href);
    for (const href of [...under, "/c/acme/settings/business"]) expect(hrefs).toContain(href);
    expect(hrefs).toHaveLength(SETTINGS_ROWS.length);
  });

  it("says what waits, and nothing where a read failed or was refused", async () => {
    await renderClientPage(<SettingsScreen />, READS);
    await waitFor(() => expect(row("Agreements")?.textContent).toBe("Agreements2 to accept"));
    expect(row("Data requests")?.textContent).toBe("Data requests1 overdue");
    expect(row("Call notices")?.textContent).toBe("Call noticesAI notice on, recording notice off");
    expect(row("Do not call")?.textContent).toBe("Do not callNo numbers");
    for (const silent of ["Team", "AI model", "Verify your business", "Business details"]) {
      expect(row(silent)?.textContent, silent).toBe(silent);
      expect(row(silent)?.querySelector('[aria-label="Done"]'), silent).toBeNull();
    }
  });
});
