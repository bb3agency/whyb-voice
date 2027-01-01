import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AlertsPage from "@/app/c/[slug]/settings/alerts/page";
import { isQuiet } from "@/app/c/[slug]/settings/alerts/QuietHours";
import { DAILY_SUMMARY_PATH } from "@/lib/api/proof";
import { WHATSAPP_ALERTS_PATH } from "@/lib/api/whatsappAlerts";

import { ALERTS_PAGE_READS, alertPreferencesFixture, pushStatusFixture } from "./fixtures/alertPreferences";
import { noContent, problem, renderClientPage, stillLoading, type Routes } from "./harness";

/** Opens one part of the page, as a link that names it does. */
const at = (part: string) => window.history.replaceState(null, "", `/#${part}`);
afterEach(() => window.history.replaceState(null, "", "/"));

/**
 * ALERTS YOU CAN SHAPE (D-1048): each place lists only what the server says can
 * reach it, an always-on alert has nothing to press, the account cells are read-only to anyone the server
 * says may not change them, and a save sends back exactly the cells left off.
 */

const ME = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["org:read", "org:manage", "leads:read", "leads:write"],
  impersonating: false,
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

function routes(over: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    [WHATSAPP_ALERTS_PATH]: {
      status: "none",
      channel: null,
      captured_at: null,
      notice_version: null,
      messageable: false,
      current_notice_version: "whatsapp-alerts-v1",
      current_notice_text: "I agree.",
      delivery_available: false,
      delivery_unavailable_reason: "Not ready.",
    },
    "/v1/team-alerts/contacts": { contacts: [], max_contacts: 10, whatsapp_accounts: [] },
    [DAILY_SUMMARY_PATH]: { enabled: false, slot: "evening", email_addresses: 1, whatsapp: false },
    ...ALERTS_PAGE_READS,
    ...over,
  };
}

describe("the business's own words", () => {
  it("draws no general word for a hot lead while its words are on the way, and keeps a neutral one when they fail", async () => {
    const waiting = await renderClientPage(<AlertsPage />, routes({ "/v1/own-words": stillLoading() }));
    await screen.findByText("Loading your alerts");
    // Mounted out of sight, so their own reads do not wait for the words.
    expect((await screen.findByRole("heading", { name: /Who hears about/, hidden: true })).closest(".hidden")).not.toBeNull();
    waiting.unmount();

    await renderClientPage(<AlertsPage />, routes({ "/v1/own-words": problem(500, { title: "Down" }) }));
    const heading = await screen.findByRole("heading", { name: "Who hears about most interested callers" });
    await waitFor(() => expect(heading.closest(".hidden")).toBeNull());
  });
});

