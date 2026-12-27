# Runbook — Campaign is not dialling

Symptom: a client reports their campaign launched but nobody is being called; or the
`connected` count on the campaign screen has stopped moving.

The dispatch tick (`dispatch_campaign_tick` in `apps/workers/campaign_dispatch.py`) runs
every 30 seconds (cron `second={0, 30}` in `apps/workers/settings.py`). Work the checks
below IN ORDER — they go from "all tenants halted" to "this one contact blocked", which
is also cheapest-first.

Ground rules before any SQL: production access goes through the audited admin path —
distinct role, always-audited queries (SECURITY-COMPLIANCE.md §"Admin access path").
Read-only SELECTs only. Never select `phone_e164` or transcript text into a ticket or
terminal you'll paste from (hard rule 6) — every query below returns ids and counts.

## 1. Big red switch (halts ALL tenants)

**Console: Operations (`/admin/ops`)** says whether outgoing calls are halted and why, and has both
buttons: **Halt all outgoing calls**, **Resume outgoing calls**. The rest of this section is for a
console that does not load.

The tick checks this once, up front, and returns `"halted_by_big_red_switch"` without
touching a single campaign (`apps/workers/campaign_dispatch.py`).

1. Ask the API (never shed — `/v1/ops` is in `ALWAYS_ALLOWED_PREFIXES`,
   `apps/api/core/loadshed.py`): `GET /v1/ops/platform` with an admin-realm principal
   holding `ops:manage` (`apps/api/ops/routes.py`). Response:
   `{"load_shed_mode": "...", "outbound_halted": true|false, "halt_reason": "..."|null}`.
2. Or read the durable truth directly — one row, id 1:

   ```sql
   SELECT load_shed_mode, outbound_halted, halt_reason, changed_by, changed_at
   FROM platform_state WHERE id = 1;
   ```

3. `outbound_halted = true` → someone pulled the switch. **`halt_reason` says why**, in
   the words of whoever pulled it; it is required to halt and cleared on release, so a
   non-null value here is always about the halt in force right now. Read it before
   considering un-halting — the question is whether that condition still holds.
   `audit_log` supplies the rest: `ops.halt_outbound` names WHO and WHEN. (It does not
   carry the reason text: `audit_log` has no summary column, and `write_audit`'s summary
   goes to the log stream keyed by entry id — which is exactly why the reason now lives
   on the row.) Un-halt is:

   ```
   POST /v1/ops/platform
   X-Confirm-Action: release_outbound
   {"outbound_halted": false, "reason": "engine recovered, dialling resumed"}
   ```

   **The confirmation header names the transition, and only that transition**
   (`platform_confirmation`, `apps/api/ops/routes.py`): `halt_outbound` to pull the
   switch, `release_outbound` to lift it, `set_load_shed:<mode>` to move the load-shed
   mode, and the two joined with `+` (halt half first) for a request that does both —
   e.g. `release_outbound+set_load_shed:normal`. The older `set_platform_state` header
   authorises nothing now, in either direction; if you send it you get 403
   `step_up_required` whose `remediation` prints the exact header to repeat with. Never
   flip the row with SQL: that skips the cache invalidation in `set_platform_status`,
   the audit entry, and the reason.

