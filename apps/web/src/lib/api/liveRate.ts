/**
 * What the calls running now cost a minute (`GET /v1/billing/wallet/live-rate`, W9.3),
 * priced by the server at each call's voice rate on the credit the next minute comes from.
 * Read only while a call is live and only by a reader who holds `billing:read`; the figure
 * is the server's string and is never recomputed here (hard rule 7).
 */

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { formatINRExact } from "@/lib/numberDisplay";
import { untilRefused } from "@/lib/api/queryRetry";
import { say } from "@/lib/words/say";

import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

export type LiveRate = components["schemas"]["LiveRateOut"];

export function liveRateKey(slug: string): readonly unknown[] {
  return ["wallet-live-rate", slug];
}

export function useLiveRate(session: Session, enabled: boolean): UseQueryResult<LiveRate> {
  return useQuery({
    queryKey: liveRateKey(session.orgSlug),
    queryFn: () => apiRequest<LiveRate>(session, "/v1/billing/wallet/live-rate"),
    enabled,
    // The live pill polls the call list every 20 seconds; this follows the same pace.
    refetchInterval: untilRefused(enabled ? 20_000 : false),
  });
}

/** "about ₹10.50 a minute", or null when the server could not price it. */
export function liveRatePhrase(rate: LiveRate | undefined): string | null {
  if (!rate || rate.inr_per_min === null || rate.calls === 0) return null;
  // Two sentences the list already holds, put together: "about …" and "… a minute".
  return say("about {clock}", { clock: say("{join} a minute", { join: formatINRExact(rate.inr_per_min) }) });
}
