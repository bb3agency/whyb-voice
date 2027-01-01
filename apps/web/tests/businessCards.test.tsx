import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BusinessProfileScreen } from "@/app/c/[slug]/settings/business/BusinessProfileScreen";
import { WeekBars, stretchesOf } from "@/app/c/[slug]/settings/business/WeekBars";
import { DAYS, type DayDraft } from "@/lib/api/businessProfile";

import { expectNoA11yViolations } from "./a11y";
import { businessProfileFixture } from "./businessProfileFixture";
import { LEAD_CALLING_DEFAULT } from "./fixtures/leadCalling";
import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";
import { openAnswer } from "./rows";

/** Business details as cards: each says the saved answer itself, and opens across the page to change it. */

const screenAt = (over: Parameters<typeof businessProfileFixture>[0] = {}, more: Record<string, unknown> = {}) =>
  renderClientPage(<BusinessProfileScreen />, { "/v1/me": OWNER_ME, "/v1/business-profile": businessProfileFixture(over), "/v1/agents": [], ...more });
const card = (id: string) => document.getElementById(`answers-${id}`) as HTMLElement;

const day = (at: number, over: Partial<DayDraft> = {}): DayDraft => ({ day: DAYS[at]!, opens: "", closes: "", closed: false, again: null, ...over });
const week = (over: Partial<Record<number, Partial<DayDraft>>>) => DAYS.map((_, at) => day(at, over[at]));

describe("the week, drawn", () => {
  it("runs a late night into the next day, a closed one included, and counts it as the night before", () => {
    const late = week({ 5: { opens: "18:00", closes: "02:00" }, 6: { closed: true } });
    expect(stretchesOf(late, 5)).toEqual([{ from: 18 * 60, to: 24 * 60, before: false }]);
    expect(stretchesOf(late, 6)).toEqual([{ from: 0, to: 2 * 60, before: true }]);
    // Sunday night runs into Monday.
    expect(stretchesOf(week({ 6: { opens: "20:00", closes: "01:30" } }), 0)).toEqual([{ from: 0, to: 90, before: true }]);
  });

  it("draws both openings of a day, a whole day, and nothing for one closed or not answered", () => {
    const days = week({
      0: { opens: "10:00", closes: "13:00", again: { opens: "17:00", closes: "21:00" } },
      1: { opens: "00:00", closes: "23:59" },
      2: { closed: true },
    });
    expect(stretchesOf(days, 0).map(({ from, to }) => [from / 60, to / 60])).toEqual([[10, 13], [17, 21]]);
    expect(stretchesOf(days, 1)).toEqual([{ from: 0, to: 24 * 60, before: false }]);
    expect(stretchesOf(days, 2)).toEqual([]);
    expect(stretchesOf(days, 3)).toEqual([]);
  });

  it("says each day beside its bar", async () => {
    await renderClientPage(
      <WeekBars week={week({ 0: { opens: "10:00", closes: "13:00", again: { opens: "17:00", closes: "21:00" } }, 1: { opens: "18:00", closes: "02:00" }, 2: { closed: true } })} />,
      {},
    );
    const said = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(said[0]).toContain("10am to 1pm and 5pm to 9pm");
    expect(said[1]).toContain("6pm to 2am");
    expect(said[2]).toContain("Closed");
    expect(said[3]).toContain("Not set");
  });
});

describe("the cards", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("show the saved answers, and how many more there are", async () => {
    await screenAt({
      services: ["Sitar", "Tabla", "Flute", "Veena"].map((name, at) => ({ name, price_inr: at === 0 ? "2500" : null, notes: null })),
    });
    await screen.findByText("Sitar");
    expect(card("services").textContent).toContain("₹2,500");
    expect(card("services").textContent).toContain("and 1 more");
    expect(screen.queryByText("Veena")).toBeNull();
    expect(card("name").textContent).toContain("No legal name yet");
    expect(screen.getByRole("link", { name: "Verify your business" }).getAttribute("href")).toBe("/c/acme/verify-business");
  });

  it("opens the one a link names, and the next one pressed on the page", async () => {
    window.history.replaceState(null, "", "/#answers-hours");
    await screenAt();
    await waitFor(() => expect(card("hours").querySelector("form")).not.toBeNull());
    expect(card("staff").querySelector("form")).toBeNull();
    window.history.replaceState(null, "", "/#answers-staff");
    act(() => void window.dispatchEvent(new Event("hashchange")));
    await waitFor(() => expect(card("staff").querySelector("form")).not.toBeNull());
  });

  it("says on a shut card that what is typed in it is not saved, and keeps it", async () => {
    const { container } = await screenAt();
    await openAnswer("branches");
    fireEvent.change(await screen.findByDisplayValue("1 Test Road, Hyderabad"), { target: { value: "2 Test Road, Hyderabad" } });
    fireEvent.click(within(card("branches")).getByRole("button", { name: /^Close/ }));
    expect(within(card("branches")).getByText("Not saved")).toBeTruthy();
    // What is saved is what agents say, so that is what the card shows.
    expect(card("branches").textContent).toContain("1 Test Road, Hyderabad");
    await openAnswer("branches");
    expect(screen.getByDisplayValue("2 Test Road, Hyderabad")).toBeTruthy();
    for (const id of ["hours", "services", "faqs", "contacts", "staff", "booking", "languages", "facts"]) await openAnswer(id);
    await expectNoA11yViolations(container, "Business details, every card open");
  });

  it("names the next day off and no past one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T06:00:00Z") });
    await screenAt({}, { "/v1/lead-calling": { ...LEAD_CALLING_DEFAULT, holidays: ["2027-03-14", "2026-12-25", "2027-01-26"] } });
    expect(await screen.findByText(/^Day off: 26 Jan.*, and 1 more\./)).toBeTruthy();
  });
});
