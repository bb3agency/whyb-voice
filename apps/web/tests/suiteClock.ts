import { beforeEach } from "vitest";

/**
 * The day it is for every test: a screen leaves the year out of this year's dates, so a test that
 * names a day is right only while the year it was written in lasts. The clock runs on from this
 * instant as the real one does; a test that needs another moment sets its own with fake timers.
 */
export const SUITE_STARTS_AT = "2026-12-31T06:30:00Z";

const RealDate = globalThis.Date;
const shift = RealDate.parse(SUITE_STARTS_AT) - RealDate.now();
const now = () => RealDate.now() + shift;

/** A proxy, not a subclass: `Date()` without `new` and `instanceof` go on working. */
const SuiteDate: DateConstructor = new Proxy(RealDate, {
  apply: () => new RealDate(now()).toString(),
  construct: (real, given) => Reflect.construct(real, given.length ? given : [now()]) as object,
  get: (real, name, receiver) => (name === "now" ? now : (Reflect.get(real, name, receiver) as unknown)),
});

globalThis.Date = SuiteDate;
// Leaving a mocked date hands back the machine's clock, not this one.
beforeEach(() => {
  globalThis.Date = SuiteDate;
});
