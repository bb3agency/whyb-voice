"use client";

/**
 * Follow-ups (D-940): per-lead journeys built by Pip, with small edits by hand.
 *
 *   GET  /v1/follow-ups                              `leads:read`, at most 200 rows
 *   POST /v1/follow-ups                              `leads:dispatch` (a draft)
 *   GET  /v1/follow-ups/starters                     `leads:read`
 *   GET  /v1/follow-ups/{id}                         `leads:read`
 *   PATCH /v1/follow-ups/{id}                        `leads:dispatch` (small edits, to the draft)
 *   POST /v1/follow-ups/{id}/publish|pause|resume|turn-off   `leads:dispatch`
 *   POST /v1/follow-ups/{id}/start                   `leads:dispatch`
 *   GET  /v1/follow-ups/{id}/runs?cursor=            `leads:read`
 *   GET  /v1/follow-ups/{id}/runs/{run_id}           `leads:read`, with each step it took
 *   POST /v1/follow-ups/{id}/runs/{run_id}/stop      `leads:dispatch`
 *   GET  /v1/follow-ups/{id}/results                 `leads:read`
 *
 * Every shape is the generated one (`schema.d.ts`); the names below are aliases so a
 * screen imports from here, not from the schema.
 */

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";
import { useHeldKeys } from "./heldKeys";
import { lensBody, rereadMovedLeads, type LeadLens } from "./leads";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

// ---- wire types ---------------------------------------------------------------------

type Schemas = components["schemas"];

export type FollowUpOut = Schemas["FollowUpOut"];
export type FollowUpSummaryOut = Schemas["FollowUpSummaryOut"];
export type FollowUpListOut = Schemas["FollowUpListOut"];
export type FollowUpStarterOut = Schemas["FollowUpStarterOut"];
export type FollowUpStartersOut = Schemas["FollowUpStartersOut"];
export type FollowUpCreateIn = Schemas["FollowUpCreateIn"];
export type FollowUpEditIn = Schemas["FollowUpEditIn"];
export type FollowUpStepEditIn = Schemas["StepEditIn"];
export type FollowUpWaitIn = Schemas["WaitEditIn"];
export type FollowUpStartOut = Schemas["FollowUpStartOut"];
export type FollowUpRunOut = Schemas["FollowUpRunOut"];
export type FollowUpRunsOut = Schemas["FollowUpRunsOut"];
export type FollowUpResultsOut = Schemas["FollowUpResultsOut"];
export type FollowUpSettings = Schemas["Settings"];

export type FollowUpStatus = FollowUpOut["status"];
/** One step as the server sends it back, with its plain-words `summary`. */
export type FollowUpStep = FollowUpOut["steps"][number];
export type FollowUpStepKind = FollowUpStep["kind"];
export type FollowUpStarterNeed = FollowUpStarterOut["needs"][number];

/** One request starts at most this many leads; for more, the server approves a
 *  `follow_up_start` plan (`plan_id`) and a worker starts them in batches. */
export const FOLLOW_UP_START_MAX = 200;


// ---- hooks --------------------------------------------------------------------------

const PATH = "/v1/follow-ups";

export const followUpKeys = {
  all: (org: string) => ["follow-ups", org] as const,
  list: (org: string) => ["follow-ups", org, "list"] as const,
  starters: (org: string) => ["follow-ups", org, "starters"] as const,
  one: (org: string, id: string) => ["follow-ups", org, "one", id] as const,
  runs: (org: string, id: string) => ["follow-ups", org, "runs", id] as const,
  results: (org: string, id: string) => ["follow-ups", org, "results", id] as const,
};

/** Every Follow-up read refreshes after any write: counts, status and rows all move. */
function refresh(client: QueryClient, org: string): Promise<unknown> {
  return client.invalidateQueries({ queryKey: followUpKeys.all(org) });
}

export function useFollowUps(session: Session, enabled = true): UseQueryResult<FollowUpListOut> {
  return useQuery({
    queryKey: followUpKeys.list(session.orgSlug),
    queryFn: () => apiRequest<FollowUpListOut>(session, PATH),
    enabled,
  });
}

export function useFollowUpStarters(
  session: Session,
  enabled = true,
): UseQueryResult<FollowUpStartersOut> {
  return useQuery({
    queryKey: followUpKeys.starters(session.orgSlug),
    queryFn: () => apiRequest<FollowUpStartersOut>(session, `${PATH}/starters`),
    enabled,
  });
}

export function useFollowUp(session: Session, id: string): UseQueryResult<FollowUpOut> {
  return useQuery({
    queryKey: followUpKeys.one(session.orgSlug, id),
    queryFn: () => apiRequest<FollowUpOut>(session, `${PATH}/${id}`),
  });
}

