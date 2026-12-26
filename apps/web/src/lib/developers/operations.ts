/**
 * THE PUBLIC API, AS THE DEVELOPERS PAGE LISTS IT (master plan W2.10, D-1056).
 *
 * Every operation of `/api/v1` that release 0.6.1 shipped (D-1047), grouped for reading. The
 * method, path and permission are the snapshot's (`docs/api/public-openapi.json`, which
 * `scripts/check_public_api_snapshot.py` holds the live API to); the summary is the route's
 * own (`apps/api/public_api/routes.py`). `tests/estatePages.test.tsx` fails when this list
 * and the snapshot disagree in either direction, so an endpoint added, removed or re-permitted,
 * or a field of a request added or made required, cannot ship without this page saying so.
 */
export interface ApiInput {
  readonly name: string;
  readonly in: "header" | "query" | "body";
  /** Left out: the request is accepted without it. */
  readonly required?: true;
  readonly note: string;
}

export interface ApiOperation {
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  /** The permission the key's maker must hold (`x-whyb-permission`). */
  readonly permission: string;
  readonly summary: string;
  /** Every header, query parameter and body field it takes, but for the ids in its path. */
  readonly inputs?: readonly ApiInput[];
  /** What to read in the answer, where the field names do not say it. */
  readonly answer?: string;
}

export interface ApiGroup {
  readonly id: string;
  readonly title: string;
  readonly operations: readonly ApiOperation[];
}

/** Where the API answers. The API host is separate from the site (`infra/nginx`). */
export const API_ORIGIN = "https://api.whybvoice.com";
export const API_BASE_URL = `${API_ORIGIN}/api/v1`;

/** The one version there is today (`docs/WEBHOOKS.md` §0). */
export const API_VERSION = "2026-12-01";

const IDEMPOTENCY: ApiInput = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  note: "One fresh value for each attempt, such as a UUID.",
};
const LIMIT: ApiInput = { name: "limit", in: "query", note: "1 to 100 in a page. 50 when left out." };
const PAGE: readonly ApiInput[] = [
  LIMIT,
  { name: "after", in: "query", note: "The next_cursor of the page before." },
];
const ONE_AGENT: ApiInput = { name: "agent_id", in: "query", note: "Only this agent’s." };
const EVENT_TYPE: ApiInput = { name: "type", in: "query", note: "Only this event, such as call.completed." };

