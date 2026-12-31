import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AppointmentsPage from "@/app/c/[slug]/appointments/page";
import { hiddenPhone, minutesWords, standingOf, stepLines } from "@/app/c/[slug]/appointments/appointmentWords";
import { readTime } from "@/app/c/[slug]/appointments/whenFields";
import { PhoneBar } from "@/app/c/[slug]/PhoneBar";
import { SettingsScreen } from "@/app/c/[slug]/settings/SettingsScreen";
import { ToastProvider } from "@/components/arc/toast";
import type { Appointment, AppointmentDay, ListRead } from "@/lib/api/appointments";
import type { Me } from "@/lib/api/client";
import { walletKey } from "@/lib/api/wallet";
import { clientNavigation, inAccountWords, sidebarEntries, withBookings } from "@/lib/clientNav";
import { ownWordsOf } from "@/lib/ownWords";

import { expectNoA11yViolations } from "./a11y";
import { BOOKINGS_SETTINGS, DAY, NO_BOOKINGS_PAGE, at, booking, dayOf, detail, step } from "./fixtures/appointments";
import { activeTrialBlock, prepaidWallet } from "./fixtures/sharedReads";
import { allowUnansweredRoutes, ownWordsRead, problem, renderClientPage, stillLoading, type ApiCall, type Routes } from "./harness";

/** Who is coming and when, and the calls that remind them (D-1332; docs/APPOINTMENTS.md). */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:dispatch", "bookings:desk", "org:manage", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};
const STAFF: Me = { ...OWNER, role: "staff", permissions: ["leads:read", "bookings:desk", "org:read"] };

/** The words of a business that is no clinic: nothing on these screens may say a word of its own. */
const VISITS = ownWordsRead({ booking: "site visit", bookings: "site visits" });

const ROOT = "/v1/appointments";
const TODAY = `GET ${ROOT}?day=${DAY}`;
const DAYS = `GET ${ROOT}/days?from=${DAY}&days=5`;

const ravi = booking({ state: "coming", answered_at: at("14:31"), calls_made: 1 });
const lakshmi = booking({
  id: "ap-2",
  name: "Lakshmi Devi",
  starts_at: at("17:15"),
  state: "wants_time",
  needs_you: true,
  wanted_at: at("11:00", "2026-12-30"),
  wanted_words: "after lunch is no good",
  with_whom: "Dr Rao",
  source: "call",
});

const days = (needs = 0) => ({ days: [{ day: DAY, total: 2, needs_you: 0 }, { day: "2026-12-30", total: 3, needs_you: needs }] });

function show(list: AppointmentDay | unknown, routes: Routes = {}, client?: QueryClient) {
  return renderClientPage(
    <ToastProvider>
      <AppointmentsPage />
    </ToastProvider>,
    {
      "/v1/me": OWNER,
      "/v1/own-words": VISITS,
      [`${ROOT}/settings`]: BOOKINGS_SETTINGS,
      [`${ROOT}/people`]: { with_whom: ["Dr Rao"] },
      [DAYS]: days(),
      [TODAY]: list,
      ...routes,
    },
    "acme",
    client,
  );
}

const sent = (calls: ApiCall[], method: string, path: string) =>
  calls.filter((call) => call.method === method && call.path === path).map((call) => (call.body ? JSON.parse(call.body) : null));
