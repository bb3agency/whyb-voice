"use client";

/**
 * A lower price for a monthly amount (D-1326, `apps/api/billing/commitments.py`): the client's offer
 * and their yes or no, and an operator's side of it. Money is a decimal string end to end.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { adminSession, confirmedAdminRequest } from "./admin";
import { creditPacksKey } from "./billing";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type MyCommitment = Schemas["ClientCommitmentOut"];
export type AdminCommitment = Schemas["AdminCommitmentOut"];
export type Commitment = Schemas["CommitmentOut"];
export type CommitmentCheck = Schemas["CommitmentCheckOut"];
export type CommitmentStep = Schemas["CommitmentStepOut"];

const PATH = "/v1/billing/commitment";
/** In the wallet's family, so a payment that lands moves "added this month" with the balance. */
const myKey = (session: Session) => ["billing", session.orgSlug, "commitment"] as const;

/** `enabled` false for a person the server would refuse. */
export function useMyCommitment(session: Session, enabled = true): UseQueryResult<MyCommitment> {
  return useQuery({
    queryKey: myKey(session),
    queryFn: () => apiRequest<MyCommitment>(session, PATH),
    enabled,
  });
}

export function useAnswerCommitment(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, answer }: { id: string; answer: "accept" | "decline" }) =>
      apiRequest<MyCommitment>(session, `${PATH}/${id}/${answer}`, { method: "POST" }),
    onSuccess: (fresh) => {
      client.setQueryData(myKey(session), fresh);
      // A yes changes what a minute costs, and Add credit says what an amount buys from this read.
      void client.invalidateQueries({ queryKey: creditPacksKey(session.orgSlug) });
    },
    // Answered in another tab, taken back or run out: show where it stands.
    onError: () => void client.invalidateQueries({ queryKey: myKey(session) }),
  });
}

// --- the operator's side -----------------------------------------------------------------------

const adminKey = (tenantId: string) => ["admin", "commitment", tenantId] as const;
const adminPath = (tenantId: string) => `/v1/admin/tenants/${tenantId}/commitment`;

export function useCommitment(tenantId: string): UseQueryResult<AdminCommitment> {
  return useQuery({
    queryKey: adminKey(tenantId),
    queryFn: () => apiRequest<AdminCommitment>(adminSession(), adminPath(tenantId)),
    enabled: Boolean(tenantId),
  });
}

/** What we would keep of a minute. Asked only for two whole prices ("3.75"). */
export function useCommitmentCheck(tenantId: string, clear: string | null, studio: string | null): UseQueryResult<CommitmentCheck> {
  return useQuery({
    queryKey: [...adminKey(tenantId), "check", clear, studio],
    queryFn: () =>
      apiRequest<CommitmentCheck>(adminSession(), `${adminPath(tenantId)}/check?${new URLSearchParams({ clear: clear ?? "", studio: studio ?? "" })}`),
    enabled: clear !== null && studio !== null,
    // The last answer stays while the next price is typed.
    placeholderData: (held) => held,
  });
}

export interface Offer {
  /** All three to the paisa, from `priceTyped`. */
  monthly: string;
  clear: string;
  studio: string;
}

/** Bound to the client and every figure, spelled to the paisa as the server spells them. */
export const offerConfirmation = (tenantId: string, { monthly, clear, studio }: Offer) =>
  `offer_commitment:${tenantId}:${monthly}:${clear}:${studio}`;

function useAct<T>(tenantId: string, act: (input: T) => Promise<AdminCommitment>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: act,
    onSuccess: (fresh) => {
      client.setQueryData(adminKey(tenantId), fresh);
      void client.invalidateQueries({ queryKey: ["admin", "client-requests"] });
      void client.invalidateQueries({ queryKey: ["admin", "client-price", tenantId] });
    },
    onError: () => void client.invalidateQueries({ queryKey: adminKey(tenantId) }),
  });
}

export function useSendOffer(tenantId: string) {
  return useAct(tenantId, (offer: Offer) =>
    confirmedAdminRequest<AdminCommitment>(
      `${adminPath(tenantId)}/offer`,
      {
        method: "POST",
        body: { monthly_inr: offer.monthly, clear_inr_per_min: offer.clear, studio_inr_per_min: offer.studio },
        confirmAction: offerConfirmation(tenantId, offer),
      },
      "Sending this client an offer.",
    ),
  );
}

export function useWithdrawOffer(tenantId: string) {
  return useAct<void>(tenantId, () => apiRequest<AdminCommitment>(adminSession(), `${adminPath(tenantId)}/withdraw`, { method: "POST" }));
}

export function useEndCommitment(tenantId: string) {
  return useAct(tenantId, (reason: string) =>
    confirmedAdminRequest<AdminCommitment>(
      `${adminPath(tenantId)}/end`,
      { method: "POST", body: { reason }, confirmAction: `end_commitment:${tenantId}` },
      "Ending this client's commitment.",
    ),
  );
}
