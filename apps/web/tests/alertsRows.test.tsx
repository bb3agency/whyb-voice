import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AlertsPage from "@/app/c/[slug]/settings/alerts/page";
import { DAILY_SUMMARY_PATH } from "@/lib/api/proof";
import { WHATSAPP_ALERTS_PATH } from "@/lib/api/whatsappAlerts";

import { expectNoA11yViolations } from "./a11y";
import { ALERTS_PAGE_READS, alertPreferencesFixture } from "./fixtures/alertPreferences";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

/**
 * ALERTS AS SENTENCES (D-1229): each says what it is set to, and somebody on the list who gets nothing
 * is said without opening it.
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

describe("the sentences of Alerts", () => {
  it("say who hears and when the summary comes, and open what they are set with", async () => {
    await render([contact()]);
    const who = await screen.findByRole("button", { name: "Change: Who hears" });
    await waitFor(() => expect(who.textContent).toBe("you and 1 other"));
    expect((await screen.findByRole("button", { name: "Change: Daily summary" })).textContent).toBe("in the evening, 9pm");
    expect(screen.queryByRole("button", { name: "Remove team@rytu.in" })).toBeNull();
    fireEvent.click(who);
    expect(await screen.findByRole("button", { name: "Remove team@rytu.in" })).toBeTruthy();
  });

  it("say under a WhatsApp that looks on that nothing is sent yet, and open what puts it right", async () => {
    await render([], { [WHATSAPP_ALERTS_PATH]: problem(422, { type: "urn:whyb:error/alert_optin_needs_a_number", title: "No number" }) });
    expect((await screen.findByText(/WhatsApp is not on yet: it needs your mobile number\./)).closest("[role=row]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set it up" }));
    expect(await screen.findByRole("link", { name: "Add your mobile number" })).toBeTruthy();
    // Switched off, one promises nothing.
    // Once, however many alerts have WhatsApp on: under the first that has.
    const [first, second] = screen.getAllByRole("checkbox", { name: /by WhatsApp$/ });
    fireEvent.click(first);
    expect(screen.getByText(/WhatsApp is not on yet/).closest("[role=row]")).toBe(second.closest("[role=row]"));
    fireEvent.click(second);
    expect(screen.queryByText(/WhatsApp is not on yet/)).toBeNull();
  });

  it("read as a page with every part open", async () => {
    const { container } = await render([contact({ verified: false })]);
    for (const name of ["Change: Who hears", "Change: Daily summary", "Open: Alerts on answers", "Change: Alert emails in a day", "Send me a sample"]) {
      fireEvent.click(await screen.findByRole("button", { name }));
    }
    await expectNoA11yViolations(container, "alerts: every part open");
  });

  it("keep what is typed in one when it is closed and opened again", async () => {
    await render([contact()]);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Who hears" }));
    const add = (await screen.findByRole("button", { name: "Add someone from your team" })) as HTMLButtonElement;
    await waitFor(() => expect(add.disabled).toBe(false));
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Their email"), { target: { value: "new@rytu.in" } });
    fireEvent.click(screen.getByRole("button", { name: "Close: Who hears" }));
    fireEvent.click(screen.getByRole("button", { name: "Change: Who hears" }));
    expect((screen.getByLabelText("Their email") as HTMLInputElement).value).toBe("new@rytu.in");
  });

  it.each([
    [contact({ verified: false }), "Code to enter"],
    [contact({ channel: "whatsapp" }), "WhatsApp disconnected"],
  ])("say that somebody on the list gets nothing", async (person, word) => {
    await render([person]);
    expect((await screen.findByText(word)).closest("li")?.id).toBe("who-hears");
  });

  it("says whether the owner's email is on, as the list above has it", async () => {
    const off = alertPreferencesFixture();
    off.kinds[0]!.cells = { ...off.kinds[0]!.cells, email: "off" };
    await render([], { "/v1/notifications/preferences": off });
    fireEvent.click(await screen.findByRole("button", { name: "Change: Who hears" }));
    expect((await screen.findByText(/^Email to your account email/)).textContent).toBe("Email to your account email · Off in the list above");
  });
});
