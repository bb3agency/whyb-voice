"use client";

/**
 * What our call loop runs on (`apps/api/ops/engine_setup_routes.py`): its steps, voices, addresses
 * and whether each account answers.
 *
 * Every call names the engine it is about; the console sets up our own loop.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";

import { adminSession, confirmedAdminRequest } from "./admin";
import { apiRequest } from "./client";
import { untilRefused } from "./queryRetry";
import type { components, paths } from "./schema";

type Schemas = components["schemas"];

export const ENGINE_SETUP_PATH = "/v1/ops/engine-setup";
export const ENGINE_SETUP_QUERY_KEY = ["admin", "ops", "engine-setup"] as const;

export type EngineSetup = Schemas["EngineSetupOut"];
export type SetupCheckStep = Schemas["SetupStepOut"];
export type EngineName = EngineSetup["engine"];
export type SetupVoices = Schemas["SetupVoicesOut"];
export type SetupVoice = Schemas["SetupVoiceOut"];
export type SetupCheck = Schemas["SetupCheckOut"];
export type CarrierBalance = Schemas["CarrierBalanceOut"];

/** Our own call loop, the one engine that carries calls. */
export const CALL_LOOP = "pipecat" satisfies EngineName;

/** A saved key or setting reaches every part of the platform within a few seconds, so the
 *  steps are read at once and again when it has. */
const APPLIED_AFTER_MS = 9_000;

export function rereadEngineSteps(client: QueryClient): void {
  const reread = () => void client.invalidateQueries({ queryKey: ENGINE_SETUP_QUERY_KEY });
  reread();
  setTimeout(reread, APPLIED_AFTER_MS);
}

/** Each step of our loop's set-up, and since when it has not answered. */
export function useEngineSetup({ enabled = true }: { enabled?: boolean } = {}): UseQueryResult<EngineSetup> {
  return useQuery({
    enabled,
    queryKey: [...ENGINE_SETUP_QUERY_KEY, "steps"],
    queryFn: () => apiRequest<EngineSetup>(adminSession(), `${ENGINE_SETUP_PATH}/${CALL_LOOP}`),
    refetchInterval: untilRefused(60_000),
  });
}

type Suffix<P> = P extends `${typeof ENGINE_SETUP_PATH}/{engine}/${infer Rest}` ? Rest : never;

/** Held to the generated route table, so a renamed route breaks the build. */
export function setupPath(engine: EngineName, rest: Suffix<keyof paths>): string {
  return `${ENGINE_SETUP_PATH}/${engine}/${rest}`;
}

export function answerAddressConfirmation(engine: EngineName): string {
  return `show_answer_address:${engine}`;
}
const voicesKey = (engine: EngineName) => [...ENGINE_SETUP_QUERY_KEY, engine, "voices"] as const;

export function useSetupVoices(engine: EngineName): UseQueryResult<SetupVoices> {
  return useQuery({
    queryKey: voicesKey(engine),
    queryFn: () => apiRequest<SetupVoices>(adminSession(), setupPath(engine, "voices")),
  });
}

/** Both voice writes answer with the whole list, and either can finish the step. */
function useVoicesSettled(engine: EngineName) {
  const client = useQueryClient();
  return (voices: SetupVoices) => {
    client.setQueryData(voicesKey(engine), voices);
    void client.invalidateQueries({ queryKey: ENGINE_SETUP_QUERY_KEY });
  };
}

export function useRefreshSetupVoices(engine: EngineName) {
  const settle = useVoicesSettled(engine);
  return useMutation({
    mutationFn: () =>
      apiRequest<SetupVoices>(adminSession(), setupPath(engine, "voices/refresh"), {
        method: "POST",
      }),
    onSuccess: settle,
  });
}

export function useOfferSetupVoice(engine: EngineName) {
  const settle = useVoicesSettled(engine);
  return useMutation({
    mutationFn: ({ voiceId, offered }: { voiceId: string; offered: boolean }) =>
      apiRequest<SetupVoices>(adminSession(), setupPath(engine, "voices"), {
        method: "PUT",
        body: { voice_id: voiceId, offered },
      }),
    onSuccess: settle,
  });
}

/** Dropped from memory as soon as the button leaves the page: the address carries a secret. */
export function useAnswerAddress(engine: EngineName) {
  return useMutation({
    mutationFn: () =>
      confirmedAdminRequest<Schemas["AnswerAddressOut"]>(
        setupPath(engine, "answer-address"),
        { method: "POST", confirmAction: answerAddressConfirmation(engine) },
        "Showing our answer address.",
      ),
    gcTime: 0,
  });
}

export function useCheckSetup(engine: EngineName) {
  return useMutation({
    mutationFn: () =>
      apiRequest<SetupCheck>(adminSession(), setupPath(engine, "check"), { method: "POST" }),
  });
}

/** Our carrier balance as the workers last read it. Kept fresh while the page is open. */
export function useCarrierBalance(engine: EngineName): UseQueryResult<CarrierBalance> {
  return useQuery({
    queryKey: [...ENGINE_SETUP_QUERY_KEY, engine, "carrier-balance"],
    queryFn: () => apiRequest<CarrierBalance>(adminSession(), setupPath(engine, "carrier-balance")),
    refetchInterval: untilRefused(60_000),
  });
}
