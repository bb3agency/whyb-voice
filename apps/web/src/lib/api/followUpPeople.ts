"use client";

/**
 * The people of Follow-ups, one person's plan and the six situations that run by themselves (D-1418,
 * docs/FOLLOW-UPS.md "People first"). Every key is in the Follow-ups family, so a write, a live note
 * and Pip refresh these with the rest.
 */

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";

import { nextMidnight } from "@/lib/dayWords";
import { serverNow } from "@/lib/serverClock";

import { appointmentKeys } from "./appointments";
import { ApiProblem, apiRequest, type Session } from "./client";
import { followUpKeys, type FollowUpOut } from "./followUps";
import { useHeldKeys } from "./heldKeys";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type FollowUpPeople = Schemas["FollowUpPeopleOut"];
export type FollowUpCounts = FollowUpPeople["counts"];
export type FollowUpPerson = FollowUpPeople["items"][number];
export type PeopleView = FollowUpPerson["view"];
export type FollowUpNext = NonNullable<FollowUpPerson["next"]>;
export type FollowUpPlan = Schemas["FollowUpPlanOut"];
export type PlanEvent = FollowUpPlan["happened"][number];
export type PlanAfter = FollowUpPlan["after"][number];
export type CallNowAnswer = Schemas["CallNowOut"];
export type StopAnswer = Schemas["StopOut"];
export type Situations = Schemas["SituationsOut"];
export type Situation = Situations["items"][number];
export type SituationKey = Situation["key"];
export type SituationStep = Situation["steps"][number];
export type SituationNeed = Situation["needs"][number];
export type SituationChange = Schemas["SituationIn"];
export type OfferedMessage = Situation["choices"]["offered"][number];
export type OtherFollowUp = Situations["others"][number];
export type FollowUpTry = Schemas["FollowUpTryOut"];
export type TryStep = FollowUpTry["steps"][number];
export type FollowUpNow = Schemas["FollowUpNowOut"];
export type HowEnded = keyof FollowUpNow["ended"];

/** Whom a list shows. `when` belongs to `next` and `how` to `finished`, as the server takes them. */
export interface PeopleLens {
  view: PeopleView;
  when?: "today" | "later";
  situation?: SituationKey;
  followUp?: string;
  how?: HowEnded;
}

const PATH = "/v1/follow-ups";
const personPath = (leadId: string) => `${PATH}/people/${leadId}`;

export const peopleKeys = {
  list: (org: string, lens: PeopleLens) => ["follow-ups", org, "people", lens] as const,
  one: (org: string, leadId: string) => ["follow-ups", org, "person", leadId] as const,
  situations: (org: string) => ["follow-ups", org, "situations"] as const,
  now: (org: string, id: string) => ["follow-ups", org, "now", id] as const,
  tryIt: (org: string, id: string, leadId: string) => ["follow-ups", org, "try", id, leadId] as const,
};

const SOON_MS = 15_000;
const LATEST_MS = 5 * 60_000;

/** When to ask again: just after the next thing goes out, and when the India day ends. */
export function askAgainIn(goesAt: readonly (string | null | undefined)[], now: number): number {
  const ahead = [...goesAt.filter((at): at is string => Boolean(at)).map((at) => Date.parse(at)), nextMidnight(now)];
  const wait = Math.min(...ahead) - now + 2_000;
  return Math.min(Math.max(wait, SOON_MS), LATEST_MS);
}