/** An answer that takes a moment, as every real one does: the button is seen waiting. */
const soon = (body: unknown) => async () => {
  await new Promise((done) => setTimeout(done, 5));
  return body;
};
const press = async (name: string | RegExp, inside: HTMLElement = document.body) => {
  const button = await within(inside).findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(at("16:15")) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("one day", () => {
  it("says how the day stands, who needs the owner and who is next, in the business's own word", async () => {
    const { container } = await show(
      dayOf([ravi, lakshmi, booking({ id: "ap-3", name: "Meena K", state: "cancelled" })], {
        next: { id: "ap-1", name: "Ravi Kumar", phone_e164: null, starts_at: at("16:30") },
      }),
    );
    expect(await screen.findByRole("heading", { name: "2 site visits today" })).toBeTruthy();
    expect(screen.getByText("Next: Ravi Kumar at 4:30 pm")).toBeTruthy();
    const legend = within(screen.getByRole("list", { name: "How the day stands" }));
    expect(legend.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1 coming", "1 needs you", "1 cancelled"]);
    const needs = within(screen.getByRole("region", { name: "Need you" }));
    expect(needs.getByRole("button", { name: "Lakshmi Devi" })).toBeTruthy();
    expect(needs.getByText("Wants tomorrow, 11:00 am")).toBeTruthy();
    const byTime = within(screen.getByRole("region", { name: "By time" }));
    expect(byTime.getByText("Said yes at 2:31 pm")).toBeTruthy();
    expect(container.textContent).not.toMatch(/appointment|patient/i);
    await expectNoA11yViolations(container, "appointments");
  });

  it("puts those who came under those still expected", async () => {
    await show(
      dayOf([
        booking({ id: "a", name: "Came early", starts_at: at("10:00"), state: "arrived", arrived_at: at("09:52") }),
        booking({ id: "b", name: "Still coming", starts_at: at("16:30") }),
      ]),
    );
    const rows = within(await screen.findByRole("region", { name: "By time" })).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getAllByRole("button")[0]!.textContent)).toEqual(["Still coming", "Came early"]);
    expect(rows[1]!.textContent).toContain("9:52\u00a0am");
  });

  it("says when a very full day is not all on the page", async () => {
    const full = dayOf([ravi, lakshmi]);
    await show({ ...full, counts: { ...full.counts, total: 1000 } });
    expect(await screen.findByRole("heading", { name: "1,000 site visits today" })).toBeTruthy();
    expect(screen.getByText("Showing 2 of 1,000")).toBeTruthy();
  });

  it("shows another day, with no arrivals to mark on one still to come", async () => {
    await show(dayOf([ravi]), {
      [DAYS]: days(1),
      [`GET ${ROOT}?day=2026-12-30`]: dayOf([booking({ id: "x", name: "Anil Varma", starts_at: at("10:30", "2026-12-30") })], { day: "2026-12-30" }),
    });
    await press(/^Wed\s*30.*1 need you/);
    expect(await screen.findByRole("heading", { name: "1 site visit tomorrow" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Arrived: Anil Varma" })).toBeNull();
  });

  it("is loading, then empty with the way to fill it", async () => {
    const { unmount } = await show(stillLoading());
    expect(await screen.findByText("Loading site visits")).toBeTruthy();
    unmount();
    await show(dayOf([]));
    expect(await screen.findByText("No site visits today")).toBeTruthy();
    await press("Add a site visit");
    expect(await screen.findByRole("dialog", { name: "Add site visits" })).toBeTruthy();
  });

  it("says a day did not load, never that it is empty", async () => {
    await show(problem(500, { title: "Down", detail: "We could not read this.", kind: "internal" }));
    expect(await screen.findByText(/This day did not load/)).toBeTruthy();
    expect(screen.queryByText(/No site visits/)).toBeNull();
  });
});

describe("arriving", () => {
  it("is one press, which the message takes back", async () => {
    let now: Appointment = ravi;
    const { calls } = await show(() => dayOf([now]), {
      [`POST ${ROOT}/ap-1/arrived`]: (call: ApiCall) => {
        const { arrived } = JSON.parse(call.body!) as { arrived: boolean };
        now = arrived ? { ...ravi, state: "arrived", arrived_at: at("16:15") } : ravi;
        return now;
      },
    });
    await press("Arrived: Ravi Kumar");
    await waitFor(() => expect(screen.getByRole("button", { name: "Arrived: Ravi Kumar" }).getAttribute("aria-pressed")).toBe("true"));
    expect(await screen.findByText("Ravi Kumar is here")).toBeTruthy();
    await press("Undo");
    await waitFor(() => expect(screen.getByRole("button", { name: "Arrived: Ravi Kumar" }).getAttribute("aria-pressed")).toBe("false"));
    expect(sent(calls, "POST", `${ROOT}/ap-1/arrived`)).toEqual([{ arrived: true }, { arrived: false }]);
  });

  it("goes back when it was refused, and says so", async () => {
    await show(dayOf([ravi]), {
      [`POST ${ROOT}/ap-1/arrived`]: problem(409, { title: "It changed", detail: "Somebody cancelled this.", kind: "conflict" }),
    });
    await press("Arrived: Ravi Kumar");
    expect(await screen.findByText("Somebody cancelled this.")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Arrived: Ravi Kumar" }).getAttribute("aria-pressed")).toBe("false"));
  });
});

describe("one person", () => {
  const steps = [
    step({ kind: "asked_time", at: at("15:15"), by: "caller", call_id: "c1", to_at: at("11:00", "2026-12-30") }),
    step({ kind: "reminder_answered", at: at("15:15"), call_id: "c1" }),
    step(),
  ];

  it("is moved to the time they asked for, and the page follows to that day", async () => {
    const moved = { ...lakshmi, state: "booked" as const, needs_you: false, starts_at: at("11:00", "2026-12-30"), wanted_at: null };
    const { calls } = await show(dayOf([lakshmi]), {
      [`GET ${ROOT}/ap-2`]: detail(lakshmi, steps),
      [`POST ${ROOT}/ap-2/take-wanted-time`]: moved,
      [`GET ${ROOT}?day=2026-12-30`]: dayOf([moved], { day: "2026-12-30" }),
    });
    await press("Lakshmi Devi");
    const drawer = await screen.findByRole("dialog", { name: "Lakshmi Devi" });
    expect(within(drawer).getByText("Wants tomorrow at 11:00 am")).toBeTruthy();
    expect(within(drawer).getByText("They said: “after lunch is no good”")).toBeTruthy();
    expect(await within(drawer).findByText("Dr Rao. Booked by Asha on a call")).toBeTruthy();
    // What was said on a call stands with the call, not as a step of its own.
    expect(within(drawer).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Reminder call, 3:15\u00a0pmAnswered. Asked for tomorrow.",
      "Booked, 26 DecBy Asha, on a call",
    ]);
    await expectNoA11yViolations(drawer, "one appointment");
    await press("Move it to then", drawer);
    expect(await screen.findByRole("heading", { name: "1 site visit tomorrow" })).toBeTruthy();
    expect(sent(calls, "POST", `${ROOT}/ap-2/take-wanted-time`)).toHaveLength(1);
  });

  it("moved to the time they asked for, the page goes to that day though nothing is asked any more", async () => {
    const moved = { ...lakshmi, starts_at: lakshmi.wanted_at!, state: "booked" as const, needs_you: false, wanted_at: null, wanted_words: null };
    let now: typeof lakshmi | typeof moved = lakshmi;
    await show(dayOf([lakshmi]), {
      // Slower than a paint, as a server is: the box that asked is gone before this comes.
      [`GET ${ROOT}/ap-2`]: async () => {
        const read = now;
        await new Promise((done) => setTimeout(done, 60));
        return detail(read, steps);
      },
      [`POST ${ROOT}/ap-2/take-wanted-time`]: async () => (now = moved),
      [`GET ${ROOT}?day=2026-12-30`]: dayOf([moved], { day: "2026-12-30" }),
    });
    await press("Lakshmi Devi");
    const drawer = await screen.findByRole("dialog", { name: "Lakshmi Devi" });
    await within(drawer).findByText("Dr Rao. Booked by Asha on a call");
    await press("Move it to then", drawer);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Move it to then" })).toBeNull());
    expect(await screen.findByRole("heading", { name: "1 site visit tomorrow" })).toBeTruthy();
  });

  it("is given another time, sent with what the change was made over", async () => {
    const { calls } = await show(dayOf([lakshmi]), {
      [`GET ${ROOT}/ap-2`]: detail(lakshmi, steps),
      [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at("17:15"))}`]: { at: at("16:20"), kind: "reminder", agent_name: "Asha", reason: null },
      [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at("18:45"))}`]: { at: null, kind: null, agent_name: "Asha", reason: "too_late" },
      [`PATCH ${ROOT}/ap-2`]: { ...lakshmi, starts_at: at("18:45"), state: "booked", needs_you: false },
    });
    await press("Lakshmi Devi");
    await press("Another time");
    type("Time", "6:45 pm");
    expect(await screen.findByText("Too close to the time to remind them")).toBeTruthy();
    await press("Move it");
    await waitFor(() =>
      expect(sent(calls, "PATCH", `${ROOT}/ap-2`)).toEqual([{ expected_updated_at: lakshmi.updated_at, starts_at: at("18:45") }]),
    );
  });

  it("may keep the time it had once its event was made to last all day", async () => {
    // No time they asked for: the desk dragged it to a whole day in Google.
    const untimed = { ...lakshmi, wanted_at: null, wanted_words: null };
    const { calls } = await show(dayOf([untimed]), {
      [`GET ${ROOT}/ap-2`]: detail(untimed, steps),
      [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at("17:15"))}`]: { at: at("16:20"), kind: "reminder", agent_name: "Asha", reason: null },
      [`PATCH ${ROOT}/ap-2`]: { ...untimed, state: "booked", needs_you: false },
    });
    await press("Lakshmi Devi");
    await press("Choose a time");
    await press("Move it");
    await waitFor(() =>
      expect(sent(calls, "PATCH", `${ROOT}/ap-2`)).toEqual([{ expected_updated_at: lakshmi.updated_at, starts_at: at("17:15") }]),
    );
  });

  it("has a name put right after its day has passed, and stays on that day", async () => {
    const missed = booking({ late: true, starts_at: at("16:30", "2026-12-28") });
    const { calls } = await show(dayOf([missed]), {
      [`GET ${ROOT}/ap-1`]: detail(missed),
      [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(missed.starts_at)}`]: { at: null, kind: null, agent_name: "Asha", reason: "answered" },
      [`PATCH ${ROOT}/ap-1`]: { ...missed, name: "Ravi Kiran" },
      [`GET ${ROOT}?day=2026-12-28`]: dayOf([missed], { day: "2026-12-28" }),
    });
    await press("Ravi Kumar");
    await press("Change");
    type("Name", "Ravi Kiran");
    await press("Save");
    await waitFor(() =>
      expect(sent(calls, "PATCH", `${ROOT}/ap-1`)).toEqual([{ expected_updated_at: missed.updated_at, name: "Ravi Kiran" }]),
    );
  });

  it("is not said to be called again for a change that leaves their time as it was", async () => {
    const said = (time: string) => `GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at(time))}`;
    const plan = { at: at("17:00"), kind: "reminder", agent_name: "Asha", reason: null };
    await show(dayOf([ravi]), { [`GET ${ROOT}/ap-1`]: detail(ravi), [said("16:30")]: plan, [said("18:30")]: plan });
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    await press("Change", drawer);
    type("Name", "Ravi K");
    await act(async () => {});
    expect(screen.queryByText(/will remind them/)).toBeNull();
    type("Time", "6:30 pm");
    expect(await screen.findByText("Asha will remind them at 5:00 pm")).toBeTruthy();
  });

  it("is cancelled only after a question that says what stops", async () => {
    const { calls } = await show(dayOf([ravi]), {
      [`GET ${ROOT}/ap-1`]: detail(ravi),
      [`POST ${ROOT}/ap-1/cancel`]: { ...ravi, state: "cancelled" },
    });
    await press("Ravi Kumar");
    await press("Cancel it");
    expect(sent(calls, "POST", `${ROOT}/ap-1/cancel`)).toEqual([]);
    const question = await screen.findByRole("dialog", { name: "Cancel this site visit?" });
    expect(question.textContent).toContain("Our calls to them stop. Nobody tells them");
    await press("Yes, cancel it", question);
    expect(await screen.findByText("Site visit cancelled")).toBeTruthy();
    expect(sent(calls, "POST", `${ROOT}/ap-1/cancel`)).toHaveLength(1);
  });

  it("says beside the button why a call did not go out", async () => {
    await show(dayOf([ravi]), {
      [`GET ${ROOT}/ap-1`]: detail(ravi),
      [`POST ${ROOT}/ap-1/call-now`]: problem(409, { detail: "Calls can only be placed between 9 am and 9 pm." }),
    });
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    await press("Call now", drawer);
    expect(await within(drawer).findByText(/between 9 am and 9 pm/)).toBeTruthy();
  });

  it("without a phone number says it cannot be called, and offers no call", async () => {
    const event = booking({ name: "Pradeep V", phone_e164: null, lead_id: null, source: "calendar", no_call_reason: "no_number" });
    await show(dayOf([event]), { [`GET ${ROOT}/ap-1`]: detail(event, [step({ by: "calendar", by_name: null })]) });
    expect(await screen.findByText("Cannot be called")).toBeTruthy();
    expect(screen.getByText("No phone number")).toBeTruthy();
    await press("Pradeep V");
    const drawer = await screen.findByRole("dialog", { name: "Pradeep V" });
    expect(within(drawer).getByText("No phone number, so it cannot be called")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Add a number" })).toBeTruthy();
    expect(within(drawer).queryByRole("button", { name: "Call now" })).toBeNull();
  });
});

