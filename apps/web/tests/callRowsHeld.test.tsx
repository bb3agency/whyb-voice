/** The call log on a phone: a row is drawn again for itself, a new day or a call-back that is now late. */

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CallsPhoneList } from "@/app/c/[slug]/calls/CallsPhoneList";
import type { LogCall } from "@/app/c/[slug]/calls/liveRows";
import type { FollowUpActions, FollowUpTarget } from "@/components/calls/followUpActions";
import { ToastProvider } from "@/components/arc/toast";
import { forgetServerTime } from "@/lib/serverClock";

const call = (id: string, over: Partial<LogCall> = {}): LogCall => ({
  id,
  agent_id: "a1",
  campaign: null,
  inbound_line: null,
  direction: "inbound",
  status: "completed",
  outcome_tag: "answered",
  caller_e164: "+919876543210",
  lead_name: `Caller ${id}`,
  started_at: "2027-01-02T04:00:00Z",
  duration_s: 60,
  summary_state: "ready",
  test_call: false,
  cut_short: false,
  ...over,
});
const booked: LogCall["callback"] = {
  id: "cb1", status: "scheduled", due_at: "2027-01-02T05:00:30Z", next_try_at: null, booked_by: "in_call", time_from: "caller",
};
const CALLS = [call("a"), call("b", { callback: booked }), ...Array.from({ length: 98 }, (_, i) => call(`c${i}`))];

const drawn: string[] = [];
const action = { id: "call", label: "Call back", onSelect: () => undefined };
const actions = {
  rows: {
    actionsFor: (target: FollowUpTarget) => {
      drawn.push(target.key);
      return { primary: action, secondary: [] };
    },
  },
  marking: () => undefined,
} as unknown as FollowUpActions;
const callHref = (id: string) => `/c/acme/calls/${id}`;
const targetOf = (each: LogCall) => ({ key: each.id, name: each.lead_name ?? "", leadId: null }) as FollowUpTarget;
const list = (rows: LogCall[]) => (
  <ToastProvider>
    <CallsPhoneList rows={rows} callHref={callHref} actions={actions} targetOf={targetOf} />
  </ToastProvider>
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-02T04:59:00Z"));
  forgetServerTime();
  drawn.length = 0;
});
afterEach(() => vi.useRealTimers());

it("leaves a hundred rows alone while the page around them is drawn, and a minute goes by", () => {
  const { rerender } = render(list(CALLS));
  expect(new Set(drawn).size).toBe(100);
  drawn.length = 0;
  vi.setSystemTime(new Date("2027-01-02T05:00:10Z"));
  act(() => rerender(list([...CALLS])));
  expect(drawn).toEqual([]);
  act(() => rerender(list(CALLS.map((each) => (each.id === "a" ? { ...each, lead_name: "Ravi" } : each)))));
  expect(drawn).toEqual(["a"]);
  expect(screen.getByText("Ravi")).toBeTruthy();
});

it("says a call-back is late once it is, and yesterday once it is tomorrow", () => {
  const { rerender } = render(list(CALLS));
  expect(screen.queryByText("Overdue")).toBeNull();
  expect(screen.queryByText("Yesterday")).toBeNull();
  drawn.length = 0;
  vi.setSystemTime(new Date("2027-01-02T05:01:00Z"));
  act(() => rerender(list([...CALLS])));
  expect(drawn).toEqual(["b"]);
  expect(screen.getByText("Overdue")).toBeTruthy();
  vi.setSystemTime(new Date("2027-01-02T18:31:00Z")); // past midnight in India
  act(() => rerender(list([...CALLS])));
  expect(screen.getAllByText("Yesterday")).toHaveLength(100);
});
