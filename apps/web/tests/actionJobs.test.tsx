import { describe, expect, it } from "vitest";

import {
  JOBS,
  addMinutesLocal,
  bookingDefaults,
  jobTitle,
  bookingTools,
  hoursLabel,
  readBooking,
  readHours,
  toolTitle,
  uniqueName,
} from "@/app/c/[slug]/agents/actions/jobs";
import { bookingHalves } from "@/app/c/[slug]/agents/actions/rows";
import type { ActionTool } from "@/lib/api/actions";

import { examplesOf } from "./businessTypesFixture";
import { notShared } from "./fixtures/actions";

/**
 * WHAT THE GUIDED FORMS DERIVE: the owner picks an integration and a few plain settings, and the
 * web layer writes the bodies the server takes.
 */

describe("the values the guided flow derives", () => {
  it("never reuses a name another action on the agent has", () => {
    expect(uniqueName("book_the_time", [])).toBe("book_the_time");
    expect(uniqueName("book_the_time", ["book_the_time", "book_the_time_2"])).toBe("book_the_time_3");
    // Changing an action keeps its own name.
    expect(uniqueName("book_the_time", ["book_the_time"], "book_the_time")).toBe("book_the_time");
  });

  it("titles a second action the flow named the job's way, like the first", () => {
    expect(toolTitle({ kind: "custom_api", name: "call_your_system" })).toBe("Use your own API");
    expect(toolTitle({ kind: "custom_api", name: "call_your_system_2" })).toBe("Use your own API");
    expect(toolTitle({ kind: "custom_api", name: "look_up_an_order" })).toBe("Look up an order");
  });

  it("builds the two calendar tools the server's CalendarConfig accepts", () => {
    const { check, book } = bookingTools(
      { credentialId: "cred-1", durationMin: 60, from: 9, to: 18, days: [1, 2, 3, 4, 5, 6], perDay: null, calendarId: "primary" },
      { check: "find_free_times", book: "book_the_time" },
    );
    // check needs a start AND an end parameter; book needs a start and a duration.
    expect(check.config).toMatchObject({ operation: "check", start_param: "start", end_param: "end", duration_min: 60 });
    expect(book.config).toMatchObject({ operation: "book", start_param: "start", duration_min: 60, summary_param: "summary" });
    expect(check.params?.map((p) => p.name)).toEqual(["start", "end"]);
    expect(book.params?.map((p) => p.name)).toEqual(["start", "summary"]);
    expect(check.credential_id).toBe("cred-1");
    // The hours are rules the server keeps per weekday, on BOTH tools…
    const day = { opens: "09:00", closes: "18:00" };
    for (const tool of [check, book]) {
      expect(tool.config.hours).toEqual({ mon: day, tue: day, wed: day, thu: day, fri: day, sat: day });
      expect(tool.config).not.toHaveProperty("opens");
    }
    // …and the same sentence is in what the agent is told, so it can say them.
    expect(readHours(book.description)).toEqual({ from: 9, to: 18 });
    expect(book.description).toContain("on Mon to Sat");
  });

  it("reads a booking job's settings back from its tools", () => {
    const { check, book } = bookingTools(
      { credentialId: "cred-1", durationMin: 30, from: 10, to: 13, days: [1, 2, 3, 4, 5, 6, 7], perDay: null, calendarId: "front-desk" },
      { check: "a", book: "b" },
    );
    const asTool = (body: typeof check, id: string): ActionTool => ({
      id,
      ...notShared, agent_id: "agent-1",
      enabled: true,
      kind: body.kind,
      provider: body.provider ?? null,
      name: body.name,
      description: body.description,
      trigger: body.trigger ?? "during_call",
      pre_call_message: body.pre_call_message ?? null,
      credential_id: body.credential_id ?? null,
      params: (body.params ?? []).map((p) => ({ ...p })),
      config: body.config,
    });
    const parts = bookingHalves([asTool(check, "t1"), asTool(book, "t2")]);
    expect(readBooking(parts.check, parts.book)).toEqual({
      credentialId: "cred-1",
      durationMin: 30,
      from: 10,
      to: 13,
      days: [1, 2, 3, 4, 5, 6, 7],
      perDay: null,
      calendarId: "front-desk",
    });
  });

  it("starts from the business profile's hours, keeping days that differ exactly", () => {
    expect(bookingDefaults(undefined)).toMatchObject({ from: 9, to: 18, days: [1, 2, 3, 4, 5, 6], perDay: null });
    const same = bookingDefaults([
      { day: "mon", opens: "10:00", closes: "21:00", closed: false },
      { day: "sun", opens: "10:00", closes: "21:00", closed: false },
      { day: "tue", opens: null, closes: null, closed: true },
    ]);
    expect(same).toMatchObject({ from: 10, to: 21, days: [1, 7], perDay: null });
    const split = bookingDefaults([
      { day: "mon", opens: "09:30", closes: "18:00", closed: false },
      { day: "sat", opens: "10:00", closes: "14:00", closed: false },
    ]);
    expect(split.perDay).toEqual({ 1: { opens: "09:30", closes: "18:00" }, 6: { opens: "10:00", closes: "14:00" } });
    expect(hoursLabel({ ...split, credentialId: "" })).toBe("Mon 9:30am – 6pm · Sat 10am – 2pm");
    const { book } = bookingTools({ ...split, credentialId: "" }, { check: "a", book: "b" });
    expect(book.config.hours).toEqual({ mon: { opens: "09:30", closes: "18:00" }, sat: { opens: "10:00", closes: "14:00" } });
  });

  it("keeps both openings of a business that shuts in the afternoon, for bookings and in words", () => {
    const day = { opens: "10:00", closes: "21:00", shut_from: "13:00", opens_again: "17:00" };
    const twice = bookingDefaults([
      { day: "mon", ...day, closed: false },
      { day: "tue", ...day, closed: false },
      { day: "wed", opens: "10:00", closes: "21:00", shut_from: null, opens_again: null, closed: false },
    ]);
    // The same first opening and last closing on Wednesday is still another day.
    expect(twice.perDay).toEqual({ 1: day, 2: day, 3: { opens: "10:00", closes: "21:00" } });
    const draft = { ...twice, credentialId: "" };
    expect(hoursLabel(draft)).toBe("Mon, Tue 10am – 1pm and 5pm – 9pm · Wed 10am – 9pm");
    const tools = bookingTools(draft, { check: "a", book: "b" });
    expect(tools.book.config.hours).toEqual({ mon: day, tue: day, wed: { opens: "10:00", closes: "21:00" } });
    expect(tools.book.description).toContain("Mon, Tue 10 am – 1 pm and 5 pm – 9 pm");
    const saved = { config: tools.book.config, credential_id: "c", description: "" };
    expect(readBooking(undefined, saved as never).perDay).toEqual(twice.perDay);
  });

  it("writes an overnight or whole-day window the server reads past midnight", () => {
    const night = bookingTools(
      { credentialId: "", durationMin: 60, from: 18, to: 2, days: [5], perDay: null, calendarId: "primary" },
      { check: "a", book: "b" },
    );
    expect(night.book.config.hours).toEqual({ fri: { opens: "18:00", closes: "02:00" } });
    const allDay = bookingTools(
      { credentialId: "", durationMin: 60, from: 0, to: 24, days: [7], perDay: null, calendarId: "primary" },
      { check: "a", book: "b" },
    );
    expect(allDay.book.config.hours).toEqual({ sun: { opens: "00:00", closes: "00:00" } });
  });

  it("reads a one-window action saved before per-day hours", () => {
    const saved = {
      ...notShared, id: "t1",
      agent_id: "agent-1",
      enabled: true,
      kind: "calendar",
      provider: "google",
      name: "book_the_time",
      description: "Use this to book.",
      trigger: "during_call",
      pre_call_message: null,
      credential_id: null,
      params: [],
      config: { operation: "book", start_param: "start", duration_min: 30, opens: "09:00", closes: "18:00", open_days: [1, 2] },
    } satisfies ActionTool;
    expect(readBooking(undefined, saved)).toMatchObject({ from: 9, to: 18, days: [1, 2], perDay: null });
  });

  it("reads hours from an action made before the server kept them", () => {
    const legacy = {
      ...notShared, id: "t1",
      agent_id: "agent-1",
      enabled: true,
      kind: "calendar",
      provider: "google",
      name: "book_the_time",
      description: "Use this to book. Only offer and book times between 10 am and 4 pm India time.",
      trigger: "during_call",
      pre_call_message: null,
      credential_id: null,
      params: [],
      config: { operation: "book", start_param: "start", duration_min: 30 },
    } satisfies ActionTool;
    expect(readBooking(undefined, legacy)).toMatchObject({ from: 10, to: 16, durationMin: 30 });
  });

  it("names the booking job in each trade's own word, and neutrally for anyone else", () => {
    const booking = JOBS.find((j) => j.id === "booking")!;
    expect(jobTitle(booking, examplesOf("clinic"))).toBe("Book appointments");
    expect(jobTitle(booking, examplesOf("real_estate"))).toBe("Book site visits");
    expect(jobTitle(booking, examplesOf("education"))).toBe("Book counselling sessions");
    expect(jobTitle(booking, examplesOf("insurance"))).toBe("Book meetings");
    for (const v of ["custom", undefined, "something-new"]) {
      expect(jobTitle(booking, examplesOf(v))).toBe("Take bookings");
    }
  });

  it("adds minutes to an India-time picker value without a time-zone shift", () => {
    expect(addMinutesLocal("2026-10-14T23:30", 60)).toBe("2026-10-15T00:30");
  });
});
