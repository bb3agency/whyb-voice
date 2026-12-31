import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AppointmentMessagesPage from "@/app/c/[slug]/appointments/messages/page";
import AppointmentsPage from "@/app/c/[slug]/appointments/page";
import { messageLine, standingOf, stepLines } from "@/app/c/[slug]/appointments/appointmentWords";
import { SettingsScreen } from "@/app/c/[slug]/settings/SettingsScreen";
import { ToastProvider } from "@/components/arc/toast";
import type { Appointment, AppointmentSettings } from "@/lib/api/appointments";
import type { Me } from "@/lib/api/client";

import { expectNoA11yViolations } from "./a11y";
import { BOOKINGS_SETTINGS, DAY, NO_BOOKINGS_PAGE, at, booking, dayOf, detail, step } from "./fixtures/appointments";
import { allowUnansweredRoutes, ownWordsRead, renderClientPage, type ApiCall, type Routes } from "./harness";

/** How a booking reaches people: by WhatsApp, by a call, or both (D-1400; docs/APPOINTMENTS.md §8). */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:dispatch", "bookings:desk", "org:manage", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};
const VISITS = ownWordsRead({ booking: "site visit", bookings: "site visits" });
const ROOT = "/v1/appointments";
const PAGE = "/c/acme/appointments/messages";

function show(settings: Partial<AppointmentSettings> = {}, routes: Routes = {}) {
  return renderClientPage(
    <ToastProvider>
      <AppointmentMessagesPage />
    </ToastProvider>,
    { "/v1/me": OWNER, "/v1/own-words": VISITS, [`${ROOT}/settings`]: { ...BOOKINGS_SETTINGS, ...settings }, ...routes },
  );
}

const card = (name: string) => screen.findByRole("region", { name }).then((region) => within(region));
const choose = (inside: ReturnType<typeof within>, name: RegExp | string) => fireEvent.click(inside.getByRole("radio", { name }));
/** Whether they may change it is an answer of its own. */
const flip = async (inside: ReturnType<typeof within>) => {
  const toggle = inside.getByRole("switch") as HTMLInputElement;
  await waitFor(() => expect(toggle.disabled).toBe(false));
  fireEvent.click(toggle);
};
const labels = (inside: ReturnType<typeof within>) => inside.getAllByRole("combobox").map((box: HTMLElement) => (box as HTMLSelectElement).labels![0]!.textContent);
const puts = (calls: ApiCall[]) => calls.filter((call) => call.method === "PUT").map((call) => JSON.parse(call.body!));
const press = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};
const plain = (text: string | null) => text?.replaceAll("\u00a0", " ") ?? null;

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(at("16:15")) });
});
afterEach(() => vi.useRealTimers());

