# WHYB Voice — Technical Requirements Document (TRD)

Version 1.0 · July 2026 · Audience: engineering (Sri + collaborators)
All choices are final unless a decision-log entry (ROADMAP.md §6) supersedes them.

---

## 1. Architecture Overview

Style: **modular monolith API + isolated latency-critical runtime**, NOT microservices.
Fault isolation and swappability come from bulkheads (queues, timeouts, circuit breakers)
and code-level interfaces (Protocols + DI), not from network boundaries. Four deployables on
the site stack (our own call loop, `apps/voice-worker`, is a fifth, deployed apart; §5.0):

| Service | Runtime | Responsibility | Scaling driver |
|---|---|---|---|
| `web` | Next.js 15 (App Router), TypeScript | Admin console (admin.whybvoice.com) + client app (app.whybvoice.com) | Traffic; CDN-cached |
| `api` | FastAPI (Python 3.12) modular monolith | Auth/tenancy, agent config, CRM, analytics, billing, KB mgmt | Requests; deploy freely |
| `voice-runtime` | FastAPI, separate deploy | The phone carriers' callbacks for our own call loop (`/hooks/v1/carrier/**`, `carrier_routes.py`). No in-call tool routes | **Concurrent calls; never redeployed casually; a dashboard deploy must not touch live calls** |
| `workers` | ARQ on Redis | Post-call pipeline, execution reconciliation, recording copies, embeddings, campaign dispatch, number rental, notifications, redaction, retention jobs | Queue depth; crashes delay work, never drop calls |

Shared infra: PostgreSQL 16 (+pgvector) on the host, Redis (Compose), Cloudflare R2
object storage. Hosting (D-25 narrows D-13; D-180 chose a Hostinger India VPS): the site
stack is NOT in the live-call path. A call runs in `apps/voice-worker` (`ENGINE=pipecat`), a
deployable of its own (VOICE-WORKER.md). So the site stack deploys on a general-purpose VPS; see
DEPLOYMENT.md. What a caller waits on from the VPS is the caller lookup at call start and the
in-call actions the engine sends to our API (`/v1/worker/engine-actions/**`,
`/v1/worker/engine-lookups/**`; `worker/engine_actions.py` and `engine_lookups.py`), which is
why D-13's co-location reasoning still binds any in-call-path service.

Module boundaries inside `api` (each owns its tables; no cross-module SQL; communicate via
service interfaces): tenancy, agents, engine, campaigns, ingest(webhooks-in), postcall,
crm, analytics, billing, kb, integrations, compliance, audit.

## 2. Stack (locked)

- **Backend:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0 + Alembic, `uv`,
  Ruff + mypy(strict) in CI. One backend language (the voice/AI ecosystem is Python-first).
- **Frontend:** Next.js 15 + TypeScript, Tailwind + shadcn/ui, TanStack Query, Recharts/
  Tremor. Typed API client generated from FastAPI OpenAPI.
