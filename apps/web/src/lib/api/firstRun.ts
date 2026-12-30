"use client";

/**
 * "Meet your agent", a new owner's first run (D-855, D-863): `/v1/first-run/**`.
 *
 * The server holds where the owner is (the jobs, the brief, the questions a worker wrote, the
 * build's steps), so a reload or another device lands on the same step. Two things are
 * worked on in the background and polled while they are: the follow-up questions
 * (`questions.status === "writing"`) and the build (`build.status === "building"`); a
 * spoken piece of the brief is polled on its own row until it is heard.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { agentKeys } from "./agents";
import { apiRequest, apiUpload, type Session, type UploadProgress } from "./client";
import { untilRefused } from "./queryRetry";
import type { KbUpload } from "./kb";
import type { components } from "./schema";
import { businessProfileKeys, knowsKey } from "./sharedKeys";

type Schemas = components["schemas"];

export type FirstRun = Schemas["FirstRunOut"];
export type FirstRunQuestion = Schemas["QuestionOut"];
export type FirstRunBuildStep = Schemas["BuildStepOut"];
export type FirstRunRecording = Schemas["RecordingOut"];
export type FirstRunAnswers = Schemas["AnswersIn"];
export type FirstRunAnswer = Schemas["AnswerIn"];
/** An answer given before, as the server reads it back. */
export type FirstRunHeldAnswer = Schemas["AnswerOut"];
/** A file added on the brief step: an ordinary knowledge upload (D-918). */
export type FirstRunDocument = Schemas["DocumentOut"];
/** One agent does every job picked (D-863). */
export type FirstRunJob = FirstRun["jobs"][number];

export const FIRST_RUN_PATH = "/v1/first-run";

/** How often a background step is asked about. The build's four steps land within seconds
 *  of each other, so a slower poll would show them arriving in a lump. */
const POLL_MS = 1_200;

/** A website takes minutes, not seconds. */
const SITE_POLL_MS = 3_000;

export function firstRunKey(slug: string) {
  return ["first-run", slug] as const;
}

export function isFirstRunBusy(run: FirstRun | undefined): boolean {
  return (
    run?.questions.status === "writing" ||
    run?.build.status === "building" ||
    (run?.documents ?? []).some((document) => document.state === "reading")
  );
}

export function useFirstRun(session: Session, enabled = true): UseQueryResult<FirstRun> {
  return useQuery({
    queryKey: firstRunKey(session.orgSlug),
    queryFn: () => apiRequest<FirstRun>(session, FIRST_RUN_PATH),
    enabled,
    refetchInterval: untilRefused((query) =>
      isFirstRunBusy(query.state.data)
        ? POLL_MS
        : (query.state.data?.websites ?? []).some((site) => site.state === "reading")
          ? SITE_POLL_MS
          : false,
    ),
  });
}

/** Every write answers with the whole first run, which replaces the cached one. */
function useFirstRunWrite<Body>(
  session: Session,
  path: string,
  method: "PUT" | "POST",
  after?: () => void,
  refused?: () => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Body) =>
      apiRequest<FirstRun>(session, `${FIRST_RUN_PATH}${path}`, { method, body: body ?? undefined }),
    onSuccess: (next) => {
      client.setQueryData(firstRunKey(session.orgSlug), next);
      after?.();
    },
    onError: () => refused?.(),
  });
}

/** "Name and voice": the agent made with the default agent's voice, or renamed. */
export function useSaveFirstAgent(session: Session) {
  const client = useQueryClient();
  return useFirstRunWrite<{ name: string; language_primary: string; languages_extra: string[] }>(
    session,
    "/agent",
    "PUT",
    () => {
      void client.invalidateQueries({ queryKey: agentKeys.all(session.orgSlug) });
      void client.invalidateQueries({ queryKey: agentKeys.allDetails(session.orgSlug) });
    },
  );
}

/** "What first?": an inbound line or a campaign drafted for the agent, written by Pip. */
export function useStartFirstWork(session: Session) {
  const client = useQueryClient();
  return useFirstRunWrite<{ job: "answer_calls" | "call_leads" }>(session, "/work", "POST", () => {
    void client.invalidateQueries({ queryKey: ["inbound-lines", session.orgSlug] });
    void client.invalidateQueries({ queryKey: ["campaigns", session.orgSlug] });
    void client.invalidateQueries({ queryKey: agentKeys.all(session.orgSlug) });
  });
}

