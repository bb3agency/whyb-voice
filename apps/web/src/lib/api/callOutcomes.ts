"use client";

/**
 * How each campaign's and Inbound line's calls can end (D-836, D-1226), and how far each ending
 * moves the lead. Read with `/v1/call-outcomes`; one job's list is replaced with
 * `PUT /v1/call-outcomes/{kind}/{id}`. The AI draft is queued by the server, once per job.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";

import { ApiProblem, apiRequest, type Session } from "./client";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";
import { teamAlertKeys } from "./teamAlerts";

type Schemas = components["schemas"];

export type CallOutcomes = Schemas["CallOutcomesOut"];
export type CallOutcomesJob = Schemas["CallOutcomesJobOut"];
/** One campaign or line. */
export type OutcomesJob = Pick<CallOutcomesJob, "kind" | "id">;
export type CallOutcome = Schemas["CallOutcomeOut"];
export type CallOutcomeIn = Schemas["CallOutcomeIn"];
export type LeadMove = CallOutcome["lead_status"];

export const callOutcomesKeys = {
  client: (org: string) => ["call-outcomes", org] as const,
};

const outcomesPath = (job: OutcomesJob) => `/v1/call-outcomes/${job.kind}/${encodeURIComponent(job.id)}`;

/** While a draft is being written the screen asks again on this interval. */
const DRAFT_POLL_MS = 4000;

function drafting(data: CallOutcomes | undefined): boolean {
  return Boolean(data?.jobs.some((a) => a.draft === "queued" || a.draft === "running"));
}

export function useCallOutcomes(session: Session): UseQueryResult<CallOutcomes> {
  return useQuery({
    queryKey: callOutcomesKeys.client(session.orgSlug),
    queryFn: () => apiRequest<CallOutcomes>(session, "/v1/call-outcomes"),
    refetchInterval: untilRefused((query) => (drafting(query.state.data) ? DRAFT_POLL_MS : false)),
  });
}

/**
 * One job's own list, for its page. The account's list stops at the newest jobs, so an older one is
 * read by itself; `null` once it is archived, when its calls are over and there is nothing to sort.
 */
export function useJobCallOutcomes(session: Session, job: OutcomesJob, enabled: boolean): UseQueryResult<CallOutcomesJob | null> {
  return useQuery({
    queryKey: [...callOutcomesKeys.client(session.orgSlug), job.kind, job.id],
    queryFn: () =>
      apiRequest<CallOutcomesJob>(session, outcomesPath(job)).catch((error: unknown) => {
        if (error instanceof ApiProblem && error.status === 404) return null;
        throw error;
      }),
    enabled,
    refetchInterval: untilRefused((query: { state: { data?: CallOutcomesJob | null } }) =>
      query.state.data?.draft === "queued" || query.state.data?.draft === "running" ? DRAFT_POLL_MS : false,
    ),
  });
}

/** One job's whole list, with the `digest` of the list the editor was showing: a list changed
 *  since is refused (`call_outcomes_changed_elsewhere`) rather than written over. */
export type SaveCallOutcomes = UseMutationResult<
  CallOutcomesJob,
  Error,
  { job: OutcomesJob; outcomes: CallOutcomeIn[]; expectedDigest: string }
>;

export function useSaveCallOutcomes(
  session: Session,
): SaveCallOutcomes {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ job, outcomes, expectedDigest }) =>
      apiRequest<CallOutcomesJob>(
        session,
        outcomesPath(job),
        { method: "PUT", body: { outcomes, expected_digest: expectedDigest } },
      ),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: callOutcomesKeys.client(session.orgSlug) }),
        // Its alerts offer these endings.
        client.invalidateQueries({ queryKey: teamAlertKeys.all(session.orgSlug) }),
      ]),
  });
}

/**
 * "Write them for me": `POST /v1/call-outcomes/{kind}/{id}/draft` queues the AI draft again for
 * a job whose draft never ran, could not be written or was skipped. The list is then polled
 * like any draft being written.
 */
export function useDraftCallOutcomes(
  session: Session,
): UseMutationResult<CallOutcomesJob, Error, { job: OutcomesJob }> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ job }) =>
      apiRequest<CallOutcomesJob>(
        session,
        `${outcomesPath(job)}/draft`,
        { method: "POST" },
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: callOutcomesKeys.client(session.orgSlug) }),
  });
}
