"use client";

/**
 * Linking your own WhatsApp number to Pip (D-1320), and the admin's count of who did.
 * The number is proved by where the code comes from, so nothing here ever sends one.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "@/lib/api/admin";
import { apiRequest, type Session } from "@/lib/api/client";
import { untilRefused } from "@/lib/api/queryRetry";
import type { components } from "@/lib/api/schema";

type Schemas = components["schemas"];

export type PipWhatsApp = Schemas["PipWhatsAppOut"];
export type PipWhatsAppCode = Schemas["PipWhatsAppCodeOut"];
export type PipWhatsAppUse = Schemas["PipWhatsAppAdminOut"];

const PATH = "/v1/copilot/whatsapp";
const CODE_PATH = "/v1/copilot/whatsapp/code";
const USE_PATH = "/v1/ops/pip-whatsapp";
/** How often the screen asks whether the code has arrived, while one is showing. */
const LOOK_EVERY_MS = 3_000;

const key = (orgSlug: string) => ["pip-whatsapp", orgSlug] as const;

/** Your own link in this account. `waiting`: a code is on the screen, so look for it often, and
 *  at once when the person comes back from WhatsApp. */
export function usePipWhatsApp(session: Session, waiting: boolean): UseQueryResult<PipWhatsApp> {
  return useQuery({
    queryKey: key(session.orgSlug),
    queryFn: () => apiRequest<PipWhatsApp>(session, PATH),
    refetchInterval: untilRefused(waiting ? LOOK_EVERY_MS : false),
    refetchOnWindowFocus: waiting ? "always" : true,
  });
}

export function useMakePipWhatsAppCode(session: Session) {
  return useMutation({
    mutationFn: () => apiRequest<PipWhatsAppCode>(session, CODE_PATH, { method: "POST" }),
  });
}

export function useUnlinkPipWhatsApp(session: Session) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<PipWhatsApp>(session, PATH, { method: "DELETE" }),
    onSuccess: (fresh) => queries.setQueryData<PipWhatsApp>(key(session.orgSlug), fresh),
  });
}

/** Whether Pip answers on our number, what it still needs, and how many people use it. */
export function usePipWhatsAppUse(enabled: boolean): UseQueryResult<PipWhatsAppUse> {
  return useQuery({
    queryKey: ["admin", "ops", "pip-whatsapp"],
    queryFn: () => apiRequest<PipWhatsAppUse>(adminSession(), USE_PATH),
    enabled,
  });
}