- **DB:** Postgres 16 for all system-of-record data. Vector/RAG: `pgvector` inside that
  same Postgres (`kb_chunks`, D-502, which reversed D-28's managed service), serving the
  dashboard copilot, the CRM paths and in-call knowledge: an agent asks it
  through the `search_knowledge` action (`worker/in_call_knowledge.py`) — TRD §6.
- **Queue:** Redis + ARQ. Promote only campaign orchestration to Temporal if/when retry
  semantics outgrow ARQ. Not before.
- **Auth: OURS, end to end. There is no identity vendor.** This bullet named Clerk for most
  of the repository's life; D-165 designed the replacement, D-170 mounted it and **D-177
  deleted the vendor from the tree** — settings, routes, dependency and code. `apps/api/authn/`
  is the only thing that mints a credential, and the credential is an opaque token in an
  `HttpOnly` `__Host-` cookie (`authn/cookies.COOKIE_NAMES`:
  `__Host-whyb_admin_session`, `__Host-whyb_client_session`). Full design and the
  26-endpoint surface: `docs/AUTH-MIGRATION.md` (§3 the realm boundary, §10.5 the routes,
  §11 what is still not built).
  - **Two realms, four independent separations**, because a `realm` column queries must
    remember to filter on is one forgotten `WHERE` from being nothing: the realm is inside
    the stored session hash (`sessions.token_fingerprint(token, realm)`, so a client token
    looked up as admin matches no row), the `realm` column is in the `WHERE` clause anyway,
    the two cookie NAMES differ, and `Origin` is enforced per realm because `admin.` and
    `app.` are same-site and `SameSite` therefore does not separate them.
  - **MFA mandatory on the admin realm, enforced by the API**: `core/auth.py::verify_token`
    refuses any admin principal whose session has a NULL `auth_sessions.mfa_verified_at`.
    The gate is in the verifier, not on the routes, so there is no admin identity that
    skipped it; the client realm is unaffected. `authn/service.MFA_REQUIRED_REALMS` is a
    frozen `{"admin"}` with no setting behind it — **there is nothing to switch on and
    nothing that can switch it off**, which is why OPERATIONS §8's old two-step operator
    task is retired rather than restated. One refusal code,
    `401 second_factor_required`; the Clerk-era pair (`mfa_required` /
    `mfa_claim_missing`) collapsed into it because a NULL column, unlike a droppable JWT
    claim, has no "we cannot tell" state.
  - **The second factor is a six-digit code emailed to the address on file** — no
    authenticator app, no shared secret, no recovery codes (D-170; the trade is in
    AUTH-MIGRATION §2.3 and §7). Passwords are Argon2id with a KEK-derived pepper.
  - **Session lifetimes are enforced on the ROW, per realm** (`authn/sessions.REALM_TIMEOUTS`):
    admin 30 min idle / 8 h absolute, client 12 h idle / 14 d absolute; an operator who
    switches "Stay signed in" on for their own account gets the client bounds and a
    persistent cookie (D-766, `sessions.session_policy`). **The row is the
    authority either way, so a revoke bites immediately** — `verify_session` re-reads it on
    every request. The COOKIE is a browser-session cookie on the admin realm (unless "Stay
    signed in" is on, D-766) and, since
    D-539, carries a `max_age` on the client realm derived from that row's own
    `absolute_expires_at` (`cookies.session_cookie_max_age`) so a fourteen-day session is
    no longer ended by closing a tab. It can never ask for more time than the row has left,
    and it does not slide with the idle window.
- **Storage:** R2/Spaces, SSE encryption, presigned URLs (5 min for everything except a
  call recording, whose link is sized to the recording per D-153 and capped at
  `RECORDING_LINK_CEILING_S` — the widest credential window this platform opens, so it
  is named rather than averaged away), never public.
- **Observability:** OpenTelemetry traces; Sentry (errors); operator alerts by email.
  LLM tracing (prompt versions, per-call token cost, latency breakdown) is a NAMED GAP,
  not a component — see the correction below.
  Shipped in `apps/api/core/observability.py`, all of it config-gated (no keys ⇒ no-op):
  the trace crosses the queue boundary — the W3C traceparent rides in the ARQ job payload
  (`TRACE_KWARG = "_whyb_traceparent"`) so voice-runtime → ARQ → worker → adapter is
  ONE trace and "where did the two minutes go?" is answerable. Span attributes are an
  ALLOWLIST (`ALLOWED_SPAN_ATTRIBUTES`), not a denylist, and every value must be id-shaped
  by the logger's own `redact_text` — a denylist on a tracing API fails open (hard rule 6).
  **Read "shipped" precisely.** OTel and Sentry are wired end to end. **Langfuse and
  PostHog configuration was REMOVED rather than wired** (D-49): `LANGFUSE_PUBLIC_KEY`,
  `LANGFUSE_SECRET_KEY` and `POSTHOG_KEY` were settings with no client — no-ops even WITH
  credentials, which is worse than absent, because the next reader assumes traces are
  being recorded. **Per-call token cost and the latency breakdown named above are NOT
  being recorded and are not one config value away**: restoring Langfuse needs a project nobody holds plus a decision-log entry
  choosing a second tracing pipeline beside the OTel one already shipped, and PostHog
  restores as `NEXT_PUBLIC_POSTHOG_KEY` in `apps/web`, where browser analytics belongs.
  The restore steps sit in `whyb_shared/config.py` beside `SENTRY_DSN`, and a test
  pins that the keys stay gone.
- **Alerting:** `apps/api/core/alerting.py` (D-49). Every `alert()` writes its structured
  ERROR log first and unconditionally, then DELIVERS by email through the same transport
  as hot-lead notifications, off the request path on a daemon thread, with per-fingerprint
  repeat suppression (15 min, keyed `stage:code`) and a global hourly token bucket whose
  drops are counted and reported in the next body. It deliberately touches neither the
  outbox nor Redis — the alarms that matter most are the ones saying those are broken.
  Recipient is `ALERTS_EMAIL`; a non-local deployment without it warns at boot rather than
  at 3am. Detail and thresholds: OPERATIONS §4.
- **IaC/CI:** Terraform; GitHub Actions (lint, typecheck, tests, migrations, deploy);
  Dependabot + secret scanning + SAST.

## 3. Voice Stack (locked, with verification gates)
> **The one engine is our own call loop with Plivo as the carrier (D-1125, D-1408).** On Plivo each
> paying client has its own sub-account holding its numbers, its
> compliance application, its answering application and its call records (D-1126). §5.0 is how the
> engine is reached. The stack: Sarvam `saaras:v4` hears, our Gemini answers, Clear
> speaks on Sarvam `bulbul:v4-flash`, Studio on Cartesia `sonic-3.6`, all on our own keys
> (`own_stack_stt_model`, `own_stack_clear_tts_model`, `own_stack_studio_tts_model`).

Models:
- STT: **Sarvam Saaras V3** (22 Indian languages, streaming, code-mixed) — their docs
  supersede our original Saarika v2.5 pick [docs-verified Jul 2026]. Auto-available when
  Sarvam is the speech provider. ⚠ **An Indian vendor is not an India-processing claim**:
  Sarvam's privacy policy permits transfer to and processing in countries outside India (US
  cloud infrastructure; EU model and security vendors), and its ToS s.17.5 permits training
  on Inputs/Outputs/usage data absent a signed order form under s.6.2 — we hold none. VENDOR-PUBLISHED (Sarvam Privacy Policy "Cross-Border Data Transfers"; ToS v2.0 eff. 29 Jul 2026 ss.6.2/17.5 — read by the founder 27 Aug 2026 and relayed; `sarvam.ai` remains egress-blocked from this container). Gate A-2: compare bundled/managed Sarvam tier.
- LLM: **our Gemini answers every call.** The call loop asks it with the key our API sends with the call
  (`whyb_shared.voice_session`); the model is the agent's own choice, else the console's
  `in_call_model_default` (`agents/own_model.py`). No call is answered on Azure.
  `Settings.platform_llm_model` (`gemini-2.5-flash-lite`) is the platform's own default elsewhere.

  **Azure OpenAI in East US 2** — `AZURE_LOCATION` (`eastus2`), default
  `AZURE_OPENAI_DEFAULT_MODEL` (`gpt-4o-mini`) — is an optional rung of the dashboard AI, and that model
  is also `billing/rates.BASE_RATE_LLM_MODEL`, the frozen model the plan rate is struck against. It is
  reached on `azure_openai_base_url(resource)` — `https://{resource}.openai.azure.com/openai/v1` — with
  **a static API key** in `Authorization: Bearer`: the **v1 surface**, OpenAI-compatible, which needs no
  `api-version`. **`azure_openai_deployment` is a separate setting from `azure_openai_model`** because on
  Azure a deployment id is NOT a model name — you deploy a model under an id you choose and call THAT
  id — so it is config and can never be derived. Move both together: `billing/` prices by the model named,
  so changing that alone changes a cost and not a single answer.

  **WHY THE REGION IS NOT INDIA [D-449].** Microsoft's Standard (regional) matrix does
  not offer `gpt-4o-mini` in `southindia` at all, so the residency posture and the shipped default
  model were in direct conflict (gate 20b). The cost: the client-facing India warranty is WITHDRAWN
  (SECURITY-COMPLIANCE §4), and nothing about vendor erasure reach improves (gate 36).

  - **Dashboard AI** (user-triggered, over the REDACTED copy) — **Gemini is the main
    model** (founder, 27 Oct 2026, D-899): Pip and the dashboard assists run the platform's
    Gemini leg (`copilot_fast_model` / `copilot_planning_model`, and for the rare question
    those cannot finish `copilot_hard_model`, D-1316; `agents/assist_leg.py`) for
    every account whose own leg cannot serve, behind the Google dashboard data-use
    attestation; this Azure resource is an optional rung used only when configured and
    Gemini cannot serve; Sarvam is the disclosed last resort. An unpriced Pip Gemini model is
    never called and the other, priced one answers instead; only when no Pip Gemini model
    can serve is `assistant_gemini_unavailable` raised. Every rule D-127 wrote (G-1..G-7: redaction before the call,
    no raw PII, the disclosed Sarvam fallback) is unchanged and now binds Azure, except
    for Pip while it is on for the account (D-788, D-1363): its primary model then receives
    what is typed, attached and read by its tools unmasked; the standby stays masked.
  - **First post-call extraction** — **`GEMINI_EXTRACTION_DEFAULT is False` (D-127 G-7):
    Sarvam runs it permanently**, because that pass reads the RAW transcript and G-2
    forbids raw PII reaching a general-purpose model vendor. D-410 does not move it.

  At $0.15 in / $0.60 out per 1M tokens for `gpt-4o-mini` and $0.40 / $1.60 for
  `gpt-4.1-mini` (Global Standard list) — cheaper than the outgoing `gemini-2.5-flash`
  ($0.30 / $2.50) on both legs and **half the input price**, which is where the saving
  lands because §6.1 resends the whole conversation every turn. `AZURE_LIST_PRICE_USD_PER_MTOK`
  states those once, in the vendor's unit, and the whole INR chain derives from it (§10.1).
  **THE RESIDENCY CLAIM IS NARROWER THAN VERTEX'S AND THIS DOCUMENT SAYS SO.** Vertex put
  `asia-south1` in the hostname AND the `locations/` path, so `scripts/check_model_residency.py`
  could prove residency from the AST. `<resource>.openai.azure.com` names no region: the
  region is a property of the RESOURCE. The guard changes job rather than being deleted
  and still proves four things — `AZURE_LOCATION` is the only spelling of the region in
  shipped code, no `Settings` field may carry a region, no Azure endpoint is constructible
  except through `azure_openai_base_url()`, and that builder cannot emit a region other
  than the declared posture's. The rest is **attested by a human**: that the resource is in
  East US 2 (OPERATIONS §2 gate 20) and that its deployment is **Regional Standard and NOT
  Global** (gate 20c). Global is Azure's DEFAULT deployment type and processes worldwide; a
  Global deployment passes every automated check in this tree and makes the region named in
  the DPA unenforceable. Regional costs roughly 5–10% more (published examples to +12% and
  +20%), which is a payable cost of the posture rather than an accident — **since D-449 that
  premium buys an accurate sub-processor disclosure and the only enforceable property the
  posture still has, not an India warranty**. All four gates SURVIVE the region move
  re-aimed; none of them retires, because the posture still pins one region and is still
  Regional Standard. The REGIONAL hostname form `eastus2.api.cognitive.microsoft.com` would
  restore the AST proof and is rejected FOR NOW because the v1 surface is documented only on
  the custom-subdomain form — gate 20d is what reopens it, and it matters more than it did,
  the pinned region now being the only residency-shaped statement left. **What is NOT claimed**: which model extracts or converses
  BETTER in Telugu code-mixed function-calling is still unmeasured and still blocked on a
  Sarvam key and egress (§7's golden-transcript fixtures); D-410 is a residency, delivery
  and billing decision and does not claim a quality one. **NO VENDOR RETIREMENT DATE IS
  RUNNING AGAINST THIS PRODUCT** — BRD R-04's 16 Oct 2026 died with the Gemini model, the
  date-carrying constant and the test that turned CI red thirty days out (D-410). Sarvam's
  **rate limits (60/200/1,000 rpm by plan) are a concurrency input**, not a price input,
  and Azure's TPM/RPM quota in `eastus2` is a fourth such input — size both at
  gates E-10 and 20b. LLM id is a config string on the agent, so changing it is a config
  edit plus a regression run.
- Voices: **Clear** speaks on Sarvam (`own_stack_clear_tts_model`)
  and **Studio** on Cartesia (`own_stack_studio_tts_model`), both on our own keys, with
  Sarvam hearing (or Plivo's Mayna once switched on, D-1173) and our Gemini answering.
  Prices: §10.0a and BRD §6.
- Telephony: Plivo, or Exotel where Plivo cannot serve a client
  (`runbooks/carriers.md`). Numbers are rented in the client's own name.
  Outbound needs a verified KYC record and an accepted
  no-cold-calls pledge, not DLT (D-692); inbound is never gated. Dispatch is held to the
  console-managed `pipecat_max_concurrent_calls`
  (`engine/dial_lines.py`). The recording is in our object store
  (`engine/recording_source.py`).
- Embeddings: `gemini-embedding-2` at 1,536 dimensions on our existing Google key (D-952, §6;
  `docs/evidence/gemini-embeddings-2026-11-01.md`), for the dashboard and CRM stores only. The model and width are recorded per chunk
  (`kb_chunks.embed_model` / `embed_dim`), so a model change is a re-embed sweep, never a
  crisis.

The VoiceEngine adapter contract, its normalized schemas and the conformance suite (`pipecat` and
`fake`) keep a further adapter cheap to add (BRD R-02).

## 4. Latency Budget (the governing constraint)

> **WHAT IS MEASURED.** `call_engine_latency` has no writer (it
> stays until its drop migration, hard rule 8). What the engine reports, once per call, is a
> `CallQuality` (`whyb_shared.events`), stored on `calls.engine_quality` (D-736), and a
> per-turn timeline (`VoiceEngine.get_call_timeline`, kept on `calls.engine_timeline` by
> `workers/call_timeline`). Our own loop times every turn itself, from the caller falling
> silent to the first word of the answer (`answer_ms_*`, `engine/pipecat.py`).
>
> **The targets are `reply_time_typical_target_ms` and `reply_time_slow_target_ms`**
> (console settings, defaults **1,600 ms** and **2,200 ms**, the founder's targets of 27 Oct
> 2026, D-896, replacing the 500 ms goal of 27 Aug 2026 that the model's ~1 s first word alone
> cannot meet). The typical figure is judged against the first; a call is over target when its
> own `answer_ms_p90` exceeds the second (more than one reply in ten waited longer); a call
> with none is not measured, never zero. Every
> figure is also split by the voice settings each call ran on (`calls.voice_settings`). The
> admin **Voice response time** screen (`/admin/ops/reply-times`, `GET /v1/ops/reply-times`,
> `apps/api/ops/reply_times.py`) reports it across every client: per window (1/7/30/90
> days) the calls measured, the median of the calls' own median reply, the 90th percentile
> of the calls' own p90 (withheld below ten calls), the model's first word, calls over target,
> slow-reply problems, model errors, rescues, interruptions and long silences, broken down
> by client, agent, Clear/Studio rung and IST day, with the slowest calls listed. The
> healer counts a call as slow when its p90 reply passes 2.5 s or it raised `slow_reply`.
> The answer time is measured by the engine, not in the caller's ear, so it is still not
> the stopwatch figure gate 4 asks for.

## 5. VoiceEngine Adapter (the portability contract)

### 5.0 One engine, and a test double (D-1408)

`ENGINE` is `pipecat`, our own call loop, or `fake`, the double the tests run on. The engines before
it, ThinnestAI (D-1124) and Bolna (D-1408), are out of the code.

- **A handle says who made it.** Our loop's agents, calls and numbers are stored as
  `pipecat:<tenant>:<id>`; `fake`'s carry no name (`whyb_shared/engine_scope.py`).
  `engine_for(handle)` is how anything we already hold is reached; `get_engine()` is for new work:
  a publish, a purchase, a listing.
- **A `bolna:` handle, or one with no name outside the fake engine, belongs to an engine we
  removed.** It resolves to no adapter (`engine_scope.is_retired_handle`; `engine_for` returns
  `None`), so nothing asks a vendor about it; its calls, transcripts, copied recordings, bills and
  leads are read from our own records as before. `scripts/check_engine_retired.py` refuses a deploy
  while the database has anything of a removed engine still working.

**A call, end to end.** Carrier → `voice-runtime /hooks/v1/carrier/{plivo|exotel}/…` answers
with the loop's address and a signed ticket → the loop opens `POST /v1/worker/voice/open` and is
given everything one call needs, keys included (`VoiceSession`) → the call → one report to
`POST /v1/worker/voice/{ref}/end`. The loop holds one standing secret, decides nothing about money
or tenants, and is deployed apart from the rest (`docs/VOICE-WORKER.md`). Our secret in the address
and Plivo's own signature prove a request is the carrier's (Exotel signs nothing), and the signed
ticket proves the audio is that call's. The report is the record of the call; when none came, the
carrier's facts are.

Nothing outside `engine/` may import a vendor SDK or see a vendor payload shape.

```python
class VoiceEngine(Protocol):
    async def create_agent(self, cfg: AgentConfig) -> EngineAgentRef
    async def update_agent(self, ref: EngineAgentRef, cfg: AgentConfig) -> None
    async def get_agent(self, ref: EngineAgentRef) -> AgentSnapshot   # the read half,
        # without which update_agent is a write into the dark (D-64). Carries the prompt
        # as TEXT plus `*_readable` verdicts, so "the field was absent" and "the value is
        # empty" stay different answers. An unknown ref RAISES — a snapshot for an agent
        # nobody created is a conclusion drawn from nothing that looks like a measurement
    async def delete_agent(self, ref: EngineAgentRef) -> None   # the compensation half,
        # without which an orphan is detectable and un-fixable (D-123). IDEMPOTENT BY
        # CONTRACT: the caller is a compensation path, i.e. the one most likely to be
        # retried, so a ref the engine does not hold is the postcondition already
        # satisfied — raising there DLQs a job whose work is done (RFC 9110 §9.2.2 says
        # the same of DELETE)
    async def start_outbound_call(self, ref, to: E164, ctx: CallContext) -> CallHandle
    async def end_call(self, call_id: str) -> None
    async def transfer(self, call_id: str, to: E164, warm: bool) -> None
    async def search_numbers(self, query: NumberSearch) -> Sequence[AvailableNumber]
    async def provision_number(self, spec: NumberSpec) -> ProvisionedNumber
    async def release_number(self, number: ProvisionedNumber) -> None
    async def list_engine_numbers(self) -> Sequence[ProvisionedNumber]
    async def bind_inbound_number(self, ref, number: ProvisionedNumber) -> None   # and
        # unbind_inbound_number: which agent a number answers with
    async def list_voices(self) -> EngineVoiceListing
        # No knowledge methods: no engine holds a copy of a client's knowledge (§6)
    async def get_execution(self, call_id: str) -> ExecutionSnapshot   # the authenticated
        # read; THIS, not the webhook, is what we persist. It must also carry the vendor's
        # OWN document as `raw_document: bytes` — the archive below has no other source,
        # and bytes rather than a dict because a dict would hand a worker the vendor's
        # field names, which is the leak an import contract cannot see (hard rule 2)
    async def get_call_timeline(self, call_id: str) -> CallTimeline | None   # per-turn
        # timings (D-902): None when the engine holds none for the call; the caller decides
        # when None is final
    async def list_executions(self, *, since: datetime) -> ExecutionListing  # backs the
        # reconciliation poller (D-31: guarantee of record, not a safety net). Returns the
        # snapshots AND whether they are all of them: a bare list cannot distinguish "a
        # quiet window" from "page one of nine", and the executions in that gap are exactly
        # the ones whose at-most-once webhook was lost. complete=False + a reason is what an
        # adapter says when it cannot rule out another page; the poller alerts on it
    def verify_webhook(self, headers, body: bytes, source_ip: str) -> WebhookVerdict
        # per-engine: HMAC where the engine signs, source-IP + dedupe where it does not (§5).
        # A verdict, not a bool, so an UNSIGNED accept is recorded as the hint it is
    def parse_webhook(self, payload: dict) -> CallEvent       # → OUR normalized event
```

Normalized models (ours, stored): CallEvent{call_id, tenant_id, agent_id, direction,
status, started_at, ended_at, from, to, recording_url, cost_raw, engine,
engine_payload_ref}; TranscriptTurn{call_id, idx, speaker, text, start_ms, end_ms, lang}.
Raw vendor payloads are archived to object storage for debugging but NEVER read by app code —
under `engine-payloads/{tenant}/{call}/…` so a DPDP erasure can enumerate one subject's copies
(D-126); the reference is committed before the object is written. The post-call pipeline is
the writer: one document per completed call, carried out of the adapter as opaque bytes so
"never read by app code" is a property of the TYPE and not a promise (D-157).
The adapter conformance suite (`packages/shared/tests/engine_conformance/`) runs against the
`pipecat` and `fake` adapters in CI, with the vendors mocked.

**ACCEPTED is not APPLIED, and a publish must score the second.** A 2xx from
`create_agent`/`update_agent` says the vendor took the bytes; whether the agent is
RUNNING them is a different claim, and it is the one a client's compliance disclosure
depends on. `publish_agent` therefore reads the agent back through `get_agent` and scores
it (`apps/api/agents/verification.py`), before any column records the publish:

- **proven mismatch ⇒ REFUSAL.** The transaction rolls back, so `status = 'live'`,
  `engine_agent_ref`, `live_prompt_id` and `live_tts_voice` never claim a script the
  engine was observed not to be holding.
- **unproven ⇒ RECORDED, never rounded up.** `agents.live_verify_state` (migration
  c1f6a94d2b07) carries `unverified` / `applied` / `unreadable` / `unreachable`, and the
  screen renders which. "We could not read the field" and "the engine does not have it"
  are different facts (the `AgentSnapshot.*_readable` tri-state) and only one is evidence.
- **drift the publish path cannot see** — an agent edited in the vendor's own dashboard,
  or a publish that failed on our side after the vendor committed — is answered by
  `GET /v1/agents/{agent_id}/engine-state` on demand, and by `sweep_engine_drift`, an ARQ
  cron at :07/:37 that walks the 25 STALEST live agents through the same read (D-123).
  Both are READS: they report and re-publish nothing, because overwriting a drift
  overwrites whatever the vendor's console was used to change, plausibly the correct
  emergency edit made while ours was down. The sweep's verdict lands on
  `engine_agent_routes.drift_state` (migration d4b8e1c73f05 — there rather than on
  `agents`, which is FORCE-RLS'd and so cannot serve a global staleness-ordered queue or a
  cross-tenant ops summary) and is published on `GET /v1/ops/platform` as `engine_drift`.
  A PROVEN mismatch alerts; `unreadable`/`unreachable` are counted separately and do not,
  because an alarm that fires when the vendor is briefly slow is one nobody reads.
- **an orphan is now COMPENSATED, not just logged.** A create whose recording fails leaves
  a vendor object we are billed for and cannot address; `agents/service.py::_reclaim_orphan`
  calls `delete_agent` inline before the publish raises — inline rather than through the
  outbox because the ref lives only in that frame and an outbox row would roll back with
  the transaction that is failing. It stays best-effort: a delete that fails logs the ref,
  which is where this path was before. A human's soft-delete deliberately does NOT reach
  `delete_agent`: an agent's calls are a retention obligation (SEC-COMP §4).

**Where our model keys live.** "BYOK" in this blueprint means the keys are OURS; clients never hold or
supply model keys (D-10, flat tenancy). They are saved in the console, sealed (PLATFORM-CONFIG.md), and
sent by our API to the loop with each call; the loop keeps none. Tables store a `secret_ref`, never key
material. Spend and rate limits are set at each provider, and rotation is scheduled (OPERATIONS §6). These
keys buy model inference and nothing more: they give no access to our database, recordings or tenant data.
Per-tenant model keys are **not** v1; the encrypted-per-tenant pattern is specified in BACKEND-PATTERNS §9.

## 6. RAG Subsystem (per-client knowledge) — REVISED per D-28, **SETTLED BY D-502**

**Knowledge belongs to the CLIENT, not to an agent (D-689, 8 Oct 2026).** A knowledge source
(`kb_sources`, its chunks, uploads and links) is the tenant's, and every agent of the tenant
answers from all of it: each agent knows by heart what fits of the tenant's live sources
(`agents/hot_facts.py`) and retrieval is scoped by tenant.

**What a call answers from.** The business profile, the pinned facts and the
published knowledge known by heart (all of it when it fits, D-1142) are in the instructions (the
T0 tier below). Anything else the agent asks our own store in the middle of the call through
the `search_knowledge` action (`apps/api/worker/in_call_knowledge.py`, D-1097): the loop
holds no copy of the client's knowledge. That search always reads `kb_chunks`, by meaning where Pip
is on for the account and by words beside it, whatever `retrieval_provider` says.

**THE BAKE-OFF HAS RUN AND THE STORE IS DECIDED, AND THE FINDING THAT MATTERS IS THAT THE
TWO PATHS GET DIFFERENT ANSWERS** (`docs/evidence/kb-retrieval-bakeoff.md`, 31 Aug 2026;
adopted as D-502 on 1 Sep 2026):

* **In-call retrieval is T0 and the `search_knowledge` action above**, which reads this
  store (D-1097).
  `tests/kb_tiers_test.py` pins voice-runtime's route inventory as an equality so this
  cannot drift.
* **The dashboard copilot is served by `kb_chunks`, and CRM semantic search, past-call
  search and H3 caller memory by `caller_chunks`, both on pgvector in the Postgres we
  already run** (migrations `dc1aaeeeff02` and `c6b1f0d47e83`,
  `apps/api/retrieval/pgvector.py`, `apps/api/retrieval/caller_search.py`). ⚠ This bullet
  named `kb_chunks` for all four until D-503 split them, and the split is not cosmetic:
  `kb_chunks` holds the CLIENT'S OWN knowledge and `caller_chunks` holds a data
  principal's words, which is why only the second carries `subject_ref`, a
  `retention_category` per row and an explicit erasure arm. Hybrid: a dense arm fused with a `tsvector` arm by
  Reciprocal Rank Fusion, behind FORCEd RLS. Embeddings come from `gemini-embedding-2`
  (D-952) through Gemini's native `batchEmbedContents` on our existing Google key —
  **no new sub-processor** — only while the Google data-use attestation is recorded, and only
  for accounts Pip is on for (`copilot/consent.account_content_may_reach_models`,
  the one check every automatic path to a language model asks; others search by keyword).
  Passages are embedded with the document prefix and the source's name as title, questions
  with the query prefix. One encoder, never a chain: two models' vectors are not comparable
  in one column, so the dense arm reads only rows whose `embed_model`/`embed_dim` match the
  question's, and the sweeps re-embed every other row.
* **This is not "we operate vector infrastructure".** It adds no deployable, no backup unit,
  no restore drill, no region and no vendor — it adds an extension to a database this repo
  already runs. What is still refused is a separate vector service, self-hosted or managed.
* **The exit stays cheap, by construction and by the founder's condition.** Retrieval is
  behind `whyb_shared.retrieval.RetrievalProvider`; a managed vendor is one adapter
  module plus one branch in `retrieval/service.get_retriever`, with no caller touched.
  Vectors are stored at full precision; Google states `gemini-embedding-2` serves 128 to
  3,072 dimensions and normalises truncated ones itself, so a narrower width is a
  re-request rather than a different model.

### 6.1 Memory horizons (three; do not conflate them with RAG)

Only H3 touches the retrieval layer. H1 is orchestration, H2 is our existing pipeline.

| # | Horizon | Lifetime | Owner / store | Cost | In-call latency |
|---|---|---|---|---|---|
| **H1** | In-call working memory — the running dialogue the agent reasons over | the call only; **discarded at hangup** | the ENGINE's orchestrator (the LLM message array) | no line item — LLM input tokens, already inside the ₹0.10–0.24/min LLM leg (§10.1) | 0ms (nothing is retrieved) |
| **H2** | Call-level durable memory — transcript, AI summary, extraction fields, sentiment, resolved/needs-follow-up | retention policy (90-day recording floor) | OURS — Postgres, written by the post-call pipeline (§8) | ⚠ Sarvam extraction is **NOT ₹0.00/call** — `sarvam-105b` is priced per token (₹29.28/₹10.98/₹73.20 per 1M in/cached-in/out, §10.1's correction note). The pass has never run on a NON-Sarvam vendor (`GEMINI_EXTRACTION_DEFAULT is False`), which is a different statement from free, and it currently meters nothing | n/a (post-call) |
| **H3** | Caller / tenant long memory — repeat-caller context, semantic search over calls and leads | **NOT forever — 180 days for what an agent remembers about a CALLER (D-507), the tenant's own clock for the rest** | `caller_chunks` + `caller_memories` on pgvector in our own Postgres (D-503; D-502 supersedes D-28) — the DPDP erasure arm is BUILT (`retrieval/caller_erasure.py`, called from both erasure paths and the nightly sweep) because an embedding of a caller's words is a derived copy of those words. ⚠ **The caller-memory scope still has no PRODUCER and no route that switches it on**; the lead and transcript scopes are live. | Azure embedding tokens, metered per usage_event | injected **pre-call** via the context webhook (~5s budget), never mid-call |

H1 is not a component we build, buy, or key: the engine holds the conversation for the
duration of the call and drops it at hangup. The hand-off from H1 to H2 is the post-call
pipeline (§8) — **from H2 onward this is entirely mechanisms we already have** (extraction
§7, leads, dashboards), and repeat-caller behaviour is H3 injected at the START of the next
call, not memory persisting across calls. Two consequences:

- **H1 is not free, it is unmetered.** The full conversation is resent to the LLM every
  turn, so input tokens grow through the call: minute 10 costs more than minute 1. The
  per-minute LLM figure in §10.1 is therefore a CURVE and not a rate — `billing/rates.py::llm_cost_inr_per_minute`
  takes a duration for exactly this reason. Provider-side prompt caching would mitigate it
  and a resent conversation is the ideal shape for it, but **whether Azure OpenAI applies
  it to our deployment, and on what terms, is NOT verified here and is not folded into any
  number** — the same discipline retired gate 14c applied to a Vertex surcharge.

### 6.2 In-call retrieval

An agent asks our own store with `search_knowledge`: the loop calls our API, which searches `kb_chunks`
(D-502, D-1097). The budget for one look-up is **100ms** end to end; what one takes on a real call is in the
call's own timeline, and nothing here has been measured on a real call yet (gate 8).

- **T0 first.** What fits is in the instructions already (§6), at no wait.
- **The CRM and context paths** are latency-tolerant and read the same Postgres: repeat-caller context,
  post-call memory writes, CRM semantic features, knowledge-gap analysis.
- **voice-runtime serves no retrieval.** `tests/kb_tiers_test.py` pins its routes as an equality, so an
  endpoint on the audio path cannot be added by accident.

Tier model (unchanged in intent; T1–T3 now provider-backed):
- **T0 Compiled context (0ms):** hot facts compiled into the system prompt at
  agent-publish time; regenerated on KB change. Answers ~80% with zero retrieval.
- **T1/T2 (cache + speculative):** provider-side or thin-cache tiers, only relevant
  once in-call retrieval moves to the provider.
- **T3 Cold lookup:** hybrid search top_k=3, chunks 200–400 tokens, no in-call
  cross-encoder rerank; filler utterance masks the gap.
- **T4 Refuse-and-escalate:** below threshold → agent says it doesn't know, offers
  callback, call tagged needs_follow_up. Never invents prices/medical/legal facts.

Ingestion (workers, offline — OURS regardless of provider): parse (LlamaParse for
messy PDFs) → chunk → **approved on submission for the account's own people (D-658);
admin approve for anything else** → **English gloss (D-487)** →
write to `kb_chunks`, which the calls, Pip and the CRM all read → version bump → T0 recompilation for every agent of the client.

**The English gloss (D-487), because the query form production produces is the one
retrieval is worst at.** Sarvam's Saaras STT returns **Tenglish** — Telugu grammar in
Latin script — and a Tenglish question scores recall@1 **0.250** against a Telugu-script
corpus on a dense ranker where an English control scores 0.958
(`docs/evidence/telugu-embedding-quality.md`, n=24). On the ranker this system runs today
(T0 token overlap) the same question scores **0.000**: there are no shared tokens at all.
So `apps/workers/kb_gloss.py` writes a short English rendering into
`kb_documents.gloss` once per chunk, at ingestion, deciding by SCRIPT which chunks need
one; retrieval scores it as a second key BEHIND A SCRIPT GATE and returns the original
line, taking Tenglish to **0.542** and English to **0.875** while leaving Telugu-script
questions bit-identical. It is a RETRIEVAL KEY and never an utterance, so it does not
widen the approval gate above it, and it is provider-independent — our own stored text,
written before the D-28 bake-off and given to whichever store wins. Since D-658 there is no human gate on what the account's own people add (the founder:
"if any knowledge is added from the owner's company/staff then no need to verify
anything"); what stands between a bad upload and a live call is the automated set —
the invisible-character refusal, the size and format ceilings, the OCR legibility filter,
the pack's shadow-text strip — plus rollback, whichever store serves it. Resolved-call transcripts are
indexed into the managed service as the per-client corpus (compounding, uncopyable).

⚠ **THE GATE BELOW IS CLOSED (D-502) AND IS KEPT AS THE SCORECARD A RE-OPENING WOULD BE
SCORED AGAINST.** It was run on 31 Aug 2026 and the result is in
`docs/evidence/kb-retrieval-bakeoff.md`; the winner is pgvector for the dashboard/CRM paths
and T0 for the call. Criterion (a) "measured retrieval p50/p95 from Mumbai" is the one the
run reframed: the store component is 12–42ms p95 and the terms that actually threaten the
budget — the US↔India hop and the question-embedding call — are IDENTICAL for every
candidate, so they do not discriminate. If the compute load ever forces the move the
founder's exit clause contemplates, this is the list to score against, and (b) and (f) are
the two that decide it: RLS gives us namespace isolation a forgotten predicate cannot defeat
and deletion proof with no second copy to prove anything about, and a managed vendor has to
match both.

D-28 bake-off gate (CLOSED by D-502; original text follows): candidates in two classes — vector-cloud (Qdrant Cloud,
Pinecone serverless [Singapore], Turbopuffer, Weaviate Cloud) and memory-API (Mem0,
Supermemory, Zep). Score: (a) measured retrieval p50/p95 from Mumbai; (b) hard
per-tenant namespace isolation; (c) hybrid (dense+sparse) search; (d) ingestion API
fit (files/text/URL + versioning); (e) memory semantics (per-caller session/user
memory) if a memory-API class provider; (f) DPDP posture (data residency, deletion
with proof via API); (g) unit cost at our volumes. Record the winner as a decision-log
entry with the scorecard committed to the repo.

### 6.3 The dashboard store: what stays in our Postgres (D-502, D-1406)

What follows is the store behind the dashboard copilot, the CRM paths and the in-call
`search_knowledge` action, selected per request by
`Settings.retrieval_provider` (`compiled-facts` or `pgvector`; `applies: live`)
through `apps/api/retrieval/service.get_retriever`, behind
`whyb_shared.retrieval.RetrievalProvider`. Another store would be one adapter module and one
branch there, with no caller touched, which is what the founder's condition in D-502 needs.

Caller memory is NOT behind this seam: it is the voice engine's own (D-973), and our retired
`caller_memories` table is read only by erasure, export and retention.

**What stays in our Postgres whatever the T3 store is.** The document LEDGER, `kb_documents`:
which tenant uploaded what, which version is published, when it was erased. Four reasons:

1. **Tenant isolation we can prove.** Ours is FORCEd RLS enforced by Postgres (hard rule 1).
2. **DPDP erasure.** "Delete everything for this tenant" must be one statement we can prove
   returned zero rows; an outside store that offers no way to verify a deletion declares
   `deletion_proof` **False**.
3. **Provenance.** Records carry our `document_id` + `document_version`, so an answer traces
   to "brochure v3, chunk 12". The id has to be minted by us.
4. **Rebuildability.** If the T3 store is rebuilt, the ledger says what should be in it.

If `kb_chunks` is ever replaced, it is over three releases, never one (hard rule 8): stop
reading, stop writing, drop.

`kb_index_documents`, the record of what an outside index was sent, has had no writer since
D-1406. Erasing an account still empties it (`workers/account_words.erase_account_words`), and a
later release drops it.

## 7. Schema-Driven Extraction (the product core)

Per-agent `extraction_schema`: ordered list of {key, label, type(text|number|bool|enum|
date), enum_values?, reason(optional AI hint — "why this variable is needed"; fed to the
extractor, name/label alone used when empty), required}. Editable by the client (owner
role, self-serve) AND by WHYB Voice admins/superadmin (D-460, superseding D-21's admin-only
clause); vertical templates (clinic, real_estate, insurance, education) pre-fill it. Each
save is live: it inserts a new schema version pointed at the agent in one transaction and
the next call uses it immediately — no draft/publish gate. Old versions stay for history
(Leads render by the version active at extraction time), so nothing is lost.
One schema drives, with zero code: (a) the post-call extraction prompt (generated),
(b) Pydantic validation of the LLM's structured output (retry on schema failure),
(c) Leads table columns, (d) filters, (e) CSV export, (f) hot-lead rules.
Extraction runs POST-CALL in workers (never in-call): input = full transcript; cost
≈ ₹0.02–0.05/call. Same pass also emits: sentiment, summary, resolved|needs_follow_up tag,
out_of_scope flags, callback intent. Every extraction stores prompt_version + model for
auditability. **Model, as shipped**: `workers/extraction.get_extractor()` picks by config
and there is NO silent failover between providers — Sarvam
(`whyb_shared.engine.SARVAM_DEFAULT_LLM`, today `sarvam-105b`; the literal
`sarvam-m` shipped here until D-105 and Sarvam has since RETIRED it, so the code was
aimed at a model that no longer answers while §10 priced the 105B) when a Sarvam key
is present, and an offline heuristic runner otherwise, which is what keeps the regression
harness's baseline stable.

**No general-purpose model vendor is in that ladder, and `GEMINI_EXTRACTION_DEFAULT is False`
is the greppable form of why** (D-127 G-2/G-7; the constant keeps its name because the rule
it records is about this PASS, not about a vendor). **D-400 moved the in-call LLM leg off
Sarvam, D-410 moved it again to Azure OpenAI, and D-449 moved the region to `eastus2` —
NONE of the three moved THIS one**, and
that is the distinction both decisions turn on: the in-call leg and the dashboard assist see
the caller through the engine and through `text_redacted` respectively, and this pass is the
only one in the system that reads `turn.text`. This selector's caller is `workers/pipeline.py`, which hands
over the RAW transcript — `turn.text`, one line after `redacted.text` is computed, because
a CRM "callback number" field needs the actual digits. Until D-127 the ladder returned a
second-vendor client whenever that vendor's key was configured and a Sarvam key was not, so
one absent environment variable sent raw caller PII to a second processor. The other vendor
now serves only the USER-TRIGGERED work, through `workers/extraction.run_assist()`, over the
redacted copy, on Azure OpenAI in East US 2 — and `run_assist` re-runs `redact()` on its
input and REFUSES text that still yields a match, so G-2 is structural rather than
documentary.

⚠ **This paragraph describes BEHAVIOUR and is the line that rots first.** Everything in it
is decided in one function; if you are changing that function, change this paragraph in the
same edit. `GEMINI_EXTRACTION_DEFAULT` exists so `scripts/check_docs_drift.py` §5 can catch
the half of that which is machine-decidable.

The generated prompt (`packages/shared/.../extraction.build_extraction_prompt`, shared with
the regression harness so the scored prompt IS the shipped one) carries **five named rule
blocks**, each closing an observed extraction failure: **WHO SPOKE DECIDES WHAT IS A
FACT** — the transcript is one labelled turn per line, every field is a fact about the
CALLER, so only `caller:` lines are evidence and an `agent:` question, menu or read-back is
never an answer; **A DENIAL IS NOT A CONFIRMATION** — "ledu"/"vaddu"/"kaadu"/"nahi"/"no"
means refused, which is `false` for a bool field and `null` for every other; **ABSENT MEANS
NULL** — never guess, and never write "N/A"/"unknown"/"none"; **WHOSE IS IT** — a detail
belonging to a relative or colleague is not the caller's own; **VALUES, EXACTLY** — quote
the caller, keep the script and the caller's own relative time, digits in the order spoken
and `null` if one digit is unclear, enum values verbatim and only when meant.

The prompt names the AGENT's language (`agents.language_primary`, then `languages_extra`;
`te-IN` when none is given) rather than assuming Telugu, fences the transcript with
`End of transcript.` and repeats the output rule after it. Both model legs send the same
strict `json_schema` (`workers/extraction.build_response_schema`, with the key-moments list
when the request asks for moments) and fall back to `json_object` on a 400, logged as
`sarvam_json_schema_unsupported` / `azure_json_schema_unsupported`. The Sarvam leg states
`reasoning_effort` explicitly (`SARVAM_EXTRACTION_REASONING_EFFORT`, `low`, the vendor
default every pass has run on), so a vendor default change cannot move its cost. Whether
`off` extracts as well for fewer tokens is UNMEASURED until a credentialed golden run
(`scripts.eval --provider sarvam --provider sarvam_reasoning_off`) settles it (D-780).

## 8. Post-Call Pipeline (workers; idempotent; keyed by call_id)

The call's record is the loop's one report to
`POST /v1/worker/voice/{ref}/end`, or the carrier's facts when no report came (§5.0), and
`pipeline.reconcile_executions` finds a call neither of them told us of:
report → authenticate (the loop's secret) → read the call back → persist CallEvent + turns → enqueue:
1. fetch/persist recording to our storage (presigned; engine copy is not our system of record).
   `engine/recording_source.py` states, per engine, the hosts, media types and "not ready"
   answers `workers/storage.copy_recording` must obey. The per-turn timings are fetched
   by their own job a minute later (`workers/call_timeline`, D-902, D-924).
2. PII redaction pass on transcript (Aadhaar/PAN/card/OTP patterns + LLM assist) →
   redacted transcript is the default view; raw restricted by role
3. extraction (per §7) → upsert Lead
4. usage metering → usage_events rows (see §9)
5. notifications: the hot-lead list (owner email/WhatsApp and the business's own team
   addresses) told once per person per channel when the call made its lead hot or matched the
   agent's rule (`team_alerts.queue_after_call`, D-904, D-967)
6. campaign-contact resolution (close or re-queue on the FLOWS §5 retry ladder)
7. outbound CRM sync (`call.completed` through the outbox, D-23) — summary, never transcript;
   then the client's after-call actions (D-700; only those stored before D-966, which
   refuses new ones: after-call work is a Follow-up, results go out from Integrations)
8. the language pass, LAST and as its own job (`workers/call_translation.translate_call_job`,
   queued by `pipeline.queue_language_pass` in step 7's transaction, D-931): English for
   the turns and whichever summary the call lacks. Nothing in steps 3-7 reads what it
   writes; a summary it fills in after `call.completed` went out is sent as `call.updated`.
   The same job then puts the notes in the account's language (`workers/call_notes`, D-1221)
*Planned, NOT in the shipped pipeline:* embeddings for resolved calls (KB corpus) — M3
per ROADMAP.
Retry budget is **3 attempts** — `WORKER_MAX_TRIES` in `apps/api/core/queue.py`,
the one number the ARQ worker and the delivery worker's exhaustion check both read.
A delivery to a client's own system (webhook, LeadSquared, Google Sheet) follows its own
persisted schedule, 8 attempts over about 27½ hours
(`integrations/service.WEBHOOK_RETRY_SCHEDULE`, WEBHOOKS §1.5); a failed recording copy waits
30s.
Only transport failures, 5xx, 408, 425 and 429 are retried; any other 4xx stops on the
first attempt as `rejected {code}`. A worker earns a retry only by raising `arq.Retry`
— a plain `raise` is terminal on the first attempt under arq 0.28.
DLQ on repeated failure; pipeline lag is a monitored SLO
(target: lead visible < 2 min after hangup). ⚠ Under arq 0.28 a plain `raise` is
terminal on the first attempt, so a worker earns the ladder above only by raising
`arq.Retry`. Full note and the incident it caused:
FLOWS §6.

## 8a. Live updates in the consoles (D-774)

D-24 chose polling for freshness and named server-sent events as the upgrade; D-774 is the
upgrade, with polling kept underneath as the floor.

- **Capture at commit, not at each write site.** `apps/api/live/capture.py` listens on the
  engine (`after_cursor_execute`) for INSERT/UPDATE/DELETE targets that touched a row, keeps
  their TOPICS on the session, and hands them over in `after_commit`; a rollback discards
  them. `apps/api/live/topics.TABLE_TOPICS` maps every table to a topic (calls, leads,
  campaigns, callbacks, knowledge_gaps, knowledge, wallet, agents, numbers, dnc, account,
  integrations, assistant, quality, healer, alerts, platform) or lists it in `QUIET_TABLES`
  with a reason; `tests/live_updates_test.py` holds that against the migrated database.
  Installed by the API and the workers at startup, never by voice-runtime (hard rule 3).
- **Publish after commit, as a hint.** `live/publish.py` sends one pipeline of Redis
  `PUBLISH`es: the tenant's channel gets `{topic, at}`, the operator channel gets
  `{topic, at, tenant_id}`. No row ids, names, numbers, amounts or text (hard rule 6). A
  failed publish is logged (`live_publish_failed`, recorder `live_publish_failed`) and
  swallowed; the write has already committed. Redis pub/sub is not a broker here: nothing
  depends on delivery.
- **Serve one stream per realm.** `GET /v1/live` (`org:read`, any realm, so a view-as
  operator hears the viewed account) subscribes to `whyb:live:tenant:<id>` only;
  `GET /v1/admin/live` (`org:read`, admin realm) to the operator channel. One pattern
  subscription per process (`live/hub.py`) fans out to bounded per-stream queues; an
  overflow or a lost subscription becomes `resync`. Every 20 s the stream re-checks its
  caller with `core.auth.still_entitled`, which reads the session row without sliding the
  idle window or treating a rotated cookie as a replay (`authn.sessions.session_still_live`)
  and re-reads membership, role and grant; it ends after 30 minutes and on SIGTERM
  (`core.bootstrap.on_exit_signal`) so a deploy's drain is not held open. At most eight
  streams per person per process. FastAPI's SSE response sends `X-Accel-Buffering: no` and a
  keep-alive comment every 15 s, inside nginx's 60 s read timeout.
- **Refetch in the browser.** `apps/web/src/lib/live/` opens the stream once per shell
  (`components/live/LiveUpdates.tsx`), maps topics to TanStack query families
  (`topics.ts`, the one map; `tests/liveTopics.test.ts` fails on a query family with no
  topic and pins the topic list to the server's) and invalidates them, coalesced over
  400 ms (1.5 s on the operator stream). `ready` and `resync` refetch everything on screen;
  drops reconnect with full-jitter backoff (1 s to 30 s); a hidden tab lets go after 30 s.
  While the stream is healthy `livePoll` stretches feed intervals to a 5-minute safety
  poll; when it is down they return to their own.
- **Motion.** A row or item that arrives live enters with `live-enter` (220 ms fade and
  4 px drop) and a table row also takes the `value-flash` tint; removed table rows fade
  out over 150 ms; a `StatusPill` and a `Metric` mark a changed value; nothing moves on
  first load or when a page is replaced rather than continued; reduced motion makes every
  update instant. A reader scrolled away from a table's top gets the `NewItemsPill`
  instead of moved content.

## 9. Metering & Billing

> **D-707 (10 Oct 2026) supersedes the managed retainer described in this document.** Every
> client is prepaid: calls draw down credit lots, and the only other charge is the optional
> monthly platform fee (`billing/platform_fee.py`), raised per client per IST month while the
> ops switch is on, paid as a separate Razorpay order into the append-only
> `monthly_fee_payments` ledger, and enforced on OUTBOUND only by the dispatch gate after a
> seven-day grace. §10.2's reading of D-11 (setup fee and retainer carry the fixed base) is the
> record of that decision, not the current model.

Append-only `usage_events` (tenant_id, call_id, unit_type[telephony_s|stt_min|tts_chars|
llm_tok_in|llm_tok_out|platform_min|…; the full list is `billing/models.UNIT_TYPES`, of which
`llm_ktok_in` and `llm_ktok_out` are no longer written (D-763)], qty,
unit_cost_paid, occurred_at) — records OUR cost
next to billable qty; per-client margin is a query, and phase-2/3 build-vs-rent decisions
use months of real data. Plans are config rows {setup_fee, monthly_fee, included_min,
overage_rate, hard_cap_min, hard_cap_spend}; invoices derive from ledger + plan. Prepaid
credit balance; **caps enforced pre-dispatch in the compliance gate**
(`apps/api/compliance/service.py::check_dispatch` — the one function every outbound path
calls: campaign dispatch, "call this lead", instant lead callback). A capped tenant's
outbound is refused (`spend_state.capped`); a self-serve/trial tenant with an empty
wallet is refused too (D-34 credits). **Inbound never reaches this gate** — the caller
initiated it, which is D-38's consent-clean property — so there is no inbound fallback
line, and voice-runtime carries no cap logic (hard rule 3 keeps it thin). ⚠ **THIS
SENTENCE READ "Inbound is unaffected and never reaches this gate" UNTIL D-551 (8 Sep
2026), AND THE FIRST HALF IS WITHDRAWN.** Not reaching the gate is not the same as being
unaffected: an EMPTY WALLET (never a spend cap, a suspension or the halt, which are all
still outbound-only) now stops answering as well, enforced as durable state AT THE ENGINE
rather than at any gate of ours — `agents/service.py::reconcile_inbound_answering` writes
the neutral message on the ledger's crossing of zero and `publish_agent` re-decides it,
because nothing of ours runs before the vendor answers an incoming call.
A client-bought number's rental is collected monthly at the price frozen at purchase — a
wallet `usage` debit for a prepaid account, a `one_time_charges` invoice line for an
invoiced one — decided in `billing/number_rental.collect_number_rental` (D-665); a refunded
credit pack takes its bonus back in the refund's own transaction (D-672). Our cost per
call is §10.0's engine minute (plus the Cartesia characters on a Studio call), and the
client is billed in 30-second steps of the call's duration (D-681).
Razorpay for collection (phase 1 can invoice manually; ledger from day 1 is non-negotiable).

## 10. Cost Model (verified July 2026; re-verify quarterly)

> **What a call costs us today is §10.0 and §10.0a.** Every leg
> runs on our keys (D-1097), so a minute's cost is the rung's operator-attested minute (line,
> hosting, Sarvam's hearing and, on Clear, Sarvam's voice) plus our Gemini's
> tokens and, on Studio, Cartesia's charge for the characters spoken. The rate card is BRD
> §6.1 (D-728: Clear ₹4.50, Studio ₹6.00 on every pack) and the margins against these costs
> are BRD §6.2. The floors a card is judged at are code-derived in
> `apps/api/billing/rates.py::cost_floor_inr_per_min` and pinned by `tests/cost_floor_test.py`.
> Clients are billed in 30-second steps (D-681).
>
> Everything else in §10 before §10.0 and from §10.2 on is the cost model the July–September
> pricing decisions were made on — a rented engine of that time with our own STT, TTS
> and LLM keys, and the self-orchestration comparisons made against it. §10.1 keeps the
> per-leg vendor rates and the model rates the code still holds.

Per-minute variable (₹), the own-stack summary: platform 1.5–2.0 (a rented engine's fee, as first modelled, never
verified) · STT 0.50 · **TTS 2.22–3.33 on the Studio voice (Cartesia Sonic 3.5 — a MONTHLY
PLAN whose MARGINAL per-character rate past the included allotment is what this band is struck
at, `billing/rates.py::CARTESIA_MARGINAL_TTS_INR_PER_10K_CHARS`; it is metered apart from the
attested minute, §10.0)**
· **LLM 0.10–0.24 (`gpt-4o-mini` on Azure OpenAI East US 2 — the band is the one- to
ten-minute curve, not a rate; supersedes D-400's 0.23–0.51 Gemini band and D-36's ₹0.00.
On the `gpt-4.1-mini` switch it is 0.27–0.64 — 2.67x, see §10.1)**
· telephony 0.40–0.90 inbound / 0.60–1.80 outbound. **Blended all-in ≈ 3.3–3.8 (launch)
→ 1.9–2.6 (phase 2)** — derived rather than adjusted. Launch is **D-36's ≈₹3.1–3.6 plus the
LLM leg at the five-minute reference (₹0.16)** = 3.26–3.76. Phase 2 is that minus the ₹1.50
platform fee plus ₹0.15–0.30 of self-orchestration compute = 1.91–2.56. These are blended mid-ladder
estimates of a stack we no longer run.


> ⚠ **THE LLM LEG IS NOT FREE AND IS NOT A FLAT PER-MINUTE RATE (D-400, repriced by D-410).**
> D-36 priced it at ₹0.00 because Sarvam 105B is free per token; it is now `gpt-4o-mini` on
> a paid Azure OpenAI deployment (South India at D-410, `eastus2` since D-449 — the
> region moved, the price did not: list price is per token and not per region). The
> computation is
> `billing/rates.py::llm_cost_inr_per_minute`, which takes a DURATION, because §6.1 resends
> the whole conversation to the model on every turn — so input tokens grow through the call
> and total input cost is quadratic in length. **The SHAPE of the calculation is unchanged
> by D-410; only the vendor price feeding it moved**, from $0.30/$2.50 per 1M tokens to
> `AZURE_LIST_PRICE_USD_PER_MTOK`'s **$0.15 in / $0.60 out** for `gpt-4o-mini` (and
> $0.40 / $1.60 for `gpt-4.1-mini`, the live switch). Cheaper on both legs and half the
> input price, which is where it lands because voice is input-dominated. On the reference
> conversation stated at `rates.REFERENCE_CALL`, on the DEFAULT model: **₹0.10/min on a
> one-minute call, ₹0.16/min at five minutes, ₹0.24/min at ten** — **less than half what
> the Gemini leg cost at every duration** (₹0.23 / ₹0.35 / ₹0.51). **The switch is not a
> free upgrade and the figures say so**: `gpt-4.1-mini` is **₹0.27 / ₹0.44 / ₹0.64**, which
> is **2.67x the default at every duration** (it is exactly 2⅔x on both the input and the
> output leg, so the ratio cannot vary with call length) and **19% to 27% MORE than the
> Gemini leg we just left**, widening with duration. `llm_cost_inr_per_minute` takes
> `model` as a REQUIRED keyword argument for that reason: a caller that priced the default
> while the deployment ran the other one would record 37 paise for every rupee actually
> spent, silently, in a ledger that is append-only. **This is still the one
> leg whose cost a longer call makes worse per minute rather than better**, which is why
> the figure is a function and not a literal.
>
> ⚠ It is also **not billed by the engine, and will never be**. A BYOK leg means the ENGINE
> pays nothing and reports nothing, and the truth arrives on an **Azure invoice, per
> subscription and not per tenant**. That is a metering gap this rate card models and no
> vendor field can close. **A Regional-Standard premium of roughly 5–10% over Global
> Standard is REPORTED (published examples to +12% and +20%) and deliberately not folded
> in** — it is the price of the residency posture, it is paid on purpose, and it is
> confirmed against a real invoice at OPERATIONS §2 gate 20c rather than guessed into a
> constant. This is the same discipline retired gate 14c applied to the Vertex question.

Fixed monthly: **priced against a DigitalOcean stack that is no longer the plan** —
~$75–125 (web/api droplet, worker droplet, managed PG, Redis, storage) ≈ ₹7–10k; plus
platform/model minimums + numbers ≈ ₹3k. **D-25/D-26 moved hosting to a single
general-purpose VPS with self-hosted Postgres and Redis**, which is fewer billed
components, so ₹7–10k is a CEILING rather than an estimate and the real figure is likely
lower. It is left standing because no host is chosen and nothing is provisioned
(LEGAL-SURFACE F-1), so there is no invoice to replace it with — re-measure at deploy.
§10.2 carries the same caveat where the number is actually used.

**Normalized platform comparison (D-32 method: BYOK legs removed, since they are
identical on every platform).** The BYOK stack is a CONSTANT — STT ₹0.50 + TTS
₹1.10–1.60 + LLM ₹0.10–0.24 (`gpt-4o-mini`, one to ten minutes) = **₹1.70–2.34/min
everywhere** (→ ₹1.60–2.10 if Sarvam's LLM is genuinely free and the leg is switched back
to it; → ₹1.87–2.75 on the `gpt-4.1-mini` switch).
**The forced-migration adder that used to sit here is GONE**: it priced BRD R-04's
Gemini-3.x step, and D-410 removed the retirement date along with the model.
Telephony (~₹0.35–0.50) is likewise constant.

**Compare like with like.** Vendors price at two layers, and the same-looking number means different
things: a MODEL price buys one leg of a call (Cartesia's voice, ₹3.29–4.40 per 1,000 characters by plan
tier, `docs/evidence/cartesia-tts-verification-2026-09-06.md`), and an ORCHESTRATION price buys the whole
call. Reading one against the other produces a ~4× error. And at launch volume **monthly floors dominate
per-minute rates** (D-32).

### 10.0 What a call costs us: `unit_cost_paid`

Hard rule 7 requires a real cost on every `usage_events` row, in an append-only ledger. No
vendor sells us a whole minute or reports one total for a call, so the meter is built from
independently priced legs.

| Leg | Quantity | Price | Source and evidence |
|---|---|---|---|
| Engine minute (every call) | billed minutes in 30-second steps (`billing/engine_minutes.PULSE_SECONDS`) | the operator-attested ₹/min for the rung's rate key (`engine_agent_routes.engine_rate_key`: `studio` for Clear, `byok_llm_voice` for Studio), held in `platform_engine_minute_prices` | `billing/engine_minutes.py`; the published parts an operator attests against are §10.0a |
| Our model's tokens | the call's input and output tokens | the attested price per thousand tokens (`billing/rates.py::llm_inr_per_ktok`) | `apps/workers/pipeline.py` |
| Cartesia synthesis (Studio calls only) | characters our transcript says the agent spoke, in thousands (`tts_kchars`) | the operator-attested Cartesia rate, billed to our own Cartesia key | `apps/workers/pipeline.py`; the vendor's plan and overage rates are §10.1's Cartesia card |

**The costing rule is the same on every leg.** Each figure passes through `billing/`, refuses
an unattested price, and never takes a catalogue number as `unit_cost_paid`. A minute with no
attested rate is UNPRICED — recorded with a NULL cost and alarmed — never priced at zero, and
`engine_minute_is_billable` is the door the offer and publish seams consult, so a minute
without a rate is not sold at all. Defaulting any leg to zero is the one response that is
never allowed: a leg we cannot price raises, exactly as `billing/rates.py::llm_inr_per_ktok`
does for a model.

**Client billing is separate** (D-681): the client is billed in the same 30-second steps on
the rung of the agent that took the call (`billing/rates.py::client_billed_minutes`), at the
rate frozen on the credit lot being spent (BRD §6.1).

### 10.0a What a call costs us on our own keys (D-1097)

Nobody sells us a whole minute. An operator attests what one costs, per
rung, and the meter multiplies it by the call's billed minutes; Gemini's tokens, and on Studio
Cartesia's characters, are metered at their own attested prices. `unit_cost_paid` has no other source
(hard rule 7). The parts below are VENDOR-PUBLISHED, each read on its vendor's page on 2 Dec 2026,
live in `billing/own_stack_costs.py`, feed the cost floors and are listed on the price screen.

| Part | Published | ₹ a minute at ₹95 a dollar |
|---|---|---|
| Pipecat Cloud, `agent-1x` active (daily.co/pricing/pipecat-cloud) | $0.01 a minute | 0.95 |
| Plivo line, in or out, streaming included, 30-second steps (our India-region console pricing page, read 11 Dec 2026; the public page says ₹0.38) | ₹0.376 a minute | 0.376 |
| Sarvam speech to text (sarvam.ai/api-pricing) | ₹0.49 a minute | 0.49 |
| Sarvam Bulbul v4 Flash, Clear only (the same page) | ₹2.00 per 1,000 characters | 1.08 at 540 characters |

| | Attested key | Parts, before our model | Billing step |
|---|---|---|---|
| Clear on our loop, Pipecat Cloud | `studio` | 2.90 | 30 s |
| Studio on our loop, before Cartesia | `byok_llm_voice` | 1.82 | 30 s |

On our own server the hosting part is that server's monthly bill over the month's minutes; the floor
keeps Pipecat Cloud's figure, the dearer one. Exotel publishes no price: its line is read off a quote.

### 10.1 Stack cost, computed from published rates (Aug 2026)

Every figure below is derived from a first-party rate card; the derivation is shown so it can
be re-checked when a rate moves. **What each card prices now:** the Cartesia card prices the
synthesis leg of a Studio call (§10.0); the Sarvam card prices the first post-call extraction
pass (`sarvam-105b`) and Saaras speech-to-text. The current Sarvam hearing and Bulbul voice
prices a call is floored at are §10.0a's (`billing/own_stack_costs.py`, read 2 Dec 2026); the
in-call LLM rows of the per-call-minute table are the margin model
`billing/rates.py::llm_cost_inr_per_minute` still computes, and `scripts/check_docs_drift.py`
reconciles them against the code.

**Assumption used throughout:** the agent speaks 40–60% of a call, at ~900 characters/minute
of actual speech → **360–540 TTS characters per call-minute**. That ratio is the single biggest
lever on the Studio cost and is measured from our own transcripts:
`GET /v1/admin/spend/tts-speaking-rate` (`billing/tts_speaking_rate.py`, the "TTS speaking
rate — measured" card on the admin spend board) reads `length(COALESCE(text_redacted, text))`
over the AGENT's turns ÷ `calls.duration_s` for every call with a transcript, across every live
tenant one RLS session at a time, and publishes the p50, the p95 and the pooled (Σ chars / Σ
minutes) chars per call-minute. **The band is the FALLBACK until the sample reaches twenty
calls** (`TTS_SPEAKING_RATE_MIN_CALLS`; below that the route returns the sample size and
`measured: false` and no figure). The first reading, 571 agent characters per call-minute over
3 calls (D-728), is below that threshold. The band lives in code as
`billing/rates.py::TTS_ASSUMED_CHARS_PER_CALL_MINUTE` and `scripts/check_docs_drift.py` §4e
diffs it against every statement of it in this document. When the card reads measured,
re-derive the Studio floor from the POOLED figure: a month's bill divides by the pooled rate,
and the tail is published as exposure rather than multiplied into a floor. Indic scripts can
run denser than the band, which pushes a Studio minute's cost up; the measurement is what
confirms or reprices it.

**Sarvam rate card, read live from `sarvam.ai/api-pricing` on 11 Aug 2026 and RE-READ off
the founder's own Sarvam dashboard on 27 Aug 2026** (`indus.sarvam.ai/model-catalogue` and
`indus.sarvam.ai/pricing/buy-credits`; this supersedes the July figures and corrects two of
our own doc errors — see the ⚠ notes below):

| Sarvam API | Published rate |
|---|---|
| **Sarvam 105B (`sarvam-105b`, chat LLM)** | **₹29.28 / 1M input · ₹10.98 / 1M cached input · ₹73.20 / 1M output** — ⚠ **NOT free; see the correction note below** — *the first post-call extraction pass and the disclosed dashboard-assist fallback* |
| Speech-to-Text | ₹30 / hour |
| Speech-to-Text **and Translate** (Saaras) | ₹30 / hour |
| STT with diarization | ₹45 / hour |
Plans: pay-as-you-go with **no minimum**; ₹1,000 free credits; credits never expire and are
universal across APIs. **Rate limits are the real constraint, not price** — 60 rpm (Starter) /
200 rpm (Pro ₹10k) / 1,000 rpm (Business ₹50k).

**Cartesia rate card — the Studio voice (D-547, D-687).** A Studio agent speaks Cartesia on
our key, and Cartesia bills that key directly. Cartesia is
**not per-character billed**: it is a monthly subscription with a character allotment and no
pay-as-you-go option, so the ₹/chars figure below is the plan's MARGINAL rate — the overage
rate past the included allotment.

| Cartesia API | Published rate | Marginal rate |
|---|---|---|
| Text-to-Speech **Sonic 3.5**, Pro plan (the plan we are on) | $5 / month, 100,000 credits (1 credit = 1 character), then **$65 / 1,000,000 credits** | ₹61.75 / 10,000 chars |

> **The overage rates are $65 / $45 / $38 per 1,000,000 credits on Pro / Startup / Scale**,
> and the smallest paid path is **Pro at $5/month**.
>
> **EVIDENCE CLASS: VENDOR-PUBLISHED.** Direct correspondence — an email reply from **Ege
> Tinmaz, Product Support Engineer, Cartesia (ege.tinmaz@cartesia.ai)** to a pricing enquiry
> the founder sent, relayed by the founder on 9 Sep 2026 and recorded at
> `docs/evidence/cartesia-tts-verification-2026-09-06.md` ADDENDUM 3. It outranks the Comet
> research run in the rest of that file, which is REPORTED. ⚠ **`cartesia.ai` and
> `docs.cartesia.ai` REMAIN EGRESS-BLOCKED FROM THIS CONTAINER** (re-measured 9 Sep 2026):
> nothing here was read from the vendor's site by this repository. The overage rates appear
> on no public page — third-party sources say to contact sales — so this correspondence is
> the ONLY source for them, which is what makes it authoritative rather than corroborative.
>
> **Conversion: this row is struck at ₹95 = US$1.00, the founder's planning rate for every frozen
> USD→INR conversion (`rates.PLANNING_USD_INR`, D-768: a founder decision, not a market reading);
> the live COST FLOOR is not.** Since 9 Sep 2026 the live floor converts at the published USD→INR rate
> (`core/fx.usd_inr_rate_now`), because Cartesia bills in dollars — see §10.3. **Below the
> allotment the real per-minute cost is higher** (the fee does not shrink and is paid
> whether or not it is spoken). The constants live at
> `billing/rates.py::CARTESIA_MARGINAL_TTS_INR_PER_10K_CHARS` (derived from the vendor's
> overage rate, never typed) and `scripts/check_docs_drift.py` §4b diffs this row against
> them in both directions.

**Cost per call-minute.** At the band above (360–540 characters a call-minute), the Studio
synthesis leg is **₹2.22–3.33** at the Pro overage rate. That is the worst MARGINAL cost — what
one more minute costs on the plan we are on — and only the refusal bound: below the allotment a
minute costs more, because the fee is paid whether or not it is spoken, so the honest cost is a
curve in the month's platform volume and the ops console prints it with the volume named
(D-556). The refusal stays frozen at ₹95 (D-768) so a currency tick cannot make a live card
un-recordable; the live-rate figure is published beside it as a warning.

| Leg | Rate | Per call-minute |
|---|---|---|
| STT — Saaras (STT+Translate) | ₹30/hr | **₹0.50** |
| TTS — Cartesia **Sonic 3.5** *(the Studio voice; the vendor's **Pro overage rate**, VENDOR-PUBLISHED — see the card above)* | ₹6.1750 / 1,000 chars | **₹2.22–3.33** |
| LLM — `gpt-4o-mini` on Azure OpenAI `eastus2` *(D-410's default and still the **base-rate** model `billing/rates.BASE_RATE_LLM_MODEL` freezes the plan rate against — no longer the platform default; region per D-449)* | $0.15/$0.60 per 1M tok | **₹0.10 (1 min) / ₹0.16 (5 min) / ₹0.24 (10 min)** |
| LLM — `gpt-4.1-mini` on Azure OpenAI `eastus2` *(the live switch, `azure_openai_model`; both allow-listed models are on the Regional-Standard matrix for this region — gate 20b reads the quota)* | $0.40/$1.60 per 1M tok | **₹0.27 (1 min) / ₹0.44 (5 min) / ₹0.64 (10 min)** |
| LLM — **`gemini-2.5-flash-lite` on Google Gemini Developer API** *(the cheapest leg we offer, and since 4 Sep 2026 the **platform default** — `Settings.platform_llm_model`. Cheaper than the base-rate model, so it carries **no** model surcharge)* | $0.10/$0.40 per 1M tok | **₹0.07 (1 min) / ₹0.11 (5 min) / ₹0.16 (10 min)** |
| LLM — `gemini-2.5-flash` on Google Gemini Developer API *(the vendor's own production recommendation; thinking budget zeroed by the engine)* | $0.30/$2.50 per 1M tok | **₹0.23 (1 min) / ₹0.35 (5 min) / ₹0.51 (10 min)** |
| LLM — `gpt-5.4-mini` on OpenAI direct `us` *(the engine's own voice recommendation, and the dearest thing we offer)* | $0.75/$4.50 per 1M tok | **₹0.54 (1 min) / ₹0.85 (5 min) / ₹1.23 (10 min)** |
| LLM — Sarvam 105B *(what D-400 superseded; the disclosed dashboard fallback and the extraction pass — **not an in-call leg**, so no per-minute curve is derived for it)* | ₹29.28/₹10.98/₹73.20 per 1M in/cached-in/out | **not ₹0.00 — see the correction note** |

> ⚠⚠ **CORRECTION (27 Aug 2026): THE SARVAM CHAT LEG IS NOT FREE, AND THIS DOCUMENT
> PRICED IT AT ₹0.00 EVERYWHERE.** The founder read his own Sarvam dashboard on 27 Aug 2026
> — Model Catalogue (`indus.sarvam.ai/model-catalogue`) and the buy-credits pricing modal
> (`indus.sarvam.ai/pricing/buy-credits`) — and `sarvam-105b` (and
> `sarvam-105b-conversations`) are priced **₹29.28 / 1M input tokens, ₹10.98 / 1M cached
> input, ₹73.20 / 1M output**. D-36's "free per token" premise, which this section reasoned
> from and which `whyb_shared/engine.py`, `workers/script_assist.py` and
> `copilot/service.py` each restate, is **withdrawn**. The card now lives in code at
> `billing/rates.py::SARVAM_LLM_INR_PER_MTOK`, where it is a REFERENCE with no path to
> `unit_cost_paid` (hard rule 7). **Re-read 10 Oct 2026 on the public page
> (https://www.sarvam.ai/api-pricing, VENDOR-PUBLISHED, founder-relayed): the same three
> figures.** The metering is now wired: the post-call extraction pass and the assistant's
> Sarvam standby are recorded at our cost (`ai_assist_ktok_*` under `call_extraction` /
> `assist_standby`, absorbed, never counted against a client's AI allowance — founder,
> 10 Oct 2026) once an operator attests the price (`POST /v1/ops/inr-llm-prices/sarvam-105b`,
> table `platform_inr_llm_prices`). Until that attestation exists the legs record nothing
> and log `ai_assist_unmetered_fallback` / `extraction_cost_unpriced` with the reason. Cached
> input is priced at the full input rate (an upper bound): the ledger has no cached-input
> unit, and the cached count rides `meta.cached_prompt_tokens`.
> **Reasoning tokens are billed as output** (github.com/sarvamai/sarvam-mcp,
> `sarvam_mcp/code/_data.py` at 92eecc8, 2 Dec 2026), so this leg costs MORE than its words.
>
> **The same reading confirms the speech-to-text rate.**
> Confirmed: `saaras:v3` **and** `saaras:v4` both at **₹30 / hour** of audio (₹45/hour with
> diarization, which this product does not enable). The STT rate has a code home
> (`STT_INR_PER_HOUR` in `billing/rates.py`) and `scripts/check_docs_drift.py` §4d diffs it
> against this section in both directions and across both spellings.
> ⚠ **Rate limits are per ACCOUNT, not per key** (same file): 60 requests/minute on
> `sarvam-105b` chat without a paid plan, pooled across every key on the account — a second
> key buys no capacity.

⚠ **Every LLM rate above is the vendor's published LIST price and none of them is what a
bill is computed from.** The authoritative billing figure is an **operator attestation** —
the founder's reading of his own invoice, entered in the ops console — because a list price
is not what an account pays: Azure's mandated **Regional Standard** deployment is
vendor-confirmed at **+10%** on the two rows above (`$0.165/$0.66` and `$0.44/$1.76` in East
US 2, read 23 Aug 2026), Gemini 3.6/3.7 Flash carry a dated 2x step on 1 Jan 2027, and
negotiated rates appear on no page at all. These rows are the **margin model**: they are what
`scripts/check_docs_drift.py` scores against `llm_cost_inr_per_minute`, which reads the
catalogue reference deliberately so the figure is identical on a laptop, in CI and on a
founder's screen. `billing/rates.py::llm_inr_per_ktok` is the billing door and it **raises**
for a model nobody has attested — an unpriced minute is unmetered spend, not a free one.

### 10.3 Reconstructing Outpero's economics (why their ₹3/₹5/₹7 tiers work)

> **SUPERSEDED where it proposes a voice-quality ladder.** Our own voices are two rungs chosen
> per agent (D-547, D-687): **Clear** (Sarvam's voice on our key) and **Studio** (Cartesia on
> our key), on the card in BRD §6.1 (D-728: ₹4.50 and ₹6.00 on every pack). The
> v2 and v3 Sarvam figures below are the historical inputs this reconstruction was built on,
> and Outpero's own `rates.sarvam_per_min` is THEIR bundle's symbol for THEIR tier and was
> never ours. Whether Studio's Telugu beats Clear's is the ear test (OPERATIONS §2 gate T-6).

With the verified Sarvam rate card, their pricing reconciles cleanly — and the reconstruction
is instructive because **they buy the same inputs we do.** Confidence is marked per line.

**★ Their voice tiers are TTS-VENDOR tiers — read directly out of their shipped JS bundle
(`app.outpero.com/assets/*`, 11 Aug 2026), not inferred:**

```
value:    rates.sarvam_per_min      →  ₹3/min
standard: rates.smallest_per_min    →  ₹5/min
premium:  rates.cartesia_per_min    →  ₹7/min
```
The same `rates` object also carries `ai_per_use` (their AI-generation charge), and voices
carry a `provider` field plus `voice_id`. **This is verified evidence, and it corrects an
earlier assumption in this document:** the ₹7 "exclusive Outpero native Telugu speakers"
tier is **Cartesia**, not a premium Sarvam voice — and **Sarvam is their cheapest tier.**
A third vendor appears that we had not tracked: **Smallest.ai** (Indian TTS) at the ₹5 tier.
*(Smallest's public rate reads ~$0.09/min of generated audio, which is too vague and too high
to reconcile — do not build on it without direct verification.)*

> ⚠⚠ **"SARVAM IS THEIR CHEAPEST TIER" IS TRUE AND HAS ALREADY MISLED A READER OF THIS
> DOCUMENT. THE VENDOR IS NOT THE MODEL.** On 6 Sep 2026 a session read that sentence and
> concluded that Outpero sell *"the identical Sarvam voice at ₹3/min — same inputs, 40%
> cheaper"*, and carried that into a pricing recommendation. It is wrong, and the arithmetic
> in this very section is what refutes it: **a ₹3/min tier cannot carry a Sarvam v3 TTS
> leg.** §10.1 prices v3 at **₹1.08–1.62/call-minute** and v2 at **₹0.54–0.81** (v2 was live
> at half the v3 rate). Add STT ₹0.50, an LLM leg and any telephony, and ₹3 does not close
> on v3 at any plausible margin; on v2 it closes at roughly break-even.
>
> **FOUNDER EAR-TEST, 6 Sep 2026 (FOUNDER-OBSERVED, relayed):** the ₹3 tier "literally
> robotic voices". That is consistent with **Sarvam TTS v2** and not with v3, and it is the
> evidence that settles which Sarvam model sits behind `rates.sarvam_per_min`. Their ₹7
> premium is Cartesia; so is our Studio voice. On the D-728 card our Clear voice is ₹4.50,
> ₹1.50 above their cheapest tier, and Studio is ₹6.00, under their ₹7 premium on every pack.
>
> So the honest competitive line is **not** "they undercut us on the same voice". ⚠ **WHAT IS
> STILL UNVERIFIED, AND MUST NOT BE WRITTEN AS FACT:** whether our Clear voice *matches*
> Cartesia's quality on Telugu. That is an ear judgement nobody in this tree has
> made on Telugu clinic sentences (§5 already lists it as "ear-test at verification"), so
> "premium voice at the standard price" stays a claim awaiting a dated founder attestation.
>
> **THE GENERAL LESSON, which is why this note is this long:** the tier table above is
> VERIFIED evidence about *which vendor* serves each rung, and says nothing about *which
> model*. A verified fact read one field wider than it was measured is exactly the hard
> rule 11 failure the rule was written for, and it happened here to a reader who had the
> refuting numbers on the same page.

| Input | Value | Confidence |
|---|---|---|
| STT (Sarvam) | ₹0.50/min | **verified rate** |
| LLM (Sarvam 105B) | ⚠ **NOT ₹0.00** — ₹29.28/₹10.98/₹73.20 per 1M in/cached-in/out (founder's dashboard reading, 27 Aug 2026; the "free per token" figure this row carried is withdrawn — see §10.1's correction note) | **VENDOR-PUBLISHED** *(theirs; ours moved to a paid leg at D-400, to Azure OpenAI at D-410 and to `eastus2` at D-449, so this row is a statement about a COMPETITOR's inputs and not about ours)* |
| TTS by tier | Sarvam → Smallest → Cartesia | **verified from their code** |
| Telephony (India mobile) | ₹0.35–0.50/min | estimate |
| Orchestration | **unknown** | ⚠ **NOT ESTABLISHED — see below** |

> ⚠ **Correction — do not repeat the earlier claim that Outpero self-orchestrates.** That was
> an inference from their security page ("the voice engine", private-network agent API) and
> their mid-call cross-provider failover, and it was stated far more confidently than the
> evidence supports. **Evidence now points the other way, or at least muddies it:
> Sarvam, Smallest and Cartesia are all three on a rented orchestrator's published voice list.**
> A vendor trio that exactly matches a rented orchestrator's provider menu is at least as
> consistent with *being a customer of one* as with building their own. Their footer
> ("BACKED BY Sarvam · Cartesia **| Startups**") likewise indicates vendor programmes, which
> cuts against the "they pay nothing upstream" reading.
>
> **The client bundle cannot settle this** — calls run over PSTN, never through the browser,
> so no orchestration vendor would appear there (and indeed no LiveKit/Twilio/Daily/Agora/
> WebRTC strings do; the only media code is `getUserMedia`/`MediaRecorder` for the in-browser
> "Talk" and voice-input features). **Treat their orchestration layer as UNKNOWN** until we
> have direct evidence, and do not build any cost or strategy conclusion on top of it.

**What survives as verified and useful:**

1. **The tier ladder is a vendor ladder, and we can build the same one.** Pricing a
   value/standard/premium tier off *which TTS vendor serves the call* is a clean, provable
   model — and every vendor they use is available to us at published rates. Our own rungs are chosen by measured Telugu quality rather than by their ordering.
2. **Sarvam is their *cheap* tier, which is a positioning fact worth knowing.** They sell
   Cartesia as the premium "native Telugu" experience. Whether Cartesia actually beats
   Sarvam TTS v3 on Telugu is an **ear test we should run** — if it does not, their premium tier
   is a pricing story rather than a quality one, and that is directly usable in a sales
   conversation. If it does, we should adopt Cartesia for our own premium tier.
3. **What their economics prove is nothing about orchestration** — only that a competitor
   retails Sarvam-served calls at ₹3/min. Since our Sarvam-served cost is ₹1.04–1.31/min in
   models plus telephony, **₹3/min retail is within reach of our own loop's cost** (§10.0a).

### 10.2 Effective cost per minute WITH fixed monthly costs amortized

The ₹2.89–4.28 own-stack range (as §10.1 derived it in Aug 2026) is **variable cost only**. It is not what a minute actually costs us
until the fixed base is carried. Applying the D-32 floor rule to ourselves (we applied it to
LiveKit and to Outpero; it binds here too):

*(This section's variable band read **₹2.98–4.32** from this document's first commit until
20 Aug 2026 — the ₹2.89 floor with two digits transposed, and the pre-D-400 ₹4.32 ceiling.
The effective column was internally consistent with those two numbers, so correcting the
band moved every row by 5–10 paise; the conclusions below are unchanged and the break-even
still lands near 5,000 platform-minutes.)*

**Fixed monthly base ≈ ₹10–13k** — infra ₹7–10k + platform/model minimums and numbers ≈ ₹3k.
*(This range predates D-25/D-26, which moved us to a general-purpose VPS with self-hosted
Postgres; the true figure is likely lower — re-measure at deploy.)*

Crucially this base is **shared across all tenants**, so the divisor is **total platform
minutes**, not one client's usage:

| Total platform min/month | Fixed share | + variable | **Effective ₹/min** |
|---|---|---|---|
| 1,000 (client #1 only) | ₹10.0–13.0 | ₹2.89–4.28 | **₹12.9–17.3** |
| 2,500 | ₹4.0–5.2 | ₹2.89–4.28 | **₹6.9–9.5** |
| 5,000 | ₹2.0–2.6 | ₹2.89–4.28 | **₹4.9–6.9** |
| 10,000 | ₹1.0–1.3 | ₹2.89–4.28 | **₹3.9–5.6** |
| 20,000 | ₹0.5–0.65 | ₹2.89–4.28 | **₹3.4–4.9** |

**Three consequences, and the first one is uncomfortable:**

1. **D-11 prices overage at ₹6–8/min, which is below our true cost until roughly 5,000 total
   platform minutes/month.** At client #1 alone we are underwater on any minute sold at the
   overage rate. This is not an argument to raise the overage price — it is the reason D-11 is
   deliberately **not** pure per-minute: the **setup fee funds the build and the retainer
   carries the fixed base** while volume is too low to amortize it. D-11's structure is
   *validated* by this table, not threatened by it. What the table does forbid is ever
   discounting to a pure per-minute deal before ~5k min/month.
2. **Our unit economics are a volume story, not a rate story.** Nothing about the model works
   at one client and everything works at five. That makes client #2–5 an economic
   requirement, not just growth.
3. **This is precisely the structure Outpero already uses, at a different price point.** Their
   **₹1,899/employee/month recovers fixed cost per seat**, which lets their per-minute rate sit
   close to variable cost (₹3/₹5/₹7). Their effective rate therefore behaves exactly like ours:
   **₹19/min at 100 min/month, ₹7.8 at 500, ₹6.4 at 1,000, ₹5.3 at 5,000** — i.e. their "from
   ₹3.5/min" headline is a high-volume asymptote, and at realistic SMB volume they are in the
   same ₹5–8/min band our D-11 overage occupies. The difference is packaging, not physics: they
   recover the base per-seat and advertise the variable; we recover it in a retainer and
   advertise the bundle. **Any competitive comparison must be made on effective ₹/min at a
   stated monthly volume, never on headline rates.**

**What the Aug-2026 Outpero teardown adds to this model** (evidence:
`docs/evidence/outpero-teardown-aug2026.md`): a direct competitor in our exact segment
retails at **₹3/₹5/₹7 per minute by voice tier**, which is at or below our *cost* on a
rented engine. They achieve it by **self-orchestrating** (their own voice engine — proven
by their mid-call cross-provider failover, which is impossible without owning the pipeline)
and by running on **Sarvam + Cartesia startup-programme credits** — a subsidy, not a durable
cost structure. Two corrections this forces on how we read their price: their per-minute
figures **exclude their own ₹1,899/employee/month fee** (effective cost is ₹19/min at 100
min/month, ₹6.4 at 1,000, ₹5.3 at 5,000 — the D-32 floor rule again), and their **"native
Telugu" voices are the ₹7 Premium tier**, so the ₹3.5 headline and the Telugu claim are
mutually exclusive.

**Single-vendor concentration risk (new, act on this).** We currently take *both* STT and
TTS from Sarvam. Outpero deliberately runs two model vendors and fails over between them
mid-call. Add **Cartesia Sonic as a second TTS candidate** to the pilot: Telugu (`te`) is
supported (verified in their TTS API docs, 42 languages), and at the Scale tier
($299/mo ≈ 10,667 TTS-minutes → ~$0.028/TTS-min → **≈ ₹1.0–1.5 per call-minute** at our
40–60% ratio) it is broadly cost-comparable to Sarvam TTS v3 while removing a single point of
failure and hedging that model's unpinned beta price. Caveats to verify: Cartesia plans are
**credit pools** (the per-product minute figures assume the whole pool goes to that product,
so TTS and STT allowances are not simultaneously available), concurrency is tier-capped
(TTS 2–15), and **Telugu voice quality is an ear test, not a docs claim**.
Phase triggers (numeric, pre-committed):
- **Phase 2 (own orchestration on CPU hosts — models stay APIs), which D-1125 took:** when
  sustained volume > ~10–15k min/month OR a feature needs pipeline control (T1/T2 RAG
  tiers, custom turn-taking). Break-even vs ₹1.5–2/min fee is ~2k min/month; the real cost
  is engineering the barge-in/turn-taking 20%, hence the volume gate.
- **Phase 3 (self-host models on GPU):** sustained > ~50k min/month AND Telugu-quality
  open TTS exists. Below that, a 24/7 GPU at ~$0.72–0.79/hr loses to APIs on utilization.

### 10.7 Embedding cost is per document, not per minute

Caller lookups at call start read our own tables and buy no embedding. Our embedding traffic
is:

- **Knowledge projection**, once per document version at publish: `kb_chunks` is embedded by
  `workers/kb_embeddings.py` with `retrieval/embedding.EMBEDDING_MODEL`
  (`gemini-embedding-2` on our Google key, §6, D-952). A 50-page knowledge
  base is roughly 25,000 tokens (ESTIMATE).
- **What a source says in short** (D-1349), once per version of its words, and once per website
  rather than per page: a chat model, not an embedding, metered as `knowledge_digest` on the
  client's AI allowance (`workers/kb_digest.py`).
- **Dashboard, CRM and in-call search**, one query embedding per search that reaches the
  dense arm; an in-call `search_knowledge` question is one (`worker/in_call_knowledge.py`).
- **Caller memory buys no embedding.** The agent is told the last calls' summaries from our
  records (`crm/caller_lookup.py`, `caller_memory_calls_recalled`); our distiller was removed
  (D-973).

**Hard rule 7 gates every one of them.** An embedding is bought only once its model's price is
attested (`retrieval/embedding.embedding_price_is_billable`); until then the leg is a no-op and
nothing is charged. When rupees are spent they are visible per client and separately from
dashboard AI, on the admin spend board (`AbsorbedAiSpendOut.kb_used_inr`) and on the client's
own screen (`AiQuotaOut.kb_used_inr`).

**What an attested price would cost is not a number anybody here has.** The volume scales with
what clients upload, not with how much they are called, and there is no client upload figure to
multiply; the formula is tokens published × the attested input rate, and the multiplicand is
UNKNOWN until there are clients uploading.

## 11. Multi-Tenancy & Security (engineering-level; full detail in SECURITY-COMPLIANCE.md)

Flat tenancy (no reseller tree — decided): Organization → Users(role: owner|staff) →
Agents → Calls/Leads/KB. tenant_id on every row; **Postgres RLS on every tenant table**
(policy: tenant_id = current_setting('app.tenant_id')); the API sets the GUC per request
from the verified session; a missing GUC yields zero rows, never all rows.
Admin realm (admin.whybvoice.com) and client realm (app.whybvoice.com/c/<slug>/…) are
separate route trees, separate first-party session modules, separate `__Host-` cookies and
separate deploys — and the boundary is the four mechanisms in §2's Auth bullet, not the
two vendor applications this line named before D-177. The hostname half is enforced at the
edge (`location ^~ /admin { return 404; }` on `app.`, `^~ /c/` on `admin.`), which stopped
being "worth doing" and became load-bearing the moment a `__Host-` cookie set by the API
started being sent from either hostname (AUTH-MIGRATION §3). Slugs are auto-generated,
immutable, reserved-word-filtered. Client credentials/engine keys in a secrets manager,
never in DB plaintext; recordings envelope-encrypted per tenant; append-only audit_log
(who viewed which recording/lead, when); staging vs live agent config with promote action
(in our layer, via engine_staging_ref).

## 12. Non-Functional Requirements

Availability: 99.5% for voice-runtime webhooks (v1). Recovery: PG PITR + nightly
snapshots; storage versioning; RTO 4h / RPO 30min (D-928). Load: 20 concurrent calls v1 headroom
(engine handles media; our webhook path must be O(ms)). All external calls have timeouts +
circuit breakers; webhook handlers ack fast and defer to workers. Everything (including
DLT template text and system prompts) lives in git.
