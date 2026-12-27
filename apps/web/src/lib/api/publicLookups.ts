"use client";

/**
 * An agent looking public facts up on a call (D-1164): the owner's switch, and the operator's
 * view of what is ready and what it costs.
 *
 *   GET/PUT /v1/agents/{id}/public-lookups   `org:read` / `org:manage`
 *   GET     /v1/ops/public-lookups           `platform:config`
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { actionKeys } from "./actions";
import { adminSession } from "./operatorSession";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

export type PublicLookups = components["schemas"]["PublicLookupsOut"];
export type PublicLookupsState = components["schemas"]["PublicLookupsStateOut"];

const path = (agentId: string) => `/v1/agents/${encodeURIComponent(agentId)}/public-lookups`;

export function usePublicLookups(session: Session, agentId: string): UseQueryResult<PublicLookups> {
  return useQuery({
    queryKey: [...actionKeys.agent(session.orgSlug, agentId), "public-lookups"],
    queryFn: () => apiRequest<PublicLookups>(session, path(agentId)),
  });
}

export function useSetPublicLookups(session: Session, agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      apiRequest<PublicLookups>(session, path(agentId), { method: "PUT", body: { enabled } }),
    onSuccess: (saved) =>
      client.setQueryData([...actionKeys.agent(session.orgSlug, agentId), "public-lookups"], saved),
  });
}

export function usePublicLookupsState(enabled: boolean): UseQueryResult<PublicLookupsState> {
  return useQuery({
    queryKey: ["admin", "ops", "config", "public-lookups"],
    queryFn: () => apiRequest<PublicLookupsState>(adminSession(), "/v1/ops/public-lookups"),
    enabled,
  });
}
