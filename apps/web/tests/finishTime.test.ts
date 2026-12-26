import { describe, expect, it } from "vitest";

import { endWords, plannedFinish, rangeWords } from "@/app/c/[slug]/campaigns/finishTime";

/** 11:00 am on Wednesday 14 Oct 2026 in India. */
const NOW = new Date("2026-10-14T05:30:00Z");
const ready = (at: string) => ({ state: "ready" as const, at, from: at, to: at, based_on: "client" as const, calls_used: 60 });

describe("when a campaign ends, in India's days and to five minutes", () => {
  it("names today, tomorrow, and any later day by its date", () => {
    expect(endWords("2026-10-14T07:46:30Z", NOW)).toBe("1:15 pm today");
    // 12:30 am in India is the next day there, though the same one in UTC.
    expect(endWords("2026-10-14T19:00:00Z", NOW)).toBe("12:30 am tomorrow");
    expect(endWords("2026-10-16T05:30:00Z", NOW)).toBe("11:00 am, Fri, 16 Oct");
  });

  it("says a range's day once, or both where it crosses midnight", () => {
    expect(rangeWords("2026-10-14T07:30:00Z", "2026-10-14T08:20:00Z", NOW)).toBe("1:00 pm and 1:50 pm");
    expect(rangeWords("2026-10-15T04:30:00Z", "2026-10-15T05:30:00Z", NOW)).toBe("10:00 am and 11:00 am tomorrow");
    expect(rangeWords("2026-10-14T13:10:00Z", "2026-10-15T04:50:00Z", NOW)).toBe("6:40 pm today and 10:20 am tomorrow");
  });

  it("tells a draft how long from now, and a planned one only when", () => {
    expect(plannedFinish(ready("2026-10-14T08:30:00Z"), "draft", NOW)).toBe("About 3 hours if started now, by 2:00 pm");
    expect(plannedFinish(ready("2026-10-15T05:30:00Z"), "draft", NOW)).toBe("If started now, done by about 11:00 am tomorrow");
    expect(plannedFinish(ready("2026-10-15T05:30:00Z"), "scheduled", NOW)).toBe("Done by about 11:00 am tomorrow");
    expect(plannedFinish({ state: "learning", calls_used: 3 }, "draft", NOW)).toBe("Finish time after a few more calls");
  });
});