function lensQuery(lens: PeopleLens, cursor: string | null): string {
  const params = new URLSearchParams({ view: lens.view });
  if (lens.when) params.set("when", lens.when);
  if (lens.situation) params.set("situation", lens.situation);
  if (lens.followUp) params.set("follow_up_id", lens.followUp);
  if (lens.how) params.set("how", lens.how);
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

/** One view of the people, a page at a time. Every page carries the counts of the whole account. */
export function useFollowUpPeople(session: Session, lens: PeopleLens, enabled = true) {
  return useInfiniteQuery({
    queryKey: peopleKeys.list(session.orgSlug, lens),
    queryFn: ({ pageParam }) => apiRequest<FollowUpPeople>(session, `${PATH}/people?${lensQuery(lens, pageParam)}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last: FollowUpPeople) => last.next_cursor,
    enabled,
    refetchInterval: untilRefused((query: { state: { data?: InfiniteData<FollowUpPeople> } }) => {
      const first = query.state.data?.pages[0];
      return first ? askAgainIn([first.first_today?.at, first.first_later?.at], serverNow()) : false;
    }),
  });
}

export function useFollowUpPerson(session: Session, leadId: string, enabled = true): UseQueryResult<FollowUpPlan> {
  return useQuery({
    queryKey: peopleKeys.one(session.orgSlug, leadId),
    queryFn: () => apiRequest<FollowUpPlan>(session, personPath(leadId)),
    enabled,
    refetchInterval: untilRefused((query) =>
      query.state.data ? askAgainIn([query.state.data.next?.at], serverNow()) : false,
    ),
  });
}

export function useSituations(session: Session, enabled = true): UseQueryResult<Situations> {
  return useQuery({
    queryKey: peopleKeys.situations(session.orgSlug),
    queryFn: () => apiRequest<Situations>(session, `${PATH}/situations`),
    enabled,
  });
}

export function useFollowUpNow(session: Session, id: string): UseQueryResult<FollowUpNow> {
  return useQuery({
    queryKey: peopleKeys.now(session.orgSlug, id),
    queryFn: () => apiRequest<FollowUpNow>(session, `${PATH}/${id}/now`),
  });
}

/** What it would do to one person. Reads and works out; the server sends and writes nothing. */
export function useTryFollowUp(session: Session, id: string, leadId: string): UseQueryResult<FollowUpTry> {
  return useQuery({
    queryKey: peopleKeys.tryIt(session.orgSlug, id, leadId),
    queryFn: () => apiRequest<FollowUpTry>(session, `${PATH}/${id}/try?lead_id=${leadId}`),
  });
}

/** What a change to one person moves: every Follow-ups read, their calls back, bookings and page, and
 *  the campaigns that Stop leaves them out of. Pip's own changes to a person read it too. */
export const PERSON_KEYS = [
  ["follow-ups"],
  ["callbacks"],
  ["appointments"],
  ["leads"],
  ["lead"],
  ["attention"],
  ["campaigns"],
  ["campaign"],
] as const;

function refreshPerson(client: QueryClient, org: string): Promise<unknown> {
  return Promise.all(PERSON_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key, org] })));
}

/** What was next is not any more, or has gone: the page shows what is, and the person looks again. */
export function isNextChanged(error: unknown): boolean {
  return error instanceof ApiProblem && (error.code === "next_changed" || error.code === "nothing_next");
}

export function useChangeNext(
  session: Session,
  leadId: string,
): UseMutationResult<FollowUpPlan, Error, { token: string; at: string; callInstead: boolean }> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ token, at, callInstead }) =>
      apiRequest<FollowUpPlan>(session, `${personPath(leadId)}/next`, {
        method: "POST",
        body: { token, at, ...(callInstead ? { by: "call" } : {}) },
      }),
    onSuccess: (plan) => client.setQueryData(peopleKeys.one(session.orgSlug, leadId), plan),
    onSettled: () => refreshPerson(client, session.orgSlug),
  });
}

/** Have them called at once. One key for one press, held while its answer is not known, so a second
 *  try of a press whose answer was lost rings nobody twice. */
export function useCallPersonNow(
  session: Session,
  leadId: string,
): UseMutationResult<CallNowAnswer, Error, { token: string | null }> {
  const client = useQueryClient();
  const keys = useHeldKeys();
  return useMutation({
    mutationFn: ({ token }) =>
      apiRequest<CallNowAnswer>(session, `${personPath(leadId)}/call-now`, {
        method: "POST",
        body: { token },
        idempotencyKey: keys.keyFor(`${leadId}:${token}`),
      }),
    onSuccess: (_answer, { token }) => keys.done(`${leadId}:${token}`),
    onSettled: () => refreshPerson(client, session.orgSlug),
  });
}

export function useStopPerson(session: Session, leadId: string): UseMutationResult<StopAnswer, Error, void> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<StopAnswer>(session, `${personPath(leadId)}/stop`, { method: "POST" }),
    onSettled: () => refreshPerson(client, session.orgSlug),
  });
}

export function usePersonHandled(session: Session): UseMutationResult<FollowUpPlan, Error, string> {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (leadId) => apiRequest<FollowUpPlan>(session, `${personPath(leadId)}/handled`, { method: "POST" }),
    onSuccess: (plan, leadId) => client.setQueryData(peopleKeys.one(session.orgSlug, leadId), plan),
    onSettled: () => refreshPerson(client, session.orgSlug),
  });
}

const sendSituation = (session: Session, key: SituationKey, change: SituationChange) =>
  apiRequest<Situation>(session, `${PATH}/situations/${key}`, { method: "PUT", body: change });

/** The answer goes straight into the cards; the rest of the family, and the booking settings two of
 *  them are, is read again. */
function useSituationWrite<V>(
  session: Session,
  send: (vars: V, put: (saved: Situation) => void) => Promise<Situation>,
): UseMutationResult<Situation, Error, V> {
  const client = useQueryClient();
  const org = session.orgSlug;
  const put = (saved: Situation) =>
    client.setQueryData<Situations>(peopleKeys.situations(org), (now) =>
      now && { ...now, items: now.items.map((item) => (item.key === saved.key ? saved : item)) },
    );
  return useMutation({
    mutationFn: (vars) => send(vars, put),
    onSuccess: put,
    onSettled: () =>
      Promise.all(
        [followUpKeys.all(org), appointmentKeys.settings(org), appointmentKeys.all(org), ["lead-calling", org]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

export function useChangeSituation(session: Session, key: SituationKey) {
  return useSituationWrite<SituationChange>(session, (change) => sendSituation(session, key, change));
}

/** Switch on several, one after another, so a refusal leaves the earlier ones on and says so. */
export function useTurnOnSituations(session: Session) {
  return useSituationWrite<readonly SituationKey[]>(session, async (keys, put) => {
    let last: Situation | undefined;
    for (const key of keys) {
      last = await sendSituation(session, key, { on: true });
      put(last);
    }
    if (!last) throw new Error("Nothing was chosen.");
    return last;
  });
}

/**
 * Whether a reply on WhatsApp ends it. The setting is part of the draft, so one that runs with nothing
 * else unpublished is published with it; beside other changes it waits with them. One that is off
 * keeps it as a draft: publishing it would switch it on.
 */
export function useStopOnReply(session: Session, followUp: FollowUpOut): UseMutationResult<FollowUpOut, Error, boolean> {
  const client = useQueryClient();
  const path = `${PATH}/${followUp.id}`;
  const key = followUpKeys.one(session.orgSlug, followUp.id);
  return useMutation({
    mutationFn: async (on) => {
      const saved = await apiRequest<FollowUpOut>(session, path, {
        method: "PATCH",
        body: { settings: { ...followUp.settings, stop_on_reply: on }, expected_updated_at: followUp.updated_at },
      });
      const runs = followUp.status === "live" || followUp.status === "paused";
      if (!runs || followUp.has_unpublished_changes || !saved.has_unpublished_changes) return saved;
      client.setQueryData(key, saved);
      return apiRequest<FollowUpOut>(session, `${path}/publish`, { method: "POST", body: { expected_updated_at: saved.updated_at } });
    },
    onSuccess: (data) => client.setQueryData(key, data),
    onSettled: () => client.invalidateQueries({ queryKey: followUpKeys.all(session.orgSlug) }),
  });
}
