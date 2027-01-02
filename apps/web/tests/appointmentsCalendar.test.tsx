import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AppointmentsPage from "@/app/c/[slug]/appointments/page";
import { hoursShown, placed, shutParts, weekOf } from "@/app/c/[slug]/appointments/calendar/blocks";
import { ToastProvider } from "@/components/arc/toast";
import type { Appointment, AppointmentSpan, SpanDay } from "@/lib/api/appointments";
import type { Me } from "@/lib/api/client";

import { expectNoA11yViolations } from "./a11y";
import { BOOKINGS_SETTINGS, DAY, at, booking, dayOf, detail } from "./fixtures/appointments";
import { allowUnansweredRoutes, ownWordsRead, problem, renderClientPage, type ApiCall, type Routes } from "./harness";

/** The calendar on the bookings page (D-1428). The day is Tuesday 29 December 2026, a quarter past four. */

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
const ROOT = "/v1/appointments";
const MONDAY = "2026-12-28";
const TEN_TO_SEVEN = [{ opens: 600, closes: 1140 }];

const add = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const indiaDay = (instant: string) => new Date(Date.parse(instant) + 5.5 * 36e5).toISOString().slice(0, 10);

function span(from: string, days: number, items: Appointment[], over: Partial<Record<string, Partial<SpanDay>>> = {}): AppointmentSpan {
  return {
    today: DAY,
    hours_given: true,
    with_whom: [...new Set(items.flatMap((item) => (item.with_whom ? [item.with_whom] : [])))],
    items,
    days: Array.from({ length: days }, (_, n) => {
      const day = add(from, n);
      const held = items.filter((item) => indiaDay(item.starts_at) === day);
      return {
        day,
        total: held.filter((item) => item.state !== "cancelled").length,
        cancelled: held.filter((item) => item.state === "cancelled").length,
        needs_you: held.filter((item) => item.needs_you).length,
        closed: false,
        sittings: TEN_TO_SEVEN,
        ...over[day],
      };
    }),
  };
}

const ravi = booking({ id: "ap-1", state: "coming", starts_at: at("17:00", "2026-12-30"), with_whom: "Dr Rao" });
const meena = booking({ id: "ap-2", name: "Meena K", starts_at: at("11:00"), with_whom: "Dr Meera" });
const gone = booking({ id: "ap-3", name: "Harish", state: "cancelled", starts_at: at("12:00", "2026-12-31") });
const WEEK = [meena, ravi, gone];

function show(routes: Routes = {}) {
  return renderClientPage(
    <ToastProvider>
      <AppointmentsPage />
    </ToastProvider>,
    {
      "/v1/me": OWNER,
      "/v1/own-words": ownWordsRead({ booking: "site visit", bookings: "site visits" }),
      [`${ROOT}/settings`]: BOOKINGS_SETTINGS,
      [`${ROOT}/people`]: { with_whom: [] },
      [`GET ${ROOT}/days?from=${DAY}&days=5`]: { days: [] },
      [`GET ${ROOT}?day=${DAY}`]: dayOf([]),
      [`GET ${ROOT}/span?from=${MONDAY}&days=7`]: span(MONDAY, 7, WEEK, { "2027-01-03": { closed: true, sittings: [] } }),
      ...routes,
    },
    "acme",
  );
}
const look = async (view: string) => {
  const choice = await screen.findByRole("radio", { name: view });
  await act(async () => {
    fireEvent.click(choice);
  });
};
const press = async (name: string | RegExp, inside: HTMLElement = document.body) => {
  const button = await within(inside).findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};
const patches = (calls: ApiCall[]) => calls.filter((call) => call.method === "PATCH").map((call) => JSON.parse(call.body!));