describe("the card of each place", () => {
  const region = (name: string) => screen.getByRole("region", { name });

  it("lists what the server says can reach each place, and counts what is on", async () => {
    const prefs = alertPreferencesFixture();
    prefs.kinds[2]!.cells.bell = "off";
    await renderClientPage(<AlertsPage />, routes({ "/v1/notifications/preferences": prefs }));
    await screen.findByRole("region", { name: "Bell" });
    expect(within(region("Bell")).getAllByRole("checkbox")).toHaveLength(3);
    expect(within(region("Bell")).getByText("2 of 3 on")).toBeTruthy();
    expect(within(region("Email")).getByText("3 of 3 on")).toBeTruthy();
    expect(within(region("Phone")).getAllByRole("checkbox")).toHaveLength(1);
    // Counted as pressed, before it is saved.
    fireEvent.click(within(region("Bell")).getByRole("checkbox", { name: /campaign finished by Bell/i }));
    expect(within(region("Bell")).getByText("3 of 3 on")).toBeTruthy();
    // The owner has not agreed to WhatsApp, so none there looks on.
    expect(within(region("WhatsApp")).queryAllByRole("checkbox")).toHaveLength(0);
    expect(within(region("WhatsApp")).getByText("Off")).toBeTruthy();
  });

  it("says where each always-on alert goes, and which places are not set up to get it", async () => {
    await renderClientPage(<AlertsPage />, routes());
    const list = await screen.findByRole("list", { name: "Always on" });
    const marks = Array.from(within(list).getByText("Low credit").closest("li")!.querySelectorAll("[title]")).map((mark) => mark.getAttribute("title"));
    expect(marks).toEqual(["Bell", "Computer, once it is on", "Phone, once it is on", "Email"]);
  });

  it("sends back the cells left off, and offers no box on an always-on row", async () => {
    const { calls } = await renderClientPage(
      <AlertsPage />,
      routes({ "PUT /v1/notifications/preferences": alertPreferencesFixture() }),
    );
    // The first row is the hot-lead row; its email box is the first "by Email".
    const [email] = await screen.findAllByRole("checkbox", { name: /by Email/ });
    expect(screen.queryByRole("checkbox", { name: /Low credit/ })).toBeNull();
    // Nothing to save until something changes.
    expect(screen.queryByRole("button", { name: /Save alerts/ })).toBeNull();
    fireEvent.click(email!);
    fireEvent.click(screen.getByRole("button", { name: /Save alerts/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT");
    const body = JSON.parse(put?.body ?? "{}");
    expect(body.off).toEqual(["hot_lead:email"]);
    expect(body.daily_cap).toBe(12);
  });

  it("keeps what is ticked while a save, somebody else's change or a failed read goes past", async () => {
    let answer: (saved: unknown) => void = () => undefined;
    let read: () => unknown = () => alertPreferencesFixture();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/preferences": () => read(),
        "PUT /v1/notifications/preferences": () => new Promise((resolve) => (answer = resolve)),
      }),
      "acme",
      client,
    );
    const again = () => act(async () => void client.invalidateQueries());
    const box = (name: RegExp) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
    await screen.findAllByRole("checkbox", { name: /by Email/ });
    const saved = alertPreferencesFixture();
    saved.kinds[0]!.cells.email = "off";

    fireEvent.click(screen.getAllByRole("checkbox", { name: /by Email/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: /Save alerts/ }));
    // Ticked while the first save is on its way.
    fireEvent.click(box(/campaign finished by Bell/i));
    await act(async () => answer(saved));
    expect(box(/campaign finished by Bell/i).checked).toBe(false);
    expect(box(/campaign finished by Email/i).checked).toBe(true);
    expect(screen.getByRole("button", { name: /Save alerts/ })).toBeTruthy();

    // The owner changes the limit on another computer.
    read = () => ({ ...saved, daily_cap: 15 });
    await again();
    expect(box(/campaign finished by Bell/i).checked).toBe(false);

    read = () => problem(503, { title: "Down", retryable: false });
    await again();
    expect(await screen.findByText("Your alerts did not load again.")).toBeTruthy();
    expect(box(/campaign finished by Bell/i).checked).toBe(false);
  });

  it("shows a daily limit that is not one of the usual choices as what it is", async () => {
    await renderClientPage(
      <AlertsPage />,
      routes({ "/v1/notifications/preferences": alertPreferencesFixture({ daily_cap: 15 }) }),
    );
    const cap = (await screen.findByLabelText("Most alert emails in a day")) as HTMLSelectElement;
    expect(cap.selectedOptions[0]?.textContent).toBe("15 emails");
  });

  it("keeps the account cells read-only for someone who does not set them", async () => {
    await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/preferences": alertPreferencesFixture({
          governs_account: false,
          account_editable: false,
        }),
      }),
    );
    const boxes = await screen.findAllByRole("checkbox", { name: /by Email/ });
    expect(boxes.every((b) => (b as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getByText(/^The owner sets email, WhatsApp/)).toBeTruthy();
    // The hours and the limit are said, with nothing to press.
    expect(screen.queryByLabelText("Most alert emails in a day")).toBeNull();
    expect(screen.getByText("12 emails")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /quiet hours/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Send me a sample email" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sample WhatsApp/ })).toBeNull();
  });

  it("saves the quiet hours from their tile, and leaves unsaved presses alone", async () => {
    const quiet = alertPreferencesFixture({ quiet_enabled: true });
    const { calls } = await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/preferences": quiet,
        "PUT /v1/notifications/preferences": { ...quiet, quiet_start_hour: 22 },
      }),
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: /campaign finished by Email/i }));
    fireEvent.click(screen.getByRole("button", { name: "Change quiet hours" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    // What is saved goes with it, not the press still waiting for "Save alerts".
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toEqual({
      off: [],
      quiet_enabled: true,
      quiet_start_hour: 22,
      quiet_end_hour: 8,
      daily_cap: 12,
    });
    expect(await screen.findByText("10pm to 8am")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /campaign finished by Email/i }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole("button", { name: "Save alerts" })).toBeTruthy();
  });

  it("draws the quiet hours on the night they cover, and the most emails in a day saves with the rest", async () => {
    const quiet = alertPreferencesFixture({ quiet_enabled: true });
    const { calls, container } = await renderClientPage(
      <AlertsPage />,
      routes({ "/v1/notifications/preferences": quiet, "PUT /v1/notifications/preferences": { ...quiet, daily_cap: 20 } }),
    );
    expect(await screen.findByText("9pm to 8am")).toBeTruthy();
    expect(container.querySelectorAll("[data-quiet]")).toHaveLength(11);
    expect([20, 21, 7, 8].map((hour) => isQuiet(hour, 21, 8))).toEqual([false, true, true, false]);
    expect([12, 13, 15].map((hour) => isQuiet(hour, 13, 15))).toEqual([false, true, false]);
    fireEvent.change(screen.getByLabelText("Most alert emails in a day"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toMatchObject({ daily_cap: 20, quiet_enabled: true, off: [] });
  });
});

/**
 * PHONE ALERTS (D-1054): off and said plainly without a signing key; on a browser that can,
 * the permission is asked from the tap and the subscription the browser returns is what the
 * server receives; a device already on offers pause and test.
 */