/** Read one Follow-up again now, for the screen showing it. Rejects when it cannot be read. */
export function useReloadFollowUp(session: Session, id: string): () => Promise<FollowUpOut> {
  const client = useQueryClient();
  return () =>
    client.fetchQuery({
      queryKey: followUpKeys.one(session.orgSlug, id),
      queryFn: () => apiRequest<FollowUpOut>(session, `${PATH}/${id}`),
      staleTime: 0,
    });
}

export function useCreateFollowUp(
  session: Session,
): UseMutationResult<FollowUpOut, Error, FollowUpCreateIn> {
  const client = useQueryClient();
  const keys = useHeldKeys();
  return useMutation({
    mutationFn: (body) =>
      apiRequest<FollowUpOut>(session, PATH, {
        method: "POST",
        body,
        idempotencyKey: keys.keyFor(JSON.stringify(body)),
      }),
    onSuccess: (_made, body) => keys.done(JSON.stringify(body)),
    // Settled: a 409 `follow_up_starter_exists` means the list it was offered from is stale.
    onSettled: () => refresh(client, session.orgSlug),
  });
}

/**
 * A small edit to the draft. It names the `updated_at` the edit began from
 * (`expected_updated_at`): a Follow-up changed since is a 409 `follow_up_changed`. A removal drops the step from the cached copy at once and
 * puts it back if the server refuses; every other edit waits for the server, whose answer
 * carries the step's new `summary`.
 */
export function useEditFollowUp(
  session: Session,
  id: string,
): UseMutationResult<FollowUpOut, Error, FollowUpEditIn, { before?: FollowUpOut }> {
  const client = useQueryClient();
  const key = followUpKeys.one(session.orgSlug, id);
  return useMutation({
    mutationFn: (body) =>
      apiRequest<FollowUpOut>(session, `${PATH}/${id}`, { method: "PATCH", body }),
    onMutate: async (body) => {
      const removed = new Set(
        (body.step_edits ?? []).filter((edit) => edit.remove).map((edit) => edit.step_id),
      );
      if (removed.size === 0) return {};
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<FollowUpOut>(key);
      if (before) {
        client.setQueryData<FollowUpOut>(key, {
          ...before,
          steps: before.steps.filter((step) => !removed.has(step.id)),
          has_unpublished_changes: true,
        });
      }
      return { before };
    },
    onError: (_error, _body, context) => {
      if (context?.before) client.setQueryData(key, context.before);
    },
    onSuccess: (data) => client.setQueryData(key, data),
    onSettled: () => refresh(client, session.orgSlug),
  });
}

export type FollowUpMove = "publish" | "pause" | "resume" | "turn-off";

/**
 * Puts the draft back as it was before an edit (the Undo of "Step removed"). `after` is when the
 * edit being undone was saved: the server refuses a draft changed again since then (409
 * `follow_up_changed`), because putting back the older one would take that change with it.
 */
export function useRestoreFollowUpDraft(
  session: Session,
  id: string,
): UseMutationResult<FollowUpOut, Error, { draft: FollowUpOut; after: string }> {
  const client = useQueryClient();
  const key = followUpKeys.one(session.orgSlug, id);
  return useMutation({
    mutationFn: ({ draft, after }) =>
      apiRequest<FollowUpOut>(session, `${PATH}/${id}/draft`, {
        method: "PUT",
        body: {
          settings: draft.settings,
          trigger: draft.trigger,
          // `summary` is the server's line for showing a step; a step sent back may not carry it.
          steps: draft.steps.map(({ summary, ...step }) => {
            void summary;
            return step;
          }),
          expected_updated_at: after,
        },
      }),
    onSuccess: (data) => client.setQueryData(key, data),
    onSettled: () => refresh(client, session.orgSlug),
  });
}

/**
 * Publish, pause, resume or turn off. Publish carries the `updated_at` the person saw, so a
 * colleague's change in between is a 409 rather than a publish of something unseen.
 */
export function useMoveFollowUp(
  session: Session,
  id: string,
): UseMutationResult<FollowUpOut, Error, { move: FollowUpMove; expectedUpdatedAt?: string }> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ move, expectedUpdatedAt }) =>
      apiRequest<FollowUpOut>(session, `${PATH}/${id}/${move}`, {
        method: "POST",
        body: move === "publish" ? { expected_updated_at: expectedUpdatedAt } : {},
      }),
    onSuccess: (data) => client.setQueryData(followUpKeys.one(session.orgSlug, id), data),
    // Settled, not success: a refused publish (422) brings back the draft's `problems`.
    onSettled: () => refresh(client, session.orgSlug),
  });
}

export type FollowUpStartRequest =
  | { leadIds: string[] }
  | { lens: LeadLens; expectedCount: number };

export function useStartFollowUp(
  session: Session,
): UseMutationResult<FollowUpStartOut, Error, { followUpId: string } & FollowUpStartRequest> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request) =>
      apiRequest<FollowUpStartOut>(session, `${PATH}/${request.followUpId}/start`, {
        method: "POST",
        body:
          "leadIds" in request
            ? { lead_ids: request.leadIds }
            : { lens: lensBody(request.lens), expected_count: request.expectedCount },
      }),
    onSettled: () => refresh(client, session.orgSlug),
    onError: (error) => rereadMovedLeads(client, session.orgSlug, error),
  });
}

