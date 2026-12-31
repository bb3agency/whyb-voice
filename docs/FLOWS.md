# WHYB Voice — Core Flows

Version 1.0. Each flow lists: trigger → steps → failure handling → owner surface.
URLs: admin console = admin.whybvoice.com; client app = app.whybvoice.com/c/<slug>/…

---

## 1. Client Onboarding (Admin Wizard)

Trigger: Sri opens Admin → New Client: one screen, one "Create and invite" (D-695). The client's own part is the business setup, saved per step and resumable from their dashboard.

1. **Profile** (D-695: the operator enters ONLY this): business name → slug auto-generated
   (immutable; reserved-word check), vertical template pick (clinic | real_estate |
   insurance | education | custom), and the owner's name, email and mobile. ONE action,
   "Create and invite", creates the account AND the owner's invitation and queues its email
   in one transaction (`POST /v1/admin/tenants` requires `owner`); a failure leaves nothing,
   so no account can exist that nobody was invited into. The owner's name and mobile ride on
   the invitation and fill their account when they accept. Nothing about the business itself is asked here.
   - **A name we cannot build a URL from is ASKED about, never guessed.** `slugify` folds
     everything outside `[a-z0-9]` away, so every character of a Telugu or Devanagari
     business name disappears — which on a Telugu-first product (D-36) is the ordinary
     case. It used to substitute the constant `client`: the FIRST such business silently
     took `/c/client`, immutable and in every URL their staff types, and the SECOND was
     refused `slug_taken`, a 409 naming a slug nobody had entered. Both the wizard and
     the self-serve form now answer `slug_not_derivable` with the `slug` field named, and
     both screens ask for it before the POST. Transliteration is the nicer answer and is
     not available (no ASCII-folding library is installed and adding one to the tenant
     path is a hard-rule-9 decision, not a slug fix).
   - **The account and the record of who created it commit together.** The audit row is
     the birth transaction's last write via `create_organization(on_created=…)` — the
     same hook self-serve signup uses — rather than a second transaction that could fail
     on its own and leave a client account nobody recorded creating.
   - **Two operators racing one slug get one account.** The availability probe runs in
     its own transaction and can be passed by both; the UNIQUE index is the arbiter, and
     its violation is translated back into the same 409 the probe would have given.
2. **Plan**: setup fee, retainer, included minutes, overage rate, hard caps → plans row.
3. **Business setup, by the CLIENT (D-695; was the operator's "intake")**: reached from the
   dashboard's Next steps and Settings → Business profile (since D-855 a new owner meets
   their agent first, 3a), Business profile's "One at a time" mode
   (`/c/{slug}/settings/business?mode=steps`; the old `/c/{slug}/setup` redirects there) asks
   one topic per step — hours
   (closed is an answer, distinct from not answered), addresses/branches, services +
   prices (digit strings), common questions, staff names and how to say them, booking
   rules, people who can take a call (Indian mobiles), languages — every step skippable. The
   languages are where a new agent's reply languages start; each agent's own list is changed
   on that agent, and a later change here does not rewrite existing agents (D-815).
   Progress is stored server-side per client (`business_profiles.setup_*`); a step in the
   dashboard's Next steps resumes the next question and leaves when everything is answered
   or skipped and nothing blocks going live, or when hidden. The same facts are on one page
   in Business profile's "All answers" mode, edited by the owner or by an operator in
   view-as. ONE
   profile per client: every agent's [T0 FACTS] is compiled from it and every save
   re-syncs every agent's facts with no publishing
   by anyone. An agent cannot go LIVE until the profile has hours, an address, a service
   and someone to take calls (`business_profile_incomplete`, with links to each step).
3a. **"Meet your agent", the first run (D-855, evolving D-854)**: after sign-up (and at the
   `/c` junction while `GET /v1/first-run` says `due`) a new owner, signed up or invited, goes
   to `/c/{slug}/agents/first`; the dashboard, the Agents screen and the wizard's last screen
   link there while the account has no agent. Steps beside a card that fills in (D-1001), on one
   stage without the console's menu (D-1193): **Your business** (one brief, pre-filled from the trade, typed or spoken
   in up to three 30-second pieces whose audio is deleted once heard; or Pip's chat
   instead), and beside it, all optional, up to three files (`first_run/models.MAX_DOCUMENTS`,
   D-918), a website and a note (D-1351).
   Each file is an ordinary knowledge upload (`POST /v1/kb/uploads`, same formats, limits,
   review and OCR metering, and known to every agent, D-689); `POST`/`DELETE
   /v1/first-run/documents` only record which uploads are the run's documents
   (`first_runs.document_ids`), and the screen shows each as reading, read or failed, and
   whether a PDF reaches calls (once its words are read, D-868). The job picked beside the
   brief is saved with it (D-1185), so the questions fit it. The brief is first read line by
   line for who these calls are to and what they are for (`first_run/reading`, D-1350); then
   up to four, or no,
   follow-up questions WRITTEN by our AI for this business, first of all what callers of its
   kind ask that its profile does not answer (`verticals.json` `facts`) (D-863;
   `first_run/questions.written_questions` drops any item that is not plain English, carries
   a link, runs long or asks about a profile section already filled, and falls back to the
   fixed questions when none survive); answers that map to the profile are saved there, a
   caller's question as that very fact, and
   every answer is kept beside its question (`first_runs.answers`).
   The question writer reads the documents' words through
   `workers/first_run.documents_block`: redacted (D-127 G-1/G-2), cut to 20,000 characters
   shared across the files, fenced and labelled as data. A document still being read is
   waited for up to 60 s and then left out, and a website gives the pages read by then; a failure reading them never fails the
   questions. **Name and voice** (`PUT /v1/first-run/agent`) makes the agent from the
   admin's default agent (`agents/default_agent`) with no script of its own: its voice (the
   default's where this account can use it, else a Studio voice of its gender, or Clear with
   the reason), both notices off until the owner switches one on (D-1360), and Pip's
   company training saved as version 1. **What first?** (`POST /v1/first-run/work`) drafts
   an inbound line or a campaign whose script Pip writes. The card shows the name, voice
   and tier with a sample button, the opening line, the jobs, what it knows and what it
   notes down; the opening line is edited in place there and on Hear it through `PUT
   /v1/agents/{id}/script/opening-line` (the opening-room ceiling, D-846; notices untouched).
   **Hear it** (three honest lines,
   each outstanding agreement, the no-cold-calls pledge and "this number is mine" as separate
   ticks, the number, and the call shown as it happens through the trial test line); then
   what it caught. While no test line is set (`trial_calling_not_ready`) this step shows the
   whole script and the owner types to the agent instead (Rehearse, D-1185). Then **Make it yours** (calls left, add credit to go live, the agent page's
   tour). Where the owner is lives in `first_runs`, so it resumes anywhere; "Skip for now"
   puts it aside. A paid account hears its agent in the chat instead.
4. **Agent draft** (made by the owner, or with them; no agent exists at creation, D-853): system prompt generated from the business profile (template + LLM assist), reviewed/
   edited by admin; both notice sentences auto-inserted and not client-editable, each
   switched ON at birth and switchable by the client afterwards (D-163 — the truthful
   answer when a caller ASKS is not switchable by anyone); extraction schema
   pre-filled from vertical template, edited per client; voice/language/model picks.
5. **Knowledge**: paste text → chunk → approved on submission when the account's own people
   add it (D-658; an operator's seed or a view-as submission still waits for an admin) →
   publish by the `publish_kb_source` worker job, which recompiles
   T0 and, on an engine with a built-in knowledge base, ATTACHES the new version and only
   then detaches the superseded one. **That ordering is the product of D-488 and it
   reversed D-41's**: a real attach is an upload plus an indexing wait no vendor bounds, so
   detaching first would leave the agent answering "I don't know" for the whole of it on
   every republish. The window is therefore an OVERLAP, not a gap. D-488 also reversed
   D-354, which had declared the capability absent because the vendor's create route takes
   a PDF or a URL and our approved-prose pipeline produced only text
   (`bolna-findings/mirror/pages/api-reference/knowledgebase/create.md:31-80`): the
   PUBLISHER now renders the approved prose into the document the route takes
   (`KBSourceRef.document`, rendered in `apps/api/kb/` where the approval gate can see it),
   and the agent linkage is written where it lives, on the agent. An adapter handed no
   document still refuses by name rather than uploading something nobody approved. Same
   path and same limits as §7, which is the one description of it — the PASTE box takes
   text and nothing else (`kb/service.SUPPORTED_SUBMISSION_KINDS`), while files and links
   come in through `POST /v1/kb/uploads` (D-534) and are embedded by
   `apps/workers/kb_embeddings.py` into the `kb_chunks` pgvector store (D-502, which
   reversed D-28) — a store that serves the dashboard copilot and the CRM paths and is
   never on the audio path.
6. **Number & compliance** (see §10 for the full model): the client buys its numbers through our
   purchase flow, in its own business name (`campaigns/own_numbers.py`), on Bolna and on our own
   loop with Plivo. On Plivo its papers are sent by themselves once it has paid and is verified
   (`campaigns/papers_by_itself.py`, D-1134), and it is told when it can choose its number.
   Buying needs the account open, a verified KYC record (document review or DigiLocker,
   D-692, D-696), the business's own number application `accepted` there, that account selling
   numbers to us, and an attested client price; otherwise an operator adds the number from
   the admin console. The vendor's
   monthly price is our cost and is never shown as the client's, and the client pays our
   price monthly from its wallet (D-665). An existing client number is handled by
   call-forwarding to the agent's number (porting only later, never in the onboarding
   critical path). Outbound needs a verified KYC record and an accepted no-cold-calls pledge,
   not DLT (D-692, D-762); inbound is never gated. The wizard shows compliance status
   explicitly.
7. **Test-call sign-off [GATE]**: "Call me" button dials admin's phone with the draft
   agent; regression mini-suite (happy path + interruption + tool call + disclosure check)
   must pass; latency numbers recorded. Only then: Publish (staging → live promote).
   - **The GATE is not built and the PUBLISH is.** `POST /v1/admin/tenants/{id}/agents/
     {id}/publish` had been mounted and reachable for weeks with no caller in either
     realm — every other publish path is a RE-publish guarded on the agent already being
     live, so an agent minted by step 1 could not be put on the engine from any screen.
     The console's "Voice platform" panel (`/admin/tenants/…/agents/…/prompt`) is that
     caller. It says in as many words that it publishes and signs nothing off: the test
     call and the regression suite are pilot gate work and **externally blocked** on the
     engine and DID vendor accounts, not on code here.
   - **An agent with no script is refused, never placeholdered.** `publish_agent` used to
     substitute `"You are a helpful receptionist."` for a missing prompt — an English
     sentence with no hours, prices or business name, on a Telugu clinic's line, behind a
     200 that read `live` on every screen after it. It now answers `agent_has_no_script`
     and writes nothing (no engine ref, no routing row). Step 3 is what clears it.
