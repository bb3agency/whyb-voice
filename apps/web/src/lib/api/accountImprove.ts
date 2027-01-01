"use client";

/**
 * The account-wide Improve page (`campaigns/account_improve_routes.py`): what waits for the owner
 * (`GET /v1/improve/needs-you`, which the Improve tab counts too), everything else on the page
 * (`GET /v1/improve`), one of Pip's fixes opened and put back (`/v1/improve/fixes/{kind}`), and the
 * weekly notes (`GET /v1/improve/weekly-summaries`).
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { apiRequest, type Session } from "./client";
import type { Holder } from "./improve";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type AccountImprove = Schemas["AccountImproveOut"];
export type NumberHealth = Schemas["NumberHealthOut"];
export type HolderRow = Schemas["HolderRowOut"];
export type Difference = Schemas["DifferenceOut"];
export type OpenMistake = Schemas["OpenMistakeOut"];
export type Fix = Schemas["FixOut"];
export type FixDetail = Schemas["FixDetailOut"];
export type FixPlace = Schemas["FixPlaceOut"];
export type Change = Schemas["ChangeOut"];
export type NeedsYou = Schemas["NeedsYouOut"];
export type Need = Schemas["apps__api__campaigns__account_improve_routes__NeedOut"];
export type WeeklySummary = Schemas["WeeklySummaryOut"];

/** Past weeks one read lists (`weekly_summary.MAX_LISTED`). */
export const PAST_WEEKS = 26;

export const accountImproveKey = (org: string) => ["account-improve", org] as const;
/** Under the page's own key, so whatever refreshes the page refreshes these. */
export const needsYouKey = (org: string) => ["account-improve", org, "needs-you"] as const;
export const fixKey = (org: string, kind: string) => ["account-improve", org, "fix", kind] as const;
export const weeklySummariesKey = (org: string, limit: number) => ["weekly-summaries", org, limit] as const;

export function useAccountImprove(session: Session): UseQueryResult<AccountImprove> {
  return useQuery({
    queryKey: accountImproveKey(session.orgSlug),
    queryFn: () => apiRequest<AccountImprove>(session, "/v1/improve"),
  });
}

/** One read for the page's cards and the count on its tab, so the two are never different. */
export function useNeedsYou(session: Session): UseQueryResult<NeedsYou> {
  return useQuery({
    queryKey: needsYouKey(session.orgSlug),
    queryFn: () => apiRequest<NeedsYou>(session, "/v1/improve/needs-you"),
  });
}

const fixPath = (kind: string) => `/v1/improve/fixes/${encodeURIComponent(kind)}`;

export function useFix(session: Session, kind: string): UseQueryResult<FixDetail> {
  return useQuery({
    queryKey: fixKey(session.orgSlug, kind),
    queryFn: () => apiRequest<FixDetail>(session, fixPath(kind)),
  });
}

/** Takes one fix back in one place. Every screen that shows that script or agent reads it again. */
export function usePutFixBack(session: Session, kind: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (place: { kind: FixPlace["kind"]; id: string; expects: string }) =>
      apiRequest<Schemas["PutBackDoneOut"]>(session, `${fixPath(kind)}/put-back`, {
        method: "POST",
        body: { place: place.kind, place_id: place.id, expects: place.expects },
      }),
    onSuccess: () => {
      for (const family of ["account-improve", "campaign-workspace", "inbound-lines", "script-versions", "call-mistakes", "holder-diagnosis"]) {
        void client.invalidateQueries({ queryKey: [family, session.orgSlug] });
      }
    },
  });
}

export function useWeeklySummaries(session: Session, limit: number, enabled = true): UseQueryResult<WeeklySummary[]> {
  return useQuery({
    queryKey: weeklySummariesKey(session.orgSlug, limit),
    queryFn: () => apiRequest<WeeklySummary[]>(session, `/v1/improve/weekly-summaries?limit=${limit}`),
    enabled,
  });
}

/** The holder a row names, in the shape the Improve cards and Pip's draft path take. */
export function holderOf(row: { kind: HolderRow["kind"]; id: string }): Holder {
  return { kind: row.kind, id: row.id };
}

/** A campaign's or line's own page, on its Improve tab or section. */
export function holderImproveHref(slug: string, holder: Holder): string {
  return holder.kind === "campaign"
    ? `/c/${slug}/campaigns/${encodeURIComponent(holder.id)}?tab=improve`
    : `/c/${slug}/inbound/${encodeURIComponent(holder.id)}#line-improve`;
}

/** Where a holder's script Versions are, with Put back on each. */
export function holderVersionsHref(slug: string, holder: Holder): string {
  return holder.kind === "campaign"
    ? `/c/${slug}/campaigns/${encodeURIComponent(holder.id)}?tab=script`
    : `/c/${slug}/inbound/${encodeURIComponent(holder.id)}#line-script`;
}

/** Company training, the training every agent is given. */
export const companyTrainingHref = (slug: string) => `/c/${slug}/knowledge?tab=training`;
