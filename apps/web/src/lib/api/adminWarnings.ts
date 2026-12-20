"use client";

/** How the signed-in admin is warned that an outside service is running out (D-1169). */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";

import type { components } from "./schema";

type Schemas = components["schemas"];

export type AdminWarnings = Schemas["AdminWarningsOut"];
export type OwnWhatsApp = Schemas["OwnWhatsAppOut"];
export type WarningMessage = Schemas["WarningMessageOut"];
export type WarningTest = Schemas["TestSentOut"];

export const WARNINGS_PATH = "/v1/ops/warnings";
export const WARNINGS_QUERY_KEY = ["admin", "ops", "warnings"] as const;

export function useMyWarnings(enabled = true): UseQueryResult<AdminWarnings> {
  return useQuery({
    queryKey: WARNINGS_QUERY_KEY,
    queryFn: () => apiRequest<AdminWarnings>(adminSession(), WARNINGS_PATH),
    enabled,
  });
}

/** Each write answers the whole panel, so the screen never guesses what was kept. */
function useWarningsWrite<V>(send: (input: V) => Promise<AdminWarnings>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (next) => client.setQueryData(WARNINGS_QUERY_KEY, next),
  });
}

export function useSetWarnings() {
  return useWarningsWrite((body: Schemas["SwitchesIn"]) =>
    apiRequest<AdminWarnings>(adminSession(), WARNINGS_PATH, { method: "PUT", body }),
  );
}

export function useAddNumber() {
  return useWarningsWrite((number: string) =>
    apiRequest<AdminWarnings>(adminSession(), `${WARNINGS_PATH}/number`, { method: "POST", body: { number } }),
  );
}

export function useConfirmNumber() {
  return useWarningsWrite((code: string) =>
    apiRequest<AdminWarnings>(adminSession(), `${WARNINGS_PATH}/number/confirm`, { method: "POST", body: { code } }),
  );
}

export function useRemoveNumber() {
  return useWarningsWrite<void>(() =>
    apiRequest<AdminWarnings>(adminSession(), `${WARNINGS_PATH}/number`, { method: "DELETE" }),
  );
}

export function useSendTest() {
  return useMutation({
    mutationFn: () => apiRequest<WarningTest>(adminSession(), `${WARNINGS_PATH}/test`, { method: "POST" }),
  });
}

export function useSubmitMessages() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<OwnWhatsApp>(adminSession(), `${WARNINGS_PATH}/templates`, { method: "POST" }),
    onSuccess: () => client.invalidateQueries({ queryKey: WARNINGS_QUERY_KEY }),
  });
}