4. **A halt has a SECOND arm, and it is the one to check when phones ring anyway**
   (D-432). The switch stops this platform placing dials; it does not by itself stop the
   ones the voice platform has already accepted, because that vendor answers
   `status: queued` for every dial and holds the surplus over the account's concurrency
   ceiling in a queue we cannot see. So `POST /v1/ops/platform` with
   `outbound_halted: true` also queues `recall_queued_dials`, which asks the engine to
   drop every outbound call still `queued` or `ringing` with a vendor-issued id and stamps `calls.recall_requested_at` on each one it pulled back.

   **What it CANNOT do**: the vendor's stop route *"cannot stop a call already in
   progress"*. A dial that started ringing between the scan and the stop runs to its
   end, and no route in their API hangs up on a live caller. `dial_recall_unstopped`
   names those; treat the count as the number of phones that will still ring.

   Every dial is asked for, some hundreds a run, one run after another until none is left; the
   dials that could not be stopped are named in one `dial_recall_unstopped` at the end.

   **To run another pass** — after clearing whatever caused `dial_recall_unstopped`,
   `dial_recall_impossible`, `dial_recall_abandoned` or `dial_recall_not_queued` —
   re-post the SAME halt with the same `halt_outbound` header. Re-posting a halt already
   in force is safe and is the intended lever: the stamp means the second pass sees only
   the dials the first did not reach. What is still queued at the vendor:

   ```sql
   SELECT count(*) FROM calls
   WHERE direction = 'outbound' AND status = 'queued'
     AND recall_requested_at IS NULL AND engine_call_id NOT LIKE 'local:%';
   ```

   (Run it as an admin/owner role — `calls` is RLS'd, so an app-role session sees only
   its own tenant. `local:` ids are pre-dial intent rows the vendor never named; nothing
   can be stopped for them and `_reap_stuck_dialing` settles them.)
4. Note the read path is memo (5s) → Redis (`whyb:platform_state`) → Postgres
   (`apps/api/core/loadshed.py`). Worst-case staleness after an un-halt is seconds, not
   minutes — if dialling doesn't resume within two ticks, keep going down this list.

## 2. Read the tick's own verdict

Each tick returns one string (ARQ job result / worker logs). Match it:

| Return string | Meaning | Go to |
|---|---|---|
| `halted_by_big_red_switch` | Platform halt | step 1 |
| `no_outbound_pool` | Reserve ≥ total lines; pool is zero. Also fires alert `WORKER_STALL` / `outbound_pool_empty` | step 3 |
| `pool_saturated active=N` | Pool exists but N active calls consume it all | step 3 |
| `no_running_campaigns` | No campaign in status `running` had slots > 0 | steps 4–5 |
| `handed_to_a_running_refill` | The pass for a line that just freed is doing this tick's work | none |
| `dialled=X blocked=Y exhausted=Z started=S short=W` | Tick is working; the problem is per-campaign or per-contact | steps 6–8 |
| …with `short=W`, W > 0 | W clients cannot have the calls at once every client is guaranteed: too few lines for everybody calling. Also fires alert `WORKER_STALL` / `guaranteed_lines_short` | step 4a |

All strings from `dispatch_campaign_tick` in `apps/workers/campaign_dispatch.py`.

## 3. Platform pool exhaustion

What there is, who has it and who waits is on **Operations > Phone lines** (`GET /v1/ops/call-capacity`). The
arithmetic is FLOWS §5: the engine's lines (`bolna_max_concurrent_calls` or
`pipecat_max_concurrent_calls`, 10 unless changed) and Plivo's (`plivo_max_concurrent_calls`, 50),
less the lines kept for callers (`inbound_reserved_lines`, else `max(1, ceil(lines ×
INBOUND_RESERVE_RATIO))`, or what our busiest hour needs if more). At 10 lines that is 7 for calls
out, shared across ALL tenants. `paused: true` in it means Plivo refused a call for its limit within
the last ten seconds.

Per tenant (tenant-scoped session; run for each suspect tenant):

```sql
SELECT direction, status, count(*)
FROM calls
WHERE status IN ('queued', 'ringing', 'in_progress')
  AND updated_at > now() - interval '1 hour'
GROUP BY direction, status;
```

- Counts that look too high vs. real traffic are stranded rows: a call whose
  final event never reached us. Each ages out of the line count at its horizon on its
  own; nothing has to release it. Check webhook delivery
  (`runbooks/webhook-delivery-failures.md`) rather than fixing rows by hand.
- `no_outbound_pool` (pool ≤ 0) means config, not traffic: someone lowered
  the engine's `*_max_concurrent_calls` or raised the inbound reserve. Fix the config, not the
  data.
- A dial the tick did not make (the "call this lead" button, lead ingest, a call-back) is
  refused `carrier_lines_busy` by the same count inside `agents.service.dispatch_call`.
