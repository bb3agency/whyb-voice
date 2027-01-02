/**
 * THE ONE MAP from a live change note's topic to the query families that show it (D-774).
 *
 * The server says "calls changed" (`apps/api/live/topics.py`); this file says which
 * TanStack queries to refetch when it does. Every query key in `src/` belongs to a FAMILY
 * (`familyOf`), and every family is either listed under the topics that change it or in
 * `STATIC_FAMILIES` with the reason nothing announces it. `tests/liveTopics.test.ts` reads
 * every `queryKey:` in the tree and fails when one is in neither, so a new feed cannot
 * silently miss live updates.
 */

/** The server's vocabulary, pinned against `apps/api/live/topics.py` by the test. */
export const LIVE_TOPICS = [
  "account",
  "agents",
  "alerts",
  "appointments",
  "assistant",
  "callbacks",
  "calls",
  "campaigns",
  "conversation",
  "dnc",
  "healer",
  "integrations",
  "knowledge",
  "knowledge_gaps",
  "leads",
  "numbers",
  "platform",
  "quality",
  "wallet",
] as const;

export type LiveTopic = (typeof LIVE_TOPICS)[number];

/** Families whose first segment is a realm prefix take the next segment as well. */
const PREFIXED = new Set(["admin", "ops", "client"]);

/**
 * The family a query key belongs to: its first string segment, plus the second for the
 * `admin`/`ops`/`client` prefixes, plus the third for `admin/ops`. Everything after that
 * is the tenant, the id or the filter, which a note never names.
 */
export function familyOf(queryKey: readonly unknown[]): string | null {
  const [first, second, third] = queryKey;
  if (typeof first !== "string") return null;
  if (!PREFIXED.has(first) || typeof second !== "string") return first;
  const two = `${first}/${second}`;
  return two === "admin/ops" && typeof third === "string" ? `${two}/${third}` : two;
}

// What the client's home screen and its banners are built from. Most changes move one of
// these, so they ride along with the topic that moved them. The bell's feed is the
// attention queue plus announcements, so it moves with them.
const SUMMARY = ["dashboard", "attention", "notifications"] as const;

