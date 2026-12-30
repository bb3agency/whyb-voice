"use client";

/**
 * What is left at every outside service we pay for (D-1168, D-1169).
 *
 * The server decides every state, every "about 7 days" figure and the order of the list. This
 * module only fetches it, and writes what a person typed.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { formatDateShort } from "@/components/arc/ist-dates";
import { livePoll } from "@/lib/live/liveStatus";

import { adminSession } from "./admin";
import { apiRequest } from "./client";

import type { components } from "./schema";

type Schemas = components["schemas"];

export type Balances = Schemas["BalancesOut"];
export type ServiceBalance = Schemas["OutsideServiceOut"];
export type ServiceSetup = Schemas["BalanceSetupOut"];
export type BalanceState = ServiceBalance["state"];
export type BalanceEntry = Schemas["BalanceEntryIn"];
export type BalanceEntryKind = BalanceEntry["kind"];
export type BalanceLevelsEntry = Schemas["BalanceLevelsIn"];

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

/**
 * Whether a service every call needs has run out, for a screen about to say that calls run.
 *
 * "stopped" stands on the last answer even when the next read fails; "no" needs one that did not.
 */
export type CallsStopped = "stopped" | "no" | "unread" | "reading";

export function callsStopped(read: Pick<UseQueryResult<Balances>, "data" | "error">): CallsStopped {
  if (read.data?.calls_stopped) return "stopped";
  if (read.error) return "unread";
  return read.data ? "no" : "reading";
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

/** How long it lasts; for an allowance with no pace, when it fills up again. */
export function lasts(service: ServiceBalance): string | null {
  if (service.state === "out") return "None";
  const days = daysLeft(service);
  if (days) return days;
  const resets = service.allowance?.resets_on;
  return resets ? `Renews ${formatDateShort(resets)}` : null;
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

/** The services a call needs whose state nobody knows. Said before "nothing is running out", because
 *  not known is never fine. Null when there are none. */
export function cannotSayForCalls(services: readonly ServiceBalance[]): string | null {
  const names = services.filter((s) => s.in_use && s.needed_for_calls && s.state === "not_known").map((s) => s.name);
  if (names.length === 0) return null;
  const listed = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `We do not know what is left at ${listed}. Calls need ${names.length === 1 ? "it" : "them"}.`;
}
