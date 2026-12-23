"use client";

/**
 * Whether a client may call out only from a 1600 number, as an operator sees and sets it
 * (D-1181). Saying "regulated" only blocks; any other answer can lift the block, so it is
 * confirmed with a code.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { adminSession, confirmedAdminRequest, liftRegulatedCallerConfirmation } from "./admin";
import { apiRequest } from "./client";
import { CLIENT_HEALTH_QUERY_KEY } from "./clientHealth";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type RegulatedCaller = Schemas["RegulatedCallerOut"];
export type SetRegulatedCaller = Schemas["SetRegulatedCallerIn"];

const key = (tenantId: string) => ["admin", "regulated-caller", tenantId] as const;
const path = (tenantId: string) => `/v1/admin/tenants/${tenantId}/regulated-caller`;

export function useRegulatedCaller(tenantId: string): UseQueryResult<RegulatedCaller> {
  return useQuery({
    queryKey: key(tenantId),
    queryFn: () => apiRequest<RegulatedCaller>(adminSession(), path(tenantId)),
    enabled: Boolean(tenantId),
  });
}

export function useSetRegulatedCaller(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SetRegulatedCaller) =>
      body.decision === true
        ? apiRequest<RegulatedCaller>(adminSession(), path(tenantId), { method: "POST", body })
        : confirmedAdminRequest<RegulatedCaller>(
            path(tenantId),
            { method: "POST", body, confirmAction: liftRegulatedCallerConfirmation(tenantId) },
            body.decision === null
              ? "Clearing the licence answer."
              : "Letting this client call from an ordinary number.",
          ),
    onSuccess: (fresh) => {
      client.setQueryData(key(tenantId), fresh);
      void client.invalidateQueries({ queryKey: CLIENT_HEALTH_QUERY_KEY });
      void client.invalidateQueries({ queryKey: ["admin", "tenant", tenantId] });
    },
  });
}