- After a `429` from the engine every dial is held off for its `Retry-After` (at least 60 s,
  at most 15 min); the tick reads the same hold (`engine/dial_lines.dial_backoff_remaining_s`).

### 3a. Is the engine's `*_max_concurrent_calls` still the account's real number?

It is OUR typed-in reading of the account's ceiling. On Bolna it is the total concurrency on
Bolna's Account page (`runbooks/bolna.md`, Set it up, step 5); **Check now** on the set-up page
shows how many calls Bolna runs at once, and `bolna_call_limit_lower` fires when the account
runs fewer than the setting says. On our own loop it is the phone carrier account's limit.
Set too LOW, the platform idles lines the account allows. Set too HIGH, the surplus dial is
refused or waits at the vendor.

## 4. Per-tenant ceiling

A client may have at once the least of: its own number (`organizations.call_lines`, else
`client_lines_most`), its plan's `concurrency_ceiling` in effect, and on our own loop its share of
it (`own_loop_places_per_business_pct`). Calls in and out count together, and its campaigns share
what it is given, the oldest first, each up to its slider. In the tenant's session (`:pool` is the
outbound pool from step 3, 7 at the defaults):

```sql
SELECT c.id, c.status, c.concurrency,
       p.concurrency_ceiling AS ceiling_on_the_plan,   -- NULL = the pool
       least(coalesce(p.concurrency_ceiling, :pool), :pool) AS ceiling_in_effect,
       o.call_lines AS account_lines                   -- NULL = the platform default
FROM campaigns c
JOIN organizations o ON o.id = c.tenant_id
LEFT JOIN LATERAL (
  SELECT concurrency_ceiling FROM plans
  WHERE tenant_id = c.tenant_id
    AND (effective_from IS NULL OR effective_from <= now())
    AND (effective_to IS NULL OR effective_to > now())
  ORDER BY coalesce(effective_from, '-infinity'::timestamptz) DESC, created_at DESC, id DESC
  LIMIT 1
) p ON true
WHERE c.status = 'running' AND c.archived_at IS NULL;
```

A gap between the plan and the pool is a **commercial** problem, not a dispatcher one: the
client was sold lines the platform does not have. Raise the pool (step 3a) or reprice —
never widen the clamp.

