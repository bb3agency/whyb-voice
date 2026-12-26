import type { CallCapacity } from "@/lib/api/callCapacity";

/** The shared phone lines on a quiet minute: nobody waits, the phone company agrees with us. */
export function capacityFixture(over: Partial<CallCapacity> = {}): CallCapacity {
  return {
    lines: 10,
    kept_for_callers: 3,
    calls_on: 4,
    phone_lines_on: 5,
    free_for_calls_out: 4,
    paused: false,
    guaranteed_per_client: 2,
    most_per_client: 10,
    clients_calling: 2,
    clients_waiting: 0,
    clients_short: 0,
    waiting: [],
    callers_need: 2,
    callers_busiest: "0.8",
    callers_worked_out_at: "2026-12-26T00:00:00Z",
    carrier: {
      setting: 50,
      working: 50,
      working_until: null,
      last_refused_at: null,
      listed: 5,
      counted: 5,
      accounts_unread: 0,
      compared_at: "2026-12-26T00:00:00Z",
    },
    finish_times: { campaigns: 0, inside_range: 0, share_inside: null, widened_by: "1.000", scored_at: null },
    ...over,
  };
}
