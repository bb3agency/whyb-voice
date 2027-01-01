"use client";

/** Which language model one client's agents run. Read only: nobody chooses one for a client
 *  (D-1411); the call loop's default and an agent's own page are where a model is set. */

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type ClientLlmModels = components["schemas"]["ClientLlmModelsOut"];

export function adminLlmDefaultsPath(orgId: string): string {
  return `/v1/admin/organizations/${orgId}/llm-defaults`;
}

export function useAdminLlmDefaults(orgId: string): UseQueryResult<ClientLlmModels> {
  return useQuery({
    queryKey: ["admin", "llm-defaults", orgId],
    queryFn: () => apiRequest<ClientLlmModels>(adminSession(), adminLlmDefaultsPath(orgId)),
    enabled: Boolean(orgId),
  });
}
