"use client";

/**
 * Campaign calls a fault of ours cut short (`apps/api/campaigns/cut_short.py`): the people
 * waiting on the owner, and Call again. "No need" is the call's own handled mark
 * (`swipe.useMarkCallFollowUp`).
 */

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import { attentionKey } from "./attention";
import { apiRequest, type Session } from "./client";
import { queryKeys } from "./hooks";
import type { components } from "./schema";

type Schemas = components["schemas"];
export type CutShort = Schemas["CutShortOut"];
export type CutShortPerson = Schemas["CutShortPersonOut"];
export type CallAgainAnswer = Schemas["CallbackOut"];

/** In the campaign's own family, which the live notes already refresh when its calls end. */
export function useCutShort(session: Session, campaignId: string): UseQueryResult<CutShort> {
  return useQuery({
    queryKey: ["campaign", session.orgSlug, campaignId, "cut-short"],
    queryFn: () => apiRequest<CutShort>(session, `/v1/campaigns/${campaignId}/cut-short`),
  });
}

/** The person left the list, or may have: every place that names them reads again. */
export function refreshCutShort(client: QueryClient, org: string, callId: string): void {
  void client.invalidateQueries({ queryKey: ["campaign", org] });
  void client.invalidateQueries({ queryKey: attentionKey(org) });
  void client.invalidateQueries({ queryKey: queryKeys.callsLog(org) });
  void client.invalidateQueries({ queryKey: ["callback-check", org, callId] });
}

/**
 * Ring them again, by the call-back door every call has. The server keys it on the call, so a
 * second press, here or by a colleague, is answered from the first. `blocked` is an answer with
 * its reason, not an error.
 */
export function usePlaceCallAgain(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (callId: string) =>
      apiRequest<CallAgainAnswer>(session, `/v1/calls/${callId}/callback`, { method: "POST" }),
    onSettled: (answer, _error, callId) => {
      if (answer?.status !== "blocked") refreshCutShort(client, session.orgSlug, callId);
    },
  });
}
