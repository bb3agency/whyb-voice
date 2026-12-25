import { describe, expect, it } from "vitest";

import { busiestWords, longestWords, outcomeWords } from "@/app/c/[slug]/performance/PerformanceCharts";

/** What Performance's folded rows say (D-1205): an answer the figures support, or a plainer one. */

const cell = (weekday: number, hour: number, count: number) => ({ weekday, hour, count });

describe("the busiest time", () => {
  it("names the day and the hour, each over the whole period", () => {
    // The server numbers Monday 1. The one biggest square (Tuesday, 9am) is neither.
    expect(busiestWords([cell(1, 11, 4), cell(1, 15, 3), cell(2, 9, 5), cell(3, 11, 4)])).toBe("Mondays, 11am");
  });

  it("leaves out a day or an hour that is level with another", () => {
    expect(busiestWords([cell(1, 11, 4), cell(2, 11, 4)])).toBe("Busiest at 11am");
    expect(busiestWords([cell(7, 11, 4), cell(7, 12, 4)])).toBe("Busiest on Sundays");
    expect(busiestWords([cell(1, 11, 4), cell(2, 12, 4)])).toBeNull();
  });

  it("names none where there were no calls", () => {
    expect(busiestWords([cell(1, 11, 0)])).toBeNull();
    expect(busiestWords([])).toBeNull();
  });
});

describe("whose calls run longest", () => {
  const row = (label: string, median: number | undefined, count = 5) => ({ label, median, count, values: [] });

  it("goes by the typical call, and names nobody over a tie or alone", () => {
    expect(longestWords([row("Ravi", 95), row("Asha", 165)])).toBe("Asha longest, usually 2:45");
    expect(longestWords([row("Ravi", 95), row("Asha", 95)])).toBe("Usually 1:35");
    expect(longestWords([row("Asha", 95)])).toBe("Usually 1:35");
    expect(longestWords([row("Asha", undefined), row("Ravi", 95, 0)])).toBeNull();
  });
});

describe("how calls ended", () => {
  it("gives the three most frequent in the call log's words", () => {
    expect(outcomeWords({ no_answer: 8, appointment_booked: 14, enquiry: 29, missed: 1, voicemail: 0 })).toMatch(/^Enquiry 29, Appointment booked 14, No answer 8$/);
    expect(outcomeWords({})).toBe("No call results yet.");
  });
});
