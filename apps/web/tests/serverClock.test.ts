import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { defaultCallbackSlot } from "@/components/calls/followUpActions";
import { istDateStamp } from "@/components/ui";
import { callbackLine, callbackOverdue, needsAttention } from "@/lib/callReview";
import type { CallSummary } from "@/lib/api/client";
import { forgetServerTime, noteServerTime, serverNow } from "@/lib/serverClock";
import { shortWhen } from "@/lib/shortWhen";

/** What this computer's clock says. */
const HERE = Date.parse("2027-01-02T04:00:00Z");
const answeredAt = (ms: number) =>
  noteServerTime(new Response(null, { headers: { Date: new Date(ms).toUTCString() } }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(HERE);
});
afterEach(() => {
  forgetServerTime();
  vi.useRealTimers();
});

it("reads this device's clock until an answer has told the time, and while it is right", () => {
  expect(serverNow()).toBe(HERE);
  noteServerTime(new Response(null));
  answeredAt(HERE - 20_000); // a slow answer, not a wrong clock
  expect(serverNow()).toBe(HERE);
});

it("goes by the server on a computer whose clock is a day fast", () => {
  const server = HERE - 86_400_000;
  answeredAt(server);
  expect(serverNow()).toBe(server);
  expect(istDateStamp()).toBe("2027-01-01");
  expect(shortWhen("2027-01-01T04:00:00Z")).toMatch(/^9:30/); // today, so the hour
});

it("goes by the server on a computer whose clock is slow", () => {
  answeredAt(HERE + 3_600_000);
  expect(serverNow()).toBe(HERE + 3_600_000);
});

it("is not turned back by an answer the browser had kept", () => {
  answeredAt(HERE + 1000);
  answeredAt(HERE - 3_600_000);
  expect(serverNow()).toBe(HERE);
});

it("calls a call-back late, and offers its next times, by the server on a computer three hours fast", () => {
  answeredAt(HERE - 3 * 3_600_000); // 6:30 in the morning in India; this computer says 9:30
  const booked: NonNullable<CallSummary["callback"]> = {
    id: "cb1", status: "scheduled", due_at: "2027-01-02T03:00:00Z", next_try_at: null, booked_by: "in_call", time_from: "caller",
  };
  expect(callbackOverdue(booked)).toBe(false);
  expect(callbackLine(booked).overdue).toBe(false);
  expect(needsAttention({ outcome_tag: "call_back_booked", callback: booked })).toBe(false);
  answeredAt(HERE); // the right time once an answer says so
  expect(callbackOverdue(booked)).toBe(true);
  expect(defaultCallbackSlot()).toEqual({ day: "2027-01-02", minutes: 9 * 60 + 45 });
});
