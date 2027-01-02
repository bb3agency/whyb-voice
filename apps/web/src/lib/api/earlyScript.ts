/**
 * The console's first reads, asked for while its code is still on the way.
 *
 * A page of the console stays empty until some 500 KB of script has arrived and started; only then
 * did it ask who is signed in, and only after that for anything to show. This script stands in the
 * HTML itself and asks for both at once, so on a slow phone the answers are there when the code is.
 *
 * - It only ASKS. What a person may see is decided by the server on each read, and nothing is drawn
 *   before `ClientSessionGate` says so.
 * - The live change stream is asked for with the rest. What changes while the code loads waits in it
 *   until the page listens, so an early answer is never kept as the newest.
 * - Only in a browser where a console has opened before (`CONSOLE_MARK`): anyone else is on the way
 *   to the sign-in page. A refused session takes the mark away again.
 * - Not for an operator's view-as session, whose reads carry a grant in a header.
 *
 * A `<link rel=preload as=fetch>` per read would need the lists in the server's answer for each
 * page, and could not hold a stream open.
 */

import { WORDS_KEPT, WORDS_WAIT } from "@/lib/words/kept";

import { CONSOLE_MARK } from "./early";

/** What the frame round every page reads (`app/c/[slug]/layout.tsx`). */
export const SHELL_READS: readonly string[] = [
  "/v1/live",
  "/v1/me",
  "/v1/agents",
  "/v1/announcements",
  "/v1/appointments/settings",
  "/v1/billing/wallet",
  "/v1/calls?status=in_progress&limit=20",
  "/v1/help/contact",
  "/v1/legal/readiness",
  "/v1/maintenance",
  "/v1/notifications?limit=20",
  "/v1/own-words",
  "/v1/phone-service",
  "/v1/trial",
];

/**
 * What each page asks for as it opens, by its address after the business, `{id}` for a record's.
 * Only reads every role may make and that wait for no other answer: a read left out is asked for a
 * moment later as before, and one asked for in vain is a wasted request. A read of dates is left out:
 * its address names the day, which this script does not know.
 */
