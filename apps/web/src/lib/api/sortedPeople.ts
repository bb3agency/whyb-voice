/**
 * A campaign's people after its calls (D-1413): sorted by what each said, and what is done with them.
 *
 *   GET  /v1/campaigns/{id}/sorted                         `leads:read`
 *   GET  /v1/campaigns/{id}/sorted/{group}?reason=         `leads:read`, a page at a time
 *   GET  /v1/campaigns/{id}/my-calls                       `leads:read`, the reader's own people
 *   POST /v1/campaigns/{id}/sorted/aim                     `leads:dispatch`, one suggested aim
 *   POST /v1/campaigns/{id}/sorted/again                   `leads:dispatch`, the agent calls them
 *   POST /v1/campaigns/{id}/sorted/share                   `leads:dispatch`, evenly among members
 *   POST /v1/campaigns/{id}/sorted/people/{person}/move    `leads:dispatch`
 *   POST /v1/campaigns/{id}/sorted/people/{person}/result  `leads:write`
 *   POST /v1/campaigns/{id}/sorted/marks/{mark}/undo       `leads:write`
 *   PUT  /v1/leads/{lead}/with                             `leads:write`, one person to somebody else
 */

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type SortedPeople = Schemas["SortedOut"];
export type SortedGroup = Schemas["GroupOut"];
export type SortedPerson = Schemas["SortedPersonOut"];
export type SortedReason = Schemas["ReasonOut"];
export type PeopleGroup = "interested" | "undecided" | "not_interested" | "not_reached";
export type OwnResult = Schemas["ResultOut"];
export type MyPerson = Schemas["MyPersonOut"];
export type AgainIn = Schemas["AgainIn"];

export const PEOPLE_GROUPS: readonly PeopleGroup[] = ["interested", "undecided", "not_interested", "not_reached"];
/** The last reason under Undecided: the calls nobody could be sorted from (`sorted_people.NOT_CLEAR`). */
export const NOT_CLEAR = "not_clear";

/** Whom an action takes: people ticked by hand, or what is left to call of a group or a reason. */
export type Chosen = { contact_ids: string[] } | { group: PeopleGroup; reason?: string };

const PAGE = 50;
const base = (campaignId: string) => `/v1/campaigns/${campaignId}`;
const key = (session: Session, campaignId: string) => ["campaign", session.orgSlug, campaignId, "sorted"] as const;

export function useSortedPeople(session: Session, campaignId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: key(session, campaignId),
    queryFn: () => apiRequest<SortedPeople>(session, `${base(campaignId)}/sorted`),
  });
}

export function useSortedGroup(session: Session, campaignId: string, group: PeopleGroup, reason: string | null, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...key(session, campaignId), group, reason],
    queryFn: ({ pageParam }) => {
      const asked = new URLSearchParams({ limit: String(PAGE), offset: String(pageParam) });
      if (reason) asked.set("reason", reason);
      return apiRequest<Schemas["SortedGroupOut"]>(session, `${base(campaignId)}/sorted/${group}?${asked}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const held = pages.reduce((sum, page) => sum + page.items.length, 0);
      return last.items.length && held < last.total ? held : undefined;
    },
    enabled,
  });
}

export function useMyCalls(session: Session, campaignId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...key(session, campaignId), "mine"],
    queryFn: () => apiRequest<Schemas["MyCallsOut"]>(session, `${base(campaignId)}/my-calls`),
    enabled,
    // The order is by the clock and by who was booked or rung since.
    staleTime: 0,
  });
}

/** What the agent might do this time; asked again while it is being written. */
export function useSuggestedAim(session: Session, campaignId: string, group: PeopleGroup, enabled: boolean): UseQueryResult<Schemas["AimOut"]> {
  return useQuery({
    queryKey: [...key(session, campaignId), "aim", group],
    queryFn: () => apiRequest<Schemas["AimOut"]>(session, `${base(campaignId)}/sorted/aim`, { method: "POST", body: { group } }),
    enabled,
    refetchInterval: untilRefused((query) => (query.state.data?.state === "making" ? 3000 : false)),
  });
}

/** Everything done to these people changes their group, the counts and their page under People. */
function useChange<TVars, TData>(session: Session, campaignId: string, send: (vars: TVars) => Promise<TData>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => {
      // The whole campaign: the count on its Interested tab and its results are of these people too.
      void client.invalidateQueries({ queryKey: ["campaign", session.orgSlug, campaignId] });
      for (const moved of ["leads", "lead-facets", "callbacks"]) void client.invalidateQueries({ queryKey: [moved, session.orgSlug] });
    },
  });
}

export const useCallAgainSorted = (session: Session, campaignId: string) =>
  useChange(session, campaignId, (asked: AgainIn) => apiRequest<Schemas["AgainOut"]>(session, `${base(campaignId)}/sorted/again`, { method: "POST", body: asked }));

export const useSharePeople = (session: Session, campaignId: string) =>
  useChange(session, campaignId, (asked: Chosen & { user_ids: string[] }) =>
    apiRequest<Schemas["ShareOut"]>(session, `${base(campaignId)}/sorted/share`, { method: "POST", body: asked }),
  );

export const useMovePerson = (session: Session, campaignId: string) =>
  useChange(session, campaignId, ({ person, to }: { person: string; to: Schemas["MoveIn"]["to"] }) =>
    apiRequest<Schemas["MarkOut"]>(session, `${base(campaignId)}/sorted/people/${person}/move`, { method: "POST", body: { to } }),
  );

export const useWriteResult = (session: Session, campaignId: string) =>
  useChange(session, campaignId, ({ person, ...result }: { person: string } & Schemas["ResultIn"]) =>
    apiRequest<Schemas["WrittenOut"]>(session, `${base(campaignId)}/sorted/people/${person}/result`, { method: "POST", body: result }),
  );

export const useUndoMark = (session: Session, campaignId: string) =>
  useChange(session, campaignId, (mark: string) => apiRequest<void>(session, `${base(campaignId)}/sorted/marks/${mark}/undo`, { method: "POST", body: {} }));

export const useReassign = (session: Session, campaignId: string) =>
  useChange(session, campaignId, ({ lead, to }: { lead: string; to: string | null }) =>
    apiRequest<Schemas["WithOut"]>(session, `/v1/leads/${lead}/with`, { method: "PUT", body: { user_id: to } }),
  );