export const API_GROUPS: readonly ApiGroup[] = [
  {
    id: "account",
    title: "The account",
    operations: [
      { method: "GET", path: "/api/v1/me", permission: "org:read", summary: "The account and the key this request was made with" },
      { method: "GET", path: "/api/v1/balance", permission: "wallet:read", summary: "Prepaid balance in rupees, and today's API call budget" },
    ],
  },
  {
    id: "agents",
    title: "Agents and numbers",
    operations: [
      {
        method: "GET",
        path: "/api/v1/agents",
        permission: "agents:read",
        summary: "Your agents, with what each one captures from a call",
        inputs: PAGE,
      },
      { method: "GET", path: "/api/v1/agents/{agent_id}", permission: "agents:read", summary: "One agent" },
      {
        method: "GET",
        path: "/api/v1/numbers",
        permission: "agents:read",
        summary: "Your phone numbers and what answers or calls from each",
        inputs: PAGE,
      },
    ],
  },
  {
    id: "calls",
    title: "Calls",
    operations: [
      {
        method: "GET",
        path: "/api/v1/calls",
        permission: "calls:read",
        summary: "Calls, newest first; test calls left out",
        inputs: [
          ...PAGE,
          { name: "direction", in: "query", note: "Either inbound or outbound." },
          ONE_AGENT,
          { name: "campaign_id", in: "query", note: "Only this campaign’s." },
        ],
      },
      {
        method: "POST",
        path: "/api/v1/calls",
        permission: "leads:dispatch",
        summary: "Call one person now or at a time: the same gate as every other call",
        inputs: [
          IDEMPOTENCY,
          { name: "phone", in: "body", note: "Whom to call. Send one of phone, lead_id or follow_up_of. Ten digits are read as an Indian mobile." },
          { name: "lead_id", in: "body", note: "Call this lead." },
          { name: "follow_up_of", in: "body", note: "Call the person of this earlier call again." },
          { name: "reason", in: "body", note: "Why the agent is calling. Needed unless follow_up_of is sent." },
          { name: "agent_id", in: "body", note: "Which agent calls. Needed when the key is limited to certain agents." },
          { name: "name", in: "body", note: "The person’s name." },
          { name: "details", in: "body", note: "Anything else the agent should know." },
          { name: "at", in: "body", note: "Call later: a time with its offset, such as 2027-01-15T11:00:00+05:30." },
        ],
        answer:
          "In the answer, status is queued, scheduled or blocked. Blocked is an answer and not an error: blocked_reason says why, and opens_at when a call becomes possible, where we know.",
      },
      {
        method: "GET",
        path: "/api/v1/inbound-calls",
        permission: "calls:read",
        summary: "Calls your agents answered, newest first",
        inputs: [...PAGE, ONE_AGENT],
      },
      {
        method: "GET",
        path: "/api/v1/calls/{call_id}",
        permission: "calls:read",
        summary: "One call, with its masked transcript. `?wait=30` holds until it finishes",
        inputs: [
          { name: "wait", in: "query", note: "Seconds to hold the answer until the call ends, 0 to 30." },
        ],
      },
    ],
  },
  {
    id: "leads",
    title: "Leads",
    operations: [
      {
        method: "GET",
        path: "/api/v1/leads",
        permission: "leads:read",
        summary: "People your agents have spoken to or will call, newest first",
        inputs: [...PAGE, ONE_AGENT],
      },
      {
        method: "POST",
        path: "/api/v1/leads",
        permission: "leads:dispatch",
        summary: "Send a lead through one of your lead sources: mapped, consent-checked, called",
        inputs: [
          IDEMPOTENCY,
          { name: "source_id", in: "body", required: true, note: "The lead source it comes through: the id at the end of that source’s address." },
          { name: "lead", in: "body", required: true, note: "The lead, with the field names that source expects." },
        ],
        answer:
          "In the answer, calling is true when the person is being called now. When a rule held the call, blocked_rule names it.",
      },
      { method: "GET", path: "/api/v1/leads/{lead_id}", permission: "leads:read", summary: "One person, with every detail captured, each under its own type" },
    ],
  },
  {
    id: "dnc",
    title: "Do-not-call",
    operations: [
      {
        method: "GET",
        path: "/api/v1/dnc",
        permission: "leads:read",
        summary: "Numbers no agent may call: your account's, and the global ones of people you have",
        inputs: PAGE,
      },
      {
        method: "POST",
        path: "/api/v1/dnc",
        permission: "leads:dispatch",
        summary: "Stop calling these numbers: in force before the next call goes out",
        inputs: [
          { name: "numbers", in: "body", required: true, note: "1 to 500 phone numbers." },
          { name: "source", in: "body", note: "customer_request or manual. manual when left out." },
        ],
      },
      {
        method: "POST",
        path: "/api/v1/dnc/check",
        permission: "leads:read",
        summary: "May this number be called? (POST, so the number is never in a URL)",
        inputs: [
          { name: "phone", in: "body", required: true, note: "The number to check." },
        ],
      },
      {
        method: "DELETE",
        path: "/api/v1/dnc/{entry_id}",
        permission: "leads:dispatch",
        summary: "Undo a number you added by hand; a person's own request cannot be undone",
        inputs: [
          { name: "reason", in: "body", required: true, note: "Why the number may be called again, 5 to 200 characters." },
        ],
      },
    ],
  },
  {
    id: "campaigns",
    title: "Campaigns",
    operations: [
      {
        method: "GET",
        path: "/api/v1/campaigns",
        permission: "leads:read",
        summary: "Your campaigns, newest first",
        inputs: PAGE,
      },
      { method: "GET", path: "/api/v1/campaigns/{campaign_id}", permission: "leads:read", summary: "One campaign" },
      {
        method: "POST",
        path: "/api/v1/campaigns/{campaign_id}/contacts",
        permission: "leads:dispatch",
        summary: "Add people to a campaign's list: deduped, malformed numbers counted",
        inputs: [
          { name: "contacts", in: "body", required: true, note: "1 to 1,000 people, each with phone and, if you have them, name and variables (your own columns, as text)." },
        ],
      },
      { method: "POST", path: "/api/v1/campaigns/{campaign_id}/launch", permission: "leads:dispatch", summary: "Start calling: the compliance gate, then the do-not-call scrub, then running" },
      { method: "GET", path: "/api/v1/campaigns/{campaign_id}/launch-check", permission: "leads:read", summary: "Whether the campaign can start now, and every reason it cannot" },
      { method: "POST", path: "/api/v1/campaigns/{campaign_id}/pause", permission: "leads:dispatch", summary: "Stop dialling now. Safe to repeat" },
      { method: "POST", path: "/api/v1/campaigns/{campaign_id}/resume", permission: "leads:dispatch", summary: "Dial again from where it stopped; every call is checked as it goes out" },
      { method: "POST", path: "/api/v1/campaigns/{campaign_id}/stop", permission: "leads:dispatch", summary: "Stop for good: nobody else on the list is called. Safe to repeat" },
    ],
  },
  {
    id: "events",
    title: "Webhooks and the events feed",
    operations: [
      {
        method: "POST",
        path: "/api/v1/webhooks",
        permission: "org:manage",
        summary: "Send events to your server; the signing secret is shown this once",
        inputs: [
          { name: "url", in: "body", required: true, note: "Your address." },
          { name: "events", in: "body", required: true, note: "The events to send, or [\"*\"] for every one there is now but call.recording_ready." },
          { name: "auto_subscribe_new_events", in: "body", note: "true to be sent events we add later too. Needs [\"*\"]." },
        ],
      },
      { method: "DELETE", path: "/api/v1/webhooks/{webhook_id}", permission: "org:manage", summary: "Stop sending to a destination a key made; one a person set up is theirs" },
      {
        method: "GET",
        path: "/api/v1/events",
        permission: "org:read",
        summary: "Events after a known event, oldest first",
        inputs: [
          { name: "after", in: "query", note: "An event’s id: the next_after of the page before." },
          EVENT_TYPE,
          LIMIT,
        ],
      },
      {
        method: "GET",
        path: "/api/v1/events/next",
        permission: "org:read",
        summary: "Events after this key's cursor; the cursor moves only on ack",
        inputs: [EVENT_TYPE, LIMIT],
      },
      {
        method: "POST",
        path: "/api/v1/events/next/ack",
        permission: "org:read",
        summary: "Move this key's cursor to an event it processed (never backwards)",
        inputs: [
          { name: "event_id", in: "body", required: true, note: "The last event you processed." },
        ],
      },
    ],
  },
];

/**
 * The events a webhook or the feed carries (`docs/WEBHOOKS.md` §1.1), in that table's order.
 * The same test holds this list to the table.
 */
export const WEBHOOK_EVENTS: readonly { readonly name: string; readonly when: string }[] = [
  { name: "lead.created", when: "A lead arrives from your systems, or a call reaches a number that was not yet a lead." },
  { name: "call.completed", when: "A call finished and its summary and captured details are ready." },
  { name: "call.updated", when: "A call you were told about was read again: its outcome changed, or its summary and details are now known." },
  { name: "call.recording_ready", when: "Our copy of a call's recording is stored, for endpoints that asked for the link." },
  { name: "lead.updated", when: "A lead's status, name or owner changed." },
  { name: "campaign.completed", when: "A campaign has nobody left to call." },
  { name: "call.not_connected", when: "An outbound call was not answered, or the dial rules would not ring a contact." },
  { name: "call.inbound_missed", when: "A call to one of your numbers never connected." },
  { name: "campaign.status_changed", when: "A campaign started, paused, resumed, stopped or finished a run." },
  { name: "lead.consent_changed", when: "A permission to call back, market or message was given, declined or withdrawn." },
  { name: "dnc.added", when: "A number went onto your do-not-call list." },
];