describe("the page", () => {
  it("shows each message as its reader sees it, in the business's own word", async () => {
    const { container } = await show({ reminder_by: "whatsapp" });
    const strip = await card("WhatsApp is connected");
    expect(strip.getByText("+91 90000 00020. Meta charges your card per message.")).toBeTruthy();
    const booked = within(await screen.findByRole("figure", { name: "The WhatsApp they get when they book" }));
    expect(booked.getByText("Booking confirmed")).toBeTruthy();
    // *word* is bold on a phone, and its marks are not shown.
    expect(booked.getByText("Sri Homes").className).toContain("font-semibold");
    const reminder = screen.getByRole("figure", { name: "The WhatsApp they get before the time" });
    expect(within(reminder).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["I'm coming", "Another time", "Cancel it"]);
    expect(container.textContent).not.toMatch(/\*|appointment/i);
    await expectNoA11yViolations(container, "booking messages");
  });

  it("draws what the server wrote as words, never as markup", async () => {
    const [booked, ...others] = BOOKINGS_SETTINGS.messages;
    const { container } = await show({ messages: [{ ...booked!, body: "At *<img src=x>* now" }, ...others] });
    expect(await screen.findByText("<img src=x>")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });

  it("saves only what was changed, all at once", async () => {
    const { calls } = await show({}, { [`PUT ${ROOT}/settings`]: { ...BOOKINGS_SETTINGS, booked_message_on: true, reminder_by: "both", reply_wait_minutes: 15 } });
    await flip(await card("When they book"));
    const before = await card("Before the time");
    choose(before, "Both");
    fireEvent.change(before.getByLabelText("Then call after"), { target: { value: "15" } });
    // Put back to what is in force, it is no change.
    fireEvent.change(before.getByLabelText("No answer? Call again"), { target: { value: "2" } });
    fireEvent.change(before.getByLabelText("No answer? Call again"), { target: { value: "1" } });
    await press("Save changes");
    expect(puts(calls)).toEqual([{ booked_message_on: true, reminder_by: "both", reply_wait_minutes: 15 }]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull());
  });

  it("goes back to what is saved with Cancel", async () => {
    await show();
    const late = await card("If they do not come");
    await flip(late);
    expect((late.getByRole("switch") as HTMLInputElement).checked).toBe(true);
    await press("Cancel");
    expect((late.getByRole("switch") as HTMLInputElement).checked).toBe(false);
  });

  it("is only read by somebody who may not change it", async () => {
    await show({}, { "/v1/me": { ...OWNER, role: "staff", permissions: ["leads:read", "org:read"] } });
    const before = await card("Before the time");
    await waitFor(() => expect((before.getByRole("switch") as HTMLInputElement).disabled).toBe(true));
    expect(before.getAllByRole("radio").every((radio) => (radio as HTMLInputElement).disabled)).toBe(true);
  });

  it("says a failed read, and is off with the page of bookings", async () => {
    const { unmount } = await show({}, { [`${ROOT}/settings`]: () => { throw new Error("down"); } });
    expect(await screen.findByText(/These settings did not load/)).toBeTruthy();
    unmount();
    await show(NO_BOOKINGS_PAGE);
    expect(await screen.findByText("This page is off")).toBeTruthy();
  });

  it.each([
    ["booked", "When they book"],
    ["reminder", "Before the time"],
    ["late", "If they do not come"],
    ["after", "After the visit"],
  ] as const)("has no %s moment while we have it off for everybody, and keeps the rest", async (part, name) => {
    await show({ offered: { ...BOOKINGS_SETTINGS.offered, [part]: false } });
    await screen.findByRole("region", { name: "WhatsApp is connected" });
    const moments = ["When they book", "Before the time", "If they do not come", "After the visit"];
    expect(moments.filter((moment) => screen.queryByRole("region", { name: moment }) === null)).toEqual([name]);
  });

  it("keeps who calls and the calendar when all four are off, with nothing said of WhatsApp", async () => {
    await show({ offered: { page: true, booked: false, reminder: false, late: false, after: false } });
    expect(await screen.findByLabelText("Who calls")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "WhatsApp is connected" })).toBeNull();
  });
});