export const TOPIC_FAMILIES: Record<LiveTopic, readonly string[]> = {
  calls: [
    ...SUMMARY,
    "call",
    "calls",
    "calls-log",
    // The account Improve page reads every job's calls; the weekly summary is written from them.
    "account-improve",
    "weekly-summaries",
    // Where the log's live calls stand (D-886); it polls on its own while one runs.
    "calls-live",
    // The calls one inbound line took (D-997), and the test calls rung through it.
    "inbound-line-calls",
    "inbound-line-test-calls",
    // The second hearing of a call's recording, written as the speech service answers.
    "call-hearing",
    "callback-check",
    "performance",
    // Charts over calls and leads (D-869).
    "analytics",
    "quality",
    "trial",
    "usage",
    "admin/ops/reply-times",
    // D-944: the weekly reply speed, the fleet's by language, and rupees per result.
    "reply-speed",
    "admin/ops/reply-speed",
    "cost-per-result",
    "admin/client-health",
    "admin/spend",
    "admin/fleet-spend",
    "admin/margin",
    "admin/tenants",
    // Pinned charts (D-934) re-run their chart; they move with the data they draw.
    "pin-card",
    "admin/pin-card",
    // A Follow-up run moves on when its call ends (D-940).
    "follow-ups",
    // Mistakes on real calls (D-949) are counted when a call is checked after it ends.
    "call-mistakes",
    "admin/ops/call-mistakes",
    // A campaign's answer rates by hour, how its openings compare, and what its calls could
    // not answer are all counted from its calls (D-992).
    "campaign-insights",
    "campaign-questions",
    // What goes wrong on a campaign's or line's calls is counted from them (D-1042).
    "holder-diagnosis",
    // The live calls' cost a minute (W9.3) and the callers agents may remember (W7.3).
    "wallet-live-rate",
    "remembered-callers",
    // How many calls each agent took, and how many of the account's lines are busy now.
    "agent-stats",
    "my-call-lines",
  ],
  leads: [
    // Erasing a person empties their bookings.
    "appointments",
    // The last message to a person a campaign could not reach is on their timeline (D-1152).
    "whatsapp-callers",
    ...SUMMARY,
    // The directory counts each client's leads; what a result costs is counted from them.
    "admin/tenant",
    "admin/tenants",
    "cost-per-result",
    // A message to a lead is a row on the lead's timeline (`lead_events`).
    "whatsapp-history",
    "analytics",
    // Its funnel counts who is interested, from the leads' stages.
    "performance",
    // Improve says who is ready and waits for a word.
    "account-improve",
    // Whether a WhatsApp follow-up may go: the lead's consent and the connection.
    "lead-whatsapp",
    "lead",
    "leads",
    "lead-facets",
    "lead-timeline",
    // The team's notes written from one call (`lead_notes`).
    "call-notes",
    // The Find box's people and calls, read from the leads and their calls.
    "find",
    // Who has whom to call, on a campaign's Interested and Undecided (`leads.assigned_to`).
    "campaign",
    "lead-views",
    "lead-captured",
    "lead-calling",
    // A call row and a call's page name the caller from their lead (`_LEAD_NAME_COLUMN`).
    "call",
    "calls",
    "calls-log",
    "ingest-activity",
    // A new lead starts a Follow-up, and won, lost or erased stops one (D-940).
    "follow-ups",
    "campaign-whatsapp",
    "members",
    // What agents remember of a caller (`caller_memories`).
    "remembered-callers",
    // `lead_field_drafts` announces `leads`; a draft that fails writes nothing else.
    "lead-fields",
    "admin/lead-fields",
    "pin-card",
  ],
  campaigns: [
    ...SUMMARY,
    // A script Pip repaired or one put back, and the lists Improve checks.
    "account-improve",
    // A stalled campaign or a missing pledge is on the board of clients at risk.
    "admin/client-health",
    "campaign",
    "campaigns",
    "campaign-check",
    // How its calls can end, and the AI draft's state (D-1226).
    "call-outcomes",
    // The pledge and the confirmed caller IDs are asked of a call back and of a test call too.
    "callback-check",
    "trial",
    "campaign-numbers",
    "dlt-templates",
    "pe-registration",
    "outbound-pledge",
    // The calling-number declaration (D-941); `autodialer_notices` announces `campaigns`.
    "calling-numbers",
    // Our filing of the numbers clients authorise (D-941 amended), `a2p_number_filings`.
    "admin/calling-number-filings",
    // Confirming a new number writes the same declaration, and the journey moves on from it.
    "new-number",
    "admin/new-numbers",
    "outbound-consent-policy",
    // The agreements screen lists the pledge among what stops outgoing calls.
    "legal-readiness",
    "admin/campaigns",
    "admin/campaign-check",
    "pin-card",
    // Main task, script, Pip's draft and the second opening live on the campaign row (D-992).
    "campaign-workspace",
    // A campaign's own voice and call settings (D-994), and what its calls note (D-1028).
    "campaign-settings",
    // The WhatsApp follow-up card: Pip's pass is on the campaign row (D-1041); its Follow-up
    // announces `leads` and its message's approval `integrations`.
    "campaign-whatsapp",
    // The saved versions of a campaign's script, written with the campaign row (D-1039).
    "script-versions",
    // The checks on a campaign's or line's saved script, read again whenever it is saved.
    "script-checks",
    // "Give callers time" is a campaign's or line's own call setting, read with its script.
    "holder-give-time",
    // A mistake's repair state on the Improve tab is the campaign's script-heal pass.
    "holder-diagnosis",
    "campaign-notes",
    // What is noted lists every campaign's details, and a campaign's alerts offer its endings and
    // the answers of its details (D-1040): all of it is on the campaign row.
    "lead-fields",
    "admin/lead-fields",
    "team-alerts",
    // Suggested changes to what a campaign notes live on its row (D-1029): saving its script
    // offers the details its request names.
    "lead-suggestions",
    "admin/lead-suggestions",
    "campaign-insights",
    // The calls a campaign's Test call placed, listed on the campaign (`campaigns.test_call_ids`).
    "campaign-test-calls",
    "agent-jobs",
    // A campaign is a job an agent is ready for, its script decides its kind of call, and the
    // privacy notice lists what every campaign writes down.
    "readiness",
    "call-purpose",
    "caller-notice",
    "short-notice",
  ],
  appointments: [
    ...SUMMARY,
    // A booking made on a call is a goal, and one the business made itself ends the wait.
    "account-improve",
    "analytics",
    "cost-per-result",
    // A booking and its settings are two of the situations, and what is next for its person (D-1418).
    "follow-ups",
    // One day's people, the strip of days, one person's history and the settings of their calls
    // (D-1332): `appointments`, `appointment_steps` and `appointment_settings` announce it.
    "appointments",
    "appointment-settings",
  ],
  callbacks: [
    ...SUMMARY,
    // A call back is what is next for its person (D-1418).
    "follow-ups",
    // The call-backs promised, on Improve.
    "account-improve",
    // Whom a campaign's agent is to call again, which its page counts apart.
    "campaign",
    "callbacks",
    "callback-check",
    // A call row and a call's page say what its booked call back came to, and a lead says
    // when its next one is: all read through `scheduled_callbacks` (`crm/service.py`).
    "call",
    "calls",
    "calls-log",
    "lead",
    "leads",
    "pin-card",
  ],
  knowledge_gaps: [
    ...SUMMARY,
    // The question callers asked that waits for an answer, and the count on Improve's tab.
    "account-improve",
    "knowledge-gaps",
    "readiness",
    "teach-questions",
    "pin-card",
    "campaign-questions",
    // Performance names the agents with open questions (`/v1/analytics/quality-weeks`).
    "analytics",
  ],
  knowledge: [
    // An upload we could not accept is an item in the queue and the bell.
    "attention",
    "notifications",
    "kb-preview",
    "kb-sites",
    "kb-staff-curation",
    "kb-upload",
    "kb-upload-text",
    "kb-uploads",
    "kb-knows",
    "kb-notes",
    "kb-teaching",
    "kb-teaching-open",
    // A new fact or file can answer a question practice callers or setup were waiting on.
    "teach-questions",
    "admin/kb",
    "admin/kb-preview",
    // A source waiting for approval is a row on the operator's health board.
    "admin/client-health",
    "readiness",
  ],
  wallet: [
    ...SUMMARY,
    // What a call cost, on its row and its page: settled after the call's own row is written.
    "call",
    "calls",
    "calls-log",
    // Each client's credit and minutes left, and the board that lists who is running out.
    "admin/tenant",
    "admin/tenants",
    "admin/client-health",
    // Priced from the open credit, so a top-up moves it (W9.3).
    "wallet-live-rate",
    // The unused credit an owner would lose by closing the account.
    "account-closure",
    // The Performance summary's spend column (`/v1/analytics/summary`).
    "analytics",
    "wallet",
    "billing",
    "billing-caps",
    "billing-auto-recharge",
    "billing-spend-series",
    "billing-statements",
    "usage",
    "cost-per-result",
    "ai-quota",
    "invoice",
    "spend",
    "platform-fee",
    "trial",
    // An empty wallet, the spend cap, a dispute hold and an unpaid platform fee each stop
    // outgoing calls, and these two list what does.
    "legal-readiness",
    "campaign-check",
    // The same gate, as the list's "Can't launch yet" and a call's Call back button show it.
    "campaigns",
    "callback-check",
    "admin/campaign-check",
    "admin/credits",
    "admin/client-price",
    "admin/commitment",
    "admin/invoice",
    "admin/margin",
    "admin/spend",
    "admin/fleet-spend",
    "admin/platform-fee",
    "admin/trial",
    "admin/tts-speaking-rate",
    "admin-payments",
    "pin-card",
    "admin/pin-card",
  ],
  agents: [
    ...SUMMARY,
    // A rule Pip gave an agent, or one taken out.
    "account-improve",
    // The agents that can place its calls.
    "appointment-settings",
    // How many of a client's agents are live, and the board that lists agents gone wrong.
    "admin/tenant",
    "admin/tenants",
    "admin/client-health",
    // What an agent's action sent (`action_invocations`).
    "whatsapp-history",
    "agent",
    // How many agents a closing would stop.
    "account-closure",
    // An agent's memory switch decides who it may remember (W7.3).
    "remembered-callers",
    // How they speak, the training every agent is given (`company_trainings`, D-996).
    "company-training",
    // A campaign's settings page shows the agent's own values beside its overrides (D-994).
    "campaign-settings",
    "agents",
    "agents-archived",
    // Inbound lines, the sources each is written from (D-997) and what each notes (D-1028).
    "inbound-lines",
    // A new number's journey waits for a live line or agent to answer it (D-1117).
    "new-number",
    "admin/new-numbers",
    "line-notes",
    // The saved versions of a line's script, written with the line row (D-1039).
    "script-versions",
    "script-checks",
    "holder-give-time",
    // The numbers to confirm are those of the agents that place calls (D-941).
    "calling-numbers",
    "legal-readiness",
    // An agent's jobs: its inbound lines and its campaigns (D-1000).
    "agent-jobs",
    "agent-stats",
    "agent-engine-state",
    "agent-experiment",
    "agent-handoff",
    // The readiness score reads the agent, its practice runs, knowledge and open gaps.
    "readiness",
    "agent-lanes",
    "agent-pending",
    "agent-test-cases",
    "call-test-case-draft",
    // How each line's calls can end, and its AI draft's state (D-1226): `inbound_lines` announces
    // `agents`, and a campaign's is under `campaigns`.
    "call-outcomes",
    // Suggested changes to an agent's lead details, and their pass's state (D-889).
    "lead-suggestions",
    // Whether an agent's callers follow along on their phone, judged from its script.
    "caller-help",
    "script",
    "script-tests",
    "call-handling",
    // Tell my team (D-904): a rule offers the agent's outcomes and choice fields.
    "team-alerts",
    "turn-detection",
    "reply-length",
    "voice-tuning",
    // What the owner taught an agent about how to sound (`agent_voice_notes`).
    "voice-notes",
    "lead-fields",
    "actions",
    "caller-notice",
    // D-943: the short notice is built from the same settings; the promo check and a
    // campaign's call type read the agent's script.
    "short-notice",
    "promo-check",
    "call-purpose",
    // A campaign's launch check refuses an agent that may not place calls or has no
    // disclosure line, so it moves when the agent does, as do the list's count of what stops
    // a launch and a call's Call back.
    "campaign-check",
    "campaigns",
    "callback-check",
    // A number is answered only by a live line or agent, and names the one on it.
    "campaign-numbers",
    "admin/campaign-check",
    "admin/agents",
    "admin/prompt",
    "admin/lead-fields",
    "admin/lead-suggestions",
    "admin/llm-defaults",
    "admin/ops/live-apply",
    "pin-card",
  ],
  numbers: [
    // The "save our number" messages (`save_number_messages`, D-1152).
    "whatsapp-callers",
    "whatsapp-history",
    // Whether an agent has a number is part of its score.
    "readiness",
    // The numbers an owner would lose by closing the account.
    "account-closure",
    // The dashboard's test-call panel asks for a number when the account has none.
    "dashboard",
    "attention",
    "own-numbers",
    // A client's way to its new number (D-1117), and the operators' list of them all.
    "new-number",
    "admin/new-numbers",
    "campaign-numbers",
    // A call is refused without a number to ring from: a launch, a call back and a test call.
    "campaign-check",
    "admin/campaign-check",
    "campaigns",
    "callback-check",
    "trial",
    "forwarding",
    // The declaration lists the rented numbers and which agent numbers are undeclared.
    "calling-numbers",
    "legal-readiness",
    "call-lines",
    "my-call-lines",
    // A request for more lines: the operators' bell lists it, the client's bell answers it.
    "call-line-requests",
    "notifications",
    "blocked-callers",
    // A line lists its numbers (`phone_numbers.inbound_line_id`, D-997): a number bought onto
    // the first line or moved between lines changes the list and both lines' pages.
    "inbound-lines",
    // An agent's `inbound_number_count` is counted from `phone_numbers`.
    "agent",
    "agents",
    "admin/agents",
    "admin/numbers",
    "admin/number-costs",
    "admin/number-accounts",
    "admin/forwarding",
  ],
  // `dnc_list` and `consent_ledger`: whether a person may be called, and messaged.
  dnc: [
    // The bell lists the people who asked not to be called.
    "notifications",
    "dnc",
    "dnc-evidence",
    "lead-whatsapp",
    "lead-call-permission",
    "campaign-check",
    "campaigns",
    "callback-check",
    "admin/ops/dnc-global",
  ],
  account: [
    // Whether the business takes bookings, judged from its details.
    "appointment-settings",
    // The switches of the two messages to callers are on `organizations` (D-1152), and the
    // account that carries one names it among its uses.
    "whatsapp-callers",
    "actions",
    ...SUMMARY,
    "me",
    // The owner's daily summary switch is on `organizations` (D-944).
    "daily-summary",
    // "Only call people who agreed" is on `organizations`, and a lead's page says what it stops.
    "lead-call-permission",
    // The call notices every call opens with are on `organizations` too (D-1021).
    "call-notices",
    // The language our notes about calls are in is on `organizations` (D-1221).
    "notes-language",
    // Every agent's row reads them, with its first words and the accepted memory statement; so
    // do the privacy notices, beside how long calls are kept.
    "agent",
    "agents",
    "caller-notice",
    "short-notice",
    // How many lines the account may use.
    "my-call-lines",
    // What the business says of itself counts towards how ready its agents are.
    "readiness",
    // The saved test numbers every campaign and inbound line offers (`organizations.test_numbers`).
    "test-numbers",
    // The business's own stage names and saved contact-file columns are on `organizations`.
    "lead-stages",
    // So is what it calls its people and its bookings (D-1334).
    "own-words",
    "contact-import-columns",
    // What the owner lets staff do is on `organizations`.
    "staff-switches",
    "members",
    "invitations",
    "kyc",
    "business-profile",
    // The call settings every agent shares live on `organizations`, and each agent's read
    // resolves through them, so a change for all agents moves every agent's call handling, and
    // what a campaign or a line shows as following it.
    "call-handling",
    "campaign-settings",
    "holder-give-time",
    // The team addresses are the account's (D-904).
    "team-alerts",
    // What the account asked us for (D-1225). Our yes opens older credit entries and every lead
    // filter, so what shows those is read again with it.
    "client-requests",
    "admin/client-requests",
    "wallet",
    "lead-facets",
    // The account's AI-written examples (D-827): a run writes `business_copies`.
    "business-copy",
    "admin/business-copy",
    "legal-readiness",
    // The pack card states whether credit bought now lapses, which an accepted Terms
    // (`legal_acceptances`) decides (D-900).
    "billing",
    // A campaign's launch check and the number-purchase step both wait on verified KYC,
    // and the purchase step on the trial and first payment, all of which announce `account`.
    "campaign-check",
    "campaigns",
    "callback-check",
    "admin/campaign-check",
    "own-numbers",
    "whatsapp-form",
    // A new number's journey starts with the verified business and its certificate (D-1117).
    "new-number",
    "admin/new-numbers",
    "deletion-request",
    "deletion-requests",
    "rights-desk",
    "whatsapp-alerts",
    // A trial start or end writes only `tenant_trials`, which announces `account`; the
    // wallet shows the active trial, so these move with it.
    "trial",
    "wallet",
    "admin/trial",
    "admin/credits",
    // `first_paid_*` lives on `organizations` (D-890).
    "admin/paid",
    "admin/tenant",
    "admin/tenants",
    "admin/tenant-profile",
    "admin/tenant-members",
    "admin/invitations",
    "admin/kyc",
    "admin/kyc-reviews",
    "admin/tenant-kyc",
    // An operator's answer on the 1600 rule is on `organizations` (D-1181).
    "admin/regulated-caller",
    "admin/holds",
    "admin/business-profile",
    "admin/business-type",
    "admin/closure",
    "admin/commercial-terms",
    "admin/feature-flags",
    "admin/onboarding",
    "admin/tenant-erasure",
    "admin/whatsapp-alerts",
    "admin/client-health",
    // The account's pinned charts (D-934).
    "pins",
  ],
  integrations: [
    // A WhatsApp connected or a message approved is what a situation waits for (D-1418).
    "follow-ups",
    // Which calendar the bookings are kept in, and whether it can be reached.
    "appointment-settings",
    // Whether the messages to callers can go: the connection, the templates, a pasted key.
    "whatsapp-callers",
    // A webhook that keeps failing is on the board of clients at risk.
    "admin/client-health",
    // The connected accounts and what uses each (`integration_credentials`), read by the agent's
    // Actions and by the question before a disconnect.
    "actions",
    // A failed delivery is an item in the attention queue and the bell (`crm/attention.
    // failed_deliveries` reads `webhook_deliveries`), and leaves it when sent again.
    ...SUMMARY,
    "endpoints",
    "deliveries",
    "lead-sources",
    "ingest-activity",
    "whatsapp",
    "whatsapp-history",
    "admin/whatsapp",
    "lead-whatsapp",
    // A campaign's WhatsApp follow-up card waits on its message's approval (D-1041).
    "campaign-whatsapp",
  ],
  // The caller's OWN Pip conversation (D-782). The server sends it on that person's channel
  // only, so it never moves when a colleague talks to Pip.
  conversation: ["copilot"],
  assistant: [
    // Whether Pip may test a fix.
    "account-improve",
    // A big job Pip finished is in the bell.
    "notifications",
    "copilot-actions",
    "copilot-approval-preview",
    "copilot-approvals",
    "copilot-job",
    "copilot-jobs",
    // Pip's notes (D-936): a detector run opens or resolves one.
    "copilot-notes",
    "copilot-plan",
    "copilot-plan-targets",
    "copilot-plans",
    "copilot-routine-runs",
    "copilot-routines",
  ],
  quality: ["quality", "admin/qa-samples", "pin-card"],
  healer: ["healer", "admin/healer", "admin/client-health", "admin/pin-card", "admin/ops/call-mistakes"],
  alerts: ["admin/ops/alerts"],
  // Operator-stream only: a client's stream never carries `platform`, so the client
  // screens below that read platform settings keep their own polls.
  platform: [
    // A setting, a key or a price saved is an act of one of ours.
    "admin/ops/activity",
    "admin/me",
    "admin/platform",
    "admin/operators",
    "admin/templates",
    "admin/number-pricing",
    "admin/ops/config",
    "admin/ops/dashboard-data-use",
    "admin/ops/in-call-data-use",
    "admin/ops/fx-rate",
    "admin/ops/inr-llm-prices",
    "admin/ops/kek",
    "admin/ops/engine-setup",
    "admin/ops/maintenance",
    "admin/ops/model-prices",
    "admin/ops/rate-card",
    "admin/ops/secrets",
    "admin/ops/spoken-style",
    "admin/ops/speaking",
    "admin/ops/call-words",
    "admin/ops/voice-lines",
    "admin/ops/voices",
    "admin/ops/voice-comparison",
    "ops/engine-minute-prices",
    "ops/trial-number",
    "ops/tts-plan-fees",
    "admin/tts-speaking-rate",
    // Made again every hour from the ledger (D-1325).
    "admin/cost-per-minute",
    "client/maintenance",
    "engine-catalogue",
    // The operators' pinned charts (D-934).
    "admin/pins",
  ],
};

