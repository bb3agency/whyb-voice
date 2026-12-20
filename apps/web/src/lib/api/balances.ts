"use client";

/**
 * What is left at every outside service we pay for (D-1168, D-1169).
 *
 * The server decides every state, every "about 7 days" figure and the order of the list. This
 * module only fetches it, and writes what a person typed.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { livePoll } from "@/lib/live/liveStatus";

import { adminSession } from "./admin";
import { apiRequest } from "./client";

export type BalanceState = "fine" | "low" | "very_low" | "out" | "not_known";
export type BalanceEntryKind = "balance" | "top_up" | "allowance" | "date";

export interface BalanceLevels {
  low_days: number;
  very_low_days: number;
  low_inr: string;
  very_low_inr: string;
}

export interface ServiceBalance {
  key: string;
  name: string;
  kind: "money" | "allowance" | "date";
  in_use: boolean;
  needed_for_calls: boolean;
  stops: string;
  state: BalanceState;
  state_since: string | null;
  why: "credit" | "key_refused" | "date_passed" | "figure" | null;
  known_by: "read" | "estimate" | "typed" | "nothing";
  known_how: string;
  as_of: string | null;
  left_inr: string | null;
  left_text: string | null;
  allowance: { used: string; limit: string; unit: string; resets_on: string | null } | null;
  date: string | null;
  pace_inr_per_day: string | null;
  days_left: string | null;
  levels: BalanceLevels & { own: boolean };
  pay_url: string;
  pay_label: string;
  can_type: BalanceEntryKind[];
  typed: {
    kind: BalanceEntryKind;
    amount_inr: string | null;
    limit: string | null;
    used: string | null;
    on: string | null;
    note: string;
    by: string | null;
    at: string;
  } | null;
  warning: { id: string; acknowledged_at: string | null; acknowledged_by: string | null } | null;
}

export interface Balances {
  calls_stopped: { since: string; services: string[] } | null;
  counts: Record<BalanceState, number>;
  levels: BalanceLevels;
  services: ServiceBalance[];
}

export interface BalanceEntry {
  kind: BalanceEntryKind;
  amount_inr?: string;
  limit?: string;
  used?: string;
  on?: string;
  note?: string;
}

export type BalanceLevelsEntry = { [K in keyof BalanceLevels]: BalanceLevels[K] | null };

export const BALANCES_PATH = "/v1/ops/balances";
export const BALANCES_QUERY_KEY = ["admin", "ops", "balances"] as const;

export function useBalances(enabled = true): UseQueryResult<Balances> {
  return useQuery({
    queryKey: BALANCES_QUERY_KEY,
    queryFn: () => apiRequest<Balances>(adminSession(), BALANCES_PATH),
    enabled,
    refetchInterval: livePoll(60_000),
  });
}

/** Every write answers the one service, and moves the counts and the order with it. */
function useBalanceWrite<V>(send: (input: V) => Promise<ServiceBalance>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => client.invalidateQueries({ queryKey: BALANCES_QUERY_KEY }),
  });
}

const at = (key: string, what: string) => `${BALANCES_PATH}/${encodeURIComponent(key)}/${what}`;

export function useRecordBalance(key: string) {
  return useBalanceWrite((entry: BalanceEntry) =>
    apiRequest<ServiceBalance>(adminSession(), at(key, "entries"), { method: "POST", body: entry }),
  );
}

export function useBalanceLevels(key: string) {
  return useBalanceWrite((levels: BalanceLevelsEntry) =>
    apiRequest<ServiceBalance>(adminSession(), at(key, "levels"), { method: "PUT", body: levels }),
  );
}

export function useCheckBalance(key: string) {
  return useBalanceWrite(() =>
    apiRequest<ServiceBalance>(adminSession(), at(key, "check"), { method: "POST" }),
  );
}

export function useStopReminders() {
  return useBalanceWrite((warningId: string) =>
    apiRequest<ServiceBalance>(adminSession(), `${BALANCES_PATH}/warnings/${warningId}/acknowledge`, {
      method: "POST",
    }),
  );
}

/* ------------------------------------------------------------------ in words */

/** Out, very low or low. */
export function inTrouble(service: ServiceBalance): boolean {
  return service.in_use && (service.state === "out" || service.state === "very_low" || service.state === "low");
}

/** Worth a strip on every admin page: a call needs it and it is out or nearly. */
export function callsAtRisk(service: ServiceBalance): boolean {
  return service.in_use && service.needed_for_calls && (service.state === "out" || service.state === "very_low");
}

/** "about 2 days", "less than a day". Null when there is no figure, never a zero. */
export function daysLeft(service: Pick<ServiceBalance, "days_left">): string | null {
  if (service.days_left === null) return null;
  const whole = Math.floor(Number(service.days_left));
  if (!Number.isFinite(whole)) return null;
  if (whole < 1) return "Less than a day";
  return whole === 1 ? "About 1 day" : `About ${whole} days`;
}

/** "Gemini has run out" and its siblings, for the one sentence that leads a screen. */
export function stateSentence(service: ServiceBalance): string {
  if (service.state === "out") {
    if (service.why === "key_refused") return `${service.name} refuses our key.`;
    return service.why === "date_passed" ? `${service.name} has ended.` : `${service.name} has run out.`;
  }
  const days = daysLeft(service);
  if (days) return `${service.name} has ${days.toLowerCase()} left.`;
  return service.state === "very_low" ? `${service.name} is very low.` : `${service.name} is running low.`;
}
