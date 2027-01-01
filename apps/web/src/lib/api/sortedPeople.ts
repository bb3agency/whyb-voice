import { useQuery } from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";

/** What a campaign's calls came to, person by person, in the four groups somebody acts on. */
export type PeopleGroup = "interested" | "undecided" | "not_interested" | "not_reached" | "unclear";
/** The four everybody is sorted into; those whose answer we never learned are beside them, not in them. */
export const PEOPLE_GROUPS: readonly PeopleGroup[] = ["interested", "undecided", "not_interested", "not_reached"];

export interface SortedGroup {
  count: number;
  /** Why, in the campaign's own subjects, read from its calls. */
  reasons: { key: string; label: string; count: number }[];
  /** Of those not reached, how many have a number that works. */
  can_try?: number;
  /** Of the interested, those who already did what the campaign is for, in the business's own word. */
  left_out?: { label: string; count: number };
  /** With somebody of the team. */
  given: number;
}
export interface SecondCalls {
  name: string;
  called: number;
  yes: number;
}
/** Somebody on the reader's own list, in the order to call them, and why they stand there. */
export interface MyPerson {
  name: string;
  phone_e164: string;
  due: string;
  soon: boolean;
  doubt: string | null;
  points: string[];
  last: string;
}
export interface SortedPeople {
  called: number;
  groups: Record<PeopleGroup, SortedGroup>;
  /** How many named a day to be called on. */
  named_a_day: number;
  agent: { id: string; name: string };
  /** What the agent would open with, for a few of them. */
  examples: { name: string; said: string; said_on: string; call_on: string; opens: Record<string, string> }[];
  /** What a second call could do, written for this campaign, and how many people each suits. */
  aims: { key: string; label: string; fits: number }[];
  own_example: string;
  /** What second calls came to, by the agent and by people; null until one was made. */
  second: { agent: SecondCalls; people: SecondCalls; says: string } | null;
  /** Who is on the account, the reader among them; one person means there is nobody to share with. */
  team: { id: string; name: string; doing: number; has: number; rang: number; you: boolean }[];
  /** The reader's own people to call, and how many of them are done. */
  mine: { done: number; people: MyPerson[]; qr: string };
  /** What a call by the team can come to, in the business's own names. */
  results: { key: string; label: string; does: "done" | "again" | "no_reply" | "stop" }[];
  /** How many calls fall on which day, when each is made on the day asked for. */
  days: { day: string; count: number }[];
}
export interface SortedPerson {
  id: string;
  name: string;
  phone_e164: string;
  why: string;
  reason: string;
  /** "After Sankranti", and the day it was read as. */
  asked_for: string | null;
  call_on: string | null;
  with_name: string | null;
  result: string | null;
  call_id: string;
  /** The person's own words this was decided on, and where in the recording they are. */
  said: { words: string; at: string }[];
}

export function useSortedPeople(session: Session, campaignId: string) {
  return useQuery({
    queryKey: ["campaign", session.orgSlug, campaignId, "sorted"],
    queryFn: () => apiRequest<SortedPeople>(session, `/v1/campaigns/${campaignId}/sorted`),
  });
}

export function useSortedGroup(session: Session, campaignId: string, group: PeopleGroup, reason: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["campaign", session.orgSlug, campaignId, "sorted", group, reason],
    queryFn: () =>
      apiRequest<{ items: SortedPerson[]; total: number }>(
        session,
        `/v1/campaigns/${campaignId}/sorted/${group}${reason ? `?reason=${reason}` : ""}`,
      ),
    enabled,
    placeholderData: (previous) => previous,
  });
}
