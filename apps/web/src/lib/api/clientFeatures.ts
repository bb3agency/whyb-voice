"use client";

/**
 * What clients can use, one switch each (`GET /v1/ops/client-features`, D-1403). The read holds the
 * page's words, the setting behind each switch and how many clients used it; the settings' values and
 * every write are the configuration's own (`lib/api/opsConfig`).
 */

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type ClientFeatures = Schemas["ClientFeaturesOut"];
export type ClientFeature = Schemas["ClientFeatureOut"];
/** One setting a client has until it chooses its own. */
export type StartingValue = Schemas["StartingValueOut"];

/** Asked once and kept: it counts over every client, and a switch changes none of it. */
export function useClientFeatures(): UseQueryResult<ClientFeatures> {
  return useQuery({
    queryKey: ["admin", "ops", "client-features"],
    queryFn: () => apiRequest<ClientFeatures>(adminSession(), "/v1/ops/client-features"),
    staleTime: 5 * 60_000,
  });
}
