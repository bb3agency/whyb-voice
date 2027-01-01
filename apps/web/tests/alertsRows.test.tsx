import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AlertsPage from "@/app/c/[slug]/settings/alerts/page";
import { DAILY_SUMMARY_PATH } from "@/lib/api/proof";
import { WHATSAPP_ALERTS_PATH } from "@/lib/api/whatsappAlerts";

import { expectNoA11yViolations } from "./a11y";
import { ALERTS_PAGE_READS, alertPreferencesFixture } from "./fixtures/alertPreferences";
import { OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, stillLoading } from "./harness";

/** THE TILES ON THE LIGHT OF ALERTS: who hears, and the daily summary, each saying what is set now. */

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

const optIn = (on: boolean) => ({
  status: on ? "granted" : "none",
  channel: null,
  captured_at: on ? "2026-08-12T09:00:00Z" : null,
  notice_version: null,
  messageable: on,
  current_notice_version: "v1",
  current_notice_text: "I agree.",
  delivery_available: true,
  delivery_unavailable_reason: null,
});
const person = async (name: string) => (await screen.findByText(name)).closest("li")!;

describe("who hears", () => {
  it("names each person and where theirs arrive, and takes the changes in a drawer", async () => {
    await render([contact(), contact({ id: "c2", channel: "whatsapp", address: "+919000000011", whatsapp_account_id: "w1" })], {
      [WHATSAPP_ALERTS_PATH]: optIn(true),
    });
    expect((await person("You")).textContent).toBe("YYouby emailby WhatsApp");
    expect((await person("team@rytu.in")).textContent).toBe("Tteam@rytu.inby email");
    expect((await person("+91 90000 00011")).textContent).toBe("+91 90000 00011by WhatsApp");
    expect(screen.queryByRole("button", { name: "Remove team@rytu.in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Change: who hears/ }));
    expect(await screen.findByRole("button", { name: "Remove team@rytu.in" })).toBeTruthy();
  });

  it("says only the owner hears, and by what, while nobody else is on it", async () => {
    await render([], { [WHATSAPP_ALERTS_PATH]: optIn(false) });
    expect(await screen.findByText("Only you")).toBeTruthy();
    expect(await screen.findByText("By email")).toBeTruthy();
  });

  it("does not say the owner hears by email once that is off", async () => {
    const off = alertPreferencesFixture();
    off.kinds[0]!.cells = { ...off.kinds[0]!.cells, email: "off" };
    await render([], { "/v1/notifications/preferences": off });
    expect(await screen.findByText("Email is off on the card below")).toBeTruthy();
    expect(screen.queryByText("By email")).toBeNull();
  });

  it.each([
    [contact({ verified: false }), "Code to enter", "Enter the code"],
    [contact({ channel: "whatsapp", address: "+919000000011" }), "WhatsApp disconnected", "Change"],
  ])("says that somebody on the list gets nothing", async (who, word, press) => {
    await render([who]);
    const row = (await screen.findByText(word)).closest("li")!;
    expect(row.textContent).not.toMatch(/by email|by WhatsApp/);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${press}: who hears`) }));
    expect(await screen.findByRole("button", { name: /^Remove / })).toBeTruthy();
  });

  it("asks before an address being typed is closed away", async () => {
    await render([contact()]);
    const add = (await screen.findByRole("button", { name: "Add someone from your team" })) as HTMLButtonElement;
    await waitFor(() => expect(add.disabled).toBe(false));
    fireEvent.click(add);
    fireEvent.change(await screen.findByLabelText("Their email"), { target: { value: "new@rytu.in" } });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect((screen.getByLabelText("Their email") as HTMLInputElement).value).toBe("new@rytu.in");
  });
});

describe("the page", () => {
  it("says the daily summary as it is saved, and moves it with one press", async () => {
    const { calls } = await render([], { [`PUT ${DAILY_SUMMARY_PATH}`]: { enabled: true, slot: "morning", email_addresses: 1, whatsapp: false } });
    expect(await screen.findByText("Evening, 9pm")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "At 8am" }));
    expect(await screen.findByText("Morning, 8am")).toBeTruthy();
    expect(screen.getByText("By email, for the day before. Nothing on a quiet day.")).toBeTruthy();
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({ enabled: true, slot: "morning" });
  });

  it("says that a browser blocks the alerts of this computer, and offers nothing to press", async () => {
    vi.stubGlobal("Notification", Object.assign(function Notification() {}, { permission: "denied" }));
    await render([]);
    const computer = await screen.findByRole("region", { name: "Computer" });
    expect(within(computer).getByText("Blocked")).toBeTruthy();
    expect(within(computer).getByText("Blocked by your browser. Allow it in site settings.")).toBeTruthy();
    expect(within(computer).queryByRole("button")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("reads as a page with every part open", async () => {
    const { container } = await render([contact({ verified: false })], {
      "/v1/inbound-lines": { lines: [{ id: "l1", name: "Front desk" }] },
      "/v1/inbound-lines/l1/team-alert": stillLoading(),
    });
    fireEvent.click(await screen.findByRole("button", { name: /Set quiet hours/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Front desk/ }));
    expect(screen.getByRole("group", { name: "Front desk" })).toBeTruthy();
    await expectNoA11yViolations(container, "alerts: every part open");
  });
});
