"use client";

/**
 * Suggested changes to what one campaign or inbound line notes (D-889; per job since D-1029):
 * choices to add or remove, or a new detail to capture, from the business's details, the job's
 * script, quick facts and what the job's recent callers asked for that no choice fitted.
 * Nothing changes until one is accepted.
 *
 * The client reads `/v1/campaigns/{id}/lead-suggestions` or `/v1/inbound-lines/{id}/...`, the
 * operator the same under `/v1/admin/tenants/{tenant}/...`; both shapes are one
 * `LeadSuggestionsApi`, so What it notes renders one component for either.
 */

import { useRef } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";

import { adminSession } from "./operatorSession";
import {
  isSavedNotOnCalls,
  jobNotesKey,
  jobNotesPath,
  type JobKind,
  type JobNotes,
  type JobNotesInput,
} from "./campaignWorkspace";
import { apiRequest, type ApiProblem, type Session } from "./client";
import { untilRefused } from "./queryRetry";
import { adminNotesPath, leadFieldsKeys } from "./leadFields";
import { useAiWithheld } from "./hooks";
import type { components } from "./schema";
import { teamAlertKeys } from "./teamAlerts";

type Schemas = components["schemas"];

export type LeadSuggestions = Schemas["LeadSuggestionsOut"];
export type LeadSuggestion = Schemas["LeadSuggestionOut"];
export type LeadSuggestionAnswered = Schemas["LeadSuggestionAnsweredOut"];
export type LeadSuggestionsAccepted = Schemas["LeadSuggestionsAcceptedOut"];

export const leadSuggestionKeys = {
  client: (org: string, kind: JobKind, jobId: string) => ["lead-suggestions", org, kind, jobId] as const,
  admin: (tenantId: string, kind: JobKind, jobId: string) =>
    ["admin", "lead-suggestions", tenantId, kind, jobId] as const,
};

/** While a pass is reading, the screen asks again on this interval, then stops. */
const PASS_POLL_MS = 4000;

function checking(data: LeadSuggestions | undefined): boolean {
  return data?.state === "queued" || data?.state === "running";
}

/** The job's suggestions path below the realm's root. */
function jobPath(kind: JobKind, jobId: string): string {
  const id = encodeURIComponent(jobId);
  return kind === "campaign" ? `/campaigns/${id}/lead-suggestions` : `/inbound-lines/${id}/lead-suggestions`;
}

export interface LeadSuggestionsApi {
  query: UseQueryResult<LeadSuggestions>;
  accept: UseMutationResult<LeadSuggestionAnswered, Error, string>;
  /** Several in one save, so the job is put live once rather than once per suggestion. */
  acceptAll: UseMutationResult<LeadSuggestionsAccepted, Error, string[]>;
  dismiss: UseMutationResult<LeadSuggestionAnswered, Error, string>;
  /** Puts the job's list back as it was before the last accept; refused once it changed again. */
  undo: UseMutationResult<JobNotes, Error, void>;
  check: UseMutationResult<LeadSuggestions, Error, void>;
  /** Why a check may not be asked for now (`useAiWithheld`), or null. */
  checkHeld: string | null;
  /**
   * The latest accept saved its change but could not put it on the job's calls
   * (`SAVED_NOT_ON_CALLS_TITLE`); What it notes' Save, pressed again, finishes it.
   */
  kept: ApiProblem | null;
  /** Forget `kept`, once that Save has been pressed and answers for itself. */
  clearKept: () => void;
}

