"use client";

/**
 * The account's billing address, changed by an owner (D-1232).
 *
 *   GET  /v1/billing-address          `org:manage`, the owner's own session only
 *   POST /v1/billing-address          the same, with a code from the owner's own email
 *   POST /v1/billing-address/resend
 *   POST /v1/billing-address/confirm  with the code emailed to the new address
 *
 * All four answer with the same shape, so each write's answer becomes the read.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { accountAction, withAccountCode } from "./accountCode";
import { apiRequest, type Session } from "./client";
import { emailHealthKey } from "./emailHealth";
import { useMe, useWriteAccess } from "./hooks";
import type { components } from "./schema";

export type BillingAddress = components["schemas"]["BillingAddressOut"];
export type PendingBillingAddress = components["schemas"]["PendingBillingAddressOut"];

const PATH = "/v1/billing-address";

/** The row of Settings it is on, for a link that lands there and opens it (`FoldSection`). */
export const BILLING_ADDRESS_ANCHOR = "billing-address";

export const billingAddressKey = (org: string) => ["billing-address", org] as const;

/** An owner, as themselves: the server refuses the read too to staff and to one of our people viewing the account. */
export function useOwnsBillingAddress(session: Session): boolean {
  const me = useMe(session);
  const write = useWriteAccess(session, "org:manage", "change the billing address");
  return write.allowed && me.data?.impersonating !== true;
}

export function useBillingAddress(session: Session, enabled: boolean): UseQueryResult<BillingAddress> {
  return useQuery({
    queryKey: billingAddressKey(session.orgSlug),
    queryFn: () => apiRequest<BillingAddress>(session, PATH),
    enabled,
  });
}

export function useAskBillingAddress(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (address: string) => {
      const confirmAction = accountAction(session, "change_billing_address");
      return withAccountCode(confirmAction, "Changing the billing address.", () =>
        apiRequest<BillingAddress>(session, PATH, { method: "POST", body: { address }, confirmAction }),
      );
    },
    onSuccess: (held) => client.setQueryData(billingAddressKey(session.orgSlug), held),
    // An answer that was lost may have sent the code all the same.
    onError: () => client.invalidateQueries({ queryKey: billingAddressKey(session.orgSlug) }),
  });
}

export function useResendBillingCode(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<BillingAddress>(session, `${PATH}/resend`, { method: "POST" }),
    onSuccess: (held) => client.setQueryData(billingAddressKey(session.orgSlug), held),
  });
}

export function useConfirmBillingAddress(session: Session) {
  const client = useQueryClient();
  const org = session.orgSlug;
  return useMutation({
    mutationFn: (code: string) => apiRequest<BillingAddress>(session, `${PATH}/confirm`, { method: "POST", body: { code } }),
    onSuccess: (held) => {
      client.setQueryData(billingAddressKey(org), held);
      // This month's statement prints the address, and the old one may have been bouncing.
      void client.invalidateQueries({ queryKey: ["invoice", org] });
      void client.invalidateQueries({ queryKey: emailHealthKey(org) });
    },
  });
}
