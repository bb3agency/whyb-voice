import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { istShortDay } from "@/components/arc/chart-core";
import { formatDay } from "@/lib/api/replyTimes";
import { callbackWhen } from "@/lib/callReview";
import { formatDayOfAxis, formatDayShort, formatIST, formatISTDay, formatISTDayShort, ofAnotherYear } from "@/lib/istTime";
import { dayInside } from "@/app/c/[slug]/appointments/appointmentWords";
import { formatOccurrence } from "@/app/c/[slug]/campaigns/scheduleCopy";
import { endWords } from "@/app/c/[slug]/campaigns/finishTime";

/** 30 December in the evening, and half past midnight on the 1st, in India. */
const DEC_30 = "2026-12-30T12:00:00Z";
const JAN_1 = "2026-12-31T19:00:00Z";
const plain = (words: string | null) => words?.replaceAll(/[\u00a0\u202f]/g, " ");

describe("a day says its year where that is not this one", () => {
  beforeEach(() => void vi.setSystemTime(new Date("2027-01-02T06:00:00Z")));
  afterEach(() => void vi.useRealTimers());

  it("in a time, a day and a day in a sentence", () => {
    expect(plain(formatIST(DEC_30))).toBe("30 Dec 2026, 5:30 pm");
    expect(plain(formatIST(JAN_1))).toBe("1 Jan, 12:30 am");
    expect(formatISTDay(DEC_30)).toContain("2026");
    expect(formatISTDay(JAN_1)).not.toContain("2027");
    expect(formatISTDayShort(DEC_30)).toBe("30 Dec 2026");
    expect(formatISTDayShort(JAN_1)).toBe("1 Jan");
  });

  it("in a calendar day the server sends, without a zone shift", () => {
    expect(formatDayShort("2026-12-31")).toBe("31 Dec 2026");
    expect(formatDayShort("2027-01-01")).toBe("1 Jan");
    expect(formatDay("2026-12-31")).toContain("2026");
    expect(formatDay("2027-01-01")).not.toContain("2027");
    expect(formatDayShort("soon")).toBe("soon");
    expect(formatDayOfAxis("2026-12-31")).toBe("31 Dec");
    expect(formatDayOfAxis("soon")).toBe("soon");
  });

  it("on a chart, a call back, a booking and a repeat", () => {
    expect(istShortDay(DEC_30)).toBe("30 Dec 2026");
    expect(istShortDay(new Date(Number.NaN))).toBe("—");
    expect(callbackWhen(DEC_30)).toContain("2026");
    expect(callbackWhen(JAN_1)).not.toContain("2027");
    expect(dayInside("2026-12-29", "2027-01-02")).toBe("29 Dec 2026");
    expect(formatOccurrence(DEC_30)).toContain("2026");
  });

  it("from this side of the new year too", () => {
    vi.setSystemTime(new Date(DEC_30));
    expect(ofAnotherYear("2027-01-01")).toBe(true);
    expect(plain(formatIST(JAN_1))).toBe("1 Jan 2027, 12:30 am");
    expect(dayInside("2027-01-02", "2026-12-30")).toBe("2 Jan 2027");
    expect(endWords("2027-01-02T06:00:00Z", new Date(DEC_30))).toContain("2027");
  });
});
