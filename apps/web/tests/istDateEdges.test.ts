import { afterEach, describe, expect, it } from "vitest";

import { formatIST, formatISTStamp, istDateToInstant, istInputToInstant } from "@/components/ui";

/**
 * A DATE TYPED ON THIS CONSOLE MEANS THE SAME INSTANT WHOEVER TYPES IT.
 *
 * `lib/istTime.ts::formatISTInput` states the doctrine at length: a `datetime-local`
 * or `date` field carries no zone, both halves of the naive round trip read the BROWSER's
 * clock, and that is correct on a machine set to India and silently wrong everywhere
 * else. D-22's "view as client" plus a colleague on a laptop still set to a US zone make
 * "everywhere else" a real session rather than a hypothetical.
 *
 * Three call sites were still spelling it the naive way, and each one wrote a fact that
 * is read back with `formatIST` — so the value disagreed with its own read-back:
 *
 * - commercial terms' `effective_from` / `effective_to` — the instant a rate card, an
 *   included-minutes allowance and a hard spend cap take effect;
 * - a tenant's DLT `registered_at` — the date on an Indian registrar's letter;
 * - the date a client said a list's people agreed to be called, which is no longer asked.
 *
 * ## Why the zone is forced rather than assumed
 *
 * Asserting `"2026-08-09T18:30:00.000Z"` already pins the answer independently of the
 * runner's clock, and would fail on the old code in every zone but +05:30. The `TZ`
 * sweep is what makes the property EXPLICIT: the whole class of defect is "the answer
 * moved with the viewer", so the test states that it does not, in four zones on either
 * side of India — including one (Pacific/Auckland) where the browser's own midnight
 * lands on the PREVIOUS IST day, which is the case that turns a wrong hour into a wrong
 * DATE on a compliance record.
 *
 * Node re-reads `process.env.TZ` on the next `Date` construction, so setting it here is
 * enough; it is restored afterwards because these helpers are the only thing in the
 * suite that would notice, and the next file must not inherit a clock.
 */

const ORIGINAL_TZ = process.env.TZ;

afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

/** Zones on both sides of IST, including one far enough east to move the DAY. */
const ZONES = ["UTC", "America/Los_Angeles", "Europe/London", "Pacific/Auckland"];

describe("a date-only field means midnight in India", () => {
  it("is the same instant in every zone the console can be opened in", () => {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      // 2026-08-10T00:00+05:30 === 2026-08-09T18:30Z. The browser's own midnight would
      // be 2026-08-10T00:00Z in UTC and 2026-08-09T12:00Z in Auckland — the latter is a
      // different DAY once it is read back in IST.
      expect(istDateToInstant("2026-08-10")).toBe("2026-08-09T18:30:00.000Z");
    }
  });

  it("refuses an empty or unparseable field rather than guessing a day", () => {
    expect(istDateToInstant("")).toBeNull();
    expect(istDateToInstant("   ")).toBeNull();
    expect(istDateToInstant("not-a-date")).toBeNull();
  });
});

describe("a datetime-local field means that wall clock in India", () => {
  it("is the same instant in every zone the console can be opened in", () => {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      // 09:00 IST === 03:30Z. Read as the browser's clock this would have been 09:00Z in
      // UTC and 20:30Z the previous day in Auckland — for commercial terms, a billing
      // boundary up to eleven and a half hours from the one the operator agreed.
      expect(istInputToInstant("2026-08-10T09:00")).toBe("2026-08-10T03:30:00.000Z");
    }
  });
});

describe("formatISTStamp — a time read as text names IST and the year (D-709)", () => {
  afterEach(() => {
    process.env.TZ = ORIGINAL_TZ;
  });

  it.each(["UTC", "America/Los_Angeles", "Pacific/Auckland"])(
    "puts 19:00 UTC on 31 October in IST's 1 November whatever the viewer's zone (%s)",
    (zone) => {
      process.env.TZ = zone;
      expect(formatISTStamp("2026-10-31T19:00:00Z")).toBe("2026-11-01 00:30 IST");
    },
  );

  it("says what is absent rather than inventing a time", () => {
    expect(formatISTStamp(null, "never")).toBe("never");
    expect(formatISTStamp("not a time")).toBe("—");
  });
});

describe("a time in India", () => {
  it("has no leading zeros, the year where a record needs one, and its am or pm beside it", () => {
    expect(formatIST("2026-12-09T03:30:00Z")).toBe("9 Dec, 9:00\u00a0am");
    expect(formatIST("2026-12-09T03:30:00Z", { year: true })).toBe("9 Dec 2026, 9:00\u00a0am");
    expect(formatIST(null, { year: true })).toBe("—");
  });
});