/** The three answers, shared by both realms; each realm's hook declares its own read. */
function useAnswers(
  session: Session,
  base: string,
  key: readonly unknown[],
  notes: { key: readonly unknown[]; path: string },
  afterAccept: () => Promise<unknown>,
): Omit<LeadSuggestionsApi, "query" | "checkHeld"> {
  const client = useQueryClient();
  const answer = (verb: "accept" | "dismiss") => (id: string) =>
    apiRequest<LeadSuggestionAnswered>(session, `${base}/${encodeURIComponent(id)}/${verb}`, {
      method: "POST",
    });
  // A refusal re-reads both lists: a suggestion the list overtook is gone from the server's
  // suggestions, and a refused put-live (`SAVED_NOT_ON_CALLS_TITLE`) still saved the change,
  // so the editor must show the list it saved rather than the one it had.
  const refused = () => Promise.all([client.invalidateQueries({ queryKey: key }), afterAccept()]);
  // The list as it was before the last accept, and the digest that accept left behind: with it
  // the server refuses an undo over a later edit.
  const undoable = useRef<JobNotesInput>({ fields: [] });
  const listNow = () => client.getQueryData<JobNotes>(notes.key);
  const keepList = () => {
    undoable.current = { fields: listNow()?.fields ?? [] };
  };
  const accepted = async (remaining: LeadSuggestions) => {
    client.setQueryData(key, remaining);
    // The job's list changed: its editor re-reads it, as after its own Save.
    await afterAccept();
    undoable.current.expected_digest = listNow()?.digest;
  };
  const accept = useMutation({
    mutationFn: answer("accept"),
    onMutate: keepList,
    onSuccess: (out) => accepted(out.remaining),
    onError: refused,
  });
  const acceptAll = useMutation({
    mutationFn: (ids: string[]) =>
      apiRequest<LeadSuggestionsAccepted>(session, `${base}/accept`, { method: "POST", body: { ids } }),
    onMutate: keepList,
    onSuccess: (out) => accepted(out.remaining),
    onError: refused,
  });
  const undo = useMutation({
    mutationFn: () => apiRequest<JobNotes>(session, notes.path, { method: "PUT", body: undoable.current }),
    onSuccess: afterAccept,
  });
  const dismiss = useMutation({
    mutationFn: answer("dismiss"),
    onSuccess: (out) => client.setQueryData(key, out.remaining),
  });
  const check = useMutation({
    mutationFn: () => apiRequest<LeadSuggestions>(session, `${base}/check`, { method: "POST" }),
    onSuccess: (out) => client.setQueryData(key, out),
  });
  const latest = acceptAll.submittedAt > accept.submittedAt ? acceptAll : accept;
  const kept = isSavedNotOnCalls(latest.error) ? latest.error : null;
  const clearKept = () => {
    accept.reset();
    acceptAll.reset();
  };
  return { accept, acceptAll, undo, dismiss, check, kept, clearKept };
}

export function useLeadSuggestions(session: Session, kind: JobKind, jobId: string): LeadSuggestionsApi {
  const client = useQueryClient();
  const base = `/v1${jobPath(kind, jobId)}`;
  const query = useQuery<LeadSuggestions>({
    queryKey: leadSuggestionKeys.client(session.orgSlug, kind, jobId),
    queryFn: () => apiRequest<LeadSuggestions>(session, base),
    refetchInterval: untilRefused((q) => (checking(q.state.data) ? PASS_POLL_MS : false)),
  });
  const notesKey = jobNotesKey(session.orgSlug, kind, jobId);
  const notes = { key: notesKey, path: jobNotesPath(kind, jobId) };
  const answers = useAnswers(session, base, leadSuggestionKeys.client(session.orgSlug, kind, jobId), notes, () =>
    Promise.all([
      client.invalidateQueries({ queryKey: notesKey }),
      client.invalidateQueries({ queryKey: leadFieldsKeys.client(session.orgSlug) }),
      client.invalidateQueries({ queryKey: teamAlertKeys.all(session.orgSlug) }),
    ]),
  );
  return { query, ...answers, checkHeld: useAiWithheld(session) };
}

export function useAdminLeadSuggestions(tenantId: string, kind: JobKind, jobId: string): LeadSuggestionsApi {
  const client = useQueryClient();
  const session = adminSession();
  const base = `/v1/admin/tenants/${encodeURIComponent(tenantId)}${jobPath(kind, jobId)}`;
  const query = useQuery<LeadSuggestions>({
    queryKey: leadSuggestionKeys.admin(tenantId, kind, jobId),
    queryFn: () => apiRequest<LeadSuggestions>(session, base),
    refetchInterval: untilRefused((q) => (checking(q.state.data) ? PASS_POLL_MS : false)),
  });
  const notes = {
    key: leadFieldsKeys.adminNotes(tenantId, kind, jobId),
    path: adminNotesPath(tenantId, kind, jobId),
  };
  const answers = useAnswers(session, base, leadSuggestionKeys.admin(tenantId, kind, jobId), notes, () =>
    client.invalidateQueries({ queryKey: leadFieldsKeys.admin(tenantId) }),
  );
  return { query, ...answers, checkHeld: null };
}
