"use client";

/**
 * Whole websites, and what each source says in short (`docs/KNOWLEDGE-READING.md`, D-1348,
 * D-1349, D-1351).
 *
 * The shapes are written by hand from that contract until the generated `schema.d.ts` carries
 * them; swap them there and nothing else here changes.
 */

import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import { livePoll } from "@/lib/live/liveStatus";

import { apiRequest, type Session } from "./client";
import { firstRunKey, type FirstRun } from "./firstRun";
import { goneIsDone } from "./gone";
import { invalidateKnowledge, type KbUpload } from "./kb";
import { untilRefused } from "./queryRetry";

export type DigestTopic =
  | "offer"
  | "price"
  | "who_for"
  | "place"
  | "hours"
  | "contact"
  | "how"
  | "rules"
  | "other";

/** What a source says, in short. Calls still search its full words. */
export interface Digest {
  /** One or two plain sentences. */
  about: string;
  written_for: "callers" | "investors" | "staff" | "unclear";
  /** It calls itself confidential, or is plainly internal. */
  private: boolean;
  points: { topic: DigestTopic; text: string }[];
}

/** `no_allowance`: the month's AI help is used up, so the full words stand alone. */
export type DigestState = "writing" | "ready" | "failed" | "no_allowance";

/** The owner's answer to "Should agents use it on calls?"; null where it was never asked. */
export type CallsUse = "asked" | "yes" | "no";

/** What `UploadOut` gains. */
export interface UploadReading {
  site_id: string | null;
  digest: Digest | null;
  digest_state: DigestState | null;
  calls_use: CallsUse | null;
}

export interface SitePageOut {
  upload_id: string;
  source_id: string;
  name: string;
  url: string;
  read_state: string | null;
  digest_state: DigestState | null;
}

export interface SiteOut {
  id: string;
  home_url: string;
  host: string;
  state: "reading" | "ready" | "failed";
  /** A sentence for the client: why it failed, or what was left out. */
  detail: string | null;
  pages_read: number;
  /** Worth reading, kept or not. */
  pages_found: number;
  can_read_more: boolean;
  pages: SitePageOut[];
  digest: Digest | null;
  digest_state: DigestState | null;
  read_at: string | null;
  created_at: string;
}

/** What `FirstRunOut` gains. */
export interface FirstRunReading {
  /** Who these calls are to and what they are for; null until the description is read. */
  understood: { people: string; task: string } | null;
  websites: SiteOut[];
}

/** Often enough for "3 pages read" to be seen moving. */
const SITE_POLL_MS = 3_000;

export const kbSitesKey = (slug: string) => ["kb-sites", slug] as const;

/** The site as just answered, in both lists that show it; null takes it out. */
function holdSite(client: QueryClient, session: Session, id: string, site: SiteOut | null): void {
  const held = (sites: SiteOut[]) =>
    site === null
      ? sites.filter((one) => one.id !== id)
      : sites.some((one) => one.id === id)
        ? sites.map((one) => (one.id === id ? site : one))
        : [...sites, site];
  client.setQueryData<SiteOut[]>(kbSitesKey(session.orgSlug), (sites) => sites && held(sites));
  client.setQueryData<FirstRun>(firstRunKey(session.orgSlug), (run) => run && { ...run, websites: held(run.websites ?? []) });
}

/** The first run lists the websites given on its first step. */
function afterSiteChange(client: QueryClient, session: Session): void {
  invalidateKnowledge(client, session);
  void client.invalidateQueries({ queryKey: firstRunKey(session.orgSlug) });
}

export function useKbSites(session: Session): UseQueryResult<SiteOut[]> {
  const client = useQueryClient();
  return useQuery({
    queryKey: kbSitesKey(session.orgSlug),
    queryFn: async () => {
      const held = client.getQueryData<SiteOut[]>(kbSitesKey(session.orgSlug));
      const sites = await apiRequest<SiteOut[]>(session, "/v1/kb/sites");
      // Its pages land in the uploads list, which looks again only once a minute by itself.
      const pages = (list: SiteOut[] | undefined) => list?.reduce((sum, site) => sum + site.pages.length, 0);
      if (held && pages(held) !== pages(sites)) {
        void client.invalidateQueries({ queryKey: ["kb-uploads", session.orgSlug] });
      }
      return sites;
    },
    refetchInterval: untilRefused((query) =>
      query.state.data?.some((site) => site.state === "reading") ? SITE_POLL_MS : livePoll(60_000)(query),
    ),
  });
}

/** Give a website. Given again, a host already held is read again rather than held twice. */
export function useAddSite(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ url }: { url: string }) =>
      apiRequest<SiteOut>(session, "/v1/kb/sites", { method: "POST", body: { url } }),
    onSuccess: (site) => {
      holdSite(client, session, site.id, site);
      afterSiteChange(client, session);
    },
  });
}

/** Read it again, or (`more`) read pages past the ones it holds. */
export function useReadSite(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, more }: { id: string; more: boolean }) =>
      apiRequest<SiteOut>(session, `/v1/kb/sites/${id}/read`, { method: "POST", body: { more } }),
    onSuccess: (site) => {
      holdSite(client, session, site.id, site);
      afterSiteChange(client, session);
    },
  });
}

/** The website and every page read from it. */
export function useRemoveSite(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => goneIsDone(apiRequest<void>(session, `/v1/kb/sites/${id}`, { method: "DELETE" })),
    onSuccess: (_done, id) => {
      holdSite(client, session, id, null);
      afterSiteChange(client, session);
    },
  });
}

/** The owner's answer to "Should agents use it on calls?". */
export function useCallsUse(session: Session) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ uploadId, use }: { uploadId: string; use: boolean }) =>
      apiRequest<KbUpload>(session, `/v1/kb/uploads/${uploadId}/use-on-calls`, { method: "PUT", body: { use } }),
    onSuccess: (fresh) => {
      client.setQueryData<KbUpload[]>(["kb-uploads", session.orgSlug], (rows) =>
        rows?.map((row) => (row.id === fresh.id ? fresh : row)),
      );
      invalidateKnowledge(client, session);
    },
  });
}

/** An address ready to send, else null. People leave out `https://`, so it is added. */
export function webAddress(typed: string): string | null {
  return parsed(typed) === null ? null : withScheme(typed.trim());
}

const withScheme = (text: string) => (/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);

/** Whether an address names a website and no page of it. */
export function namesWholeSite(typed: string): boolean {
  const url = parsed(typed);
  return url !== null && url.hostname.includes(".") && url.pathname === "/" && url.search === "" && url.hash === "";
}

function parsed(typed: string): URL | null {
  const text = typed.trim();
  if (text === "" || /\s/.test(text)) return null;
  try {
    const url = new URL(withScheme(text));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // A bare word is not an address. One written out in full is the server's to refuse, in its words.
    return url.hostname.includes(".") || withScheme(text) === text ? url : null;
  } catch {
    return null;
  }
}