A tenant whose active-call count (step 3) ≥ ceiling gets zero slots every tick — that is
the design working (one client must not starve another's inbound), not a bug.

### 4a. Its lines went to others — `guaranteed_lines_short`

Free lines are dealt by one rule (`engine/line_sharing.deal`): everybody calling is given two at
once first, whoever waited longest first, then the fewest on goes next. So one client with nothing
while others dial is a wait of seconds, not a state. When there are fewer lines than two for each
client calling, `short=W` and the alarm say so, with up to five ids; each still gets its turn.

- It clears by itself: a crowd at one hour. It keeps firing: more lines are needed, on Plivo and on
  the call service together (the smaller of the two is the limit).
- One client must go faster than the rest: raise its own number on its page. That is its most, never
  a promise, and the guarantee of the others still comes first.
- A campaign that had lines and called nobody is left out of the sharing for a minute
  (`campaigns.dial_held_until`), and its log line says why (`campaign_dispatch_blocked`,
  `campaign_dispatch_held_off`). Go to steps 6 to 8.

## 5. Campaign status

Only `status = 'running'` campaigns are dispatched. Lifecycle
(`apps/api/campaigns/service.py`, `apps/api/campaigns/routes.py`):
`draft` / `scheduled` → `running` (launch) → `paused` (pause; resume goes back to
`running`) → `completed` (auto, when nothing is left `pending` or `dialing`).

```sql
SELECT id, status, launched_at, concurrency, updated_at
FROM campaigns WHERE id = :campaign_id;
```

- Still `draft`? Launch never succeeded — `launch_campaign` raises
  `campaign_launch_blocked` listing named blockers (`launch_blockers` in
  `apps/api/campaigns/service.py`): `status`, `agent_not_live`, `disclosure_missing`,
  `dlt_template_missing`, `dlt_template_not_approved`, `dlt_template_mismatch`,
  `number_missing`, `number_series_mismatch`, `no_contacts`. The client sees these on
  the launch button; fix the named item (e.g. `set_template_status` recording the
  registrar's approval is an audited admin action). That list is the CAMPAIGN's own
  paperwork; `launch_blockers` also carries the tenant-level refusals — `kyc_missing` /
  `kyc_not_verified`, `spend_cap` and `no_credits` — which are properties of the ACCOUNT and are worked in
  `calls-stopped.md`. `GET /v1/campaigns/{id}/launch-check` returns all of them by name,
  exhaustively, rather than one at a time.
- `paused`? Someone paused it. Resume is the client's button (CAS `paused → running`) —
  and note it is a bare CAS with no gate, which is why step 6 exists.
- `completed` with contacts uncalled? Check for `dnc_blocked`/`failed` rows in step 7 —
  completion only requires zero `pending` + `dialing`.

## 6. The standing gate — a `running` campaign refused on every tick

This is the step people skip, and it is the one that explains a campaign that says
`running`, shows no progress, and produces a tick line where **everything is zero**.

Before claiming a single contact, the tick asks `dispatch_blockers`
(`apps/api/campaigns/service.py`) once per campaign inside the claiming transaction. If
anything comes back it records `record_compliance_block(rule=...)` per rule, logs
`campaign_dispatch_blocked`, and returns `{"dialled": 0, "blocked": 0, "exhausted": 0}` —
so `blocked=` in step 2's string stays **0** even though the campaign was blocked. The
only signals are:

- the WARNING log line `campaign_dispatch_blocked`, carrying `campaign_id` and a
  comma-separated `rules` list (ids and rule names only — never a number, never client
  wording); and
- the `compliance_blocks` metric, labelled by rule.

If a client's campaign is `running` and quiet and the tick reports zeros, look for that
log line **before** looking at contacts.

The rules it carries are the standing subset of the launch check — the agreements, the
consent provenance, the channel and the national preference scrub, which can each fall
out of date while a campaign runs. (The first-campaign hold it also carried was removed
by D-783, 15 Oct 2026.)

**Why it is asked here and not only at launch.** `resume` moves a campaign from `paused`
back to `running` with a bare CAS and no gate, so a campaign can sit paused for a week and
come back running with nothing having re-read the paperwork; the tick asks every time.

## 7. Contact states

Contact statuses (`apps/api/campaigns/service.py`, `apps/workers/campaign_dispatch.py`):
`pending` → `dialing` (CAS claim, attempts+1) → `connected` (call completed) /
back to `pending` with `next_attempt_at` (no-answer/busy/failed, retry ladder) /
`failed` (ladder exhausted) / `dnc_blocked` (terminal — launch scrub or per-dial DNC hit).

```sql
SELECT status, count(*),
       count(*) FILTER (WHERE next_attempt_at > now()) AS waiting_on_backoff
FROM campaign_contacts
WHERE campaign_id = :campaign_id
GROUP BY status;
```

Example (ids and counts only — never select `phone_e164`):

```
   status    | count | waiting_on_backoff
-------------+-------+--------------------
 pending     |   140 |                140
 dialing     |     3 |                  0
 connected   |    41 |                  0
 dnc_blocked |    16 |                  0
```

Interpretation:

- All `pending` with `waiting_on_backoff` = count → nothing is DUE. The claim query
  only takes `pending` rows with `next_attempt_at IS NULL OR next_attempt_at <= now()`.
  Backoff comes from the retry ladder (`retry_policy`, default
  `{"max_attempts": 3, "backoff_minutes": [30, 120]}` —
  `DEFAULT_RETRY_POLICY` in `apps/api/campaigns/service.py`) or from a non-terminal
  gate block (+30 minutes, step 8). Wait it out.
- Rows stuck in `dialing` → the reaper (`_reap_stuck_dialing`,
  `apps/workers/campaign_dispatch.py`) runs at the start of every per-campaign dispatch
  and returns any `dialing` row with `last_attempt_at` older than 30 minutes to
  `pending` (with a further 30-minute `next_attempt_at`). A `dialing` row younger than
  30 minutes is normal: it stays `dialing` until the post-call pipeline calls
  `resolve_campaign_contact` with the call outcome — `completed` → `connected`,
  anything else (no_answer, busy, failed) → the retry ladder, exhausting into `failed`.
  `dialing` rows older than 30 minutes that the reaper is NOT clearing means the tick
  isn't reaching this campaign at all — go back to steps 2–4.
- Rows resolved by call:

  ```sql
  SELECT cc.id, cc.status, cc.attempts, cc.last_call_id, ca.status AS call_status
  FROM campaign_contacts cc
  LEFT JOIN calls ca ON ca.id = cc.last_call_id
  WHERE cc.campaign_id = :campaign_id AND cc.status = 'dialing'
  ORDER BY cc.last_attempt_at
  LIMIT 20;
  ```

## 8. Per-dial compliance gate

Every claimed contact passes TWO checks at dial time, in this order — the launch scrub
was UX, these are the law (hard rule 5). A blocked dial increments the tick's `blocked=`
count and the `compliance_blocks` metric, labelled by rule (`_refuse_contact` is the one
writer of both halves; until it existed the metric fired only for the once-per-campaign
refusal in step 6, so this sentence described the per-dial path and was not true of it).

**First, the CAMPAIGN's own two live facts** (`campaigns.service.campaign_dialable_now`),
re-read per contact because the claim has already committed and `_run_tick` chose this
campaign before any tenant dialled:

| rule | Effect on the contact |
|---|---|
| `campaign_not_running` | someone paused/cancelled it, or a safety auto-paused it, while the batch was in flight — non-terminal |
| `campaign_window_closed` | the campaign's OWN narrowed `calling_hours` closed since the tick chose it — non-terminal |

**Then the per-number gate**, `check_dispatch` (`apps/api/compliance/service.py`):

| rule | Effect on the contact |
|---|---|
| `big_red_switch` | back to step 1 |
| `account_suspended` / `account_closed` | non-terminal — the ACCOUNT is stopped; `calls-stopped.md` |
| `agent_missing` | non-terminal: `pending`, `next_attempt_at` +30 min, attempt refunded |
| `disclosure_missing` | non-terminal (but fix is on the agent — it may not dial at all) |
| `agent_not_live` | non-terminal — agent must be published |
| `agent_inbound_only` | non-terminal — wrong agent wired to the campaign |
| `kyc_missing` / `kyc_not_verified` | non-terminal — self_serve/trial identity not cleared (D-47) |
| `spend_cap` | non-terminal — tenant hit their monthly cap (`spend_state.capped`) |
| `no_credits` | non-terminal — self_serve/trial wallet empty (D-34) |
| `calling_hours` | non-terminal — outside 09:00–21:00 IST (`DEFAULT_WINDOW`) |
| `agreements_not_accepted` | non-terminal — the client has not accepted the current Terms/DPA/AUP |
| `account_missing` | non-terminal — no organization row for the tenant; `calls-stopped.md` |
| `platform_maintenance` | non-terminal — a maintenance window is draining dials; resumes when it closes (`maintenance-window.md`) |
| `truthful_answer_drift` / `disclosure_not_said` | non-terminal — the agent's live engine prompt or opening lost a disclosure; republish the agent (`agent-engine-drift.md`) |
| `outbound_pledge_missing` / `outbound_pledge_outdated` | non-terminal — the owner has not accepted the current no-cold-calls pledge (D-692) |
| `payment_dispute` / `platform_fee_overdue` | non-terminal — outbound held on an open dispute or an unpaid platform fee (`topup-payments.md`) |
| `trial_campaigns_unavailable` / `trial_ended` / `trial_minutes_used` / `trial_daily_cap` | non-terminal — a free-trial account; campaigns open after the first payment |
| `call_lines_busy` | non-terminal — the account's own calls-at-once are all in use (`organizations.call_lines`) |
| `a2p_declaration_missing` / `a2p_declaration_not_yet_effective` / `a2p_number_undeclared` | non-terminal — the calling number is not on the account's effective declaration (D-941) |
| `regulated_number_required` | non-terminal — an insurance, bank or finance business and a number outside the 1600 series (D-1181); check its licence on the client's Identity & approval page and record the answer |
| `campaign_not_running` / `campaign_window_closed` | non-terminal — the campaign itself was paused/cancelled, or its own narrowed window closed mid-batch |
| `dnc` | TERMINAL: contact set to `dnc_blocked` |
| `no_consent` | TERMINAL: contact set to `dnc_blocked` — they withdrew or never gave permission (D-117) |
| `no_consent_record` | TERMINAL: contact set to `dnc_blocked` — no opt-in on file at all; only an act by the person lifts it |
| `consent_expired` | TERMINAL: contact set to `dnc_blocked` — a granted opt-in whose own `expires_at` has passed. Only a fresh grant lifts it, which is the same act that lifts `no_consent`; waiting never does |
| `destination_not_india` | TERMINAL: contact set to `dnc_blocked` — a non-`+91` number, out of scope for the freeze |
| `destination_erased` | TERMINAL: contact set to `dnc_blocked` — the number is the `+91000000…` placeholder an erasure or retention sweep wrote over it |

**Terminal is exactly `compliance.service.PERSON_LEVEL_REFUSALS`** — the refusals that
are facts about the PERSON and will not become false by waiting. Everything else returns
the contact to `pending` with `next_attempt_at = now() + 30 minutes` and the attempt
decremented (`apps/workers/campaign_dispatch.py`). So "campaign blocked on spend cap"
looks like step 7's all-waiting-on-backoff picture, repeating every 30 minutes — check
`spend_state`, credits, and the clock before suspecting the dispatcher.

A campaign stuck `running` with one or two contacts cycling every 30 minutes and never
completing used to be `no_consent`, then `destination_not_india`, then `consent_expired`:
none of them was in the terminal set, so the contact was re-claimed and refused forever and
the `pending` row kept `complete_or_rearm` from ever firing. If you see that shape now, it
is a rule that genuinely has not cleared — read the `compliance_blocks` label rather than
guessing, and if the label names a fact that can never change, that is a fourth one and it
belongs in `PERSON_LEVEL_REFUSALS` (`tests/dispatch_refusal_settlement_test.py`).

**A campaign stuck `running` with ZERO contacts left is a different shape and is now
fixed.** Completion used to sit behind the standing §3 gate, so a campaign whose last call
finished and whose paperwork then lapsed — most often the national DND scrub expiring at
midnight IST — never completed and never fired `campaign.completed`.
`campaign_dispatch._settle_finished_campaign` runs BEFORE that gate now. If you still see
it, the campaign is not being visited at all: check that its tenant appears in
`dispatch_scan()` and that its own narrowed window is open (a closed window skips the
campaign until the window next opens, which is at most a day).

DNC membership check (existence only — do not select the number):

```sql
SELECT count(*) FROM campaign_contacts
WHERE campaign_id = :campaign_id AND status = 'dnc_blocked';
```

## What NOT to do

- **Never `UPDATE campaign_contacts` by hand to force dials** — not to `pending`, not
  clearing `next_attempt_at`, not un-blocking `dnc_blocked`. The states are the CAS
  contract between dispatcher, reaper and post-call pipeline; hand edits double-dial or
  dial DNC'd numbers (a TRAI violation, not an incident metric).
- **Never touch the compliance gate.** No bypass exists by design
  (`apps/api/compliance/service.py` — "no bypass flag, not even for testing") and one
  must not be introduced during an incident. If the gate blocks, the block is the fix
  working.
- Never flip `platform_state` or campaign `status` with raw SQL — use the audited
  endpoints/buttons so the CAS and audit trail hold.
- Never select `phone_e164`, transcript text, or extraction payloads while
  investigating (hard rule 6).
