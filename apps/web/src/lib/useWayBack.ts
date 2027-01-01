import { usePathname, useSearchParams } from "next/navigation";

import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { say } from "@/lib/words/say";

/**
 * THE WAY BACK FROM A PAGE OPENED FOR ANOTHER.
 *
 * Credit, the business check, the agreements and a number are got for something else. Those pages
 * stand in the menu, so they lead back to nothing by themselves, and an owner whom a campaign sent
 * there to add credit had to find that campaign again. One call or one lead is opened from more
 * places than its own list: Needs attention and a campaign's results are worked through too. The
 * link out says where it comes from (`?from=`); the page leads back there and, once its part is
 * done, on.
 */
type Place = { path: string; label: string; onward: string };

const PLACES: Record<string, Place> = {
  "go-live": { path: "/go-live", get label() { return say("Back to going live"); }, get onward() { return say("Continue going live"); } },
  "phone-number": { path: "/phone-number", get label() { return say("Back to Phone numbers"); }, get onward() { return say("Continue with your number"); } },
  attention: { path: "/attention", get label() { return say("Back to Needs attention"); }, get onward() { return say("Back to Needs attention"); } },
  "make-a-call": { path: "/make-a-call", get label() { return say("Back to Make a call"); }, get onward() { return say("Continue with your call"); } },
};

/** Places with a record of their own, as `kind.id`. */
const RECORDS: Record<string, Omit<Place, "path"> & { path: (id: string) => string }> = {
  campaign: { path: (id) => `/campaigns/${id}?from=list`, get label() { return say("Back to your campaign"); }, get onward() { return say("Continue with your campaign"); } },
  // One call after another is opened from a campaign's Calls, so the way back is to that tab.
  "campaign-calls": { path: (id) => `/campaigns/${id}?from=list&tab=calls`, get label() { return say("Back to your campaign"); }, get onward() { return say("Continue with your campaign"); } },
  line: { path: (id) => `/inbound/${id}?from=list`, get label() { return say("Back to your Inbound line"); }, get onward() { return say("Continue with your line"); } },
  agent: { path: (id) => `/agents/${id}`, get label() { return say("Back to your agent"); }, get onward() { return say("Continue with your agent"); } },
  call: { path: (id) => `/calls/${id}`, get label() { return say("Back to the call"); }, get onward() { return say("Go back to the call"); } },
  // A call being asked for: to a lead, or back to somebody who called.
  "to-lead": { path: (id) => `/make-a-call?lead=${id}`, get label() { return say("Back to Make a call"); }, get onward() { return say("Continue with your call"); } },
  "to-call": { path: (id) => `/make-a-call?call=${id}`, get label() { return say("Back to Make a call"); }, get onward() { return say("Continue with your call"); } },
};
const RECORD = /^([a-z-]+)\.([0-9a-z-]+)$/i;

/** The pages that read `?from=`, with one call's and one lead's (`withFrom`). A link to any other is
 *  left as it is. */
const READERS = ["billing", "verify-business", "agreements", "phone-number"];

function placeOf(from: string | null): Place | undefined {
  if (from === null) return undefined;
  const place = lookup(PLACES, from);
  if (place) return place;
  const [, kind = "", id = ""] = RECORD.exec(from) ?? [];
  const record = lookup(RECORDS, kind);
  return record && { ...record, path: record.path(id) };
}

/** What a page calls itself in `?from=`, or null for a page that nobody needs leading back to. */
export function fromOf(pathname: string, params: Pick<URLSearchParams, "get">): string | null {
  const [, page = "", id] = /^\/c\/[^/]+\/([^/]+)(?:\/([^/]+))?/.exec(pathname) ?? [];
  // One of the four, on the way for another place, sends the reader back to that place.
  if (READERS.includes(page) && placeOf(params.get("from"))) return params.get("from");
  if (page === "make-a-call") {
    if (params.get("lead")) return `to-lead.${params.get("lead")}`;
    if (params.get("call")) return `to-call.${params.get("call")}`;
  }
  if (Object.hasOwn(PLACES, page)) return page;
  const kind = { campaigns: "campaign", inbound: "line", agents: "agent", calls: "call" }[page];
  return kind && id && id !== "new" && id !== "first" ? `${kind}.${id}` : null;
}

/** `path` with where it was opened from, before its fragment; untouched where nothing reads it. */
export function withFrom(path: string, from: string | null): string {
  const [, page = "", id] = /^\/c\/[^/]+\/([^/?#]+)(?:\/([^/?#]+))?/.exec(path) ?? [];
  const reads = READERS.includes(page) || (id !== undefined && (page === "calls" || page === "leads"));
  if (from === null || !reads || page === from) return path;
  const [address, fragment] = path.split("#", 2);
  const marked = `${address}${address.includes("?") ? "&" : "?"}from=${from}`;
  return fragment === undefined ? marked : `${marked}#${fragment}`;
}

/** Marks a link to a page that reads it with the page the link stands on. */
export function useFromHere(): (path: string) => string {
  const pathname = usePathname();
  const params = useSearchParams();
  return (path) => withFrom(path, fromOf(pathname, params));
}

/** Where this page was opened from: `label` leads back, `onward` goes on once its part is done.
 *  `otherwise` names a place for a page opened from nowhere in particular. */
export function useWayBack(otherwise: string | null = null): { href: string; label: string; onward: string } | undefined {
  const { href, session } = useClientRealm();
  const place = placeOf(useSearchParams().get("from")) ?? placeOf(otherwise);
  return place && { href: href(`/c/${session.orgSlug}${place.path}`), label: place.label, onward: place.onward };
}
