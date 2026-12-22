"use client";

/**
 * WHAT ONE CAMPAIGN OR INBOUND LINE USES (D-1178): which of its agent's integrations run on its
 * calls, what it set differently, and where its results go. Every write answers with the whole
 * page, so what is on screen is always what the server holds.
 */

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import { actionKeys, type ActionToolInput, type JobRef } from "./actions";
import { apiRequest, type Session } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type JobIntegrations = Schemas["JobIntegrationsOut"];
export type JobAction = Schemas["JobActionOut"];
export type ResultDestination = Schemas["ResultDestinationOut"];

export type { JobRef };

const path = (job: JobRef) => `/v1/job-integrations/${job.kind}/${encodeURIComponent(job.id)}`;
const key = (session: Session, job: JobRef) => [...actionKeys.jobs(session.orgSlug), job.kind, job.id] as const;

export function useJobIntegrations(session: Session, job: JobRef): UseQueryResult<JobIntegrations> {
  return useQuery({
    queryKey: key(session, job),
    queryFn: () => apiRequest<JobIntegrations>(session, path(job)),
  });
}

/** Put the server's answer on screen at once, then let every other page that shows it re-read. */
function settle(client: QueryClient, session: Session, job: JobRef, page: JobIntegrations) {
  client.setQueryData(key(session, job), page);
  void client.invalidateQueries({ queryKey: actionKeys.all(session.orgSlug) });
}

/** One after another: booking is two halves behind one switch. */
async function inTurn<T>(items: readonly T[], act: (item: T) => Promise<JobIntegrations>): Promise<JobIntegrations> {
  let page: JobIntegrations | undefined;
  for (const item of items) page = await act(item);
  if (!page) throw new Error("Nothing was chosen to change.");
  return page;
}

function useJobWrite<T>(session: Session, job: JobRef, write: (vars: T) => Promise<JobIntegrations>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: (page) => settle(client, session, job, page),
    // A refused second half still leaves the first half changed.
    onError: () => void client.invalidateQueries({ queryKey: key(session, job) }),
  });
}

const actionPath = (job: JobRef, toolId: string) => `${path(job)}/actions/${encodeURIComponent(toolId)}`;

export function useSwitchJobAction(session: Session, job: JobRef) {
  return useJobWrite(session, job, ({ toolIds, enabled }: { toolIds: readonly string[]; enabled: boolean }) =>
    inTurn(toolIds, (id) =>
      apiRequest<JobIntegrations>(session, `${actionPath(job, id)}/enabled`, { method: "PUT", body: { enabled } }),
    ),
  );
}

export function useChangeJobAction(session: Session, job: JobRef) {
  return useJobWrite(session, job, (halves: readonly { toolId: string; body: ActionToolInput }[]) =>
    inTurn(halves, ({ toolId, body }) =>
      apiRequest<JobIntegrations>(session, actionPath(job, toolId), { method: "PUT", body }),
    ),
  );
}

/** Back to the business's shared settings, in one press. */
export function useJobActionShared(session: Session, job: JobRef) {
  return useJobWrite(session, job, (toolIds: readonly string[]) =>
    inTurn(toolIds, (id) =>
      apiRequest<JobIntegrations>(session, `${actionPath(job, id)}/use-shared`, { method: "POST" }),
    ),
  );
}

export function useJobResult(session: Session, job: JobRef) {
  return useJobWrite(session, job, ({ endpointId, enabled }: { endpointId: string; enabled: boolean }) =>
    apiRequest<JobIntegrations>(session, `${path(job)}/results/${encodeURIComponent(endpointId)}`, {
      method: "PUT",
      body: { enabled },
    }),
  );
}
