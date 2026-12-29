"use client";

/**
 * The business's own names for its lead stages (`GET/PUT /v1/lead-stages`) and the names its
 * own outcomes and campaign goals suggest (`GET /v1/lead-stages/suggestions`). The stage key
 * every filter and rule reads never changes; only what a person reads does.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { stageLabel, type StageLabels } from "@/lib/goalStage";

import { apiRequest, type Session } from "./client";
import { useClientSession } from "./session";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type LeadStages = Schemas["LeadStagesOut"];
export type LeadStagesIn = Schemas["LeadStagesIn"];
export type LeadStage = Schemas["StageOut"];
export type StageSuggestions = Schemas["StageSuggestionsOut"];
export type StageKey = LeadStage["key"];

export const leadStagesKeys = {
  client: (org: string) => ["lead-stages", org] as const,
  suggestions: (org: string) => ["lead-stages", org, "suggestions"] as const,
};

export function useLeadStages(session: Session): UseQueryResult<LeadStages> {
  return useQuery({
    queryKey: leadStagesKeys.client(session.orgSlug),
    queryFn: () => apiRequest<LeadStages>(session, "/v1/lead-stages"),
    // A setting the owner changes rarely; every screen with a stage on it reads it.
    staleTime: 5 * 60_000,
  });
}

export function useStageSuggestions(session: Session, enabled: boolean): UseQueryResult<StageSuggestions> {
  return useQuery({
    queryKey: leadStagesKeys.suggestions(session.orgSlug),
    queryFn: () => apiRequest<StageSuggestions>(session, "/v1/lead-stages/suggestions"),
    enabled,
  });
}

/** All the names, with the `digest` of the ones the edit began from: names changed since are
 *  refused (`stage_names_changed_elsewhere`) rather than written over. */
export function useSaveLeadStages(session: Session): UseMutationResult<LeadStages, Error, LeadStagesIn> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiRequest<LeadStages>(session, "/v1/lead-stages", { method: "PUT", body }),
    onSuccess: (data) => {
      client.setQueryData(leadStagesKeys.client(session.orgSlug), data);
    },
  });
}

/** The names this business reads its stages by, the owner's or the ones suggested for it, stage
 *  key to name; empty until read or while every stage keeps the platform's. */
export function stageLabelsOf(data: LeadStages | undefined): StageLabels {
  const out: Record<string, string> = {};
  for (const stage of data?.stages ?? []) if (stage.named || stage.suggested) out[stage.key] = stage.label;
  return out;
}

/**
 * This business's stage names for a client screen. Until they are read a stage shows the
 * platform's name, which is what a business that never named one sees anyway.
 */
export function useStageLabels(): StageLabels {
  const data = useLeadStages(useClientSession()).data;
  return useMemo(() => stageLabelsOf(data), [data]);
}

/**
 * `stageLabel` bound to this business's names. Stable until the names change, so a memo that
 * lists it recomputes when they arrive.
 */
export function useStageLabel(): (stage: string) => string {
  const labels = useStageLabels();
  return useCallback((stage: string) => stageLabel(stage, labels), [labels]);
}