/** Families nothing announces, and why. */
export const STATIC_FAMILIES: Record<string, string> = {
  "kb-upload-photo": "the bytes of one upload, which never change: a new photo is a new upload with an id of its own",
  "waiting-invitations":
    "a person's own invitations, read before they are in any account, so no account is in scope to announce one",
  "whatsapp-profile":
    "the number's WhatsApp profile as Meta holds it, read from Meta; each save puts its answer into this cache, and nothing announces a change made in WhatsApp Manager",
  "whatsapp-wording":
    "one answer AI is writing for the open editor; asked every second or so until it arrives, then dropped",
  "words-so-far": "every read is written to the audit log, so it reads on its own clock while opened",
  "email-health":
    "addresses our email service stopped delivering to; its reports are kept per address, across accounts, so no account is in scope to announce it",
  "still-in-scripts":
    "what the last removal on this page answered, kept in this browser until it is dismissed; nothing is fetched",
  "billing-address":
    "changed only by the owner on this row, with an emailed code; each write answers with the address as it now stands, which becomes the read",
  "ops/call-capacity":
    "every client's calls on now, counted for the operator who has the row open; it reads on its own clock because a line fills or frees every few seconds",
  "admin/ops/pipecat-cloud":
    "our call loop's state as Pipecat Cloud reports it, read from their API when the panel opens and after each change it makes; nothing of ours announces a vendor's state",
  "admin/ops/loop-place":
    "where the next call goes, read from our call server's health every ten seconds; the page polls",
  "help-contact": "the support number and hours, two console settings read once a session; nothing announces a setting",
  "my-accounts":
    "the accounts a login can open, read once on `/c` before any account is chosen; no account is in scope to announce it",
  authn: "the sign-in options of this deployment; they change with a deploy, not a write",
  // The phone service's state follows the dial hold, which a failed dial or a probe moves,
  // never a write anybody announces; both reads poll, faster while it is down.
  "client/phone-service": "whether the phone service answers, polled by the calls-paused banner",
  "admin/ops/balances":
    "what is left at each outside service, read by a worker that announces nothing; the page polls",
  "admin/ops/warnings": "one admin's own warning settings, re-read after each of their writes",
  "admin/ops/vendor-deletions": "an operator's own work list, re-read after each of its writes",
  "admin/call-complaints":
    "complaints the phone company forwards, written by a worker that announces nothing; re-read after a proof upload",
  "call-complaints": "complaints about the business's calls, written by a worker that announces nothing",
  "admin/ops/engine-health": "the voice platform's health, polled by the operations screen",
  "admin/ops/webhooks":
    "read when the fold is on screen; a vendor's report changes a note in Redis that nothing announces",
  "admin/ops/carrier-recordings":
    "recordings read live from the phone company, which announces nothing; re-read after each delete",
  public: "the public status page, read by people with no session to stream to",
  "voice-preview": "a rendered audio sample; it is fetched once when asked for",
  "first-words":
    "what a work says first; its key carries the work's current opening, so a new script is read again",
  "script-told":
    "what the agent is told for a script, read when the view opens; its key carries the saved script, so a new script is read again",
  // `notification_preferences` is in the server's QUIET_TABLES: only its owner writes it,
  // and the save puts the answer straight into this cache.
  "alert-preferences": "one person's own alert choices; their save writes the answer into the cache",
  "push-devices": "one person's own phone-alert devices; each change refetches them",
  signup: "whether a web address is free, asked before the asker has an account to stream to",
  "integration-options": "the fixed list of services an account can connect",
  "api-keys":
    "the account's API keys and their request log; the log refreshes on a timer, and keys change only from this screen",
  "call-retention": "the account's retention periods, set from the admin console, not announced",
  "agent-languages":
    "the languages an account may give an agent; they change with an operator's console switch",
  "campaign-limits":
    "the most calls at once, tries and gaps a campaign may choose; they change with an operator's console settings",
  "admin/qa-sample":
    "one sampled call under review; every read writes an audit row, so it is read once when opened",
  // "Meet your agent" (D-855): written only by its own screen and its workers, and polled
  // while a worker is on it, so nothing needs announcing.
  "first-run": "the first run, polled while its questions or build are being worked on",
  "first-run-recording": "one spoken piece of the brief, polled until it is heard",
  // Platform announcements (D-869) are written only by an operator and no topic carries
  // them to a client stream, so the client bar polls and the composer refreshes on its
  // own writes.
  announcements: "the platform's announcements, polled by the client bar",
  "admin/announcements": "the operator's own announcement list, refreshed by its own writes",
  "junction-first-run": "read once by the sign-in junction to choose where to send an owner",
  // The go-live guide (D-859): the move is written by a worker and polled while it runs; the
  // checks it reflects are polled while they are out.
  "go-live": "the go-live guide, polled while the agents move or a check is out",
  "junction-go-live": "read once by the sign-in junction to choose where to send an owner",
  // Pip's scores (D-937) read the answer-outcome tables, which the server lists in
  // `apps/api/live/topics.QUIET_TABLES`: no topic announces a write to them.
  "admin/ops/client-features":
    "the features clients can use and how many used each over 30 days, counted over every client when the page opens; the switches themselves are `admin/ops/config`",
  "admin/ops/pip-quality": "Pip's success scores over a window of days, read on demand when the page opens",
};

/** Every family a note about `topics` refetches. */
export function familiesFor(topics: Iterable<LiveTopic>): Set<string> {
  const out = new Set<string>();
  for (const topic of topics) for (const family of TOPIC_FAMILIES[topic]) out.add(family);
  return out;
}

/** Every family any note can refetch — what a reconnect refetches. */
export const ALL_LIVE_FAMILIES: ReadonlySet<string> = familiesFor(LIVE_TOPICS);

export function isLiveTopic(value: unknown): value is LiveTopic {
  return typeof value === "string" && (LIVE_TOPICS as readonly string[]).includes(value);
}
