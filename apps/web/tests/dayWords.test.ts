import { describe, expect, it } from "vitest";

import { askAgainIn } from "@/lib/api/followUpPeople";
import { dayWord, lengthWords, listWords, nextMidnight, onDay, timeWord, whenSentence, whenWord } from "@/lib/dayWords";

const ist = (stamp: string) => `${stamp}:00+05:30`;
const NOON = Date.parse(ist("2026-12-31T12:00"));

describe("a day said by what it is from now, in India", () => {
  it("turns at India's midnight and not at the browser's or UTC's", () => {
    const at = ist("2027-01-01T00:10");
    expect(dayWord(at, Date.parse(ist("2026-12-31T23:59")))).toBe("tomorrow");
    expect(dayWord(at, Date.parse(ist("2027-01-01T00:00")))).toBe("today");
    // 6pm UTC is 11:30pm in India: still the same day there.
    expect(dayWord(ist("2026-12-31T23:45"), Date.parse("2026-12-31T18:00:00Z"))).toBe("today");
  });

  it("names a weekday only while it can mean one day", () => {
    expect(dayWord(ist("2027-01-06T10:00"), NOON)).toBe("Wednesday");
    // A week on is the same weekday as today, so it is a date.
    expect(dayWord(ist("2027-01-07T10:00"), NOON)).toMatch(/^7 Jan/);
    expect(dayWord(ist("2026-12-30T10:00"), NOON)).toBe("yesterday");
    expect(dayWord(ist("2026-12-28T10:00"), NOON)).toBe("Monday");
  });

  it("reads inside a sentence", () => {
    expect(onDay(ist("2026-12-31T16:15"), NOON)).toBe("today");
    expect(whenWord(ist("2026-12-31T16:15"), NOON)).toBe("today, 4:15pm");
    expect(whenSentence(ist("2027-01-02T11:00"), NOON)).toBe("on Saturday at 11am");
    expect(timeWord(ist("2027-01-02T00:00"))).toBe("12am");
  });

  it("says a length in the unit it was meant in", () => {
    expect([5, 60, 90, 1440, 4320, 10080, 20160].map(lengthWords)).toEqual([
      "5 minutes", "1 hour", "1 hour 30 minutes", "1 day", "3 days", "1 week", "2 weeks",
    ]);
    expect(listWords(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("when a page of people asks again", () => {
  it("asks just after the next thing goes out, and at India's midnight", () => {
    expect(nextMidnight(NOON)).toBe(Date.parse(ist("2027-01-01T00:00")));
    expect(askAgainIn([ist("2026-12-31T12:02")], NOON)).toBe(122_000);
    // Due now: it is going out, so the page looks again soon and not at once for ever.
    expect(askAgainIn([ist("2026-12-31T11:59")], NOON)).toBe(15_000);
    expect(askAgainIn([null, ist("2027-01-20T10:00")], Date.parse(ist("2026-12-31T23:59")))).toBe(62_000);
    expect(askAgainIn([], NOON)).toBe(300_000);
  });
});