/** Which of the people to list: those in one state, at one step now, or who left it one way lately. */
export type FollowUpRunsFilter =
  | { status: "running" | "waiting" }
  | { step_id: string }
  | { how: keyof Schemas["FollowUpEndedOut"] };

export function useFollowUpRuns(session: Session, id: string, filter?: FollowUpRunsFilter) {
  return useInfiniteQuery({
    queryKey: [...followUpKeys.runs(session.orgSlug, id), filter ?? "all"],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(filter);
      if (pageParam) params.set("cursor", pageParam);
      const query = params.toString();
      return apiRequest<FollowUpRunsOut>(session, `${PATH}/${id}/runs${query ? `?${query}` : ""}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last: FollowUpRunsOut) => last.next_cursor,
  });
}

/** One lead's way through, with every step it took (`events`); the list carries only the last. */
export function useFollowUpRun(session: Session, id: string, runId: string): UseQueryResult<FollowUpRunOut> {
  return useQuery({
    queryKey: [...followUpKeys.runs(session.orgSlug, id), runId],
    queryFn: () => apiRequest<FollowUpRunOut>(session, `${PATH}/${id}/runs/${runId}`),
  });
}

export function useStopFollowUpRun(
  session: Session,
  id: string,
): UseMutationResult<FollowUpRunOut, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId) =>
      apiRequest<FollowUpRunOut>(session, `${PATH}/${id}/runs/${runId}/stop`, { method: "POST" }),
    onSettled: () => refresh(client, session.orgSlug),
  });
}

export function useFollowUpResults(
  session: Session,
  id: string,
  dates: { days: number; to: string },
  enabled = true,
): UseQueryResult<FollowUpResultsOut> {
  return useQuery({
    queryKey: [...followUpKeys.results(session.orgSlug, id), dates.days, dates.to],
    queryFn: () => apiRequest<FollowUpResultsOut>(session, `${PATH}/${id}/results?days=${dates.days}&to=${dates.to}`),
    enabled,
  });
}

// ---- a campaign's WhatsApp follow-up (D-1041) ---------------------------------------
//
//   GET  /v1/campaigns/{id}/whatsapp-follow-up          `leads:read`
//   POST /v1/campaigns/{id}/whatsapp-follow-up          `leads:dispatch` (Pip writes it; off)
//   POST /v1/campaigns/{id}/whatsapp-follow-up/switch   `leads:dispatch`

export type CampaignWhatsApp = Schemas["CampaignWhatsAppOut"];
export type CampaignWhatsAppMade = Schemas["CampaignWhatsAppMadeOut"];

/** While Pip writes the message, the card asks every 5 seconds (live status, 5-10 s). */
const WRITING_POLL_MS = 5_000;

export const campaignWhatsAppKey = (org: string, campaignId: string) =>
  ["campaign-whatsapp", org, campaignId] as const;

const campaignWhatsAppPath = (campaignId: string) =>
  `/v1/campaigns/${encodeURIComponent(campaignId)}/whatsapp-follow-up`;

export function useCampaignWhatsApp(
  session: Session,
  campaignId: string,
): UseQueryResult<CampaignWhatsApp> {
  return useQuery({
    queryKey: campaignWhatsAppKey(session.orgSlug, campaignId),
    queryFn: () => apiRequest<CampaignWhatsApp>(session, campaignWhatsAppPath(campaignId)),
    refetchInterval: untilRefused((query) =>
      query.state.data?.phase === "writing" ? WRITING_POLL_MS : false,
    ),
  });
}

/** The answer is the card itself, written into the cache; the Follow-ups lists move too. */
function useCampaignWhatsAppWrite<V>(
  session: Session,
  campaignId: string,
  send: (vars: V) => Promise<CampaignWhatsApp>,
): UseMutationResult<CampaignWhatsApp, Error, V> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (card) => {
      client.setQueryData(campaignWhatsAppKey(session.orgSlug, campaignId), card);
      void refresh(client, session.orgSlug);
    },
  });
}

/** Have Pip write the campaign's WhatsApp follow-up; it is saved off. */
export function useSetUpCampaignWhatsApp(session: Session, campaignId: string) {
  return useCampaignWhatsAppWrite<void>(session, campaignId, () =>
    apiRequest<CampaignWhatsApp>(session, campaignWhatsAppPath(campaignId), { method: "POST" }),
  );
}

/** Turn it on (publishes it as it stands) or off (stops the leads waiting in it). */
export function useSwitchCampaignWhatsApp(session: Session, campaignId: string) {
  return useCampaignWhatsAppWrite<boolean>(session, campaignId, (on) =>
    apiRequest<CampaignWhatsApp>(session, `${campaignWhatsAppPath(campaignId)}/switch`, {
      method: "POST",
      body: { on },
    }),
  );
}
