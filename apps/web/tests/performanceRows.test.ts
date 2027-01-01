import { describe, expect, it } from "vitest";

import { busiestHour, durationRows, endingGroups, lengthUnder } from "@/app/c/[slug]/performance/PerformanceCharts";
import type { Performance } from "@/lib/api/performance";
import { formatDaysOfAxis } from "@/lib/istTime";
import { rateText } from "@/lib/numberDisplay";

/** What Performance's cards say: an answer the figures support, or a plainer one. */

const cell = (weekday: number, hour: number, count: number) => ({ weekday, hour, count });

describe("the busiest hour", () => {
  it("is the one square with the most, not the busiest day beside the busiest hour", () => {
    // Monday and 11am have the most calls in all, and nobody rang on a Monday at 11.
    const cells = [cell(1, 10, 3), cell(1, 15, 3), cell(2, 11, 3), cell(3, 11, 3), cell(4, 13, 4)];
    // The server numbers Monday 1.
    expect(busiestHour(cells)).toEqual({ words: "Thursdays, 1pm", under: "The busiest hour, 4 of 16" });
  });

  it("names none where hours are level", () => {
    expect(busiestHour([cell(1, 11, 4), cell(2, 12, 4), cell(3, 9, 1)])).toEqual({
      words: "No one busiest hour",
      under: "2 hours are level, with 4 each",
    });
  });

  it("does not make a habit of one call, nor anything of none", () => {
    expect(busiestHour([cell(4, 13, 1), cell(5, 13, 0)])).toEqual({ words: "Thursday, 1pm", under: "The only one in these dates" });
    expect(busiestHour([cell(1, 11, 0)])).toBeNull();
    expect(busiestHour([])).toBeNull();
  });
});

describe("how calls ended", () => {
  const ending = (key: string, pickup: Performance["endings"][number]["pickup"], calls: number) => ({ key, pickup, calls });

  it("goes by whether somebody picked up, never by the ending's name", () => {
    const groups = endingGroups([
      ending("missed", "not_answered", 14),
      ending("call_back_booked", "not_answered", 1),
      ending("call_back_booked", "answered", 5),
      ending("answered", "answered", 6),
      ending("missed", "answered", 1),
      ending("in_progress", "running", 2),
    ]);
    expect(groups.map(({ label, calls, parts }) => [label, calls, parts.map((part) => `${part.label} ${part.calls}`)])).toEqual([
      ["Nobody picked up", 15, ["Missed 14", "Call-back booked 1"]],
      ["Answered", 12, ["Nothing more to do 6", "Call-back booked 5", "Marked as missed 1"]],
      ["Still running", 2, []],
    ]);
    for (const group of groups) {
      if (group.parts.length > 0) expect(group.parts.reduce((sum, part) => sum + part.calls, 0)).toBe(group.calls);
    }
  });

  it("does not repeat a group that is all one thing, nor show a running call that is not there", () => {
    expect(endingGroups([ending("missed", "not_answered", 3)])).toEqual([
      { pickup: "not_answered", label: "Nobody picked up", calls: 3, parts: [] },
      { pickup: "answered", label: "Answered", calls: 0, parts: [] },
    ]);
  });
});

describe("how long calls last", () => {
  it("says 9 in 10 only of enough calls for one in ten to be a call", () => {
    expect(lengthUnder(1, "0:42")).toBe("The only completed call in these dates");
    expect(lengthUnder(2, "0:42")).toBe("A usual call. Both ended within 0:42");
    expect(lengthUnder(9, "0:42")).toBe("A usual call. All 9 ended within 0:42");
    expect(lengthUnder(10, "0:42")).toBe("A usual call. 9 in 10 end within 0:42");
  });

  it("draws every group, in the card's own colour", () => {
    const group = { calls: 2, counts: [1, 1], median_s: 20, p90_s: 40 };
    const rows = durationRows({
      window: { days: 1, from_date: "2026-10-01", to_date: "2026-10-01", timezone: "Asia/Kolkata" },
      group_by: "outcome",
      bin_s: 30,
      bin_edges_s: [0, 30],
      groups: [{ ...group, key: "answered", label: "answered" }, { ...group, key: "needs_you", label: "needs_you" }],
      other_calls: 0,
      calls: 4,
      median_s: 20,
      p90_s: 40,
    });
    expect(rows.map((row) => [row.label, row.color])).toEqual([["Nothing more to do", "var(--place)"], ["Needs you", "var(--place)"]]);
  });
});

describe("the words of a figure", () => {
  it("says a rate as the stats band does, and never none or all of what is neither", () => {
    expect(rateText(19, 34)).toBe("55.9%");
    expect(rateText(1, 2)).toBe("50%");
    expect(rateText(1, 5000)).toBe("0.1%");
    expect(rateText(4999, 5000)).toBe("99.9%");
    expect(rateText(0, 5)).toBe("0%");
    expect(rateText(5, 5)).toBe("100%");
  });

  it("names the days of a row once", () => {
    expect(formatDaysOfAxis("2026-12-14", "2026-12-20")).toBe("14 – 20 Dec");
    expect(formatDaysOfAxis("2026-12-28", "2027-01-01")).toBe("28 Dec – 1 Jan");
    expect(formatDaysOfAxis("2026-12-03", "2026-12-03")).toBe("3 Dec");
  });
});
