"use client";

/**
 * Proof a client can check (D-944): how fast their agent answered each IST week
 * (`/v1/analytics/reply-speed`), what each answered call, lead and goal reached cost
 * (`/v1/analytics/cost-per-result`), and the owner's daily summary switch
 * (`/v1/notifications/daily-summary`). Money is a decimal STRING, formatted and never parsed.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { languageName } from "@/lib/callReview";
import { say } from "@/lib/words/say";

import { adminSession } from "./operatorSession";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";
import { shareText } from "@/lib/numberDisplay";

type Schemas = components["schemas"];

export type ReplySpeed = Schemas["ReplySpeedOut"];
export type WeekSpeed = Schemas["WeekSpeed"];
export type FleetReplySpeed = Schemas["FleetReplySpeedOut"];
export type CostPerResult = Schemas["CostPerResultOut"];
export type CostWindow = Schemas["CostWindowOut"];
export type DailySummarySetting = Schemas["DailySummaryOut"];
export type DailySummarySlot = DailySummarySetting["slot"];

export const DAILY_SUMMARY_PATH = "/v1/notifications/daily-summary";

/** Three families (`lib/live/topics.ts`): each moves with different changes. */
export const proofKeys = {
  speed: (org: string, days: number, to: string) => ["reply-speed", org, days, to] as const,
  cost: (org: string, range: { days?: number; to?: string } = {}) => ["cost-per-result", org, range] as const,
  summary: (org: string) => ["daily-summary", org] as const,
  fleet: (days: number, to: string) => ["admin", "ops", "reply-speed", days, to] as const,
};

/** Every client's reply speed by language, for the admin console. `enabled` is `!refused`. */
export function useFleetReplySpeed(dates: { days: number; to: string }, enabled = true): UseQueryResult<FleetReplySpeed> {
  return useQuery({
    queryKey: proofKeys.fleet(dates.days, dates.to),
    queryFn: () =>
      apiRequest<FleetReplySpeed>(adminSession(), `/v1/ops/reply-speed-by-language?days=${dates.days}&to=${dates.to}`),
    enabled,
  });
}

/** The every-language row of each week; the server always sends one per week. */
export const ALL_LANGUAGES = "all";
/** Calls whose language neither the call nor its agent recorded. */
export const UNKNOWN_LANGUAGE = "unknown";

export function useReplySpeed(session: Session, dates: { days: number; to: string }): UseQueryResult<ReplySpeed & { whole: WeekSpeed[] }> {
  return useQuery({
    queryKey: proofKeys.speed(session.orgSlug, dates.days, dates.to),
    queryFn: () => apiRequest<ReplySpeed & { whole: WeekSpeed[] }>(session, `/v1/analytics/reply-speed?days=${dates.days}&to=${dates.to}`),
    staleTime: 60_000,
  });
}

/** One window for the `days` ending on `to`; without them the last 7 and the last 30 days. */
export function useCostPerResult(
  session: Session,
  options: { enabled?: boolean; days?: number; to?: string } = {},
): UseQueryResult<CostPerResult> {
  const range = options.days === undefined ? {} : { days: options.days, to: options.to };
  const asked = new URLSearchParams(Object.entries(range).map(([key, value]) => [key, String(value)])).toString();
  return useQuery({
    queryKey: proofKeys.cost(session.orgSlug, range),
    queryFn: () => apiRequest<CostPerResult>(session, `/v1/analytics/cost-per-result${asked ? `?${asked}` : ""}`),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

export function useDailySummary(
  session: Session,
  options: { enabled?: boolean } = {},
): UseQueryResult<DailySummarySetting> {
  return useQuery({
    queryKey: proofKeys.summary(session.orgSlug),
    queryFn: () => apiRequest<DailySummarySetting>(session, DAILY_SUMMARY_PATH),
    enabled: options.enabled ?? true,
  });
}

export function useSetDailySummary(session: Session) {
  const client = useQueryClient();
  return useMutation({
    // A bare boolean is the switch alone; an object also moves the time (D-1048).
    mutationFn: (input: boolean | { enabled: boolean; slot: DailySummarySlot }) =>
      apiRequest<DailySummarySetting>(session, DAILY_SUMMARY_PATH, {
        method: "PUT",
        body: typeof input === "boolean" ? { enabled: input } : input,
      }),
    onSuccess: (data) => client.setQueryData(proofKeys.summary(session.orgSlug), data),
  });
}

/** A roll-up's language key as a name: "te-IN" → "Telugu", `unknown` → "Language not known". */
export function speedLanguageName(key: string): string {
  if (key === UNKNOWN_LANGUAGE) return say("Language not known");
  return languageName(key) ?? key;
}

/** Milliseconds as seconds with one decimal ("1.4 s"), or null when not measured. */
export function secondsText(ms: number | null | undefined): string | null {
  return ms == null ? null : `${(ms / 1000).toFixed(1)} s`;
}

/** A share 0..1 as a whole percentage, or null for a week with no calls. */
export function percentText(share: number | null | undefined): string | null {
  return share == null ? null : shareText(share);
}
