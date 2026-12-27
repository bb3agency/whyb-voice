"use client";

/**
 * Numbers the account stopped answering (D-1288). The number travels in a body: a lookup by number
 * would put it in an address, so the whole list is read (500 at most) and searched here.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

export type BlockedCaller = components["schemas"]["BlockedCallerOut"];

const blockedCallersKey = (org: string) => ["blocked-callers", org] as const;

export function useBlockedCallers(session: Session): UseQueryResult<BlockedCaller[]> {
  return useQuery({
    queryKey: blockedCallersKey(session.orgSlug),
    queryFn: () => apiRequest<BlockedCaller[]>(session, "/v1/blocked-callers"),
    staleTime: 60_000,
  });
}

function useAfterChange(session: Session) {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: blockedCallersKey(session.orgSlug) });
    // The bell offers a number that rings often until it is stopped.
    void client.invalidateQueries({ queryKey: ["notifications"] });
  };
}

export function useStopAnsweringNumber(session: Session) {
  return useMutation({
    mutationFn: (phone: string) =>
      apiRequest<BlockedCaller>(session, "/v1/blocked-callers", { method: "POST", body: { phone } }),
    onSuccess: useAfterChange(session),
  });
}

export function useAnswerNumberAgain(session: Session) {
  return useMutation({
    mutationFn: (id: string) => apiRequest<void>(session, `/v1/blocked-callers/${id}`, { method: "DELETE" }),
    onSuccess: useAfterChange(session),
  });
}