/** jsdom lays nothing out: each day is 100px wide side by side, and the grid's top is at 0. */
function laidOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const column = this.closest("section[aria-label]");
    const all = [...document.querySelectorAll("section[aria-label]")].filter((one) => one.querySelector("[data-slot-hour]"));
    const nth = column ? all.indexOf(column) : -1;
    const left = Math.max(0, nth) * 100;
    const top = this === column ? 0 : Number.parseFloat(this.style.top) || 0;
    return { left, right: left + 100, top, bottom: 2000, width: 100, height: 2000, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  });
}
function carry(from: HTMLElement, to: { x: number; y: number }, { drop = true, by = "mouse" } = {}) {
  const event = (type: string, x: number, y: number) => {
    const made = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(made, "pointerType", { value: by });
    return made;
  };
  const at0 = from.getBoundingClientRect();
  act(() => void from.dispatchEvent(event("pointerdown", at0.left + 10, at0.top + 5)));
  act(() => void window.dispatchEvent(event("pointermove", to.x, to.y + 5)));
  if (drop) act(() => void window.dispatchEvent(event("pointerup", to.x, to.y + 5)));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(at("16:15")) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("where a booking is drawn", () => {
  const one = (from: string, minutes: number, id: string) =>
    booking({ id, starts_at: at(from), ends_at: new Date(Date.parse(at(from)) + minutes * 6e4).toISOString() });

  it("puts those that share a minute side by side, and the next one alone again", () => {
    const at3 = placed([one("10:00", 60, "a"), one("10:30", 60, "b"), one("11:00", 30, "c"), one("12:00", 30, "d")]);
    expect(at3.map(({ item, lane, lanes }) => [item.id, lane, lanes])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 2],
      ["d", 0, 1],
    ]);
  });

  it("is never too thin to read, and ends at midnight", () => {
    const [short] = placed([one("10:00", 5, "a")]);
    expect(short!.to - short!.from).toBe(20);
    const [late] = placed([one("23:30", 90, "b")]);
    expect(late!.to).toBe(1440);
  });

  it("starts at the earliest opening or booking, and greys only hours that are known to be shut", () => {
    const day = span(DAY, 1, []).days[0]!;
    expect(hoursShown([day], [one("08:20", 30, "a")])).toEqual([8, 19]);
    expect(hoursShown([{ ...day, closed: true, sittings: [] }], [])).toEqual([0, 24]);
    const clinic = { ...day, sittings: [{ opens: 600, closes: 780 }, { opens: 1020, closes: 1260 }] };
    expect(shutParts(clinic, [9, 21])).toEqual([{ from: 540, to: 600 }, { from: 780, to: 1020 }]);
    expect(shutParts({ ...day, sittings: [] }, [9, 21])).toEqual([]);
  });

  it("counts a week from Monday", () => {
    expect(weekOf("2027-01-03")).toEqual([MONDAY, DAY, "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });
});

describe("a week", () => {
  it("shows each booking on its day in the business's own word, and the list stays as it was", async () => {
    const { container } = await show();
    expect(await screen.findByText("No site visits today")).toBeTruthy();
    await look("Week");
    expect(await screen.findByRole("button", { name: /^Ravi Kumar\. Tomorrow, 5:00.pm\. Dr Rao\. Coming$/ })).toBeTruthy();
    expect(screen.getByText("2 site visits")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "3 Jan 2027" })).getByText("Closed")).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("opens next time as it was left, but on the list for an alert about one day", async () => {
    window.localStorage.setItem("whyb.bookings-view.acme", "week");
    await show();
    expect(await screen.findByRole("button", { name: /^Ravi Kumar\./ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Week" })).toHaveProperty("ariaChecked", "true");
  });

  it("shows one person's bookings, and lets everybody back", async () => {
    const { calls } = await show({ [`GET ${ROOT}/span?from=${MONDAY}&days=7&with=Dr%20Rao`]: { ...span(MONDAY, 7, [ravi]), with_whom: ["Dr Meera", "Dr Rao"] } });
    await look("Week");
    await press("Dr Rao");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Meena K\./ })).toBeNull());
    expect(calls.some((call) => call.path.includes("with=Dr%20Rao"))).toBe(true);
    await press("Everyone");
    expect(await screen.findByRole("button", { name: /^Meena K\./ })).toBeTruthy();
  });

  it("says when it did not load, and asks again", async () => {
    await show({ [`GET ${ROOT}/span?from=${MONDAY}&days=7`]: problem(503, "unavailable") });
    await look("Week");
    expect(await screen.findByText("Site visits did not load.")).toBeTruthy();
  });

  it("marks somebody as arrived from their card", async () => {
    const { calls } = await show({ [`POST ${ROOT}/ap-2/arrived`]: { ...meena, state: "arrived" } });
    await look("Week");
    await press(/^Meena K\./);
    await press("Arrived", await screen.findByRole("dialog", { name: "Meena K" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${ROOT}/ap-2/arrived`)).toBe(true));
  });

  it("gives another time without carrying anything", async () => {
    allowUnansweredRoutes();
    await show({ [`GET ${ROOT}/ap-1`]: detail(ravi) });
    await look("Week");
    await press(/^Ravi Kumar\./);
    await press("Change time");
    expect(await screen.findByRole("button", { name: "Move it" })).toBeTruthy();
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("adds somebody at the time that was pressed, and never at one that has passed", async () => {
    allowUnansweredRoutes();
    await show();
    await look("Week");
    await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    const slot = (day: string, hour: number) => screen.getByRole("region", { name: day }).querySelector<HTMLButtonElement>(`[data-slot-hour="${hour}"]`)!;
    expect(slot("28 Dec", 12).disabled).toBe(true);
    expect(slot("Today", 15).disabled).toBe(true);
    await act(async () => {
      fireEvent.click(slot("31 Dec", 15));
    });
    expect(await screen.findByDisplayValue("3:00 pm")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Day/ }).textContent).toContain("31 Dec");
  });
});

describe("carrying a booking to another time", () => {
  /** Thursday is the fourth column; ten in the morning is the top, and an hour is 64px. */
  const THURSDAY_TWO = { x: 340, y: 4 * 64 };

  it("asks first, then moves it, and can be undone", async () => {
    const after = { ...ravi, starts_at: at("14:00", "2026-12-31"), updated_at: "2026-12-29T10:50:00Z" };
    const { calls } = await show({ [`PATCH ${ROOT}/ap-1`]: after });
    await look("Week");
    const block = await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    laidOut();
    carry(block, THURSDAY_TWO);
    const asked = await screen.findByRole("dialog", { name: "Move Ravi Kumar?" });
    expect(asked.textContent).toContain("Tomorrow, 5:00");
    expect(asked.textContent).toContain("31 Dec, 2:00");
    expect(patches(calls)).toEqual([]);
    await press("Move", asked);
    await waitFor(() => expect(patches(calls)).toEqual([{ expected_updated_at: ravi.updated_at, starts_at: at("14:00", "2026-12-31") }]));
    await press("Undo");
    await waitFor(() => expect(patches(calls)[1]).toEqual({ expected_updated_at: after.updated_at, starts_at: ravi.starts_at }));
  });

  it("changes nothing when it is kept, let go where it was, or stopped with Escape", async () => {
    const { calls } = await show();
    await look("Week");
    const block = await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    laidOut();
    carry(block, THURSDAY_TWO);
    await press("Keep it", await screen.findByRole("dialog", { name: "Move Ravi Kumar?" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    carry(block, { x: 210, y: 7 * 64 });
    expect(screen.queryByRole("dialog")).toBeNull();
    carry(block, THURSDAY_TWO, { drop: false });
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patches(calls)).toEqual([]);
  });

  it("does not offer a time that has passed", async () => {
    await show();
    await look("Week");
    const block = await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    laidOut();
    carry(block, { x: 140, y: 64 });
    const asked = await screen.findByRole("dialog", { name: "Move Ravi Kumar?" });
    expect(asked.textContent).toContain("Its time has passed.");
    expect(within(asked).queryByRole("button", { name: "Move" })).toBeNull();
  });

  it("is not for a finger, for staff, or for somebody who came or cancelled", async () => {
    await show({ "/v1/me": STAFF });
    await look("Week");
    const theirs = await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    laidOut();
    carry(theirs, THURSDAY_TWO);
    carry(screen.getByRole("button", { name: /^Harish\./ }), THURSDAY_TWO);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves a finger to scroll the day", async () => {
    await show();
    await look("Week");
    const block = await screen.findByRole("button", { name: /^Ravi Kumar\./ });
    laidOut();
    carry(block, THURSDAY_TWO, { by: "touch" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a month", () => {
  it("names three of a day, says how many more, and opens the day pressed", async () => {
    const five = Array.from({ length: 5 }, (_, n) => booking({ id: `m-${n}`, name: `Person ${n}`, starts_at: at(`1${n}:00`, "2026-12-30") }));
    await show({
      [`GET ${ROOT}/span?from=2026-11-30&days=35`]: span("2026-11-30", 35, five),
      [`GET ${ROOT}/span?from=2026-12-30&days=1`]: span("2026-12-30", 1, five),
    });
    await look("Month");
    const box = await screen.findByRole("button", { name: /30 December 2026, 5 booked$/ });
    expect(box.textContent).toContain("Person 2");
    expect(box.textContent).not.toContain("Person 3");
    expect(box.textContent).toContain("+2 more");
    await act(async () => {
      fireEvent.click(box);
    });
    expect(await screen.findByRole("button", { name: /^Person 4\. Tomorrow/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Day" })).toHaveProperty("ariaChecked", "true");
  });
});