describe("how each reaches them", () => {
  it("asks only what the choice uses", async () => {
    await show();
    const before = await card("Before the time");
    expect(labels(before)).toEqual(["Call them before", "If that is too early in the day", "No answer? Call again", "Each time after"]);
    expect(before.getByText(/You are booked at 4:30 today/)).toBeTruthy();
    choose(before, "WhatsApp");
    expect(labels(before)).toEqual(["Send it before", "If that is too early in the day"]);
    expect(before.queryByText(/You are booked at 4:30 today/)).toBeNull();
    choose(before, "Both");
    expect(labels(before)).toEqual(["Send it before", "Then call after", "If that is too early in the day", "No answer? Call again", "Each time after"]);
    expect(before.getByText("Both: WhatsApp first, then a call if they do not reply.")).toBeTruthy();
    expect(before.getByText("Booking reminder")).toBeTruthy();
    expect(before.getByText(/You are booked at 4:30 today/)).toBeTruthy();
    fireEvent.change(before.getByLabelText("No answer? Call again"), { target: { value: "0" } });
    expect(labels(before)).not.toContain("Each time after");
  });

  it("gives the server's own time of day back as it wrote it", async () => {
    const { calls } = await show({}, { [`PUT ${ROOT}/settings`]: BOOKINGS_SETTINGS });
    fireEvent.change((await card("Before the time")).getByLabelText("If that is too early in the day"), { target: { value: "18:00" } });
    const after = await card("After the visit");
    fireEvent.change(after.getByLabelText("At"), { target: { value: "16:00" } });
    fireEvent.change(after.getByLabelText("Send it"), { target: { value: "0" } });
    expect(after.getByText(/nothing goes out/)).toBeTruthy();
    await press("Save changes");
    expect(puts(calls)).toEqual([{ evening_at: "18:00:00", after_at: "16:00:00", after_days: 0 }]);
  });

  it("takes how long somebody who just booked is left alone from the server", async () => {
    await show({ after_talk_minutes: 120 });
    expect((await card("Before the time")).getByText("No reminder within 2 hours of the call they booked on.")).toBeTruthy();
  });

  it("offers with both only a wait that leaves time for the call", async () => {
    const { calls } = await show({ reminder_by: "both", reminder_minutes: 120, reply_wait_minutes: 45 }, { [`PUT ${ROOT}/settings`]: BOOKINGS_SETTINGS });
    const before = await card("Before the time");
    fireEvent.change(before.getByLabelText("Send it before"), { target: { value: "60" } });
    const waits = within(before.getByLabelText("Then call after")).getAllByRole("option") as HTMLOptionElement[];
    expect(waits.map((one) => Number(one.value)).every((wait) => wait <= 30)).toBe(true);
    await press("Save changes");
    expect(puts(calls)).toEqual([{ reminder_minutes: 60, reply_wait_minutes: 30 }]);
  });

  it("says the agent books another time only where a calendar holds them", async () => {
    const none = { ...BOOKINGS_SETTINGS.calendar, credential_id: null, calendar_id: null, state: null };
    await show({ late_on: true, late_by: "whatsapp", calendar: none });
    expect((await card("If they do not come")).getByText(/You give it to them/)).toBeTruthy();
  });

  it("gives the address, or the way to add one", async () => {
    const { unmount } = await show();
    const booked = await card("When they book");
    fireEvent.click(booked.getByRole("checkbox", { name: /Your address/ }));
    expect(booked.getByText("The message changes once you save.")).toBeTruthy();
    unmount();
    await show({ address: null });
    const without = await card("When they book");
    expect((without.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(without.getByText("You have not added an address.")).toBeTruthy();
    expect(without.getByRole("link", { name: "Add it" }).getAttribute("href")).toContain("/c/acme/settings/business?");
  });
});

describe("a WhatsApp that cannot send", () => {
  it("not connected, stays a choice that says what it does and leads to where it is connected", async () => {
    await show({ whatsapp: { state: "not_connected", number: null }, messages: BOOKINGS_SETTINGS.messages.map((one) => ({ ...one, state: "not_connected" as const })) });
    const strip = await card("WhatsApp is not connected");
    expect(strip.getByRole("link", { name: "Connect WhatsApp" }).getAttribute("href")).toBe("/c/acme/integrations#whatsapp");
    const before = await card("Before the time");
    choose(before, /^WhatsApp\s*Not connected$/);
    expect(before.getByText("WhatsApp cannot send now, so nobody is reminded.")).toBeTruthy();
    expect(before.getByRole("link", { name: "Connect WhatsApp" })).toBeTruthy();
    choose(before, /^Both\s*Not connected$/);
    expect(before.getByText("WhatsApp cannot send now, so they are only called.")).toBeTruthy();
    const booked = await card("When they book");
    await flip(booked);
    expect(booked.getByText("WhatsApp cannot send now, so nobody gets this message.")).toBeTruthy();
  });

  it.each([
    ["reconnect", "WhatsApp has to be connected again", "Reconnect WhatsApp"],
    ["account_problem", "Your WhatsApp number cannot send yet", "See what's wrong"],
    ["provider_setup", "Your WhatsApp number is not connected here", "Connect WhatsApp"],
    ["unsent", "WhatsApp is connected", "See what's wrong"],
  ] as const)("%s has one press that puts it right", async (state, title, button) => {
    await show({ whatsapp: { state, number: "+91 90000 00020" } });
    expect((await card(title)).getByRole("link", { name: button })).toBeTruthy();
  });

  it("opens the owner's account at Meta for a payment", async () => {
    await show({ whatsapp: { state: "payment", number: null } }, { "/v1/whatsapp": { setup: { payment_method_url: "https://business.facebook.com/billing" } } });
    const link = await (await card("Meta could not take payment")).findByRole("link", { name: "Fix payment in Meta" });
    expect(link.getAttribute("href")).toBe("https://business.facebook.com/billing");
  });

  it("says under one message that Meta is still checking it", async () => {
    await show({ messages: BOOKINGS_SETTINGS.messages.map((one) => (one.kind === "after" ? { ...one, state: "waiting" as const } : one)) });
    expect((await card("After the visit")).getByText(/^Meta is checking this message/)).toBeTruthy();
    expect((await card("When they book")).queryByText(/^Meta is checking/)).toBeNull();
  });
});

describe("the calls and the calendar", () => {
  it("name a broken calendar, and lead to where it is fixed", async () => {
    await show({ calendar: { ...BOOKINGS_SETTINGS.calendar, state: "problem", problem: "reconnect" } });
    const rest = await card("Calls and calendar");
    expect(rest.getByText("Google asks you to sign in again.")).toBeTruthy();
    expect(rest.getByRole("link", { name: "Fix it" }).getAttribute("href")).toBe("/c/acme/integrations");
    expect(labels(rest)).toEqual(["Who calls", "Google Calendar", "How long one takes"]);
  });

  it("offer no calendar only where one was chosen here", async () => {
    const offered = async (own: string[]) => {
      const { unmount } = await show({ own });
      const box = (await card("Calls and calendar")).getByLabelText("Google Calendar");
      const names = within(box).getAllByRole("option").map((option) => option.textContent);
      unmount();
      return names;
    };
    // The agents book in it: put to none it would be back at once.
    expect(await offered([])).toEqual(["Front desk"]);
    expect(await offered(["calendar_id", "credential_id"])).toEqual(["None", "Front desk"]);
  });
});

describe("the way there", () => {
  it("is on the page of bookings and in Settings", async () => {
    const bookings = await renderClientPage(
      <ToastProvider>
        <AppointmentsPage />
      </ToastProvider>,
      {
        "/v1/me": OWNER,
        "/v1/own-words": VISITS,
        [`${ROOT}/settings`]: BOOKINGS_SETTINGS,
        [`GET ${ROOT}/days?from=${DAY}&days=5`]: { days: [] },
        [`GET ${ROOT}?day=${DAY}`]: dayOf([booking()]),
      },
    );
    expect((await screen.findByRole("link", { name: "Site visit messages" })).getAttribute("href")).toBe(PAGE);
    bookings.unmount();
    // Settings reads what its other rows say; none of it is this test's.
    allowUnansweredRoutes();
    await renderClientPage(
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>,
      { "/v1/me": OWNER, "/v1/own-words": VISITS, [`${ROOT}/settings`]: BOOKINGS_SETTINGS },
    );
    expect((await screen.findByRole("link", { name: /Site visit messages/ })).getAttribute("href")).toBe(PAGE);
  });
});

describe("one booking", () => {
  const note = (over: Partial<Appointment>) => {
    const { chip, note: said } = standingOf(booking(over), DAY, DAY);
    return [chip, plain(said)];
  };
  const wrote = (over: Partial<NonNullable<Appointment["last_message"]>> = {}) => ({ kind: "reminder" as const, at: at("14:30"), sent: true, reason: null, answer: null, ...over });

  it("tells a WhatsApp from a call in the day's list", () => {
    expect(note({ next_call: { kind: "reminder", at: at("14:30"), by: "whatsapp" } })).toEqual(["Not asked yet", "WhatsApp at 2:30 pm"]);
    expect(note({ last_message: wrote(), next_call: { kind: "reminder", at: at("15:00"), by: "call" } })).toEqual([
      "No answer yet",
      "WhatsApp sent at 2:30 pm. Reminder at 3:00 pm",
    ]);
    expect(note({ state: "wants_time", next_call: { kind: "new_time", at: at("15:00"), by: "call" } })).toEqual([
      "Wants another time",
      "Call to choose a new time at 3:00 pm",
    ]);
    expect(note({ last_message: wrote({ kind: "booked" }) })).toEqual(["Not asked yet", "WhatsApp sent at 2:30 pm"]);
    expect(note({ no_call_reason: "no_whatsapp" })).toEqual(["Not asked yet", "WhatsApp could not go"]);
    expect(note({ no_call_reason: "no_whatsapp", last_message: wrote({ sent: false, reason: "recipient_not_opted_in" }) })).toEqual([
      "Not asked yet",
      "WhatsApp did not go. They have not agreed to messages.",
    ]);
  });

  it("says of a message that it is on its way, and why one did not go", () => {
    expect(messageLine(wrote({ sent: false }), DAY, DAY)).toBe("WhatsApp is on its way");
    expect(messageLine(wrote({ sent: false, reason: "booking_changed" }), DAY, DAY)).toBe("WhatsApp did not go. The booking changed before it went.");
    expect(plain(messageLine(wrote(), "2026-12-30", DAY))).toBe("WhatsApp sent today at 2:30 pm");
  });

  it("says what they answered, and who asked for a call nobody took", () => {
    expect(note({ last_message: wrote({ answer: "wrote" }) })).toEqual(["Replied on WhatsApp", null]);
    expect(stepLines([], DAY, wrote({ kind: "after", answer: "no" }))[0]!.line).toBe("They said no, thank you");
    expect(note({ state: "arrived", no_call_reason: "not_reached" })).toEqual(["Needs you", "They asked for a call and did not pick up"]);
    expect(note({ no_call_reason: "not_agreed" })).toEqual(["Not asked yet", "They have not agreed to WhatsApp"]);
  });

  it("puts the WhatsApp and what they tapped among what happened, in order", () => {
    const steps = [
      step({ kind: "coming", at: at("14:40"), by: "caller", by_name: null }),
      step({ kind: "booked", at: at("09:00"), by_name: "Asha" }),
    ];
    expect(stepLines(steps, DAY, wrote()).map(({ title, line }) => [plain(title), line])).toEqual([
      ["Said they are coming, 2:40 pm", "On WhatsApp"],
      ["WhatsApp sent, 2:30 pm", "Asked if they are coming"],
      ["Booked, 9:00 am", "By Asha, on a call"],
    ]);
  });

  it("names the calls after the visit and for a new time", () => {
    const line = (kind: string, call_id: string | null = null) => {
      const { title, line: said } = stepLines([step({ kind, at: at("14:40"), call_id })], DAY)[0]!;
      return [plain(title), said];
    };
    expect(line("after_answered", "c1")).toEqual(["Call after the visit, 2:40 pm", "Answered"]);
    expect(line("after_missed")).toEqual(["Call after the visit, 2:40 pm", "Nobody answered"]);
    expect(line("after_refused")).toEqual(["Call after the visit, 2:40 pm", "The call could not be made"]);
    expect(line("new_time_missed")).toEqual(["Call to choose a new time, 2:40 pm", "Nobody answered"]);
  });

  it("opened, says what comes next and that it is a WhatsApp", async () => {
    const item = booking({ next_call: { kind: "reminder", at: at("16:20"), by: "whatsapp" } });
    await renderClientPage(
      <ToastProvider>
        <AppointmentsPage />
      </ToastProvider>,
      {
        "/v1/me": OWNER,
        "/v1/own-words": VISITS,
        [`${ROOT}/settings`]: BOOKINGS_SETTINGS,
        [`GET ${ROOT}/days?from=${DAY}&days=5`]: { days: [] },
        [`GET ${ROOT}?day=${DAY}`]: dayOf([item]),
        [`GET ${ROOT}/ap-1`]: detail(item),
      },
    );
    await press("Ravi Kumar");
    const steps = within(await screen.findByRole("list", { name: "What happened so far" }));
    expect(steps.getByText("WhatsApp reminder")).toBeTruthy();
    expect(plain(steps.getAllByRole("listitem")[0]!.textContent)).toContain("Today at 4:20 pm");
  });

  it("being added, is told of the WhatsApp they will get", async () => {
    await renderClientPage(
      <ToastProvider>
        <AppointmentsPage />
      </ToastProvider>,
      {
        "/v1/me": OWNER,
        "/v1/own-words": VISITS,
        [`${ROOT}/settings`]: BOOKINGS_SETTINGS,
        [`${ROOT}/people`]: { with_whom: [] },
        [`GET ${ROOT}/days?from=${DAY}&days=5`]: { days: [] },
        [`GET ${ROOT}?day=${DAY}`]: dayOf([booking()]),
        [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at("20:30"))}&just_booked=true`]: { at: at("19:15"), kind: "reminder", by: "whatsapp", agent_name: "Asha", reason: null },
      },
    );
    await press("Add");
    const drawer = within(await screen.findByRole("dialog"));
    expect((drawer.getByRole("checkbox", { name: /They booked just now/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(drawer.getByLabelText("Phone number"), { target: { value: "98000 00310" } });
    fireEvent.change(drawer.getByLabelText("Time"), { target: { value: "8:30 pm" } });
    expect(await drawer.findByText("WhatsApp at 7:15 pm, if they agreed to WhatsApp")).toBeTruthy();
  });
});
