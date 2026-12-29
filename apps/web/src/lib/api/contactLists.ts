/**
 * A campaign's raw lists of people (D-1313): add one, check it, put its rows right, add its people;
 * and the people already on the campaign: correct, move, remove, take away as a file.
 */

import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { saveCsv } from "@/lib/csvDownload";
import { livePoll } from "@/lib/live/liveStatus";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

import { accountAction, withAccountCode } from "./accountCode";
import { refreshCampaigns, type ContactOutcome, type ContactResult, type ContactResults } from "./campaigns";
import { apiRequest, apiUpload, type Session } from "./client";
import { goneIsDone } from "./gone";
import type { components } from "./schema";

type Schemas = components["schemas"];
export type ContactList = Schemas["ListOut"];
export type ListPage = Schemas["ListPageOut"];
export type ListPerson = Schemas["ListPersonOut"];
export type ListPlace = "ready" | "fix" | "left_out";
export type LeftOutReason = NonNullable<ListPerson["reason"]>;
export type RowFix = Schemas["RowFixIn"];

const base = (campaignId: string) => `/v1/campaigns/${campaignId}/lists`;

/** How often a list still being read is asked about. */
const READING_MS = 2_500;

const listsKey = (org: string, campaignId: string) => ["campaign", org, campaignId, "lists"];

export function useContactLists(session: Session, campaignId: string) {
  return useQuery({
    queryKey: listsKey(session.orgSlug, campaignId),
    queryFn: () => apiRequest<Schemas["ListsOut"]>(session, base(campaignId)),
    refetchInterval: livePoll((query: { state: { data?: Schemas["ListsOut"] } }) =>
      query.state.data?.lists.some((list) => list.state === "reading") ? READING_MS : false,
    ),
  });
}

export interface ListPageQuery {
  place: ListPlace;
  reason?: LeftOutReason;
  search?: string;
  page: number;
  pageSize: number;
}

export function useListPage(session: Session, campaignId: string, listId: string, query: ListPageQuery) {
  const params = new URLSearchParams({
    place: query.place,
    limit: String(query.pageSize),
    offset: String((query.page - 1) * query.pageSize),
  });
  if (query.reason) params.set("reason", query.reason);
  if (query.search?.trim()) params.set("q", query.search.trim());
  return useQuery({
    queryKey: [...listsKey(session.orgSlug, campaignId), listId, params.toString()],
    queryFn: () => apiRequest<ListPage>(session, `${base(campaignId)}/${listId}?${params}`),
    placeholderData: keepPreviousData,
  });
}

function refreshLists(client: QueryClient, org: string, campaignId: string) {
  return client.invalidateQueries({ queryKey: listsKey(org, campaignId) });
}

/** One way to add a list. Photos chosen together are the pages of one list; any other file is a
 *  list of its own. */
export type NewList =
  | { from: "files"; files: File[] }
  | { from: "paste"; text: string }
  | { from: "leads"; status: string | null; name: string };

export function useAddList(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (list: NewList): Promise<ContactList> => {
      if (list.from === "files") {
        const form = new FormData();
        for (const file of await Promise.all(list.files.map(shrinkPhoto))) form.append("files", file);
        return apiUpload<ContactList>(session, `${base(campaignId)}/files`, form);
      }
      if (list.from === "paste") {
        return apiRequest<ContactList>(session, `${base(campaignId)}/paste`, { method: "POST", body: { text: list.text } });
      }
      return apiRequest<ContactList>(session, `${base(campaignId)}/leads`, {
        method: "POST",
        body: { status: list.status, name: list.name },
      });
    },
    onSuccess: () => refreshLists(client, session.orgSlug, campaignId),
  });
}

/** A list from the owner's own Google connection, which nobody else may open. */
export function useAddSheetList(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sheet: { credentialId: string; spreadsheetId: string; name: string }) =>
      apiRequest<ContactList>(session, `${base(campaignId)}/google-sheet`, {
        method: "POST",
        body: { credential_id: sheet.credentialId, spreadsheet_id: sheet.spreadsheetId, name: sheet.name },
      }),
    onSuccess: () => refreshLists(client, session.orgSlug, campaignId),
  });
}

export function useChangeList(session: Session, campaignId: string, listId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["ListChangeIn"]) =>
      apiRequest<ContactList>(session, `${base(campaignId)}/${listId}`, { method: "PATCH", body }),
    onSuccess: () => refreshLists(client, session.orgSlug, campaignId),
  });
}

export function useFixRow(session: Session, campaignId: string, listId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ rowId, fix }: { rowId: string; fix: Partial<RowFix> }) =>
      apiRequest<ContactList>(session, `${base(campaignId)}/${listId}/rows/${rowId}`, { method: "PATCH", body: fix }),
    onSuccess: () => refreshLists(client, session.orgSlug, campaignId),
  });
}

export function useAddPeopleFromList(session: Session, campaignId: string, listId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<Schemas["ListAddedOut"]>(session, `${base(campaignId)}/${listId}/add`, { method: "POST" }),
    onSuccess: () => refreshCampaigns(client, session.orgSlug),
  });
}

