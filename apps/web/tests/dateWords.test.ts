/** The formatters kept in `ui.tsx`, `shortWhen.ts` and `callReview.ts` say what the browser's own words were. */

import { afterEach, expect, it, vi } from "vitest";

import { formatIST, formatISTDate, formatISTDay, formatISTDayShort, istDateStamp } from "@/components/ui";
import { callbackWhen } from "@/lib/callReview";
import { hourOf, shortWhen } from "@/lib/shortWhen";

const zone = { timeZone: "Asia/Kolkata" } as const;
const day = { ...zone, day: "numeric", month: "short" } as const;
const clock = { hour: "numeric", minute: "2-digit" } as const;
const joined = (words: string) => words.replace(/\s(?=[ap]m$)/i, "\u00a0");

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("says the same for instants all over two years, midnights and year ends among them", () => {
  const now = new Date("2026-12-27T04:30:00Z");
  vi.setSystemTime(now);
  const edges = ["2025-12-31T18:29:59Z", "2025-12-31T18:30:00Z", "2026-12-26T18:30:00Z", "2026-12-27T04:30:00Z"];
  const all = Array.from({ length: 700 }, (_, i) => new Date(Date.UTC(2025, 6, 1) + i * 25 * 3_600_000 + i * 61_000));
  for (const at of [...edges.map((each) => new Date(each)), ...all]) {
    const iso = at.toISOString();
    const stamp = at.toLocaleDateString("en-CA", zone);
    const time = joined(at.toLocaleTimeString("en-IN", { ...zone, ...clock }));
    // Of another year than today's, a day says its own.
    const year = stamp.startsWith("2026") ? undefined : "numeric";
    expect(formatIST(iso)).toBe(joined(at.toLocaleString("en-IN", { ...day, year, ...clock })));
    expect(formatIST(iso, { year: true })).toBe(joined(at.toLocaleString("en-IN", { ...day, year: "numeric", ...clock })));
    expect(formatISTDay(iso)).toBe(at.toLocaleDateString("en-IN", { ...zone, weekday: "long", day: "numeric", month: "long", year }));
    expect(formatISTDayShort(iso)).toBe(at.toLocaleDateString("en-IN", { ...day, year }));
    expect(formatISTDate(iso)).toBe(at.toLocaleDateString("en-IN", { ...day, year: "numeric" }));
    expect(istDateStamp(at)).toBe(stamp);
    expect(callbackWhen(iso)).toBe(at.toLocaleString("en-IN", { ...day, year, weekday: "short", ...clock }));
    expect(hourOf(iso, now)).toBe(stamp === "2026-12-27" ? null : time);
    expect(shortWhen(iso, now)).toBe(
      stamp === "2026-12-27"
        ? time
        : stamp === "2026-12-26"
          ? "Yesterday"
          : at.toLocaleDateString("en-IN", { ...day, year }),
    );
  }
});

it("says what it said of no date", () => {
  expect(istDateStamp(new Date("nonsense"))).toBe("Invalid Date");
  expect(formatIST("nonsense")).toBe("—");
  expect(shortWhen(null)).toBe("—");
});

it("makes no formatter while a row is drawn", () => {
  const made = vi.spyOn(Date.prototype, "toLocaleString");
  const dates = vi.spyOn(Date.prototype, "toLocaleDateString");
  const times = vi.spyOn(Date.prototype, "toLocaleTimeString");
  for (const at of ["2026-12-27T04:30:00Z", "2025-02-27T04:30:00Z"]) {
    shortWhen(at);
    hourOf(at);
    formatIST(at);
    callbackWhen(at);
  }
  expect(made.mock.calls.length + dates.mock.calls.length + times.mock.calls.length).toBe(0);
});
