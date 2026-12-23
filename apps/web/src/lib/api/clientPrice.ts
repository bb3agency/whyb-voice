"use client";

/**
 * One client's own price per minute, as an operator sees and sets it (D-1183). Every way credit
 * arrives is priced at it by the server; this module only carries what was typed.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { adminSession, confirmedAdminRequest } from "./admin";
import { apiRequest } from "./client";
import { invalidateWallet, typedRupees } from "./credits";
import { rateToTenThousandths } from "./rateCard";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type ClientPrice = Schemas["ClientPriceOut"];
export type VoicePrice = Schemas["VoicePriceOut"];

const key = (tenantId: string) => ["admin", "client-price", tenantId] as const;
export const clientPricePath = (tenantId: string) => `/v1/admin/tenants/${tenantId}/client-price`;

/** Bound to the client and both figures, spelled to the paisa as the server spells them. */
export const setPriceConfirmation = (tenantId: string, clear: string, studio: string) =>
  `set_client_price:${tenantId}:${clear}:${studio}`;
export const endPriceConfirmation = (tenantId: string) => `end_client_price:${tenantId}`;

export function useClientPrice(tenantId: string): UseQueryResult<ClientPrice> {
  return useQuery({
    queryKey: key(tenantId),
    queryFn: () => apiRequest<ClientPrice>(adminSession(), clientPricePath(tenantId)),
    enabled: Boolean(tenantId),
  });
}

export interface NewPrice {
  /** Both to the paisa, from `priceTyped`. */
  clear: string;
  studio: string;
  reason: string;
  includeHeldCredit: boolean;
  acceptBelowCost: boolean;
}

export function useSetClientPrice(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ clear, studio, reason, includeHeldCredit, acceptBelowCost }: NewPrice) =>
      confirmedAdminRequest<ClientPrice>(
        clientPricePath(tenantId),
        {
          method: "POST",
          body: {
            clear_inr_per_min: clear,
            studio_inr_per_min: studio,
            reason,
            include_held_credit: includeHeldCredit,
            accept_below_cost: acceptBelowCost,
          },
          confirmAction: setPriceConfirmation(tenantId, clear, studio),
        },
        "Setting this client's price.",
      ),
    onSuccess: (fresh) => {
      client.setQueryData(key(tenantId), fresh);
      invalidateWallet(client, tenantId);
    },
  });
}

export function useEndClientPrice(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) =>
      confirmedAdminRequest<ClientPrice>(
        `${clientPricePath(tenantId)}/end`,
        { method: "POST", body: { reason }, confirmAction: endPriceConfirmation(tenantId) },
        "Putting this client back on the standard price.",
      ),
    onSuccess: (fresh) => client.setQueryData(key(tenantId), fresh),
  });
}

/** A typed price to the paisa ("4.5" is "4.50"), or null while it is not a price above zero. */
export function priceTyped(raw: string): string | null {
  const amount = typedRupees(raw);
  return amount === null || amount.startsWith("-") || amount === "0.00" ? null : amount;
}

/** Whether price `a` is below, equal to or above price `b`, without a float. */
export function comparePrices(a: string, b: string): -1 | 0 | 1 {
  const gap = rateToTenThousandths(a) - rateToTenThousandths(b);
  return gap < 0 ? -1 : gap > 0 ? 1 : 0;
}