export function useSaveBrief(session: Session) {
  return useFirstRunWrite<{ brief: string; job?: "answer_calls" | "call_leads" }>(session, "/brief", "PUT");
}

export function useSaveAnswers(session: Session) {
  const client = useQueryClient();
  return useFirstRunWrite<FirstRunAnswers>(
    session,
    "/answers",
    "POST",
    () => void client.invalidateQueries({ queryKey: businessProfileKeys.mine(session.orgSlug) }),
    // Refused when the questions were replaced from another tab: the ones asked now come in.
    () => void client.invalidateQueries({ queryKey: firstRunKey(session.orgSlug) }),
  );
}

export function useFinishFirstRun(session: Session) {
  return useFirstRunWrite<null>(session, "/finish", "POST");
}

export function useDismissFirstRun(session: Session) {
  return useFirstRunWrite<null>(session, "/dismiss", "POST");
}

/** The knowledge reads a new upload changes (`kb.ts`'s own invalidation, for the two it
 *  shares with this screen). */
function invalidateKnowledge(client: ReturnType<typeof useQueryClient>, session: Session): void {
  void client.invalidateQueries({ queryKey: ["kb-uploads", session.orgSlug] });
  void client.invalidateQueries({ queryKey: knowsKey(session.orgSlug) });
}

/**
 * Add one file beside the brief (D-918). The file goes through the knowledge upload
 * (`POST /v1/kb/uploads`), so it is read, reviewed and metered like any upload and every
 * agent uses it; then the first run records it as one of its documents.
 */
export function useAddDocument(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, onProgress }: { file: File; onProgress?: (progress: UploadProgress) => void }) => {
      const form = new FormData();
      form.set("file", file);
      const upload = await apiUpload<KbUpload>(session, "/v1/kb/uploads", form, { onProgress });
      return apiRequest<FirstRun>(session, `${FIRST_RUN_PATH}/documents`, {
        method: "POST",
        body: { upload_id: upload.id },
      });
    },
    onSuccess: (next) => client.setQueryData(firstRunKey(session.orgSlug), next),
    // On a refused link too: the upload itself may have landed in the knowledge base.
    onSettled: () => invalidateKnowledge(client, session),
  });
}

/** Stop using one file for the brief. It stays in the knowledge base. */
export function useRemoveDocument(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (uploadId: string) =>
      apiRequest<FirstRun>(session, `${FIRST_RUN_PATH}/documents/${uploadId}`, { method: "DELETE" }),
    onSuccess: (next) => client.setQueryData(firstRunKey(session.orgSlug), next),
  });
}

/** Use a file just taken off again: its upload is still in the knowledge base. */
export function useRestoreDocument(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (uploadId: string) =>
      apiRequest<FirstRun>(session, `${FIRST_RUN_PATH}/documents`, { method: "POST", body: { upload_id: uploadId } }),
    onSuccess: (next) => client.setQueryData(firstRunKey(session.orgSlug), next),
  });
}

/** Upload one spoken piece of the brief; the worker hears it and deletes the audio. */
export function useRecordBrief(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ audio, language }: { audio: Blob; language: string }) => {
      const form = new FormData();
      const extension = audio.type.includes("mp4") ? "m4a" : "webm";
      form.append("file", audio, `brief.${extension}`);
      form.append("language", language);
      return apiUpload<FirstRunRecording>(session, `${FIRST_RUN_PATH}/recordings`, form);
    },
    onSuccess: () => void client.invalidateQueries({ queryKey: firstRunKey(session.orgSlug) }),
  });
}

export function isRecordingBusy(status: string | undefined): boolean {
  return status === "queued" || status === "hearing";
}

export function useRecording(session: Session, id: string | null): UseQueryResult<FirstRunRecording> {
  return useQuery({
    queryKey: ["first-run-recording", session.orgSlug, id],
    queryFn: () => apiRequest<FirstRunRecording>(session, `${FIRST_RUN_PATH}/recordings/${id}`),
    enabled: id !== null,
    refetchInterval: untilRefused((query) => (isRecordingBusy(query.state.data?.status) ? POLL_MS : false)),
  });
}