export function useRemoveList(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ listId, people }: { listId: string; people: boolean }) =>
      goneIsDone(
        apiRequest<Schemas["ListRemovedOut"]>(session, `${base(campaignId)}/${listId}?people=${people}`, {
          method: "DELETE",
        }),
      ),
    onSuccess: () => refreshCampaigns(client, session.orgSlug),
  });
}

/** A file of people is every number in full, so it asks for the code the Leads file asks for. */
function peopleFile(session: Session, path: string, body: object | undefined, sentence: string) {
  const confirmAction = accountAction(session, "export_leads");
  return withAccountCode(confirmAction, sentence, () =>
    apiRequest<string>(session, path, { method: "POST", body, reads: true, confirmAction }),
  );
}

export function useDownloadCleanList(session: Session, campaignId: string, listId: string) {
  return useMutation({
    mutationFn: () => peopleFile(session, `${base(campaignId)}/${listId}/clean.csv`, undefined, "Downloading this list."),
    onSuccess: (csv) => saveCsv(csv, "clean-list"),
  });
}

export interface PeopleShown {
  outcome?: ContactOutcome;
  listId?: string;
  search?: string;
}

export function useDownloadPeople(session: Session, campaignId: string) {
  return useMutation({
    mutationFn: ({ outcome, listId, search }: PeopleShown) =>
      peopleFile(
        session,
        `/v1/campaigns/${campaignId}/contacts/people.csv`,
        { outcome: outcome ?? null, list_id: listId ?? null, q: search?.trim() || null },
        "Downloading these people.",
      ),
    onSuccess: (csv) => saveCsv(csv, "campaign-people"),
  });
}

/** The most people one request may name (`people.MAX_PER_REQUEST`, `IncludeContactsIn`). */
const PER_REQUEST = 1_000;

const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);

function inTurns<T>(ids: string[], send: (some: string[]) => Promise<T>): Promise<T[]> {
  const parts: string[][] = [];
  for (let at = 0; at < ids.length; at += PER_REQUEST) parts.push(ids.slice(at, at + PER_REQUEST));
  return parts.reduce<Promise<T[]>>(async (before, part) => [...(await before), await send(part)], Promise.resolve([]));
}

/** The largest page the server gives of a campaign's people. */
const READ_AT_ONCE = 100;

/** Everybody the filters leave, read page by page, for "Pick all": what is picked is a list of
 *  people, so that somebody added meanwhile is not acted on unseen. */
export async function everybodyShown(session: Session, campaignId: string, shown: PeopleShown): Promise<ContactResult[]> {
  const params = new URLSearchParams({ limit: String(READ_AT_ONCE) });
  if (shown.outcome) params.set("outcome", shown.outcome);
  if (shown.listId) params.set("list_id", shown.listId);
  if (shown.search?.trim()) params.set("q", shown.search.trim());
  const all: ContactResult[] = [];
  for (;;) {
    params.set("offset", String(all.length));
    const page = await apiRequest<ContactResults>(session, `/v1/campaigns/${campaignId}/contacts?${params}`);
    all.push(...page.items);
    if (page.items.length < READ_AT_ONCE || all.length >= page.total) return all;
  }
}

/** Leave the people picked out of the calls, or put them back. */
export function useIncludePeople(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ contactIds, included }: { contactIds: string[]; included: boolean }) => {
      const turns = await inTurns(contactIds, (some) =>
        apiRequest<Schemas["IncludeContactsOut"]>(session, `/v1/campaigns/${campaignId}/contacts/include`, {
          method: "POST",
          body: { all: false, contact_ids: some, included },
        }),
      );
      return { changed: sum(turns.map((turn) => turn.changed)) };
    },
    onSettled: () => refreshCampaigns(client, session.orgSlug),
  });
}

export function useCorrectPerson(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ contactId, change }: { contactId: string; change: Schemas["CorrectPersonIn"] }) =>
      apiRequest<void>(session, `/v1/campaigns/${campaignId}/contacts/${contactId}`, { method: "PATCH", body: change }),
    onSuccess: () => refreshCampaigns(client, session.orgSlug),
  });
}

export function useRemovePeople(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (contactIds: string[]) => {
      const turns = await inTurns(contactIds, (some) =>
        apiRequest<Schemas["PeopleRemovedOut"]>(session, `/v1/campaigns/${campaignId}/contacts/remove`, {
          method: "POST",
          body: { contact_ids: some },
        }),
      );
      return { removed: sum(turns.map((turn) => turn.removed)), stayed: sum(turns.map((turn) => turn.stayed)) };
    },
    onSettled: () => refreshCampaigns(client, session.orgSlug),
  });
}

export function useMovePeople(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ contactIds, to }: { contactIds: string[]; to: string }) => {
      const turns = await inTurns(contactIds, (some) =>
        apiRequest<Schemas["PeopleMovedOut"]>(session, `/v1/campaigns/${campaignId}/contacts/move`, {
          method: "POST",
          body: { contact_ids: some, to_campaign_id: to },
        }),
      );
      return { moved: sum(turns.map((turn) => turn.moved)), stayed: sum(turns.map((turn) => turn.stayed)) };
    },
    onSettled: () => refreshCampaigns(client, session.orgSlug),
  });
}
