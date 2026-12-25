import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import AlertsPage from "@/app/c/[slug]/settings/alerts/page";
import { DAILY_SUMMARY_PATH } from "@/lib/api/proof";
import { WHATSAPP_ALERTS_PATH } from "@/lib/api/whatsappAlerts";

import { ALERTS_PAGE_READS } from "./fixtures/alertPreferences";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

/**
 * SETTINGS, ALERTS AS ROWS (D-1205): the choices themselves stand open, the rest says what it is set
 * to, and somebody on the list who gets nothing is said without opening it.
 */

const contact = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  channel: "email",
  address: "team@rytu.in",
  verified: true,
  whatsapp_account_id: null,
  ...over,
});

const render = (contacts: unknown[], over: Record<string, unknown> = {}) =>
  renderClientPage(<AlertsPage />, {
    "/v1/me": OWNER_ME,
    [WHATSAPP_ALERTS_PATH]: problem(409, { title: "No number", code: "alert_optin_needs_a_number" }),
    "/v1/team-alerts/contacts": { contacts, max_contacts: 10, whatsapp_accounts: [] },
    [DAILY_SUMMARY_PATH]: { enabled: true, slot: "evening", email_addresses: 1, whatsapp: false },
    ...ALERTS_PAGE_READS,
    ...over,
  });

const row = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  return { button, line: button.closest("section")!.firstElementChild as HTMLElement };
};

beforeEach(() => window.localStorage.clear());

describe("the rows of Alerts", () => {
  it("stands open on what you hear about, with the rest folded and saying what it is", async () => {
    await render([contact()]);
    expect((await row("What you hear about")).button.getAttribute("aria-expanded")).toBe("true");
    const who = await row("Who hears");
    await waitFor(() => expect(who.line.textContent).toContain("You and 1 from your team"));
    expect(who.button.getAttribute("aria-expanded")).toBe("false");
    await waitFor(async () => expect((await row("Daily summary")).line.textContent).toContain("Evening, 9pm"));
    fireEvent.click(who.button);
    expect(screen.getByRole("button", { name: "Remove team@rytu.in" })).toBeTruthy();
  });

  it.each([
    [contact({ verified: false }), "Code to enter"],
    [contact({ channel: "whatsapp" }), "WhatsApp disconnected"],
  ])("says on the folded row that somebody on the list gets nothing", async (person, word) => {
    await render([person]);
    expect(await within((await row("Who hears")).line).findByText(word)).toBeTruthy();
  });
});
