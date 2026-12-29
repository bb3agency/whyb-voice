"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "@/lib/api/admin";
import { apiRequest } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Schemas = components["schemas"];

/** What a minute of call cost us (D-1325). Admin realm only; every rupee is an exact string. */
export const COST_PER_MINUTE_PATH = "/v1/admin/spend/cost-per-minute";

export type CostPerMinute = Schemas["CostPerMinuteOut"];
export type CostPeriod = Schemas["PeriodOut"];
export type MinuteCost = Schemas["MinuteOut"];
export type PartCost = Schemas["PartOut"];
export type CostRise = Schemas["RiseOut"];
export type DearCall = Schemas["DearCallOut"];
export type CostUnit = CostPerMinute["unit"];
/** Whose minutes a figure is about: every call, or those sold at one voice. */
export type CostKind = "all" | "clear" | "studio";
export type CallSpan = { start: string; end: string; voice: CostKind };

export function useCostPerMinute(unit: CostUnit): UseQueryResult<CostPerMinute> {
  return useQuery({
    queryKey: ["admin", "cost-per-minute", unit],
    queryFn: () => apiRequest<CostPerMinute>(adminSession(), `${COST_PER_MINUTE_PATH}?unit=${unit}`),
  });
}

/** The calls that cost most for each minute. It reads every account, so only when somebody asks. */
export function useDearestCalls(span: CallSpan): UseQueryResult<Schemas["DearCallsOut"]> {
  const query = new URLSearchParams({ start: span.start, end: span.end });
  if (span.voice !== "all") query.set("voice", span.voice);
  return useQuery({
    queryKey: ["admin", "cost-per-minute", "calls", query.toString()],
    queryFn: () =>
      apiRequest<Schemas["DearCallsOut"]>(adminSession(), `${COST_PER_MINUTE_PATH}/calls?${query.toString()}`),
  });
}