describe("a sample", () => {
  it("wears no tick when the server sent nothing", async () => {
    await renderClientPage(
      <AlertsPage />,
      routes({ "POST /v1/notifications/preferences/sample": { queued: false } }),
    );
    const button = await screen.findByRole("button", { name: "Send me a sample email" });
    fireEvent.click(button);
    expect(await screen.findByText("Sent a moment ago. Try again in a few minutes.")).toBeTruthy();
    expect(button.textContent).toContain("Send me a sample");
    expect(button.textContent).not.toContain("Sent");
  });
});

describe("phone alerts", () => {
  beforeEach(() => at("on-your-phone"));
  const KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
  const DEVICE = {
    id: "d1",
    label: "Chrome on Android",
    paused_until: null,
    created_at: "2026-11-28T10:00:00Z",
    last_sent_at: null,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  function pushCapableBrowser() {
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      options: { applicationServerKey: null },
      toJSON: () => ({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: KEY, auth: "BTBZMqHH6r4Tts7J_aSIgg" },
      }),
      unsubscribe: vi.fn(async () => true),
    };
    const registration = {
      pushManager: { getSubscription: vi.fn(async () => null), subscribe: vi.fn(async () => subscription) },
    };
    const requestPermission = vi.fn(async () => "granted");
    vi.stubGlobal("Notification", Object.assign(function Notification() {}, { permission: "default", requestPermission }));
    vi.stubGlobal("PushManager", function PushManager() {});
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn(async () => registration),
        ready: Promise.resolve(registration),
        getRegistration: vi.fn(async () => registration),
      },
    });
    return { requestPermission, registration, subscription };
  }

  async function turnOffThisDevice() {
    const browser = pushCapableBrowser();
    browser.registration.pushManager.getSubscription.mockResolvedValue(browser.subscription as never);
    window.localStorage.setItem("whyb.phoneDevice.acme", "d1");
    const { calls } = await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/push": pushStatusFixture({ available: true, public_key: KEY, devices: [DEVICE] }),
        "DELETE /v1/notifications/push/devices/d1": noContent(),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Switch off/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    return browser;
  }

  it("says plainly that phone alerts are not switched on yet", async () => {
    await renderClientPage(<AlertsPage />, routes());
    expect(await screen.findByText(/Not switched on yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Switch on phone alerts/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on for (your|this) phone/ })).toBeNull();
  });

  it("asks from the tap and sends the browser's subscription", async () => {
    const browser = pushCapableBrowser();
    const { calls } = await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/push": pushStatusFixture({ available: true, public_key: KEY }),
        "PUT /v1/notifications/push/devices": DEVICE,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Switch on phone alerts/ }));
    expect(browser.requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path.includes("/push/devices"))).toBe(true));
    const put = calls.find((c) => c.method === "PUT" && c.path.includes("/push/devices"));
    const body = JSON.parse(put?.body ?? "{}");
    expect(body.endpoint).toBe("https://fcm.googleapis.com/fcm/send/abc");
    expect(body.keys).toEqual({ p256dh: KEY, auth: "BTBZMqHH6r4Tts7J_aSIgg" });
    expect(browser.registration.pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    );
    expect(window.localStorage.getItem("whyb.phoneDevice.acme")).toBe("d1");
  });

  it("turns on with one press on the phone itself", async () => {
    window.history.replaceState(null, "", "/");
    const browser = pushCapableBrowser();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/push": pushStatusFixture({ available: true, public_key: KEY }),
        "PUT /v1/notifications/push/devices": DEVICE,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Turn on for this phone" }));
    expect(browser.requestPermission).toHaveBeenCalledTimes(1);
  });

  it("drops the browser's subscription when this device is turned off", async () => {
    const browser = await turnOffThisDevice();
    expect(browser.subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("whyb.phoneDevice.acme")).toBeNull();
  });

  it("keeps the browser's subscription while another business on it still has alerts on", async () => {
    // One browser has one push subscription; both businesses' devices point at it.
    window.localStorage.setItem("whyb.phoneDevice.other-business", "d9");
    const browser = await turnOffThisDevice();
    expect(browser.subscription.unsubscribe).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("whyb.phoneDevice.acme")).toBeNull();
    expect(window.localStorage.getItem("whyb.phoneDevice.other-business")).toBe("d9");
  });

  it("pauses this device for the rest of today", async () => {
    pushCapableBrowser();
    window.localStorage.setItem("whyb.phoneDevice.acme", "d1");
    const { calls } = await renderClientPage(
      <AlertsPage />,
      routes({
        "/v1/notifications/push": pushStatusFixture({ available: true, public_key: KEY, devices: [DEVICE] }),
        "PATCH /v1/notifications/push/devices/d1": { ...DEVICE, paused_until: "2026-11-28T18:30:00Z" },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Pause for today/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}")).toEqual({ pause: "today" });
    expect(screen.getByRole("button", { name: /Send a test/ })).toBeTruthy();
  });
});