8. **Invite client**: creates invitations row → email with single-use 72h link →
   client sets password → membership(owner) created → lands on dashboard tour.
   - **One live token per address, in BOTH realms.** The two refusals — the address is
     already on the team, and an unused invitation for it already exists — belong to
     `admin.service.create_invitation`, the one statement that mints the row, rather than
     to the client-realm caller that used to hold them. The wizard's Create-invite button
     pressed twice was putting two live owner credentials for one account into one inbox.
   - **A CLOSED account can be given no key, and can have none redeemed into it.**
     `admin.service.assert_account_open` is asked at both ends — the one statement that
     mints the row and the one that burns it — because a rule enforced at only one end of
     an invitation is a rule with a hole in it. A churned or soft-deleted tenant answers
     409 `account_closed` (the dial gate's own rule name for the same state); a tenant id
     that names nothing answers 404, where it used to be an FK violation escaping as a
     500. A refused redemption rolls back, so the invitee's single-use link is still
     redeemable. **`suspended` is deliberately NOT refused**: suspension stops outbound
     dialling only, and an account suspended over non-payment is exactly when someone
     needs to add the person who will pay.
   - Because the refusal is real, the console has the exit: `GET`/`DELETE
     /v1/admin/tenants/{id}/invitations[/{id}]` list and cancel the unredeemed links
     (addresses in full, D-436, so an operator on the phone can read one back). It cannot
     be done by impersonation — the invitation surface is `admin:tenants`, which D-587
     leaves withheld from a view-as session because it is an operator-console authority
     rather than something inside the client's account —
     and the client-realm revoke has nobody to press it, since the owner invite is issued
     before anyone can sign in. A cancel that races an acceptance is refused (404): the
     person is a member now, and removing them is a different act.

Failure handling: every step idempotent; engine failures surface with retry; nothing
client-visible until step 8.

## 2. Client Auth & Access

**Auth is OURS — `apps/api/authn/` and nothing else.** This section described Clerk until
D-177; the vendor is deleted from the tree (D-165 designed the replacement, D-170 mounted
it, D-177 removed the old one), and the argument that made authentication worth owning is
unchanged and now cuts the other way: **RLS trusts `tenant_id` from a verified session, so
an auth defect is a cross-tenant breach** — which is precisely why the one dependency whose
outage is total should not be somebody else's. Full design: `docs/AUTH-MIGRATION.md`;
mechanism summary: TRD §2's Auth bullet.

Two realms, never sharing session logic: **admin realm** (invite-only; there is no
public door at all) and **client realm**. The credential is an opaque token in an
`HttpOnly` `__Host-` cookie, one name per realm, and the realm is inside the stored token
fingerprint so a client credential cannot be looked up as an admin one. There is no
`accounts.` hostname and no hosted vendor page: every screen in the flow is ours.

**Three ways into the client realm (D-34 — both motions supported):**
1. **Self-serve signup** — `POST /v1/auth/signup` creates the organization (name + slug
   validated against `reserved_slugs`) and its retention policies, starts its free trial
   (`billing/trials.start_new_account_trial` in the birth transaction, for signups and
   operator-created accounts alike; console `self_serve_trial_days` /
   `self_serve_trial_free_minutes`, defaults 7 days and 15 minutes, D-853)
   and makes the caller the owner (no agent: the owner makes the first one, D-853), with
   `plan_tier='self_serve'|'trial'`. **Read the caveat, because it is the one thing in this
   list that does not work end to end**: that route requires a caller who already holds a
   verified first-party session and no membership, and **the public account-creation door
   that would produce such a caller is NOT built** (AUTH-MIGRATION §11, C-11 — the vendor's
   hosted sign-up page used to stand in for it and went with the vendor). The
   `self_serve_signup_enabled` switch also defaults to **OFF**. `/signup`'s stranger panel
   says exactly this rather than linking to a door that is not there. **Google/social
   sign-in is not offered and is a decision, not a gap** — C-26, dropped in
   AUTH-MIGRATION §9 Q3: a first-party Google OIDC client is a week of work and a residency
   question of its own.
2. **Invitation — the path that works end to end today.**
   `POST /v1/auth/client/invitations/accept` takes `{token, password, name}` and, in ONE
   call, redeems the invitation, creates the credential, creates the membership and issues
   the session. It is one call where the Clerk-era flow took two, because there is no
   vendor to have made the account first — and it needs no address comparison at all:
   the address comes from the invitation. A NEW account starts with
   `users.email_verified_at` NULL (D-185; the `email_verify` OTP proves it). An EXISTING
   account whose address is proved must type its current password; one that signs in with
   Google is refused a password. An existing account with a password and an UNPROVED address
   is reclaimed by the redeemer (D-955): the typed password replaces the old one, every
   session is revoked, the address is marked proved, audited as
   `auth.invitation_reclaimed_unverified_account`. Token hash lookup, expiry + `used_at` check, **burned on
   success** with one `UPDATE … WHERE used_at IS NULL … RETURNING`, so exactly one of two
   concurrent submissions wins at the database; a resend retires the prior token. This is
   how MANAGED clients — and extra staff on any org — get in.
3. **Managed onboarding** — the admin wizard (§1) creates the org first, then invites the
   owner. Same invitation machinery as (2); the difference is who does the setup, not the
   auth path.

**The admin realm's first row is a script, not a screen.** `admin_users` is an ops-managed
allowlist that nothing reconciles from anywhere, and nothing in the repository used to
insert into it — so a fresh deploy came up green and 403'd every admin request.
`scripts/bootstrap_admin.py` closes it: it mails a single-use link, `POST
/v1/auth/admin/bootstrap/confirm` sets the password, and it refuses to run twice. Every
operator after the first is invited from the console by an existing one. Both halves are
audited (`auth.admin_bootstrapped`, `auth.admin_bootstrap_completed`) because it is the
most privileged act in a deployment's life.

**THERE IS NO SECOND IDENTITY SYSTEM TO KEEP IN STEP, AND THAT IS THE POINT OF D-177.**
This section used to describe a `users` mirror fed by vendor webhooks, an
`organization*` event we deliberately ignored, and a reconcile-on-first-token fallback for
the race between a vendor minting a session and its webhook arriving. **All three are
gone with the vendor**: `tenancy/clerk_webhooks.py` and `core/clerk_identity.py` do not
exist, there is no eventually-consistent feed, and the row and the session are created in
the same transaction as each other. Tenant birth stays what D-10 made it — a single
Postgres transaction (org + retention policies + agent + extraction schema + tier + owner
membership + audit row) — and there is no longer a distributed one anywhere near it.
D-37's load-bearing half **stands**: our Postgres is the system of record, our
`organizations.id` is the tenant key RLS uses, and never derive `tenant_id` from a
client-supplied value — only from the verified session, resolved against our own tables.
D-124's mirror race is deleted rather than superseded; there is nothing left to race.

**Never emailed:** credentials. Invitations carry a single-use token, nothing more.

- Login → org resolution → redirect to `/c/<slug>`. Direct hits to `/c/<slug>/*`
  without a session → login with return-to. A user in multiple orgs gets an org switcher.
- Roles: owner sees everything incl. billing; staff sees dashboard/calls/leads only,
  redacted transcripts, no exports of raw data. Staff may add a number to do-not-call;
  only the owner takes one off (D-1372).
- **Self-serve accounts start restricted (R-11):** calling is gated until the business is
  KYC-verified and the owner has accepted the no-cold-calls pledge. Platform-fixed calling
  hours and DNC scrub on every dispatch path apply to both motions and are not
  user-editable. There is **no manual review of the first campaign** (D-783, founder,
  15 Oct 2026, superseding D-51): once those gates pass, a self-serve or trial account's
  campaigns launch without a person at WHYB Voice reading them.
  - As built (D-47), the verification is of the **business**, not of a number:
    `kyc_records` holds one row per tenant and the dial gate refuses a `self_serve`/`trial`
    tenant with `kyc_missing`/`kyc_not_verified`. It is not what gets them a number — they
    buy that from their own operator, who runs its own KYC first — and our record exists so
    our gate is not looser than the carrier's. Inbound answering is never gated.
  - The D-51 manual-review hold (`first_campaign_reviews`) was removed by D-783. The
    table is kept, unread and unwritten, until a later release drops it (hard rule 8).

## 3. Inbound Call Lifecycle

The call runs on the engine the agent is on: our own call loop in production (`ENGINE=pipecat`,
`apps/voice-worker`, on Plivo, or Exotel where Plivo cannot serve a client), or Bolna, the backup
(D-1097, D-1125; what works on each is
`docs/ENGINE-PARITY.md`). On both, the call runs on our own keys: Sarvam hears
(on our own loop Plivo's Mayna once switched on, D-1173), our Gemini
answers, and the voice is Sarvam's (Clear) or Cartesia's (Studio). The number is attached to
the agent by us, and the number answers with the agent it is attached to.

caller dials the client's number → the engine answers with the published agent →
1. **Knowing the caller.** Before the agent answers, the engine asks our caller lookup
   (`worker/engine_lookups.py`, D-716): Bolna GETs `/v1/worker/engine-lookups/bolna` with the
   bearer token every agent we publish there carries; our own loop asks in-process. The
   answer, within `ANSWER_BUDGET_S`, is our CRM's variables for that tenant and today's IST
   date, or no caller values, and the call goes ahead either way.
2. **Opening.** The agent's first words are, verbatim: the script's opening
   line, then the notices switched on (`compose_first_utterance` through
   `join_first_words`, D-669, D-708, D-861). Where the AI sentence introduces the agent
   (Telugu and Hindi, D-865) and its switch is on, the order is the language's salutation,
   "I am {name} from {business}, an AI assistant", the opening line with any greeting at its
   start dropped, then the other notices. The notices and the opening line are separate
   things: the two switches decide only whether the AI disclosure and the recording notice
   are said, never whether the opening line is said. A new agent volunteers neither notice (both toggles
   default OFF since D-669); a client switches either on per agent (D-163). With both
   notices off the greeting is the opening line alone; an outbound call's `purpose` is the
   same words with the call's `{{variables}}` filled in. The instructions, business facts
   included, are `compose_engine_prompt`'s. Whatever the toggles say, the agent answers truthfully when a
   caller asks whether it is an AI or whether the call is recorded (hard rule 5): the
   truthful-answer floor and `CONFIDENTIALITY_RULE` are in the prompt and are read back at
   publish and by the drift sweep.
3. **Conversation.** The agent answers from the client's knowledge, which every one of its
   agents asks through the `search_knowledge` tool against our own store
   (`worker/in_call_knowledge.py`, D-689). Unknown or out-of-scope questions (T4): the agent
   says it does not know, offers a call-back, and the call is tagged. Its in-call actions
   (opt-out, call-back, call-back cancel, hand-over, knowledge search) reach the api at
   `/v1/worker/engine-actions/{engine}/{tool}` with the agent's own secret header
   (`worker/engine_actions.py`), each run once per call and arguments (D-736). The client's own
   integrations (booking, WhatsApp, payment link, CRM, their API) run as the call's campaign or
   line set them: allowed for the agent, on for that job, its own settings over the shared ones
   (`actions/jobs.py`, D-1178); a call of neither uses the shared set-up. A hand-over
   on Bolna is its transfer tool; on our own loop the carrier moves the call
   (`docs/ENGINE-PARITY.md`, "Hand-over to a person"). There a caller who asks for a person has the
   people who take calls rung one after another while the business is open; an urgent one, through a
   second tool (`connect_urgent_caller`, D-1380), has everybody chosen for it rung at once, day and
   night if the owner said so. Nobody picks up: the caller is back with the agent on the same call,
   and for an urgent one the team is told at once to ring them, with no call-back by the agent.
4. **After the hangup.** Bolna's webhooks are unsigned: voice-runtime `/hooks/v1/engine/bolna`
   accepts one only when the secret in the address we gave matches and it comes from Bolna's
   published sending addresses (`engine_intake.py`), and treats its body as a hint. It
   dedupes in the inbox, acks under 500 ms and queues the work (hard rule 3); the worker
   reads the call back from Bolna by its id. Our own loop reports its calls itself, and its
   carrier's callbacks land on `carrier_routes.py` with a `callback_key` in the address. A
   delivery is the call's record only when it is content-final (`workers/engine_delivery.py`,
   D-848); an answered call with talk time but no turns waits on the retry ladder, then
   settles with the alarm `engine_call_answered_without_transcript`. The worker writes the
   call row and the transcript (redacted as on every engine), runs our extraction, CRM and
   leads, meters the minutes at the operator-attested rate in 30-second pulses (hard rule
   7), debits the wallet at the client rung the publish stamped, and fans out the client
   webhooks.
5. **The recording.** The pipeline's first step copies the engine's recording into our
   `recordings/` under the fetch rules of that engine (`engine/recording_source.py`), sets
   `calls.recording_url` and fans out `call.recording_ready` to endpoints opted into
   recording links (WEBHOOKS §1). Our copy is kept 90 days (`workers/retention.py`, seeded
   `recording` policy). Bolna's own copy follows its retention; an erasure asks Bolna to
   delete it (§9).
6. **Reconciliation.** A webhook can be lost, so a sweep reads the engine's calls we have
   not settled (`workers/pipeline.reconcile_executions`); on Bolna the execution list is what
   finds a call whose deliveries were all lost.
7. SLO: lead + summary visible in client dashboard < 2 min after hangup.

After-hours: agent runs 24/7 by default; "after_hours" flag set from business_hours →
dashboard "after-hours captured" metric; escalation rules can differ after hours. On a day open
twice the time between the two openings is after hours: nobody is put through and nothing is
booked in it. Calls we place run through it, from the first opening to the last closing.
Closed account: closing an account detaches every number from its agent
(`agents/lifecycle.release_account_numbers`) and the undo re-attaches them (D-671, §9). A
rented number is held (D-860, §9): detached, charged nothing, and released before its next
renewal unless the account is reopened first.
Repeat callers: what the agent knows about a caller reaches it at call start through the
lookup in step 1, never mid-call.

## 4. Instant Lead Callback (Webhook-in → Outbound)

Trigger: Meta Lead Ads / website form / Sheets/Zoho webhook hits our per-client ingest URL.
1. Verify per-endpoint secret; validate mapping → create leads row (source=webhook).
2. Compliance pre-checks: DNC scrub, calling hours, caps, consent provenance flag on the
   form (form must state a call will be made). A lead refused only for the clock —
   `calling_hours`, `platform_maintenance` or `big_red_switch` (`ingest.WINDOW_REFUSALS`)
   — is kept and its call booked as a `scheduled_callbacks` row: the next 09:00 IST, the
   maintenance window's announced end, or one `callbacks.service.RETRY_AFTER` re-check under
   the halt (D-666). The call-back goes through the gate again when it fires; a
   person-level refusal (DNC, consent) books nothing. The ingest answer carries
   `callback_at`.
3. Dial through `agents.service.dispatch_call`, the one dial path: held off while the engine's
   `429` hold-off runs (`engine_rate_limited`), then, under one advisory lock in the intent
   transaction, refused with `carrier_lines_busy` if the outbound pool is full
   (`engine/dial_lines.py`). The agent opens with the lead's context ("you enquired about…").
4. Speed-to-lead metric recorded (form_ts → dial_ts; target < 60s).
5. No-answer → retry policy (respecting hours) → after exhaustion: a WhatsApp from the client's own number, when they switched it on (D-1152)
   template + needs_follow_up lead status.

## 5. Bulk Campaign Lifecycle

Draft (CSV upload → dedupe → validation report) → Compliance gate (SEC-COMP §3; launch
button disabled with reasons listed until green) → Schedule/launch →
Running (live progress: dispatched/connected/failed/no-answer; concurrency slider ≤ plan
ceiling; pause/resume) → per-contact retries per policy → Completed (batch analytics:
pickup %, avg duration, interaction level, outcome distribution; leads flowed into CRM).
Mid-campaign safeties: complaint-spike alarm (pause + notify), cap breach ⇒ auto-pause,
big red switch halts all tenants' outbound.

**Scheduled start (`campaigns.schedule`, `apps/api/campaigns/scheduling.py`).** A client
may set a ONE-TIME future start instead of pressing Launch: `POST
/v1/campaigns/{id}/schedule` moves `draft → scheduled` and the dispatch tick fires it.
Three rules, all of them consequences of things stated elsewhere in this document:

- **The compliance gate runs when the schedule FIRES, through the same
  `launch_campaign` the button calls — never at the moment the date was picked.** A
  campaign scheduled on Friday and started on Monday may have crossed a DNC addition, a
  spend cap, a KYC expiry, a withdrawn DLT template or the big red switch; a gate passed
  on Friday proves nothing about Monday (hard rule 5). A start the gate refuses is
  retried each tick for 24 hours, its blocker rules shown on the campaign screen, and
  then returned to `draft` rather than starting late.
- **Starting is not dialling.** A start at 22:00 IST is accepted and makes the campaign
  `running`; `calling_hours` and the per-dial gate then hold every contact until 09:00,
  exactly as they do for a campaign launched by hand at 22:00. The schedule endpoint
  returns `first_dial_not_before` so the client is told which hour that is.
- **Recurrence IS built** (`POST /v1/campaigns/{id}/recurrence`, `campaigns/scheduling.py`
  decision 1), and this line used to say the opposite — which is the reading a client's
  screen and this document disagreed on. The shape is WEEKDAY + TIME (`{"days": [1-7],
  "at": "HH:MM IST"}`), deliberately not RRULE and not day-of-month, because "the 31st of
  every month" has no answer four months a year and a recurrence a client cannot predict
  dials when they did not expect it. Three bounds go with it, each argued at the code: a
  MISSED occurrence is skipped and never caught up (a worker down from Monday to
  Wednesday must not fire three campaigns into one minute); a recurrence whose time of
  day is outside the platform calling window is refused at creation rather than quietly
  reinterpreted; and the `kind` discriminator still REFUSES any value it has no reader
  for, so a schedule shape a future build writes cannot be fired once and look finished.
  The gate runs at every occurrence, through the same `launch_campaign`.

**Concurrency reservation (our dispatcher).** A phone carrier's account counts inbound and
outbound together, so one client's campaign must never starve another's inbound
receptionist, and the reserve is ours to hold (D-663). Bolna's own limit is on outbound calls
only, but its calls can ride our Plivo or Exotel account, so the reserve is taken there too.
The lines are shared by one rule (D-1210, `engine/line_sharing.deal`), worked out from the calls
themselves each time (`engine/line_pool.read_pool`):

1. **What there is.** The setting named after the acting engine, `bolna_max_concurrent_calls` or
   `pipecat_max_concurrent_calls` (the fake engine uses `carrier_concurrency`; OPERATIONS §2 gate
   E-10), and beside it Plivo's own limit, `plivo_max_concurrent_calls`, each against its own
   count. Plivo counts phone lines, so a caller put through to a person is two, and so is a caller
   the business's own phone is rung for (`relayed_calls`).
2. **What is kept for callers.** `inbound_reserved_lines` (unset: `max(1, ceil(lines ×
   inbound_reserve_ratio))`), or what our busiest hour of four weeks needs if that is more, up to
   half of the lines (`workers/line_reserve`), and always one more than the callers on now. A caller
   is never refused for the sake of anybody's guarantee.
3. **Who gets the rest.** Every client is given `client_lines_guaranteed` (2) calls at once first,
   whoever waited longest first; then the lines left go one at a time to whoever has the fewest on,
   up to `client_lines_most` (10), or the client's own number (`organizations.call_lines`), its
   plan's `concurrency_ceiling` and its share of our loop. Calls in and out count together. No call
   is ever cut: a client over its share is given no more until the others catch up.
4. **Its campaigns.** The oldest first, each up to its slider.

The dispatch pass budgets with it, and every dial asks it again inside its intent transaction
(`agents.service.dispatch_call`) under one advisory lock, which covers the dials the pass does not
make (the "call this lead" button, lead ingest, call-backs): `carrier_lines_busy` when no line is
free or the free ones are others' turn, `call_lines_busy` at the client's own most. The call row's
status is the hold, so nothing has to release a line; a Redis counting semaphore was rejected
because a lost release leaks a line until a TTL.

**A line that frees is filled within about a second.** Word that a call is over (`workers/
voice_calls.apply_event`, our loop's report, the pipeline on another engine, the sweeps) asks for a
pass (`engine/line_events.ask_for_refill`): one job for each second, the tick's own pass under the
tick's own lease (`workers/line_refill`). The tick every thirty seconds is the safety net.

**When the phone company says no.** Plivo's 403 at the dial and its hang-up cause 5030 for a dial
it had queued give the person's try back, free the line and stop every new dial for ten seconds. A
second refusal within ten minutes below our setting makes the count it refused at the number worked
to for fifteen minutes, and tells an operator both (`engine/line_capacity`). Every five minutes
Plivo's own lists of live and queued calls are set beside ours (`workers/line_truth`): a call it no
longer has is ended the way its callback would have, and lines only it knows of are left free. A
`429` from the engine holds every dial off for its `Retry-After` (`start_dial_backoff`, at most 15
minutes), account-wide.

**When it takes a dial and does not place it (D-1265).** An empty balance (hang-up cause 1010) holds
every dial for five minutes; any other refusal about our account or the calling number holds only
the campaign that met it. A number no phone has (2000, 3050, 3120) is rung once: the person ends as
failed with no message sent, and a Follow-up goes on as not reached.

**When people pick up to silence (D-1265).** Two calls in a row that somebody was on for five
seconds and our loop never took hold every dial for five minutes; then one goes out at a time until
a call is taken (`engine/outage.note_call_untaken`).

**How fast, and when it ends.** The campaign's page says how many calls at once it has and can have
now, and why not more (`campaigns/speed`), and when it will be over with a range
(`campaigns/finish`): a worker runs the rest of the campaign two hundred times from how calls like
its own have gone (`campaigns/finish_sim`), leaning on the client's, the same kind of business's
and everybody's calls while its own are few. Too little to go on is said as `learning`. Each first
estimate is kept with when the campaign really ended, and the range is said as wide as it has to be
for eight in ten to fall inside it.

**The client's campaign controls, results and reasoned pauses (D-773).** The Campaigns page
lives at real addresses: `/c/{slug}/campaigns` (paged list, status filter, search),
`/campaigns/new`, `/campaigns/{id}` and `/campaigns/{id}/edit`.

- **Controls.** A draft is edited (`PATCH`), has never-tried people removed, or is deleted
  (kept as `cancelled` when calls or evidence rows name it). Stop moves running, paused or
  scheduled to `cancelled` and drops the repeat; nobody else on the list is called.
  Duplicate makes a new draft from the settings, optionally with the people never reached
  (finished or stopped campaigns only). People come from a CSV or paste, or from CRM leads
  picked by stage, source and date; the server reads the numbers.
- **Results.** Each person's outcome is read from the contact and its last call (connected,
  no answer, busy, voicemail, failed, do not call, calling, not called), with tries used and
  the next try. A call-back booked on a campaign call belongs to that campaign (D-905).
  The breakdowns count PEOPLE, not calls (D-913, `campaigns/results._LATEST_ANSWERED_SQL`):
  each campaign contact once, by their latest answered call, for the campaign's own outcomes,
  outcome tags, sentiment and each choice field (read through that call's lead, so an
  owner's correction counts), plus `people_answered`; opt-outs count people. Calls,
  connected calls, talk time, average call and the credit spent stay totals over every
  call, call-backs included. A contact's dial outcome stays its own, so an unanswered
  call-back does not turn a reached person into "No answer".
- **Call-backs follow their campaign (D-914).** While the campaign is paused, for any
  reason, the tick marks its waiting call-backs held
  (`callbacks.service.hold_for_paused_campaigns`, rule `campaign_paused`, "On hold while its
  campaign is paused…"); they are never claimed or expired while held. Once it runs again,
  `release_resumed` makes each due at the first moment at or after its promised time that
  the campaign's calling hours allow, and the two-hour grace counts from there
  (`scheduled_callbacks.grace_from`); the dial gate still checks DNC, credit and the halt.
  Stopping the campaign calls its waiting call-backs off in the same transaction
  (`controls.stop_campaign`, "Its campaign was stopped.", audit `callbacks.called_off`), and
  the tick does the same for a campaign cancelled by any other path. Archiving it, whatever
  its status, calls them off the same way (`archive.archive_campaign`, "Its campaign was
  archived.", D-1218): `call_backs_waiting` on the campaign and Pip's card say how many before
  the owner confirms, and Restore does not bring them back. Call-backs outside any campaign are
  untouched, and so is one a person booked for a lead; the Call-backs page shows "On hold".
- **Retries.** 1 to the console's `campaign_max_retry_attempts` (3) tries per person and the gap before each, chosen per campaign.
- **Everyone once first (D-1315).** The dialler claims people never called before anybody's
  second try. When nobody is left uncalled, `campaigns.first_round_at` is set and the owner is told
  by bell, email and WhatsApp what came of it (`notifications/campaign_round`,
  `workers/campaign_round`); the campaign goes on until everyone is reached or out of tries.
  People added later do not send it again, and a start with people never called has a round of its own.
- **Automatic pauses say why.** A paused campaign carries `pause_reason`: a person,
  maintenance, the healer, a complaint spike, out of credit, or the spending cap. The
  dispatcher pauses a running campaign at the spending cap or out of credit before it
  claims anyone. A top-up that crosses zero resumes `out_of_credit` campaigns by itself;
  a spending-cap pause waits for the client to press Resume. A complaint-spike pause
  shows the opt-outs in the ledger's redacted words, and Resume is refused until the
  client confirms they reviewed them.
- **Running but not calling.** A running campaign the gate would refuse shows "Not
  calling" with each reason and its fix (`campaigns.service.not_calling_reasons`), and one
  outside its hours says it is waiting for them. "Up to N at once" is the slider under the
  plan ceiling and the line pool (`effective_concurrency`).

## 6. Post-Call Pipeline (worker jobs, keyed by call_id, idempotent)

fetch_recording → redact_transcript → meter_usage(write unit rows + update spend_state) →
extract(schema) → upsert_lead(+repeat-caller flag on phone match) → notify(the hot-lead list,
D-841, D-967: a call whose business outcome moves the lead to hot, or that the agent's own rule
picks ⇒ the owner (email, WhatsApp once opted in) and every confirmed team address, within
2 min, once per person per channel per call) →
resolve_campaign_contact → outbound_sync(call.completed via the outbox, D-23) →
language_pass(its own job, D-931).
The charge comes before the reading, because a reading that fails every time must not leave the
call unbilled; a charge that fails is tried again and costs the client neither the lead nor the
alert. A call whose last step never ran is found by the reconciliation sweeps
(`pipeline.UNFINISHED_SQL`) and run again.
The pipeline starts by copying the engine's recording into our storage, beside the
lead stages; resolve_campaign_contact and everything after it wait for the copy
(`engine/recording_source.py`, §3 step 5).

**The lead first, the English after (D-931).** The summaries are stored as the engine and
the extraction wrote them (`pipeline._record_reading`, no model round trip): a call whose
only summary is in its own language (or romanised) shows that one at once, with
"Translating…" under it. The outcome, the business outcome, the lead's move, the hot-lead
and team alerts, the after-call actions and `call.completed` are all decided from the
extraction and never wait on a translation. The last step in the pipeline's final
transaction (`queue_language_pass`) queues `translate_call_job` (payer `pipeline`,
absorbed) once per call and owed work; it writes English for the turns and whichever
summary the call lacks, draws a headline from a newly written English summary when the
model gave none, and its row update reaches open screens through the `calls` live note.
Per consumer: the hot-lead email and the team alert go out at once and carry the
own-language summary when the English is not written yet; a `call.completed` that went out
with no summary is followed by ONE `call.updated` carrying it when the English lands (a
Sheet gets a second row, as for D-841); after-call actions read the extracted fields only.
A provider failure is retried at 30 s and 120 s; after the third the call stays `failed`
with its own-language summary ("No English yet", "Try again"), the hourly backfill tries it
once more, and `call_language_pass_exhausted` is an `attention` row, never a mail.

**In the language the account reads (D-1221).** `organizations.notes_language` is English until
the owner chooses another on Settings. On an English account, a call held in another language has
its text details read twice in the one request: in the caller's own words, which the checks
compare with the call, and in English, which `call_notes.in_english` puts in last, so the lead,
the alerts and `call.completed` carry English from the start. What that request could not give is
owed to the notes pass (`call_notes.settle_notes`), which the language pass's job runs after it,
or a job of its own (`notes_only`): another language's summary, headline, next step, goal reason
and moment names, and any detail still in the caller's words. A provider failure is retried on
the same ladder, then left to the hourly backfill, which also finds every call of the last 30 days
whose notes are not in the account's language now. Per consumer: on an account that does not read
English the alerts and `call.completed` go out at once in English and one `call.updated` follows;
the backfill sends nothing. A message to the caller, the details an agent is told before ringing,
filters and Follow-up conditions read the caller's own words (`crm/note_language.said_first`).

**What a call came to (D-836).** Two readings, stored side by side. `calls.outcome_tag` is
decided from facts (`crm/outcomes.derive_outcome`: missed, call_back_booked, transferred,
needs_you, hung_up_early, else the model's hint, usually answered) and is the same for every
business. A hint of hung_up_early stands only up to `hung_up_early_max_answers` answers (3). `calls.business_outcome` (+ its label) is the extraction model's pick from THAT
campaign's or line's own outcomes (D-1226), listed in the same extraction request (`build_extraction_prompt(...,
outcomes=)`, still the first pass on Sarvam): a shop's "Wants to buy", a garage's "Wants a
pickup booked". Each own outcome moves the lead up the after-call ladder to its
`lead_status` (contacted, interested or hot; never won or lost) through the same CAS as the
rules (`pipeline.after_call_status`). Screens show the fact first, the agent's outcome when
the fact is only "answered" or unknown, and the agent's outcome beside a fact on the call
page. A job's outcomes are drafted ONCE by AI from the business details and its script
(`workers/business_outcomes_draft`, queued when its script is saved or by its next call, on the
AI allowance or absorbed for a trial) and edited by the owner on Settings, Lead details; until
then the neutral starting set is offered.
**A failed reading is read again (D-841).** A provider failure in the extraction is
stored as `call_extractions.errors._model` so the call, lead and metering still land;
`workers/extraction_reread` then reads that call again from the transcript we stored, at
most `REREAD_MAX_ATTEMPTS` (3) times, 30 minutes apart, within 24 hours of the call, each
attempt claimed by CAS on `call_extractions.reread_attempts`. It re-runs only the
extraction, summary, outcomes, lead and hot alert (no recording copy, transcript write,
metering or `call.completed`); a changed outcome, or a summary or details `call.completed`
could not carry, sends the client's CRM `call.updated`. A
reading whose re-reads are spent leaves `postcall_pipeline_stalled` and is named by
`extraction_reread_exhausted` instead (D-857). A reading the provider gave
nobody (`_model: KeyRefused`, our key refused, D-1150; `ServiceAway`, the provider failing whoever
asks) spends no try and is read again for three days, whenever the provider answers. Still unread
after that, it ends as one whose tries are spent does: what waited for the reading is released and
the same alarm names it.

**The call's timeline is fetched separately (D-902, D-924).** For a call with answered
turns the pipeline queues `fetch_call_timeline` (`workers/call_timeline.py`) a minute
later, as its own job so waiting never holds back the transcript, lead or minutes. The
platform answers "no timeline" alike for one not written yet and one that will never come,
so an empty answer is retried on a ladder, never stored, until the call's final report has
landed; after that the first empty answer is final and `calls.engine_timeline` stays NULL.
Operators see the per-turn split ("Where the wait goes", step medians by turn detection);
clients see the typical wait for an answer and how many replies looked up their
information.

**Who hears about hot leads (D-904, D-967).** One list per account, on Settings → Alerts: the
owner (email to the account email, always; WhatsApp once they opt in) and the team addresses,
each verified once by a code. Which calls alert after they end is each campaign's and Inbound
line's own rule (`campaigns.team_alert_rule`, `inbound_lines.team_alert_rule`, D-1040): its
job's own outcomes and "What it notes" answers, exactly as ticked, every positive outcome
until the owner saves; a call with no job alerts only when the team was told during it.
Telling the team during the call is the agent's switch (`team_alert_rules.in_call`), carried by
every engine agent its campaigns and lines hold. Every trigger (post-call step 6, the in-call `tell_the_team` action,
a Follow-up's `tell_team` step) goes through `team_alerts/service.tell_everyone`: one
`team_alerts` row per (call, address) and one owner job per (lead, call), both through the
outbox, so each person hears once per channel per call. The in-call action tells the team at
once and the owner after the call, once there is a lead. An owner address that is also a team
address told about the call is skipped on that channel (`team_covers`). `workers/team_alerts.py`
sends a team alert by email, or on WhatsApp through the client's own connection, retries on the
hot-lead ladder and alarms when the ladder is spent; the owner's go through
`workers/notifications.py` and `workers/whatsapp.py`.

Where a call's results go is the call's campaign's or line's choice (D-1178): each destination is
for every call, or only for those that chose it, and either may be switched for one job
(`integrations/job_destinations.py`).

`embed_if_resolved(call corpus)` is M3, NOT in the shipped pipeline
(`apps/workers/pipeline.py` stops at outbound sync).
Retry budget of a job: **3 attempts**, `WORKER_MAX_TRIES` in `apps/api/core/queue.py`. The
ingest job, the one that copies the recording, waits **30s then 120s** (`RETRY_BACKOFF_S` in
`apps/workers/pipeline.py`, one entry shorter than the budget because the last attempt has
nothing after it). A delivery to a client's own system (webhook, LeadSquared, Google Sheet) has
its own schedule: 8 attempts over about 27½ hours (`integrations/service.WEBHOOK_RETRY_SCHEDULE`).
**Not everything is retried**: transport failures, 5xx, 408, 425 and
429 get the ladder, while any other 4xx is a verdict on the request — it stops on the
first attempt and is recorded `rejected {code}`, because retrying a 400 three times
only delays the verdict and triples load on an unhappy host. DLQ + Sentry alert on
exhaustion; pipeline lag dashboard.

A worker only gets a retry by raising `arq.Retry` — under arq 0.28 a plain `raise`
finishes the job on the first attempt, so `max_tries` counts nothing for it.

> ⚠ **The arq trap, kept here because it bit us once.** In arq 0.28 `max_tries` only
> bounds jobs that raise `arq.Retry`/`RetryJob`; a job that raises a plain exception is
> terminal on its FIRST attempt. For a while no job in `apps/workers` raised `arq.Retry`,
> so `raise` meant "give up", the `attempt >= MAX_ATTEMPTS` branch in
> `deliver_outbound_webhook` was dead code, and `outbound_webhook_exhausted` could not
> fire in production — a client's broken integration would go silently stale. The
> delivery worker and the recording copy now raise `Retry(defer=...)`, which is also
> where the backoff lives. Anything NEW that wants a retry must do the same; a plain
> `raise` is a deliberate "this is permanent", not a retry.

## 7. Knowledge Update Flow (client-initiated)

Client (owner, or staff the owner lets curate) pastes text → chunk → approved on
submission, with no human step (D-658) → `publish_kb_source` worker job (outbox, same
transaction as the submission) → version bump → our own store (`kb_chunks`) → T0 recompilation → live.
A whole website is one row (`kb_sites`) whose pages are ordinary links, found and chosen by
`read_kb_site` (D-1348, `KNOWLEDGE-READING.md`). Once words are live, `write_kb_digests` says
each source in short from the client's AI allowance (D-1349); one written for investors or
staff asks its owner whether calls may use it, and "no" takes it off calls while it stays
approved and kept.
A document or link takes the same path through `ingest_kb_source`, read first; text a
model read off a photograph is no longer held for the owner's confirmation. A submission
nobody in the account made — a view-as operator's, an intake seed, a NEW version the
re-scrape sweep submits for a changed page an OPERATOR linked — lands `pending_approval`
and waits for an admin (or, for an upload, the account's own confirm). **Approved means
live (D-951): there is no human publish step.** Either approval queues the publish in its
own transaction, the way that kind already publishes (`kb/uploads.approve_and_publish`:
an upload through `ingest_kb_source`, typed text through `publish_kb_source`). A changed page a
MEMBER linked is approved in the linker's name and published the same way ("the client
linked the page, so its updates are theirs"). An automatic publish
never overwrites a later approved version of the same name
(`kb/service.publish_unless_superseded`); an approved version that is not live, whoever
approved it — its publish refused or its job lost — is re-driven by `sweep_kb_uploads`
(the typed arm for text, the stalled-upload arm for an upload; an upload at `error` waits
for a person). The admin publish route stays only as the rollback and repair door.
Rollback = republish an earlier version (the archived row;
eligibility is `approved_at IS NOT NULL`, never the current `status`, or the recovery
path refuses the only rows it exists for).
An operator does it from the client's page, Knowledge to approve, Earlier versions
(`kb/versions.py`): the versions that were live and still hold their words, who made each and
when, and the choice. It is refused for the taught facts, which are changed one by one, and
for an item the client removed. The version put back stands for the item until the client
changes it, or a linked page changes again.

**Two steps that are not in it, and why.**

- **"uploads doc / submits URL" and "parse" on the text route.** `kb.service.submit_source`
  chunks the pasted body and nothing else, and a submission naming `kind="url"` or
  `"file"` is REFUSED by name (`kb_kind_unsupported`). Files and links have their own path:
  `POST /v1/kb/uploads` stores the bytes and `ingest_kb_source` (`workers/kb_ingest.py`,
  D-534) reads them through the conversion lane (`whyb_shared.document_ingest`,
  `workers/document_text.py`, `workers/document_ocr.py`) before publishing.
- **"regression smoke (3 canned questions answered from new content)".** No publish step asks the
  agent anything. `kb_retrieval_logs` has no producer (`apps/api/kb/models.py`), and an owner checks
  an answer by typing to the agent or ringing it. `tests/kb_flow_promises_test.py` fails the day this
  paragraph and the code disagree.

**No engine keeps a copy (D-1097).** `kb/service.publish_source` archives the previous version of the
name and activates this one, writes its chunks to `kb_chunks` (`project_chunks`), takes out of the
company training what Pip wrote from the replaced words (`kb/withdrawn.py`), brings every agent of the
client up to what is live (`hot_facts.refresh_agent`, which republishes only an agent already live and
only when what it carries changed) and gives each agent the `search_knowledge` action while there is
something to find. All of it is one transaction, so a call answers from the old version or the new one
and never from neither. Knowledge that does not all fit in the instructions is ranked by a job
(`recompute_hot_facts`). The English lines and vectors are written by a job the publish queues
(`workers/kb_index`), with the two half-hourly sweeps underneath; until then a passage is found by its
own words and the caller's. During a call the agent asks through `worker/in_call_knowledge.py`.

**A file is never refused for its symbols (D-925) or its script.** Nothing is drawn from the words any
more, so a font has no say in them.

**Retired with the agent's own script (D-997, 16 Nov 2026).** Nothing queues the suggestion
below any more, and the Knowledge page's "Use in call scripts" is gone: an agent has no
Script tab to review a suggestion on, so each one spent AI help on words nobody could see. A
file reaches a script when an Inbound line or campaign picks it as a source; its writer reads
the file's call instructions too (`first_run/documents.document_words`). The worker still
drains a `knowledge` proposal written before the change. The paragraph is kept as history.

**A file added after onboarding suggests a script change for every agent (D-923).** Once
an upload is live, `ingest_kb_source` queues `suggest_scripts_from_document` once per upload
(`agents/script_proposals.SUGGEST_JOB`, deduped on the upload id). The job skips an
onboarding document (its words already wrote the first script, D-918) and a web link, and
otherwise asks `request_knowledge_proposal` for a `knowledge` proposal on every agent of the
client (`agents.script_proposal`, §12). The proposal is an EDIT of the agent's current
script, written from the file's words read the way onboarding reads them
(`workers/first_run.documents_block`: redacted, fenced, 20,000 characters shared by at most
three files), asking for quick facts, and for step, objection and opening-line changes only
where the file changes them. A waiting `knowledge` suggestion from another file is merged
with this one (newest three files kept); a suggestion the owner asked Pip for is never
replaced; an agent whose script is written as one piece is skipped. The Script page names
the file, and quick facts are a row in every suggestion review (`scriptDiff.ts`). A PDF shapes the suggestion once its words are read (D-868). Removing the
file later does not undo a script change already kept.

## 8. Billing Cycle

Nightly rollup usage_events → month-to-date panel (client sees minutes used/remaining +
overage estimate; admin sees cost + margin). Month close: invoice draft (retainer +
overage + one-time lines) → bill of supply, no GST while unregistered (D-659) → send
(manual v1, Razorpay link);
no late invoice pauses anything by itself. A monthly platform fee unpaid
past `platform_fee.GRACE_PERIOD` (7 days) pauses outbound and leaves inbound up; caps are always
independent of billing status. A client-bought number's rental is a "Phone number rental"
line at the price frozen at purchase, one per number and period, written to
`one_time_charges` by the purchase and the daily renewal job (D-665); there is no monthly
invoice job, because invoices are derived on read.

This is the MANAGED motion. Prepaid credit — packs, lots, per-lot rates and the FIFO debit
— is §11, and no account is on both.

## 9. Offboarding / Deletion

Client churns: export bundle (leads CSV, transcripts redacted, recordings zip via
presigned) → retention countdown per policy → deletion_requests execution (our storage +
engine records via adapter) → proof certificate → org status churned; number released or
ported per client wish.

- **An owner closes the account themselves (Terms cl. 11), or an operator does.** Both are
  `tenancy/closing.close_and_tell`: the same 30 days, the same email to every owner, the same undo.
  The owner's page is `/c/{slug}/settings/close-account` (`tenancy/closure_routes.py`): an owner
  only, never a view-as session or Pip, the business's name typed, and a code emailed to them for
  exactly this. The audit row names them, and the email tells every owner that one of them did it.
- **Closed for abuse.** An operator's tick on the closing, or a button on the closing page of an
  account closed already (an owner may have closed it first), keeps its owners' logins and email
  addresses from opening a new account: by the emailed code, by Google, with a login they still
  have, or by an invitation to be an owner. They are told so only once they have proved the
  address, and to contact us. Being invited as staff is not refused. It outlives the erasure, and
  ends when an operator lifts it or reopens the account (`tenancy/signup_blocks.py`).
- **A stopped client's rented numbers are held, then released (D-860).** Stopped = the
  account closed, or the prepaid wallet below zero for `number_hold_after_negative_days`
  (console, default 7, proposed and not confirmed by the founder). Each number we rent for
  it is detached (nobody answers it, nobody calls out on it), charged no rent
  (`workers/number_rental._RENEWING` skips it), and released with `?confirm=release`
  24 hours before the earliest instant its next monthly rent could fall, never more than
  30 days after the hold began (`campaigns/number_holds.release_instant`). The owner is
  emailed at the hold, three days before the release when the hold is at least five days
  long, and at the release. A top-up back to zero or more, or the account reopened, ends
  the hold and the number answers on the agent it was on. There is no cool-off after the
  release. While credit held for a payment dispute the client's bank has not decided is all
  that keeps the wallet below zero, the client is not stopped: the number is kept, we pay
  its rent, and a lost dispute starts the days from the decision (D-1220). The hold job is `workers/number_holds.py` (outbox per
  tenant, hourly sweep); runbook `runbooks/number-holds.md`.

- **The countdown really does keep running.** `apply_retention` is deliberately
  unfiltered on `organizations.status` AND on `deleted_at`, so an offboarded client's
  recordings and leads age out on exactly the schedule their policies name. The obvious
  "skip dead tenants" optimisation would stop the sweep for the one account whose data
  MUST expire; both halves are pinned (`tests/tenant_birth_test.py` through the real
  `churned` transition, `tests/pipeline_audit_test.py` for the soft-deleted case).
- **A closing can be undone until the erasure has run (D-538).** `core/auth.py` excludes a
  churned org from every membership resolution, the dial gate refuses it as `account_closed`,
  and the status switch has no way out of `churned`; the one door back is the undo on the
  client's Closure page (`tenancy/closure.restore_account`). It cannot bring back a number given
  up meanwhile or the approval for automatic top-ups, and the email that says the account is
  open again names both. Its running campaigns and live Follow-ups come back paused, a campaign
  waiting for its day comes back as a draft, the calls about bookings are switched off where the
  account keeps any, every other call that was waiting is ended as not made and stands on
  Call-backs with Call now beside it, and none of our own jobs resumes any of them; the owner does, and the same email says where (`tenancy/reopened.py`). Incoming calls are
  answered at once. An erased client is a 404 on the status switch rather than a 409: it is
  not a client any more, and coming back is a new account.
- **A closed account stops answering (D-671).** The close detaches every number from its
  agent (`agents/lifecycle.release_account_numbers`) and the undo re-attaches
  the ones not yet given up (D-860, above). A detach that fails
  alarms per number (`engine_inbound_binding_failed`) and does not undo the close.
- **`organizations.deleted_at` is written by the tenant erasure, and by nothing else**
  (D-122). `POST /v1/admin/tenants/{id}/erasure` — admin realm, superadmin, step-up
  confirmed and bound to the tenant — files a `tenant_erasure_requests` row and queues
  `execute_tenant_erasure` in one transaction; the worker strips every call, turn,
  extraction, lead and delivered CRM body the tenant holds, destroys the recording bytes
  past the TRAI floor and schedules the rest in `recording_erasure_holds`, and marks the
  organisation deleted LAST, in the same transaction as the certificate. The account must
  already be `churned`: `deleted_at IS NOT NULL => status = 'churned'` is what lets the
  readers above filter on different columns and still agree, and
  `ck_organizations_deleted_implies_churned` is what holds it. It is NOT a
  `deletion_requests` row — that table is one data principal's DPDP §12 right, keyed by a
  phone number and surfaced in the client realm; this is the client organisation's
  instruction under DPDP §8, covering every subject at once. What it does not erase is
  stated in the certificate rather than hidden: the append-only ledgers, DNC entries, the
  knowledge base, the client's own users and memberships, and engine-side copies
  (`compliance/tenant_erasure.TENANT_ERASURE_LIMITATIONS`).
- **The voice platform's copy is deleted by request.** Bolna documents no per-call deletion
  we may call (OPERATIONS §2 gate E-4), so an erasure opens a `voice_engine_manual` task for
  its Bolna calls (a tenant erasure for all of the client's, with its agents), and the
  erasure job writes once to Bolna's published support address with Bolna's own ids and
  nothing else (D-1108, `workers/engine_erasure_requests.py`). The task is done only when an
  operator records Bolna's written answer (`compliance/processor_erasure.record_answer`);
  it is overdue after 30 days. Our own copies are always erased by us. On our own loop the
  vendor holding the call is the carrier: a `telephony` processor-erasure task is opened for
  an erased call that carries a carrier call id (`runbooks/processor-erasure.md`). Calls of
  the engine retired by D-1124 stay in our records and are erased there like any other;
  nothing is sent to that vendor about them.
- **A completed tenant erasure releases the account's web address (D-954).** In the same
  UPDATE that sets `deleted_at`, the slug becomes `erased-` plus all 32 hex characters
  of the org id, so the old `/c/<slug>` can be given to a new account (the admin wizard or
  signup). The org row and everything else on it stay, because the ledgers reference it. The
  certificate's `organizations` action names the address it released. The old address no
  longer reaches the erased account: it is 404 until a new account takes it, and then it is
  that account's. No new account may take a slug starting `erased-`.

## 10. Number Provisioning & DLT Roles (reference)

**No physical SIMs.** A client's numbers are virtual numbers recorded in `phone_numbers`. On
Bolna a number is bought into our Bolna account under the client's own compliance application
(business name, GST number, CIN and GST certificates, sent by our team and accepted by
Bolna), so it is in the client's business name (`campaigns/own_numbers.py`). On our own
loop a number is on our Plivo or Exotel account, each number staying on its own carrier
(D-1112); Plivo takes the client's papers by request, sent by themselves (D-1134), and Exotel's
are recorded by hand (`campaigns/new_number_papers.py`). On Plivo a paying client's papers are filed for its own
sub-account and its numbers bought into it with our main credentials, so one client's papers
never back another's number (D-1126); a free trial's test calls ring from our shared number on
the main account. Where the client cannot buy on its own screen, an operator
adds the number from the admin console (`admin/number_routes.py`). Buying, attaching a number
to an agent, holding and releasing are `campaigns/engine_numbers.py` and
`campaigns/number_accounts.py`.

**What a client pays.** The vendor's monthly price for a number is OUR cost and is never
shown as the client's price (hard rule 7). The client pays our attested monthly price, its
first period collected in the purchase transaction and renewals billed after (D-665; the
price is OPERATIONS §2 gate 26). Releasing is permanent and the current period is not
refunded by us; both screens say so before the button.

**DLT (D-692, partly superseded by D-696 and D-762).** No client DLT and no WHYB Voice
telemarketer registration: outbound needs a verified KYC record (document review or
DigiLocker) and an accepted no-cold-calls pledge, on every tier, and inbound is never gated.
A document review is decided by an operator (`/admin/kyc-reviews`); the client's owners and
billing address are emailed the decision (rejected: the reason and a button back to Verify
your business), and a review waiting more than 24 hours raises `kyc_review_overdue` (D-932).
The DLT tables, columns and functions stay (hard rule 8). Who is the DLT telemarketer and the
principal entity of record for a number on Bolna or on our own carrier account is not
established (OPERATIONS §2 gate E-7). `docs/evidence/dlt-roles-and-operating-model-2026-09-18.md` carries
the regulatory reading behind the earlier role model (the KYC-versus-DLT distinction, and
the open question of where a Telemarketer ID attaches to a voice call). Two facts from TRAI's
own text still bind whatever the vendor answers: **1600xx is restricted to
RBI/SEBI/IRDAI/PFRDA-regulated entities and government** (TRAI clarification, 10 July 2026),
so ordinary SMB clients cannot have it; and a PE registration's ₹5,900 is **₹5,000 + 18% GST**
(`docs/LEGAL-SURFACE.md:1284`).

**One number set per client — mandatory**, because: (a) the inbound number IS the client's
public line; (b) a number is issued to one business identity, the client's own; (c)
tenancy, routing and analytics assume it.

**Existing business numbers:** default answer is call-forwarding from the client's known
number to the agent's number (zero disruption, day-one). Porting is a later, weeks-long
option — never inside onboarding.

## 11. Buying Credit and Paying for a Call (prepaid wallet, per-lot rates)

Trigger: a self-serve client's wallet is low, or is empty at signup. This is the flow
§8's monthly cycle does NOT cover — §8 is the managed motion's retainer, overage and
invoice; this is prepaid credit, and the two never meet on one account.

**The one sentence to hold on to: a credit is ₹1, but a MINUTE has a
price, and that price belongs to the PURCHASE rather than to the account.** The purchase also
carries its term (D-840, on since D-897, Terms 6.1 revision 19): credit bought from 27 Oct 2026
lasts `credit_pack_expiry_months` (12) from the day it is credited, the buy screen states the term and the date
(`credit_lapses_on_if_bought_now` on the pack card), the billing page shows each purchase's
lapse date, the owner is emailed 30 days before, and the hourly expiry job then lapses what is
left. Credit bought before then, grants and operator overrides never lapse. Every pack sells a
minute at the same price (D-1182), and there are two prices,
because the voice tier is chosen per agent (D-547,
`docs/PLAN-CREDIT-LOTS-AND-VOICE-TIERS.md`). What carries the pair is the **lot** each
purchase opens (DATA-MODEL §8 `credit_lots`).

### The card

D-728 (founder, 11 Oct 2026), and D-1182 (23 Dec 2026): one price on every pack, enforced.
The ops console records one Clear price and one Studio price, and the newest card recorded there
is the one in force (`billing/list_rates`). Until one is, it is the table below,
`billing/credit_packs.PACK_CATALOGUE`; BRD §6.1 carries the decision and the cost behind it.

| Pack | Amount | Clear ₹/min | Studio ₹/min |
|---|---|---|---|
| `starter` | ₹2,000 | 4.50 | 6.00 |
| `growth` | ₹5,000 | 4.50 | 6.00 |
| `scale` | ₹10,000 | 4.50 | 6.00 |
| `plus` | ₹15,000 | 4.50 | 6.00 |
| `pro` | ₹25,000 | 4.50 | 6.00 |
| `max` | ₹50,000 | 4.50 | 6.00 |

A **free amount** (any top-up ≥ the console's `wallet_topup_min_inr`), an operator grant, trial credit and any legacy
bonus row take the same two prices.

**One client's own price (D-1183).** An operator can type a lower Clear and Studio price for one
client on admin Credits (`/v1/admin/tenants/{id}/client-price`). `service.rate_card_at` answers
it for everything that client buys or is given, for their estimates and their own price list, and
they pay the lower of it and the standard price on each voice. Credit they already hold keeps its
price unless the operator includes it, which can only lower it.

### Buying

1. **Pick.** `GET /v1/billing/topups/packs` (and the unauthenticated `GET
   /v1/public/rate-card`) serve the card above; the top-up screen shows **both** rates and
   both talk-time figures per pack. There is no "extra credit" column any more, because
   there is no extra credit.
2. **Pay.** Razorpay order → checkout → capture webhook. Unchanged, and the reason it is
   unchanged matters: the payment leg is verified by signature and settled once, and the
   pricing change adds nothing to it. Gate 44 (OPERATIONS §2) is still the first REAL
   payment, and it is money rather than a test.
3. **Credit, then the lot, in ONE transaction.** The capture writes the `topup` ledger row
   through `record_entry` under the tenant's advisory lock, and the lot is opened in the
   same transaction, keyed to that row (`credit_lots.ledger_entry_id` UNIQUE). A ledger row
   with no lot, or a lot with no ledger row, is not a state this system can reach — which
   is what makes the balance and the sum of remaining credits provable against each other.
4. **What the lot freezes.** `clear_inr_per_min` and `studio_inr_per_min`, stamped from
   the card in force at that instant and immutable afterwards by trigger. Raising the card
   later records a NEW card; nothing already sold moves. That is the promise Terms §6.1
   carries, and it is the reason the flow is written this way rather than as a rate on the
   organisation.

### Paying for a call

5. **The call ends** and the post-call pipeline runs (§6). It already knows the billable
   minutes and the agent's rung — stamped at publish on the agent's route
   (`engine_agent_routes.engine_rate_key`), never re-derived from the voice at billing time.
6. **FIFO across lots.** The debit takes the OLDEST open lot first, decrementing under the
   same per-tenant lock the ledger takes, and closes a lot at zero. One `usage` ledger row
   is written per call, idempotent on `(tenant_id, 'usage', call_id)` — a replayed pipeline
   finds the row and consumes nothing a second time.
7. **The row says what it did.** `meta.lots` carries one entry per lot touched —
   `{kind: "call", lot_id, credits, minutes, inr_per_min, voice_tier}` — so the statement
   and the margin panel are re-derivable from the ledger alone, with no price recomputed
   from today's card. A split that bought RUPEES rather than minutes (the dashboard-AI
   block; the language-model surcharge that rides a call's own row) is
   `{kind: "ai_assist", lot_id, credits}` with the three minute-shaped keys ABSENT rather
   than null, so a reader totalling talk time filters `kind == "call"` and cannot add
   money to minutes (DATA-MODEL §8).
8. **What the client sees.** Balance in rupees, unchanged. Runway is now a PAIR — *"about
   N minutes on the Clear voice, M on the Studio voice"* — because one balance divided by
   one rate stopped being a true sentence. Below it, the open lots oldest-first with their
   two rates: *"3,200 credits at ₹4.70 / ₹6.50, then 2,000 at ₹5.00 / ₹8.00"*. A `usage`
   entry in the transactions list expands to its splits, and the usage panel reports the
   month per voice (`clear_minutes` / `studio_minutes` and their charges, read out of
   `meta.lots`).

   ⚠ **NO CLIENT-FACING SURFACE NAMES A VENDOR AS A PRODUCT TIER** (founder, 7 Sep 2026;
   D-679). The two voice qualities are **Clear** (Sarvam's voices) and **Studio**
   (Cartesia's), both on our own keys, defined once in `billing/rates.VOICE_TIER_LABELS`
   and SENT to the browser beside every per-tier figure — a second copy in TypeScript is how
   the two drift and a client meets both names. The fields named below spell the **rung**,
   not a vendor: `voice_tier`, `clear_inr_per_min`, `clear_minutes` are `clear`/`studio`
   (`billing/rates.py::VoiceTier`), and a lot's two rates were named by
   `alembic/versions/f1c40d8b6e93_voice_tiers_named_for_rungs.py`, which refuses against a
   non-empty table because they are frozen at purchase. An auditor reconciles a column
   against an invoice, so a money column must never be named for a supplier that can be
   swapped.

9. **Correcting a purchase.** An operator restating an UNDER-credited payment grows that
   payment's own lot (one bank transfer, one card, one lot). One taking credit BACK restates
   it downwards, flooring `credits_remaining` at zero and leaving any shortfall as overdraft
   — except when the purchase is reversed in FULL, which no lot can express (`credits_total
   > 0` is a CHECK), and which is spent off the FIFO queue at face value instead. A
   compensating credit that reverses a `usage` row has no lot to restate and opens a fresh
   one at the list rates. DATA-MODEL §8 carries the rule; `remove_credit_from_lots` is the
   one door. The client gets one email for each correction of a bank transfer we recorded, down
   or up, with the amount it was and the amount it is (`payment_corrected`, D-1375).

### The two branches that are easy to forget

**A debit that SPLITS across two lots, at two different rates.** A client with 40 credits
left on a lot bought at ₹4.70 a Clear minute and 5,000 on a newer lot at ₹5.00 takes a
12-minute Clear call (an illustration: the D-728 card is flat, so today two lots differ in
rate only when bought under different cards or opened by an operator's override). The
oldest lot pays for 8.51 minutes and empties; the remaining 3.49
minutes are priced at ₹5.00 off the newer lot. One call, one `usage` row, TWO entries in
`meta.lots`, and the totals in the panel are the sum of the splits — never minutes × one
rate. It happens at every lot boundary where two rates differ, and it is the
reason no surface may reconstruct a charge by multiplying.

**A wallet driven NEGATIVE, and how it is repaid.** The dial gate refuses at a balance ≤ 0,
but a call already in progress can outrun the balance, and the wallet is allowed to go
negative rather than cut a live caller off mid-sentence. Those overdraft minutes are priced
at **the rate of the lot that ran out** — the last split's rate, recorded as the last entry
in `meta.lots` — because that is the price the client was last actually buying at, and it
is the reading prepaid telecom already uses. No lot is open while the balance is negative,
and none is opened by the repayment: the next credit-adding entry books
`min(credits, overdraft)` against the debt FIRST, and only the remainder opens a lot at the
new purchase's rates. So a ₹2,000 top-up onto a −₹300 wallet opens a ₹1,700 lot, and the
client is never quietly given ₹2,000 of cheap minutes to pay off a ₹300 hole.
When calls take it more than `calls_past_credit_alarm_inr` (₹600 unless changed in the console)
below zero, our team is mailed once (`calls_past_credit`), and again only after the client has had
credit again (D-1375).

### Failure handling

- Payment captured, lot not opened: cannot happen — one transaction. A capture that fails
  after the ledger write rolls back both, and Razorpay's retry re-drives it against the
  same idempotency key.
- Pipeline retried: the `usage` uniqueness makes the second attempt a no-op. Consumption is
  never idempotent by itself; the ledger row is what makes it so.
- Rate card changed mid-month: closed months and open lots are both untouched by
  construction (D-492). Nothing re-prices.
- **A voice is sold only on an attested price.** A Clear or Studio minute is offered only
  once the engine's minute rate for its rate key is attested (`billing/engine_minutes.
  engine_minute_is_billable`), and a Studio voice also needs the Cartesia price attested and
  our key installed. Until then the picker marks the voice unavailable with its named
  reason — the rule `offerable_models()` already applies to an LLM.
- **A refunded pack takes its bonus back** (D-672): `payments.credit_refund` writes, in the
  refund's transaction, a negative `bonus` row sized so that partial refunds summing to the
  payment take back exactly the bonus, and it may take the balance below zero. Moot for a
  pack bought today: every catalogue pack has `bonus_pct = 0` since D-547.
- **A client-bought number's rental is a wallet debit** (D-665): on the day the number is
  recorded and on each monthly renewal date (`workers/number_rental.renew_number_rentals`),
  at the price frozen at purchase, as its own "Phone number rental" line. A renewal the
  wallet cannot cover still lands as overdraft; an invoiced account gets an invoice line
  instead (§8); a closed account and a period that begins inside a trial are not charged.
- **An automatic recharge captured after it was given up** (D-932): the sweep fails a charge
  Razorpay has not answered in 3 days (`no_answer`). If the money lands later, the capture
  credits the wallet once (the ledger ref is the payment) and moves that same charge row to
  `captured`, so the client's history shows the top-up and the "topped up" email goes once.
- **A disputed payment** (D-699, D-932): the amount is held and outbound pauses while it is
  open. An operator's accept or contest updates the dispute row at once (accept: `lost`;
  contest: `under_review`, the evidence request cleared), with the operator in the audit
  row; Razorpay's later `won`/`lost`/`closed` webhook lands on the same row. When a dispute
  is decided, the account's owners and billing address get one email: won or closed, the
  held amount is back in their credit; lost, it stays removed; with their balance and
  whether outbound is back on.

Owner surfaces: client — `/c/<slug>/billing` (top-up, wallet, lots, transactions);
admin — `/admin/tenants/<id>/credits` (grants, restatements, the audited "sell this lot at
pack X's rates" override) and `/admin/spend` (Clear vs Studio minutes, revenue from the
splits, attributed TTS cost beside the plan fee). A client that closed stays on that page for each
month up to the one it closed in, after its erasure too, from the ledgers that are kept (D-1374).

## 12. Changing an Agent's Script with Pip (D-820)

Pip is the one AI assistant (founder, 18 Oct 2026). The Script page has no AI panel of its
own: its "Let Pip do it" controls prefill Pip's ask box, and the owner presses Ask there.

1. **Ask.** On the Script page, "Let Pip do it" opens a short strip: a field ("What should
   change?"), example requests, and "Let Pip draft the whole script". A hand-written script
   offers "Let Pip turn it into steps" instead, beside the text box too. Each prefills Pip
   with a request about this agent ("Change this agent's script: …"); nothing is sent until
   the owner presses Ask. Pip can be asked the same from any screen, naming the agent.
2. **Pip proposes, the owner confirms the spend.** Pip calls `agent_script_suggest`
   (`copilot/script_actions.py`, confirm tier) with the agent, the mode (`change`, `whole`
   after asking the five owner questions together, or `steps`) and the request. The planner
   refuses what the model can fix (a hand-written script asked for a change, no answers, a
   request still being written) and asks the AI allowance (`require_ai_assist`) before the
   card is shown. The card says it uses the AI allowance and that nothing in the script
   changes until the owner keeps it.
3. **Confirm.** The executor records the request on the agent (`agents.script_proposal`,
   `agents/script_proposals.request_proposal`, with the draft-or-live script it is made
   from) and queues `draft_script_proposal`; the audit row is `agent.script_assist` with
   `via: copilot`. Pip says the suggestion is being written and is reviewed on the Script
   page.
4. **Write.** The job (`workers/script_proposal.py`) claims the request once, writes it with
   `script_assist.draft_script` (edit, whole draft from the answers, or conversion), meters
   it under `script_draft` (a refused paid leg too), and stores it — or a failure note in the
   owner's words. A request discarded or replaced meanwhile is not written back.
5. **Review.** The Script page polls while it is written, then shows the tick-to-keep list
   (`ProposalReview`), listed against the script it was made from so a later edit is never
   offered back. A conversion lists any hand-written lines that fit nowhere and waits until
   they are read. "Add N to my draft" puts the kept parts in the working copy (with Undo) and
   clears the suggestion; Discard clears it. Nothing goes live until "Put it live".

Failure handling: a refusal at the card (allowance used up, AI paused) is relayed by Pip
with its remediation; a refusal or crash in the job is stored as the suggestion's note and
shown with Dismiss; a request still `drafting` after ten minutes reads as failed
(`script_proposals.DRAFTING_STALE_AFTER`). A suggestion that no longer fits (the script was
switched between steps and hand-writing since) offers Dismiss only.

A fourth mode, `knowledge`, is never asked of Pip: it is queued by us when a file added to
the knowledge goes live (D-923, §7) and takes steps 4 and 5 unchanged, with the file's name
on the review. A waiting suggestion the owner asked Pip for is never replaced by one.

Owner surfaces: client — Pip's panel and `/c/<slug>/agents/<id>/script`.

The Test section's fixes follow the same path (D-820): "Let Pip suggest fixes" (or "Let Pip
suggest a fix" on one failed test) prefills Pip; Pip proposes `agent_tests_fix`; confirming
queues the improve job (D-724/D-748). Script fixes become a Pip draft on the agent's Inbound
line or campaign (the one it has, or the one the owner picks), reviewed on that page; facts
are kept one by one in the Training tab (D-1017).

## 13. The Other AI Requests, through Pip (D-821)

Each screen keeps a "Let Pip do it" button that only prefills Pip, and the review of what
comes back. Pip proposes; the person confirms the card; the old button's own function runs.

- **Teach the agents (Knowledge base).** Type it or say it in the teach box (a voice note is
  heard and its words land in the box to check), or attach a photo or file in Pip, which reads
  it. "Let Pip teach it" → `knowledge_teach` → the words are split into facts by the worker
  (nothing taught goes into an agent's script, D-1017) → the facts wait in the teach box (`GET /v1/kb/teach/open`) for the owner to keep; nothing is
  saved before that. Answering a caller's question carries its `gap_id`, which closes it.
- **Draft the lead details (Lead details, custom business).** "Let Pip draft them" →
  `lead_fields_draft` → drafted once → the owner keeps them field by field ("Add N to my
  agents", or "Keep none"); kept fields go onto every agent without details of its own and are
  what a new agent starts with. A draft made automatically after a business-profile save waits
  for the same review.
- **A second reading of a call (call page).** "Let Pip write a second reading" →
  `call_summarise_again` → once confirmed, a fresh summary of the redacted transcript in Pip's
  confirmation, with the fallback disclosure when another model answered; nothing is stored.
  At the allowance ceiling the panel offers the wallet dialog.
- **Make this call a test (call page, D-822).** "Let Pip make this call a test" →
  `call_test_prepare` runs at once (no card, no AI, nothing charged) → the call page's test
  form opens with what the caller said (numbers hidden) and what the person told Pip the agent
  should do → they change anything and press "Save test", or "Discard". Nothing joins the
  agent's tests before Save; Pip's receipt carries an Undo until then. Anyone who may change
  agents (`agents:write`, so staff too) sees the button.
- **Refresh your examples (Business profile, D-827).** "Refresh now" → `business_copy_refresh`
  (owner, `org:manage`) → the allowance is checked at the confirm → the worker writes the
  account's examples again; the screen shows when they were last refreshed.

### 13a. The account's own examples (D-827)

Every client account gets example text written for its business: the placeholders and hints
of the per-trade table (`apps/web/src/lib/verticalExamples.ts`), suggested script steps with
an example line each, an example line for each step of the ready-made starters, caller-detail
suggestions and example questions. Headings and buttons are never generated.

1. **When.** At account creation (`admin/service._write_tenant_root` queues
   `generate_business_copy` through the outbox, for signup and the operator wizard alike);
   on "Refresh now" (Pip) and on an operator's "Write again at our cost"; and by the daily
   check (`sweep_business_copies`) for an account not on a trial whose last look is 15 days
   old, which writes new copy only when the inputs' fingerprint changed.
2. **From what.** The business profile, type, knowledge titles, pinned facts, lead details,
   agents, open knowledge gaps and callers' recent unanswered questions, all redacted. Gemini
   only, with no standby (the inputs include callers' questions; Sarvam ToS s.17.5).
3. **Where it shows.** `useVerticalExamples` lays the copy over the per-trade table key by
   key, so every placeholder screen reads it; the script builder offers the step names,
   example lines and caller-detail ideas; the Knowledge base offers an example question. The
   table answers until the first copy lands. A new agent made from a starter gets the starter
   lines in its empty example lines when its language matches; nothing a person typed is
   ever replaced, because the copy lives in its own row (`business_copies`).
4. **What it costs.** The tokens it used, on the client's AI allowance (`business_copy`), with
   the cached-input split; a trial's first copy and an operator's refresh are ours
   (`business_copy_absorbed`). At the ceiling the run stops (`allowance_used_up`) and the copy
   in use stays. A Gemini failure keeps the copy and raises `business_copy_unavailable`.

### 13b. What is urgent for an agent's callers (D-1380)

An agent whose owner switched urgent calls on rings everybody chosen at once for a caller who
cannot wait. What cannot wait is never written in code: the AI writes it for each agent and its
owner edits it.

1. **When it is judged** (`judge_urgent_calls`, `workers/urgent_judgement`). When the owner first
   opens the setting; when what section 13a's copy is written from changes; after a call that shows
   the line was drawn wrongly (4 below); and by the daily check when the question we ask has
   changed. After a failure the setting asks again only after `urgent_judgement_retry_minutes`.
2. **From what.** The business's own words, facts and hours, the agent's script and jobs, callers'
   recent questions, and what the owner wrote or took off. Redacted, Gemini only, ours to pay for.
   Every sign must quote the owner's words that show it, checked by code; a business with nothing
   urgent gets an empty list and the reason.
3. **Whose list it is.** The owner's signs are never changed and one they took off never comes back
   (`agents/urgent_calls.with_judged_signs`). The agent reads the list on every call as examples, in
   instructions that come after its script, so an older "say the number and end the call" step
   loses to them (`whyb_shared.engine._urgent_section`).
4. **After the call** the reading of where it got to (`workers/step_progress`) also says whether
   somebody urgent was missed. Neither connected nor told the help number: the mistake
   `missed_urgent`. Not connected, told or not: the call reads "Needs you". Connected and not
   urgent: kept for the next judgement, and nobody is told.

Failure handling: refusals the model can fix come back as Pip's sentence; a refusal at
Confirm (allowance used up, AI paused) is shown on the card with the server's remediation; a
failed sort shows in the teach box; a failed lead-details draft offers "Let Pip draft them"
again.

Owner surfaces: client — Pip's panel, `/c/<slug>/knowledge`, `/c/<slug>/settings/lead-details`,
`/c/<slug>/calls/<id>`.

## 14. After the First Payment: the Owner Goes Live (D-859)

1. **The first payment** (top-ups and bank transfers that reach the smallest top-up, in one or
   together, less what was refunded, is disputed or was a wrong entry, D-1214; or an operator
   converting an invoiced account's trial) stamps
   `organizations.first_paid_at`, ends the trial as `converted` and owes the owner the go-live
   guide (`go_live_guides`, `billing/first_payment.py`). The agents stay where they are: every
   client's agents run in our one account on the engine, so nothing moves.
2. **The guide** (`/c/<slug>/go-live`, `GET /v1/go-live`, `go_live/guide.py`): Verify your
   business (the KYC flow, the agreements and the no-cold-calls pledge), Get your number (the
   number purchase flow, or where the client does not buy numbers itself, the new number's
   journey, D-1117), Switch it on (each agent's or line's own switch and its gate reasons).
   Shown to the owner from the `/c` junction until finished or put aside; offered on the
   dashboard until then.
3. **Test calls after payment** ring from the client's own number once the agent holds one
   (D-1020). Before that they ring from the shared trial number (`trial_caller_number`), as a
   trial call does (`agents/trial_calls.py`, `agents/paid_test_calls.py`). Billed like any
   call, capped per day (`trial_daily_call_cap`) and per call (`trial_call_max_seconds`).
4. **A refund or a dispute** on a paid account reverses nothing; an operator is alarmed
   (`paid_account_payment_reversed`) and decides.

Owner surfaces: client — `/c/<slug>/go-live`, the dashboard's test-call card; admin — the
`paid_account_payment_reversed` alarm.

## 15. A Call Mistake, from the Call to its Repair (D-1156)

Trigger: a finished call on the voice engine in use shows a mistake (`call_mistakes`). Every kind
has a repairer, in one map (`apps/api/agents/repair_map.py`); the table below is that map, and a
test fails when the two differ or a new kind has no entry.

1. **On the call.** Our loop stops most kinds before they are spoken (`whyb_shared/speech_stops`).
   What it stops, and what still reached the caller, are counted apart.
2. **In the script.** Where a script line can cause it, Pip rewrites that line on the Inbound line
   or campaign the call was on and saves it (`call_mistake_fix`; charged to the client's AI
   allowance, D-985). No line causes it, or the rewrite does not clear it: it is handed on to 4,
   never closed with nothing done. Only an opening or its notices cause it: our team's, because no
   repair changes those.
3. **A question for the owner.** Where the agent told a caller something its facts do not hold, the
   caller's question joins the owner's Questions to answer.
4. **In the agent's own call rules** (`speech_habit_fix`, hourly, from the first call that shows
   it). The moment is replayed on the agent's own model, redacted, several times with the rules it
   has and several with one more. The rule goes in only when the mistake is clearly rarer than luck
   explains, no other mistake is commoner, moments the agent got right stay right, and it still says
   truthfully that it is an AI and that the call is recorded. Rules tried, in order: one naming the
   agent's own words, the ready ones, then one the model writes. None may hold a price, a fact the
   business can change or anybody's name. It is replayed only on what the call ran on: once that
   campaign or line has ended, the next call that shows the mistake begins the repair.
5. **Watched on real calls.** Each rule by itself: the mistake back on more calls than allowed takes
   that one rule out and a different one is tried. Calls from before the rule was published to the
   agent's lines, or of an engine no longer in use, decide nothing. An operator can take one rule
   out of one agent on Ops, Call mistakes ("Rules tried"); it is not tried on that agent again.
   Once the tries are used up (`speech_heal_max_tries`) the best rule goes in once on trial: the one
   that made the mistake rarer on its replays, or, where no replay can judge the mistake, the first
   ready one (D-1224). Its calls decide, as for any other rule.
6. **A person**, when that rule failed on calls too or no rule helps, or when the same rule won on
   several agents, which makes it our own rules' fault: one item per mistake on Ops, Call mistakes,
   with the calls, what was tried, what each replay showed and a proposed rule to accept or dismiss.
   Every operator gets an email, the founder a WhatsApp where that is set up, and the console's bell
   shows it until it is decided (`workers/mistake_notices`, D-1224).
   It closes by itself once nothing is left to decide.

Failure handling: a replay that cannot run (the day's rupee ceiling, the model, an unattested price,
a publish still on its way) applies nothing and is tried again the next hour; the ledger names which.
Nothing is paid for while the agent's rules are full and all still being watched.
While Pip is not on (the owner turned it off, or the account has not accepted the terms that let it
work, D-1363) nothing of a call reaches a model, so nothing is repaired in 4 and the owner's list
says so with a button.

Owner surfaces: client: the agent's "Mistakes on real calls" and each call's "What went wrong on
this call", every row saying who has it now; admin: `/admin/ops/call-mistakes`, `/admin/ops/healer`.

| Mistake | Stopped on the call | Repaired in | Proved by |
|---|---|---|---|
| `said_again` | dropped, retried | script, then agent | checks |
| `asked_again` | dropped, retried | script, then agent | checks |
| `reasked_name` | noted | script, then agent | checks |
| `opened_again` | dropped, retried, noted | script, then agent | checks |
| `caller_line` | dropped, noted | script, then agent | checks |
| `goodbye_while_asking` | dropped, retried | script, then agent | checks |
| `false_recall` | noted | script, then agent | checks |
| `wrong_language` | dropped, retried, noted | script, then agent | checks |
| `third_person` | noted | script, then agent | checks |
| `offered_more_too_soon` | dropped, retried | script, then agent | checks |
| `stalled` | retried | script, then agent | checks |
| `same_opening` | dropped | script, then agent | checks |
| `same_closing` | noted | script, then agent | checks |
| `asked_done_too_soon` | dropped, noted | script, then agent | checks |
| `asks_when_done` | dropped, noted | script, then agent | checks |
| `several_actions` | dropped, noted | script, then agent | checks |
| `too_long` | noted | script, then agent | checks |
| `brackets` | dropped | script, then agent | checks |
| `formal_words` | dropped | script, then agent | checks |
| `false_history` | dropped, retried | script, then agent | checks |
| `moved_on_unconfirmed` | dropped, retried, noted | script, then agent | reading |
| `claimed_complete` | not on the call | agent | reading |
| `missed_urgent` | not on the call | agent | reading |
| `owner_rule_broken` | not on the call | agent | owner rules |
| `missed_lookup` | noted | agent | lookup |
| `suggested_answer` | dropped | agent | checks |
| `changed_place` | noted | agent | checks |
| `spelled_out` | noted | agent | checks |
| `asked_answered` | retried | agent | checks |
| `restated` | dropped, retried | agent | checks |
| `invented_label` | noted | agent | checks |
| `ignored_change` | noted | agent | checks |
| `picked_for_them` | noted | agent | checks |
| `repeated_turn` | dropped | agent | checks |
| `asked_too_often` | dropped, retried, noted | agent | checks |
| `guessed_place` | noted | owner, then agent | checks |
| `unbacked_claim` | retried, noted | owner, then agent | checks |