export const PAGE_READS: Readonly<Record<string, readonly string[]>> = {
  "": [
    "/v1/dashboard",
    "/v1/attention",
    "/v1/campaigns/numbers",
    "/v1/calls?limit=6",
    "/v1/readiness",
    "/v1/campaigns",
    "/v1/go-live",
    "/v1/knowledge-gaps?status=open&limit=20",
    "/v1/business-profile",
    "/v1/copilot/notes",
    "/v1/healer/incidents?days=30&limit=20",
    "/v1/forwarding",
    "/v1/lead-stages",
    "/v1/copilot/pins",
  ],
  "/agents": [
    "/v1/agents?status=archived",
    "/v1/agents/stats",
  ],
  "/agents/{id}": [
    "/v1/agents/{id}",
  ],
  "/attention": [
    "/v1/attention",
    "/v1/lead-stages",
  ],
  "/callbacks": [
    "/v1/callbacks?limit=200&open_only=true",
    "/v1/callbacks?limit=200&open_only=false",
  ],
  "/calls": [
    "/v1/calls?limit=100",
    "/v1/callbacks?limit=200&open_only=true",
    "/v1/calls/kept",
    "/v1/calls/views",
    "/v1/campaigns",
    "/v1/inbound-lines",
    "/v1/lead-stages",
  ],
  "/calls/{id}": [
    "/v1/calls/{id}",
    "/v1/calls/{id}/callback",
    "/v1/lead-stages",
    "/v1/business-copy",
  ],
  "/campaigns": [
    "/v1/campaigns/page?limit=25&offset=0",
  ],
  "/campaigns/{id}": [
    "/v1/campaigns/{id}",
    "/v1/campaigns/{id}/launch-check",
    "/v1/campaigns/{id}/message",
    "/v1/compliance/dlt-registration",
  ],
  "/follow-ups": [
    "/v1/follow-ups/people?view=next",
    "/v1/follow-ups/situations",
    "/v1/follow-ups",
  ],
  "/improve": [
    "/v1/improve",
    "/v1/improve/needs-you",
    "/v1/teach/questions",
    "/v1/improve/weekly-summaries?limit=2",
  ],
  "/inbound": [
    "/v1/inbound-lines",
  ],
  "/integrations": [
    "/v1/action-setups",
    "/v1/integrations/connections/status",
    "/v1/business-copy",
    "/v1/whatsapp",
  ],
  "/knowledge": [
    "/v1/kb/uploads",
    "/v1/kb/notes",
    "/v1/kb/knows",
    "/v1/kb/teach/open",
    "/v1/kb/staff-curation",
    "/v1/teach/questions",
    "/v1/business-profile",
    "/v1/business-copy",
  ],
  "/leads": [
    "/v1/leads/views",
    "/v1/lead-fields",
    "/v1/lead-stages",
    "/v1/members",
  ],
  "/leads/{id}": [
    "/v1/leads/{id}",
    "/v1/leads/{id}/timeline?limit=50",
    "/v1/compliance/call-consent/leads/{id}",
    "/v1/lead-stages",
    "/v1/members",
  ],
  "/performance": [
    "/v1/improve/needs-you",
    "/v1/campaigns",
    "/v1/inbound-lines",
    "/v1/business-copy",
    "/v1/analytics/last-hour",
    "/v1/analytics/quality-weeks?weeks=8",
  ],
  "/phone-number": [
    "/v1/call-lines",
    "/v1/forwarding",
    "/v1/campaigns/numbers",
    "/v1/numbers/own/status",
    "/v1/new-number",
  ],
  "/settings": [
    "/v1/business-profile",
    "/v1/members",
  ],
};

/** The session's own two reads, which name no account. */
export const SESSION_READS: readonly string[] = ["/v1/auth/client/session", "/v1/auth/client/accounts"];

const OWN_SESSION = SESSION_READS[0];

/** Old enough syntax for any browser: a script that does not parse does nothing. */
export function earlyScript(apiBase: string): string {
  return `(function () {
  try {
    var at = /^\\/c\\/([a-z0-9-]+)(\\/[^?#]*)?$/.exec(location.pathname);
    if (at && localStorage.getItem(${JSON.stringify(WORDS_KEPT)} + at[1]) === "te") document.documentElement.setAttribute(${JSON.stringify(WORDS_WAIT)}, "");
    if (!at || /[?&]view=/.test(location.search) || !localStorage.getItem(${JSON.stringify(CONSOLE_MARK)})) return;
    var id = "", page = (at[2] || "").replace(/\\/$/, "").replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/, function (found) { id = found; return "{id}"; });
    if (page === "/agents/first") return;
    var base = ${JSON.stringify(apiBase)}, early = {}, pages = ${JSON.stringify(PAGE_READS)};
    var ask = function (url, session) {
      var stop = new AbortController();
      var answer = fetch(url, { credentials: "include", signal: stop.signal });
      answer.then(function (reply) {
        if (session && reply.status === 401) localStorage.removeItem(${JSON.stringify(CONSOLE_MARK)});
      }).catch(function () {});
      early[url] = { answer: answer, stop: stop };
    };
    ${JSON.stringify(SESSION_READS)}.forEach(function (path) { ask(base + path, path === ${JSON.stringify(OWN_SESSION)}); });
    ${JSON.stringify(SHELL_READS)}.concat(Object.prototype.hasOwnProperty.call(pages, page) ? pages[page] : []).forEach(function (path) {
      ask(base + path.replace("{id}", id) + (path.indexOf("?") < 0 ? "?" : "&") + "org=" + at[1]);
    });
    window.__whybEarly = early;
  } catch (e) {}
})();`;
}
