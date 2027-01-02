/** The forms linked to a campaign (D-1416): see them, link one, change what it reads, give it back. */

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { ChosenSheet } from "@/components/sheetChooser";

import { apiRequest, type Session } from "./client";
import { goneIsDone } from "./gone";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

type Schemas = components["schemas"];
export type LinkedForm = Schemas["FormOut"];
export type SheetTab = Schemas["FormSheetTabOut"];
/** Which field of a form is which of ours. */
export type FormFields = Partial<Record<"phone" | "name" | "first_name" | "last_name" | "consent_field", string>>;

const base = (campaignId: string) => `/v1/campaigns/${campaignId}/forms`;
const formsKey = (org: string, campaignId: string) => ["campaign", org, campaignId, "forms"];

/** How often a new form is asked about while its owner waits for the first entry to arrive. */
const FIRST_ENTRY_MS = 3_000;

export function useLinkedForms(session: Session, campaignId: string, { waitingFor }: { waitingFor?: string } = {}) {
  return useQuery({
    queryKey: formsKey(session.orgSlug, campaignId),
    queryFn: () => apiRequest<Schemas["FormsOut"]>(session, base(campaignId)),
    // Not slowed by the live stream: an entry changes the source, which no note of this page names.
    refetchInterval: untilRefused((query: { state: { data?: Schemas["FormsOut"] } }) =>
      waitingFor && query.state.data?.forms.find((form) => form.id === waitingFor)?.fields.length === 0
        ? FIRST_ENTRY_MS
        : false,
    ),
  });
}

/** A form changes what the campaign says, and whose the source is on the sources page. */
function refreshForms(client: QueryClient, org: string, campaignId: string) {
  void client.invalidateQueries({ queryKey: ["campaign", org, campaignId] });
  // With a form that brings its people it may start with nobody on its list.
  void client.invalidateQueries({ queryKey: ["campaign-check", org, campaignId] });
  void client.invalidateQueries({ queryKey: ["lead-sources"] });
}

export function useLinkWebsiteForm(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiRequest<Schemas["WebsiteFormOut"]>(session, `${base(campaignId)}/website`, { method: "POST", body: { name } }),
    onSuccess: () => refreshForms(client, session.orgSlug, campaignId),
  });
}

export function useReadFormSheet(session: Session, campaignId: string) {
  return useMutation({
    mutationFn: (sheet: ChosenSheet) =>
      apiRequest<Schemas["FormSheetTabsOut"]>(session, `${base(campaignId)}/google-sheet/read`, {
        method: "POST",
        body: { credential_id: sheet.credentialId, spreadsheet_id: sheet.spreadsheetId },
      }),
  });
}

export function useLinkGoogleForm(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sheet, worksheet, fields }: { sheet: ChosenSheet; worksheet: string; fields: FormFields }) =>
      apiRequest<Schemas["FormLinkedOut"]>(session, `${base(campaignId)}/google-sheet/link`, {
        method: "POST",
        body: {
          credential_id: sheet.credentialId,
          spreadsheet_id: sheet.spreadsheetId,
          worksheet,
          name: sheet.name.slice(0, 80),
          phone: fields.phone ?? "",
          person: fields.name,
          first_name: fields.first_name,
          last_name: fields.last_name,
          consent: fields.consent_field,
        },
      }),
    onSuccess: () => refreshForms(client, session.orgSlug, campaignId),
  });
}

/** Into this campaign, from the account's own calls or from another campaign. */
export function useLinkSource(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceId, to = campaignId }: { sourceId: string; to?: string }) =>
      apiRequest<void>(session, `${base(to)}/${sourceId}`, { method: "PUT" }),
    onSuccess: (_, { to }) => {
      refreshForms(client, session.orgSlug, campaignId);
      if (to) refreshForms(client, session.orgSlug, to);
    },
  });
}

export function useUnlinkSource(session: Session, campaignId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) =>
      goneIsDone(apiRequest<void>(session, `${base(campaignId)}/${sourceId}`, { method: "DELETE" })),
    onSuccess: () => refreshForms(client, session.orgSlug, campaignId),
  });
}