describe("adding", () => {
  it("one person says when they will be reminded, and asks for what is missing", async () => {
    const { calls } = await show(dayOf([ravi]), {
      [`GET ${ROOT}/next-call?starts_at=${encodeURIComponent(at("18:30"))}`]: { at: at("16:30"), kind: "reminder", agent_name: "Asha", reason: null },
      [`POST ${ROOT}`]: soon(booking({ id: "new", name: "Sunita Rao", starts_at: at("18:30") })),
    });
    await press("Add");
    const drawer = await screen.findByRole("dialog", { name: "Add site visits" });
    await press("Add site visit", drawer);
    expect(within(drawer).getByText("Give the number to call.")).toBeTruthy();
    expect(within(drawer).getByText("Give the time, like 4:30 pm.")).toBeTruthy();
    expect(sent(calls, "POST", ROOT)).toEqual([]);

    type("Name", "Sunita Rao");
    type("Phone number", "98000 00310");
    type("Time", "630");
    fireEvent.blur(screen.getByLabelText("Time"));
    expect((screen.getByLabelText("Time") as HTMLInputElement).value).toBe("6:30\u00a0pm");
    type(/^With/, "Dr Rao");
    expect(await within(drawer).findByText("Asha will remind them at 4:30 pm")).toBeTruthy();
    await expectNoA11yViolations(drawer, "add an appointment");
    await press("Add site visit", drawer);
    expect(await screen.findByText("Sunita Rao is down for today at 6:30 pm")).toBeTruthy();
    expect(sent(calls, "POST", ROOT)).toEqual([{ name: "Sunita Rao", phone: "+919800000310", starts_at: at("18:30"), with_whom: "Dr Rao" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  const READ: ListRead = {
    headers: ["Who", "Mobile", "Slot", "Date"],
    columns: { name: 0, phone: 1, day: null, time: 2, with_whom: null },
    rows: [
      { row: 1, name: "Ravi Kumar", phone: "+919800000310", starts_at: at("10:30", "2026-12-30"), with_whom: null },
      { row: 2, name: "Meena K", phone: "+919800000311", starts_at: at("11:00", "2026-12-30"), with_whom: null },
    ],
    left_out: [{ row: 3, why: "no_time", said: "Harish 98000 00312" }],
  };

  /** An upload is an XMLHttpRequest: this one keeps what it was given and answers with `READ`. */
  const given: FormData[] = [];
  class ReadsList {
    status = 200;
    responseText = JSON.stringify(READ);
    withCredentials = false;
    readonly upload = new EventTarget();
    private readonly events = new EventTarget();
    open(): void {}
    setRequestHeader(): void {}
    getResponseHeader = () => "application/json";
    addEventListener = (name: string, listener: EventListener) => this.events.addEventListener(name, listener);
    abort(): void {}
    send(body: FormData): void {
      given.push(body);
      queueMicrotask(() => this.events.dispatchEvent(new Event("load")));
    }
  }

  it("a list shows how it was read, takes a corrected column, says what is left out, and adds the rest", async () => {
    vi.stubGlobal("XMLHttpRequest", ReadsList);
    const { calls } = await show(dayOf([ravi]), {
      [`POST ${ROOT}/list`]: soon({ added: 1, already_there: 1, left_out: 0 }),
      [`GET ${ROOT}?day=2026-12-30`]: dayOf([], { day: "2026-12-30" }),
    });
    await press("Add a list");
    await press("Paste it instead");
    type("Paste the list, one person on each line", "Ravi, 98000 00310, 10:30");
    await press("Read this list");
    const drawer = await screen.findByRole("dialog", { name: "Add site visits" });
    expect(await within(drawer).findByText("3 people found")).toBeTruthy();
    expect(within(drawer).getByText("Ravi Kumar")).toBeTruthy();
    expect(within(drawer).getByText("10:30 am")).toBeTruthy();
    await press("See", drawer);
    expect(within(drawer).getByText("Harish 98000 00312")).toBeTruthy();
    await expectNoA11yViolations(drawer, "a list as it was read");

    await act(async () => {
      fireEvent.change(within(drawer).getByLabelText("Day is in which column"), { target: { value: "3" } });
    });
    expect(given.map((body) => body.get("columns"))).toEqual([null, JSON.stringify({ ...READ.columns, day: 3 })]);
    expect(given[0]!.get("pasted")).toBe("Ravi, 98000 00310, 10:30");
    expect(given[0]!.get("day")).toBe(DAY);

    await press("Add 2 site visits", drawer);
    expect(await screen.findByText("1 site visit added")).toBeTruthy();
    expect(screen.getByText("1 was already there.")).toBeTruthy();
    expect(sent(calls, "POST", `${ROOT}/list`)[0].rows).toHaveLength(2);
    // Everybody on it comes on one day, so that is the day shown.
    expect(await screen.findByText("No site visits tomorrow")).toBeTruthy();
  });

  it("says how many of a list were left out as it was added", async () => {
    vi.stubGlobal("XMLHttpRequest", ReadsList);
    await show(dayOf([ravi]), {
      [`POST ${ROOT}/list`]: soon({ added: 1, already_there: 0, left_out: 1 }),
      [`GET ${ROOT}?day=2026-12-30`]: dayOf([], { day: "2026-12-30" }),
    });
    await press("Add a list");
    await press("Paste it instead");
    type("Paste the list, one person on each line", "Ravi, 98000 00310, 10:30");
    await press("Read this list");
    const drawer = await screen.findByRole("dialog", { name: "Add site visits" });
    await within(drawer).findByText("3 people found");
    await press("Add 2 site visits", drawer);
    expect(await screen.findByText("1 site visit added")).toBeTruthy();
    expect(screen.getAllByText("1 is left out.").length).toBeGreaterThan(0);
  });
});

describe("the calls", () => {
  it("are sentences whose values the server offers, and only what changed is saved", async () => {
    const { calls } = await show(dayOf([ravi]), {
      [`PUT ${ROOT}/settings`]: { ...BOOKINGS_SETTINGS, reminder_minutes: 90, late_on: true, own: ["late_on", "reminder_minutes"] },
    });
    await press("The calls");
    const drawer = await screen.findByRole("dialog", { name: "Calls" });
    const before = await within(drawer).findByLabelText("How long before the time");
    expect(within(before).getAllByRole("option").map((option) => option.textContent)).toEqual(["1 hour", "90 minutes", "2 hours"]);
    expect(within(drawer).getByText(/You are booked at 4:30 today/)).toBeTruthy();
    // What it says of somebody late is news only once that call is on.
    expect(within(drawer).queryByText(/We expected you/)).toBeNull();
    expect(within(drawer).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(before, { target: { value: "90" } });
    fireEvent.click(within(drawer).getByRole("switch", { name: "Late call" }));
    expect(within(drawer).getByText(/We expected you/)).toBeTruthy();
    // Put back to what is in force, it is no change.
    fireEvent.change(within(drawer).getByLabelText("How many more times to call"), { target: { value: "2" } });
    fireEvent.change(within(drawer).getByLabelText("How many more times to call"), { target: { value: "1" } });
    await expectNoA11yViolations(drawer, "appointment calls");
    await press("Save", drawer);
    expect(sent(calls, "PUT", `${ROOT}/settings`)).toEqual([{ reminder_minutes: 90, late_on: true }]);
  });

  it("name the calendar, and lead to where a broken one is fixed", async () => {
    await show(dayOf([ravi]), {
      [`${ROOT}/settings`]: { ...BOOKINGS_SETTINGS, calendar: { ...BOOKINGS_SETTINGS.calendar, state: "problem", problem: "reconnect" } },
    });
    await press("The calls");
    const drawer = await screen.findByRole("dialog", { name: "Calls" });
    expect(await within(drawer).findByText("Google asks you to sign in again.")).toBeTruthy();
    expect(within(drawer).getByRole("link", { name: "Fix it" }).getAttribute("href")).toBe("/c/acme/integrations");
  });

  it("offers no calendar only where one was chosen here", async () => {
    const using = { ...BOOKINGS_SETTINGS, calendar: { ...BOOKINGS_SETTINGS.calendar, credential_id: "cred-1", calendar_id: "primary" } };
    const offered = async (own: string[]) => {
      const { unmount } = await show(dayOf([ravi]), { [`${ROOT}/settings`]: { ...using, own } });
      await press("The calls");
      const box = await within(await screen.findByRole("dialog", { name: "Calls" })).findByLabelText("Which calendar");
      const labels = within(box).getAllByRole("option").map((option) => option.textContent);
      unmount();
      return labels;
    };
    // The agents book in it: put to none it would be back at once.
    expect(await offered([])).toEqual(["Front desk"]);
    expect(await offered(["calendar_id", "credential_id"])).toEqual(["None", "Front desk"]);
  });
});

describe("a day the business has closed", () => {
  const closed = booking({ state: "coming", needs_you: true, no_call_reason: "closed_day" });

  it("says so of who is booked then, and is kept with one press", async () => {
    const kept = { ...closed, needs_you: false, no_call_reason: null };
    const { calls, container } = await show(dayOf([closed]), {
      [`GET ${ROOT}/ap-1`]: detail(closed, [step({ kind: "closed_day", by: "system" })]),
      [`POST ${ROOT}/ap-1/keep`]: soon(kept),
    });
    const needs = within(await screen.findByRole("region", { name: "Need you" }));
    expect(needs.getByText("Coming")).toBeTruthy();
    expect(needs.getByText("You are closed that day")).toBeTruthy();
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    expect(within(drawer).getByText("No reminder goes out until it is kept, moved or cancelled.")).toBeTruthy();
    await expectNoA11yViolations(container, "appointments");
    await press("Keep it", drawer);
    await waitFor(() => expect(sent(calls, "POST", `${ROOT}/ap-1/keep`)).toEqual([null]));
  });

  it("may be given another time instead, and a refused press says why", async () => {
    await show(dayOf([closed]), {
      [`GET ${ROOT}/ap-1`]: detail(closed),
      [`POST ${ROOT}/ap-1/keep`]: problem(409, { detail: "This one is not waiting for you to keep it any more." }),
    });
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    await press("Keep it", drawer);
    expect(await within(drawer).findByText(/not waiting for you to keep it/)).toBeTruthy();
    await press("Another time", drawer);
    expect(await screen.findByRole("dialog", { name: "Choose a time" })).toBeTruthy();
  });

  it("is only told to staff, who cannot settle it", async () => {
    await show(dayOf([closed]), { "/v1/me": STAFF, [`GET ${ROOT}/ap-1`]: detail(closed) });
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    expect(within(drawer).queryByRole("button", { name: "Keep it" })).toBeNull();
  });

  it("is opened by the alert about it", async () => {
    window.history.replaceState(null, "", "/c/acme/appointments?day=2026-12-31");
    await show(dayOf([ravi]), { [`GET ${ROOT}?day=2026-12-31`]: dayOf([closed], { day: "2026-12-31" }) });
    expect(await screen.findByText("You are closed that day")).toBeTruthy();
  });
});

describe("who may do what", () => {
  it("lets staff add people and tick who came, and keeps the rest the owner's", async () => {
    const { calls } = await show(dayOf([ravi, lakshmi]), {
      "/v1/me": STAFF,
      [`GET ${ROOT}/ap-1`]: detail(ravi),
      [`GET ${ROOT}/ap-2`]: detail(lakshmi),
      [`POST ${ROOT}/ap-1/arrived`]: soon({ ...ravi, state: "arrived" }),
    });
    expect(await screen.findByRole("button", { name: "Add" })).toBeTruthy();
    expect(screen.queryByText("Only an account owner can change these.")).toBeNull();
    await press("Lakshmi Devi");
    const asks = await screen.findByRole("dialog", { name: "Lakshmi Devi" });
    expect(within(asks).queryByRole("button", { name: "Move it to then" })).toBeNull();
    fireEvent.click(within(asks).getByRole("button", { name: "Close" }));
    await press("Ravi Kumar");
    const drawer = await screen.findByRole("dialog", { name: "Ravi Kumar" });
    for (const name of ["Cancel it", "Call now", "Change"]) expect(within(drawer).queryByRole("button", { name })).toBeNull();
    expect(within(drawer).getByText("Only an account owner can change these.")).toBeTruthy();
    await press("Arrived", drawer);
    await waitFor(() => expect(sent(calls, "POST", `${ROOT}/ap-1/arrived`)).toEqual([{ arrived: true }]));
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await press("The calls");
    const settings = await screen.findByRole("dialog", { name: "Calls" });
    expect((await within(settings).findByLabelText("How long before the time")).hasAttribute("disabled")).toBe(true);
    expect(within(settings).queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows somebody who may only look why they cannot change it", async () => {
    await show(dayOf([ravi]), { "/v1/me": { ...STAFF, permissions: ["leads:read"] } });
    expect((await screen.findAllByText("Only an account owner can change these.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Arrived: Ravi Kumar" })).toBeNull();
  });

  it("tells a free trial that nobody is called yet, and lets it add people", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The notice reads what the shell has read (`useShellWallet`) and asks for nothing itself.
    client.setQueryData(walletKey("acme"), prepaidWallet({ trial: activeTrialBlock({ test_calls_only: true }) }));
    await show(dayOf([ravi]), {}, client);
    expect(await screen.findByText("Add people now. Nobody is called during the trial.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  });

  it("is off for a business that takes none, until it is turned on here", async () => {
    const { calls } = await show(dayOf([]), {
      [`GET ${ROOT}/settings`]: NO_BOOKINGS_PAGE,
      [`PUT ${ROOT}/settings`]: BOOKINGS_SETTINGS,
    });
    expect(await screen.findByText("This page is off")).toBeTruthy();
    await press("Turn it on");
    expect(await screen.findByText("No site visits today")).toBeTruthy();
    expect(sent(calls, "PUT", `${ROOT}/settings`)).toEqual([{ shown: true }]);
  });

  it("is turned off in Settings", async () => {
    // Settings reads what its other rows say; none of it is this test's.
    allowUnansweredRoutes();
    const { calls } = await renderClientPage(
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>,
      {
        "/v1/me": OWNER,
        "/v1/own-words": VISITS,
        [`GET ${ROOT}/settings`]: BOOKINGS_SETTINGS,
        [`PUT ${ROOT}/settings`]: NO_BOOKINGS_PAGE,
      },
    );
    await press(/Site visits page/);
    fireEvent.click(await screen.findByRole("switch", { name: /Show it in the menu/ }));
    await waitFor(() => expect(sent(calls, "PUT", `${ROOT}/settings`)).toEqual([{ shown: false }]));
  });
});

describe("the menu", () => {
  const entries = (shown: boolean) => sidebarEntries(inAccountWords(withBookings(clientNavigation("acme"), "acme", shown), "acme", ownWordsOf({ bookings: "site visits" })));

  it("has the page over Calls for a business that takes bookings, and is unchanged for others", () => {
    const with_ = entries(true);
    const at_ = with_.findIndex((entry) => entry.label === "Site visits");
    expect(with_[at_]!.divider).toBe(true);
    expect(with_[at_ + 1]).toMatchObject({ label: "Calls", divider: false });
    const without = entries(false);
    expect(without.map((entry) => entry.href)).not.toContain("/c/acme/appointments");
    expect(without.find((entry) => entry.label === "Calls")!.divider).toBe(true);
  });

  const bar = async (settings: unknown) => {
    await renderClientPage(<PhoneBar slug="acme" onMore={() => {}} />, {
      "/v1/own-words": VISITS,
      [`${ROOT}/settings`]: settings,
    });
    return () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));
  };

  it("puts the page in the phone's bar in place of the people", async () => {
    const links = await bar(BOOKINGS_SETTINGS);
    await waitFor(() => expect(links()).toEqual(["/c/acme", "/c/acme/appointments", "/c/acme/calls"]));
    expect(screen.getByRole("link", { name: "Site visits" })).toBeTruthy();
  });

  it("leaves the bar as it was for everybody else", async () => {
    const links = await bar(NO_BOOKINGS_PAGE);
    expect(links()).toEqual(["/c/acme", "/c/acme/leads", "/c/acme/calls"]);
  });

  it("opens as this browser last saw it, before the server has said", async () => {
    window.localStorage.setItem("whyb.bookings-shown.acme", "1");
    const links = await bar(stillLoading());
    expect(links()).toContain("/c/acme/appointments");
  });
});

describe("the words", () => {
  it("read a time as it is typed at a desk", () => {
    expect(["4:30 pm", "430", "4.30", "16:30", "9", "12", "12 am", "7:15 a.m.", "౪:౩౦"].map(readTime)).toEqual([
      "16:30", "16:30", "16:30", "16:30", "09:00", "12:00", "00:00", "07:15", "16:30",
    ]);
    expect(["", "soon", "25:00", "4:75", "14 pm"].map(readTime)).toEqual([null, null, null, null, null]);
  });

  it("hide the middle of a number that stands for a name", () => {
    expect(hiddenPhone("+919800000210")).toBe("+91 98••• ••210");
  });

  it("say each standing in a few words", () => {
    const said = (over: Partial<Appointment>) => {
      const { chip, note } = standingOf(booking(over), DAY, DAY);
      return [chip, note?.replace("\u00a0", " ") ?? null];
    };
    expect(said({ late: true, state: "coming", next_call: { kind: "late", at: at("16:40") } })).toEqual(["Not here yet", "Late call at 4:40 pm"]);
    expect(said({ next_call: { kind: "reminder", at: at("14:30") } })).toEqual(["Not asked yet", "Reminder at 2:30 pm"]);
    expect(said({ no_call_reason: "off" })).toEqual(["Not asked yet", "Reminders are off"]);
    expect(said({ state: "no_answer", calls_made: 2, needs_you: true })).toEqual(["No answer, called 2 times", null]);
    expect(said({ last_call: { kind: "reminder", at: at("14:30"), reached: true }, no_call_reason: "answered" })).toEqual(["No clear answer", null]);
    expect(standingOf(booking({ next_call: { kind: "reminder", at: at("19:00") } }), "2026-12-30", DAY).note).toBe("Reminder today at 7:00\u00a0pm");
    expect([minutesWords(90), minutesWords(120), minutesWords(1440)]).toEqual(["90 minutes", "2 hours", "24 hours"]);
  });

  it("keep a step this app does not know", () => {
    expect(stepLines([step({ kind: "something_new", at: at("10:00") })], DAY)[0]).toMatchObject({ title: "Changed, 10:00\u00a0am" });
  });
});
