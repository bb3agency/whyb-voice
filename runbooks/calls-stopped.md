# Runbook — "Our calls have stopped"

Symptom: a client says the phone has gone quiet. That sentence covers a dozen conditions:
some the client caused, some are ours, and one is us waiting on ourselves (papers nobody has
judged yet). This runbook is the ordered way to
tell them apart.

Two things decide most of it before you run anything.

**Which direction?** Every check below is about OUTBOUND. The compliance gate is
outbound-only by design (`check_dispatch` — "inbound calls never reach this function"),
and load-shedding does not touch `apps/voice-runtime` at all, which is the service the
engine calls on an inbound ring. So *"nobody is answering our number"* is an engine or
telephony problem and belongs in §9 below, not in the checks before it.
*"our campaign has stopped"* or *"the call-back button does nothing"* is this runbook.
For an inbound silence, check first whether the healer is holding the line
(`runbooks/auto-healer.md`) and whether the account is closed or erased (its agents answer
nothing, D-671).
On the outbound side, one cause sits outside the gate: a dial refused before it left
because every outbound line in the pool is in use (`carrier_lines_busy`, D-663) — that is
`runbooks/campaign-stall.md` §3.

**Campaign, or every outbound path?** The call-this-lead button, the instant-lead
callback and the campaign dispatcher all pass the same gate, so a cause that blocks one
blocks all three. Cause 10 is campaign-only. If the client's callbacks work and
only the campaign is quiet, start at step 5.

Ground rules: production access goes through the audited admin path — distinct role,
always-audited queries (SECURITY-COMPLIANCE.md §"Admin access path"). Read-only SELECTs.
Every query below returns ids, counts and flags; never select `phone_e164`, transcript
text or extraction payloads into a ticket or a terminal you will paste from
(hard rule 6).

**On a phone, start here.** Three screens name the cause of almost every case, and each reads the
same rules as the calls do:

1. **Operations** (`/admin/ops`): are outgoing calls halted for everybody, and is a **Slowdown** on?
2. **Clients > Health** (`/admin/health`): is this client on it, and with which reason? Each row says
   what is wrong and whether we or the client can put it right.
3. The client's own page, **Compliance > Before their first call**: every condition of a call, one by one.

Only when these three say that all is well are the steps below needed.

**Use the console first; the curl is the fallback.** Every step below that has an operator
control names the screen before it prints the request. Prefer the screen: it shows the
current state before you move it, states the blast radius before the click, and sends the
step-up header for you — three things a hand-assembled `curl` at 3am gets wrong in ways
that are only visible afterwards.

**The requests stay printed, because the console is not independent of what you are
fixing.** It is a browser talking to this same API, so an API that is down, unreachable
from the operator's network, or newly deployed and broken takes the console with it — and
these are precisely the steps you run when something is wrong with the API. (Load-shedding
is NOT one of those cases: `/v1/ops` and `/v1/admin` are in `ALWAYS_ALLOWED_PREFIXES`
(`apps/api/core/loadshed.py`), so the console keeps working in every load-shed mode
including `maintenance` — that is deliberate, so an operator cannot shed themselves out of
the switch that undoes it.) If the console is up, the curl below is the wrong tool; if it
is not, it is the only one.

---

## The causes, and who can clear each

| # | Cause | Where it lives | Cleared by |
|---|---|---|---|
| 1 | Big red switch | `platform_state.outbound_halted` | ops only, audited |
| 2 | Load-shed mode | `platform_state.load_shed_mode` | ops only, audited |
| 3 | *Removed.* No call waits on our telemarketer registration since D-692; it is kept on record only | `platform_state.tm_registration_status` | n/a |
| 4 | The spending limit WE set | `plans.hard_cap_min` / `hard_cap_spend` | us: the client, Money, **Monthly fee and terms** |
| 5 | The client's OWN spend cap | `plans.client_cap_min` / `client_cap_spend` | **client, immediately** |
| 6 | The cap flag itself | `spend_state.capped` | ops (client screen → "Spending limit") or the client — see step 2 |
| 7 | Wallet empty — **the only cause here that also stops INBOUND answering (D-551)** | `credit_ledger` balance, every client | client (top-up) or ops |
| 8 | *Removed.* No call waits on the client's DLT registration since D-692 | `dlt_registrations` | n/a |
| 9 | Identity not verified, the no-cold-calls pledge or the agreements not accepted, on every plan (D-692) | `kyc_records.status`, the pledge, the agreements | the client on **Verify your business**; we decide its papers under **To review > Identity** |
| 10 | Consent provenance, template, number, DNC | `campaigns.consent_source`, `dlt_templates`, `phone_numbers`, `dnc_list` | mixed — see step 5 |
| 12 | A payment dispute, or an unpaid platform fee | **Money > Payments**, the client's **Monthly fee and terms** | the bank's decision, or the client paying (`topup-payments.md` B5) |
| 13 | A free trial: only test calls until the first payment | the client's Money page | the client's first payment |
| 11 | *Removed.* The first-campaign manual review (D-51) was removed by D-783 (15 Oct 2026); nothing refuses on it now | `first_campaign_reviews`, kept unread until a later release drops it | n/a |

Work them in the order below, which is cheapest-and-most-likely first, not in the order
of the table.

---

## 1. One request answers causes 1 and 2

**Console: Operations — `/admin/ops`** (a super admin's). It shows both and carries the control for
each: **Halt all outgoing calls** (or **Resume outgoing calls**) and **Slowdown**. If it says *"We do
not know whether outgoing calls are halted"*, the read failed — believe that sentence and do not
treat it as "running".

The request it makes, for when the console is not available (see the ground rules):
`GET /v1/ops/platform`, admin realm, `ops:manage` (`apps/api/ops/routes.py`). It is
never load-shed — `/v1/ops` is in `ALWAYS_ALLOWED_PREFIXES` — so it answers even when
the platform is in maintenance mode.

```
GET /v1/ops/platform
→ {"load_shed_mode": "normal",
   "outbound_halted": false,
   "halt_reason": null,
   "tm_registration": {"status": "active", "tm_id": "...", "registered_at": "...",
                       "verified_at": "...", "is_live": true}}
```

Read them all, not just the first.

- **`outbound_halted: true`** — the big red switch. Nobody dials, no tenant, no path.
  The dispatch tick returns `halted_by_big_red_switch` and touches nothing. Release it on
  the **Operations** screen (**Resume outgoing calls**, type `RESUME` plus a reason, which is what the audit row and
  the row's own `halt_reason` will carry); `campaign-stall.md` §1 has the equivalent
  request for when the console is down. Do not flip the row with SQL either way.
- **`halt_reason`** — WHY it was halted, in the words of whoever halted it. It is
  required to halt, so it is null while `outbound_halted` is true only for a halt thrown
  before this field was wired (fall back to `audit_log` for those), and it is
  **cleared on release**, so it is never anything else while outbound is running: a
  reason beside a running platform would read as current and send you after last week's
  incident. Read it BEFORE deciding whether the condition still holds — that decision is
  the whole reason the field exists, and a halt lifted because nobody could find out why
  it was pulled is the failure this replaced. The permanent history of who halted, when
  and why is `audit_log` (`ops.halt_outbound` / `ops.release_outbound`).
- **`load_shed_mode` not `normal`** — this is subtler than it looks and is the one
  people get wrong. Load-shedding is an **HTTP** control (`LoadShedMiddleware`,
  `apps/api/core/middleware.py`). `reduced`, `emergency` and `maintenance` all shed
  non-GET requests, and `maintenance` sheds reads too, so the client gets 503
  `service_load_shed` when they press Launch or Call. But the ARQ dispatch tick is not
  an HTTP request: **a campaign that is already `running` keeps dialling in every
  load-shed mode.** So "the launch button 503s but calls are still going out" is
  load-shed, and "no calls at all" is not.

  Moving the mode is **Slowdown** on the Operations screen, **Change the mode**: pick the
  target, type it back in capitals, give a reason. The screen prints what the target mode
  sheds before you commit, and it will not submit the mode the platform is already in —
  a re-assert writes an audit row for a change nobody made. Note what that screen also
  says, because it is not obvious from the names: **`reduced` and `emergency` shed exactly
  the same set today** (both are in `_SHED_WRITES`, neither is in `_SHED_READS` —
  `apps/api/core/loadshed.py`), so choosing `emergency` expecting reads to stop buys
  nothing. Only `maintenance` sheds reads. By hand, if the console is down:

  ```
  POST /v1/ops/platform
  X-Confirm-Action: set_load_shed:normal
  {"load_shed_mode": "normal", "reason": "index build finished, restoring writes"}
  ```

  The header names the TARGET mode. `campaign-stall.md` §1 lists every form of it,
  including the `+`-joined string for a request that also moves the halt.
- **`tm_registration.is_live: false`** stops no call. Since D-692 no gate asks for our telemarketer
  registration; the console keeps it on record (**Our telemarketer registration**). The one thing it
  still decides is a promotional campaign's register scrub (`dnc-complaint.md` §8).

If this step is clean, the platform is not the reason.

## 2. One request answers causes 4, 5 and 6

The client can run this themselves and should be asked to, because it is the fastest
way to find out whether they did it to themselves: `GET /v1/billing/caps`,
`billing:read` (`apps/api/billing/cap_routes.py`). `billing:read` is an owner
permission, not staff's (SEC-COMP §5), so it is the owner who has to look.

```
GET /v1/billing/caps
→ {"month": "2026-08",
   "plan_cap_minutes": 5000,  "plan_cap_spend_inr": "40000.00",
   "client_cap_minutes": null, "client_cap_spend_inr": "5000.00",
   "effective_cap_minutes": 5000, "effective_cap_spend_inr": "5000.00",
   "minutes_used": "812.0000", "spend_used_inr": "5002.40",
   "capped": true}
```

Three ceilings are reported because they are three different facts. `plan_*` is the
ceiling ops agreed and the client cannot move. `client_*` is the client's own, which
they can set as low as they like including zero. `effective_*` is
`LEAST(plan, client)` — the one the gate enforces — and a NULL on either side means "no
constraint from that side", never zero (`billing/caps.py`).

- **`client_cap_spend_inr` (or `client_cap_minutes`) is the smaller one** — the client
  capped themselves. This is self-serve in both directions and takes effect immediately:
  `PUT /v1/billing/caps` (`org:manage`) with a higher value, or `null` to fall back on
  the plan's ceiling. The write recomputes `spend_state.capped` in the same transaction,
  so the next dial is allowed rather than the dial after the next call happens to meter.
  A value **above** the plan's ceiling is refused by name, `client_cap_exceeds_plan_cap`
  — refused, not silently clamped.
- **`plan_cap_*` is the smaller one** — this is ours. Raise it on the client's page, Money,
  **Monthly fee and terms** (its spending limit), and save: the flag is worked out again with it.
  Never by a hand-written UPDATE.
- **`capped: true`** — outbound is refused right now with rule `spend_cap`. Inbound is
  unaffected.

**The flag is worked out, not switched.** `spend_capped()` reads `spend_state.capped`, a derived
column (`apps/api/compliance/service.py`). Saving the client's terms or its own limit works it out
again; if the flag still looks wrong, ask for it by hand:

Three things recompute it, and one of them is not "wait":

1. **ops**, immediately, on the audited path.

   **Console: the client's page, Money, Where it went (`/admin/tenants/{tenant_id}/spend`), "Spending limit" → "Check again"**
   (admin realm, `ops:manage`: this is the one control on that page whose route lives
   under `/v1/ops`). It is on the CLIENT's screen rather than on Operations because the
   route names a tenant and binds its confirmation to that tenant's id — the panel puts
   the button beside this client's three ceilings and this month's counters, so "will the
   recompute help?" is answerable before you press it rather than from the response.

   Read the panel's flag, not the directory badge, when the two disagree: the badge reads
   `spend_state.capped` with no month test (`apps/api/admin/service.py`), while the panel
   and the compliance gate both apply one — a row left over from a closed month shows as
   capped on the directory and is not a cap. The panel says so when it happens.

   The request, for when the console is down:

   ```
   POST /v1/ops/tenants/{tenant_id}/spend-cap/recompute
   X-Confirm-Action: recompute_spend_cap:{tenant_id}
   → {"tenant_id": "...", "month": "2026-08",
      "capped_before": true, "capped": false,
      "minutes_used": "812.00", "spend_used_inr": "5002.40",
      "effective_cap_minutes": 5000, "effective_cap_spend_inr": "8000.00"}
   ```

   `ops:manage`, admin realm, step-up confirmed and audited as `ops.recompute_spend_cap`
   (`apps/api/ops/routes.py`). The confirmation header carries the TENANT ID — one
   captured for another client will not work here, by design. Like everything under
   `/v1/ops` it is never load-shed, so it answers in `maintenance` too.

   **Run it AFTER raising the ceiling, not instead of.** It re-derives the flag from the
   counters already in the row against the ceiling now in force; it does not un-cap. If
   the response comes back `"capped": true`, compare `minutes_used` / `spend_used_inr`
   against the two `effective_cap_*` fields in that same response — the ceiling is still
   the smaller number and the tenant is correctly capped. Note `effective_cap_*` is
   `LEAST(plan, client)`, so a client cap below the one you just raised will keep them
   stopped and only they can move it (route 2 below);
2. **the client** issues `PUT /v1/billing/caps` — any valid body, including one that
   changes nothing. `apply_client_caps` runs the same recompute in the same transaction.
   This is the only route that clears a CLIENT-set cap: `PUT` is `realm="client"`, which
   a view-as session cannot reach at all — unchanged by D-587, because the ceiling on a
   client's own spending is theirs to move — so an operator cannot do it for them from a
   client screen;
3. the billing month rolls over. `spend_capped` compares `spend_state.month` against
   `current_billing_month()` (IST), so a flag belonging to a closed month is not a cap —
   which is also why the ops recompute reports `capped: false` and writes nothing for a
   tenant whose row still carries a closed month.

Do **not** UPDATE `spend_state.capped` by hand to unstick it. It is a derived counter
column with three writers sharing one expression (`over_cap_sql` — the meter, the
client's cap route and the ops recompute); a writer that sets the flag directly is how
the meter and the gate start disagreeing.

## 3. Cause 7 — the prepaid wallet

⚠ **THIS IS THE ONE CAUSE IN THIS RUNBOOK THAT STOPS INBOUND ANSWERING TOO, AS OF D-551
(8 Sep 2026).** At a balance of zero or below, `agents/service.py::
reconcile_inbound_answering` silences every live answering agent through the engine and a
caller hears *"Sorry, we cannot take your call right now. Please try again later."* — no
reason, nothing about the account. So a client on this cause is not describing a campaign
that will not start; their phone is not being answered, and that is what they are ringing
about. The top-up restores both directions with no human in the loop.

Bites every client but one on the old `managed` tier: since D-707 there is one way to pay, prepaid credit. On the console, record a
bank transfer that has arrived under the client, Money, **Record a payment**.

The client sees it on their usage panel: `GET /v1/usage` (`billing:read`,
`apps/api/crm/routes.py`) → `credit_balance_inr`
(null for a managed tenant, deliberately — showing them a ₹0 wallet invites a ticket
about a concept that does not apply to them). The gate's refusal rule is `no_credits`.

Remediation is a top-up, and what you can honestly promise depends on whether this
deployment takes online payments at all — see `topup-payments.md` before telling a
client "just pay online".

## 4. Cause 9 — the hold that waits on a human at WHYB Voice

This is different in kind from everything above. Nothing is broken and no ceiling was hit: the client
sent its papers and **we have not judged them yet.** On the console: **To review > Identity**
(`/admin/kyc-reviews`) for papers to judge, on every plan, and **To review > Held** for self-service
accounts that have waited long. `runbooks/kyc-review.md` says how to judge them.

**Ask the queue first — it answers "is a human the blocker?" for every account at once:**

```
GET /v1/admin/compliance/holds        # admin realm, org:read
→ [{"tenant_id": "...", "name": "...", "slug": "...", "plan_tier": "self_serve",
    "signed_up_at": "2026-08-01T09:12:44Z",
    "holds": ["kyc_missing"]}]
```

`apps/api/admin/holds_routes.py`. Oldest signup first, because that is the triage order.
`org:read` and not `admin:tenants` deliberately, so a read-only "view as client"
impersonation session (D-22) can still look; the realm is what separates admin from
client here, not the permission. It is read-only and writes no audit row — every
decision taken FROM it writes its own. The strings are the same rule names the client's screen and
`/launch-check` use, so you and the client are naming one condition identically.

An empty list means no account is waiting on us. If the client is not on it, their
problem is one of the other causes — the queue is exhaustive for cause 9 on
self-serve and trial accounts and says nothing about the rest.

### Cause 9 — identity, the pledge, the agreements

Every plan (D-692): with the DLT requirement gone, the verified record is what proves who may call.
`kyc_blocker()` in `apps/api/compliance/service.py` is the one implementation, shared by the dial gate
and the launch preview, so the reason reads the same wherever it appears.

**Inbound is unaffected**, on every plan. Say that first when a client calls: they will
assume their receptionist is down and it is not.

```
GET /v1/compliance/kyc          # the tenant's own state; org:read, absence is a 200
```

| reason | What it means | Who clears it |
|---|---|---|
| `kyc_missing` | Nothing filed | the client, on **Verify your business** |
| `kyc_not_verified` | Filed and waiting for us, rejected or expired | waiting: we judge it. Rejected or expired: the client sends new papers |
| `kyc_digilocker_required` | An operator asked for DigiLocker and no visit has finished since | the client, or we take the requirement back |
| `outbound_pledge_missing` / `_outdated` | The no-cold-calls pledge is not accepted | the account's owner, on **Verify your business** |
| `agreements_not_accepted` | The current terms are not accepted | the account's owner, at sign-in |

Judging is on the console and audited (`runbooks/kyc-review.md`). A number can only be rented for a
verified client too.

### Cause 11 — removed

The first-campaign manual review (D-51) was removed by D-783 (founder, 15 Oct 2026). No
gate asks it, the client read route and the admin release route are gone, and the `first_campaign_reviews` rows are kept unread until a later release
drops the table. A self-serve or trial account's campaign launches once KYC, the pledge,
the agreements and the money gates pass.

---

## 5. Cause 10 — one request, per campaign

`GET /v1/campaigns/{id}/launch-check`, `leads:read`
(`apps/api/campaigns/routes.py`). The client sees this on their own launch button; it
returns every reason by name, exhaustively rather than one at a time.

```
GET /v1/campaigns/{campaign_id}/launch-check
→ {"ready": false, "blockers": [{"rule": "consent_provenance_missing", "reason": "..."}]}
```

The rule names, from `launch_blockers` (`apps/api/campaigns/service.py`):

| rule | What it means | Who clears it |
|---|---|---|
| `status` | Campaign is not `draft`/`scheduled` | n/a — it already launched |
| `consent_provenance_missing` | Nobody has confirmed that this list is not cold calling, or an older answer calls it bought | client: the tick in the start window, or `POST /v1/campaigns/{id}/not-cold-calling` (`leads:dispatch`, audited; a person of the business, never an operator) |
| `consent_people_added` | People were added since the tick. Asked at a start or resume by a person, never of one that fires by itself | client: the same tick |
| `consent_too_old` | The tick is older than `campaign_consent_max_age_days` | client: the same tick, before or after the start |
| `agent_not_live` / `agent_missing` / `agent_inbound_only` / `disclosure_missing` | The agent may not place calls | client publishes / fixes the agent |
| `spend_cap` / `no_credits` / `kyc_…` / `outbound_pledge_…` / `agreements_not_accepted` / `payment_dispute` / `platform_fee_overdue` | The account's own: steps 2 to 4 | see above |
| `script_needs_fix` | A line of its script would go wrong on every call | client, or us in view-as |
| `dlt_template_missing` / `_not_approved` / `_mismatch` | The registered voice template | registrar; recording approval is an audited admin action |
| `number_missing` / `number_series_mismatch` / `number_not_registered` | The calling header | ops + TSP |
| `no_contacts` | Nothing pending | client |
| `all_contacts_dnc` | Every number on the list has opted out | not clearable — that is the answer |

## 6. The campaign is already `running` and quiet

`launch-check` is a launch-time question. A campaign that launched a week ago and has
gone quiet is a different query, because a condition can lapse while a campaign runs and `resume` is
a bare CAS with no gate.

The dispatcher asks the standing subset every tick, once per campaign, inside the
claiming transaction (`dispatch_blockers`, `apps/api/campaigns/service.py`): the agreements,
consent provenance, template, number and register-scrub rules, by the same names as step 5.

**This refusal is invisible in the tick's return string.** A campaign blocked here
contributes `{"dialled": 0, "blocked": 0, "exhausted": 0}`, so the tick reports
`dialled=0 blocked=0 exhausted=0` and nothing looks wrong. The signal is:

- the WARNING log line `campaign_dispatch_blocked`, carrying `campaign_id` and a comma-
  separated `rules` list (ids and rule names only — never a number, never client
  wording); and
- the `compliance_blocks` metric, labelled by rule (`record_compliance_block`).

If a client's campaign says `running`, shows no progress, and the tick reports zeros
across the board, look for that log line before looking anywhere else.

Two more per-campaign reasons a running campaign sits still, both of them the design
working:

- **The campaign's own calling window.** `campaign_window_open` skips a campaign outside
  its narrowed window entirely — no attempts burned, no refund. A window may only narrow
  the platform's 09:00–21:00 IST, never widen it (`_validated_window`). That check runs
  BEFORE the claim, once per tick; `campaign_dialable_now` asks the same question again
  per contact after the claim has committed, because the dial is a whole dial phase
  later, and a contact refused there does burn and refund an attempt
  (`campaign_window_closed` in `campaign-stall.md` §8).
- **Everything is waiting on backoff.** See `campaign-stall.md` §7; that runbook owns
  the dispatcher's own failure modes (pool exhaustion, per-tenant ceiling, stuck
  `dialing` rows) and this one should not duplicate them.

## 7. Cause 10's last member — a DNC hit

Per-contact, terminal, and by design. `check_dispatch` reads `dnc_list` LIVE on every
dispatch (hard rule 5), and a hit sets the contact to `dnc_blocked`, which is the only
terminal rule in the dispatcher.

Existence and counts only — do not select the number:

```sql
SELECT status, count(*)
FROM campaign_contacts
WHERE campaign_id = :campaign_id
GROUP BY status;
```

A campaign whose contacts are largely `dnc_blocked` is not broken. If the client
believes a specific number should not be suppressed, that is `dnc-complaint.md`, and the
answer is a timeline, not a removal.

## 8. Answering the client

State it in this order: whether the block is ours or theirs, which named rule is in
force, whether it affects inbound, and whether they can clear it themselves.

**On inbound, there is exactly one exception.** All the other
causes are the dial gate, which is outbound-only, so their receptionist is untouched — say
that first, because a client who has not been told assumes it is down. Cause 7 is the
exception since D-551: an empty wallet also stops the agents ANSWERING, and telling that
client "inbound is fine" is the one wrong answer on this page that they will discover from
their own customers.

The four they can clear without us: their own spend cap (`PUT /v1/billing/caps`), a
prepaid top-up, consent provenance on the campaign, and publishing the agent. Everything
else is ours, or a phone company's — and in the phone company's case, saying so early
is better than a "we're looking into it" that turns into a week.

## 9. `engine_error_spike` — the cause that is not ours

The causes above are all OUR refusals: a switch, a limit, papers, a hold. This one
is the voice platform failing, and it looks different — nothing is refused, the
gate is green, and calls simply do not connect.

**What the alarm measured.** Ten or more engine requests failed inside five minutes,
counting both 5xx answers and requests that got no answer at all. The threshold is derived
from the retry ladder (`3 x WORKER_MAX_TRIES + 1`): below it, one unlucky call retrying
three times could set it off. `apps/api/engine/health.py` carries the argument.

### 9.1 Confirm and scope it

```sql
SELECT engine, bucket_start, server_errors, unreachable
FROM platform_engine_health
WHERE bucket_start >= now() - interval '2 hours'
ORDER BY bucket_start DESC;
```

Read the two columns apart — they are different incidents wearing one alarm:

- **`unreachable` high, `server_errors` ~0** — nothing is answering. DNS, egress, TLS, or
  the vendor being entirely down. Check egress from the host before blaming the vendor.
- **`server_errors` high** — the vendor's application is answering and failing. Their
  status page is the next stop; there is nothing to fix here.
- **Both, in a narrow band of minutes, then nothing** — a blip. The alarm fired because
  the retry ladders across several operations overlapped. No action beyond noting it.

### 9.2 What is and is not lost

- **Calls already placed are not lost.** The reconciliation poller is the guarantee of
  record (D-31): it re-reads executions every ten minutes and repairs what the webhooks
  missed. Expect `reconciliation_repairs{kind=missing_call}` to rise afterwards — that is
  the design working, not a second incident.
- **Dials are held, not burned.** Two dials in a row with no answer (or a 5xx) hold every
  outbound dial (`engine_dial_hold`, `apps/api/engine/outage.py`). Held contacts and
  call-backs wait with their attempt refunded; no schedule fires while held. A read probe
  every 30 seconds lifts the hold by itself, and the first two minutes after it dial at half
  the line budget.
- **A dial whose answer was lost** (a read timeout on `POST /calls`) keeps its contact
  `dialing`. Ten minutes on, once the engine answers, it is looked up by our reference:
  found, it is adopted like any other call; not found, it is closed `dial_lost` and the
  person is retried with the attempt refunded. Such a campaign cannot complete until then.
  Where the engine answers but still says nothing useful about that call a day later, the person
  is finished with rather than called again (`campaign_dial_unconfirmed_given_up` in the log),
  because their phone may have rung.
- **Publishes failed.** An agent whose publish failed is NOT live. Re-publish and confirm
  from the agent's own screen after the engine recovers.
- **Nothing is dead-lettered by this.** Do not run an outbox replay; that is a different
  alarm (`outbox_dead_letter`) with a different remedy.

### 9.3 If it is sustained

There is one engine, our own call loop, and nothing to switch to. What can move is where the loop
runs, and what can be put right is one of the parts it needs.

1. **What is already done for you.** The healer opens one incident, `engine_outage:pipecat`, holds
   the answering lines, pauses their campaigns and posts on the status page (`auto-healer.md` §3).
   A held line rings the business's backup phone, or says it cannot take the call. Every line is
   given back by itself after fifteen clean minutes.
2. **Which part failed.** Ops, **Call loop**, **Check now** asks the phone company, the loop,
   Sarvam, Google and Cartesia in turn, each with the key saved here, and names the one that does
   not answer.
3. **The loop itself**: `voice-worker.md`, "When our server is down". It has two homes, our own
   server and Pipecat Cloud, and **Move calls here** on the same page moves new calls to the other.
   After a deploy, roll it back (`voice-worker.md`, "Roll back").
4. **Plivo or a speech or model company**: read its status page. Out of money or a refused key:
   `service-balances.md`. Nothing of ours mends a company that is down, so tell clients what the
   status page says and do not resolve the incident by hand while it lasts.

The dial hold already stops campaigns spending attempts against a dead vendor, so the big
red switch is not needed for that. Throw it only if the vendor itself tells you calls may be
placed late or twice. Inbound is unaffected by the switch and by definition already broken
if the engine is down.

### 9.4 Calls in progress, and what settles them afterwards

Nothing of ours hangs up, fails or closes a call because the engine did not answer
(`apps/workers/engine_outage.py`). A call that was live when the outage began stays live on
the call log and reads "Ended — details coming" once it is past the longest a call can run.

- **The sweeps wait it out.** `reconcile_executions`, `reconcile_outstanding_calls`,
  `reconcile_engine_charges` and `reconcile_engine_webhooks` each stop after three
  unanswered requests in a row instead of running into `job_timeout`, and ask again next
  tick. The outage is paged once per tick as `reconciliation_fetch_failed` beside
  `engine_error_spike`; the other sweeps stay quiet about it.
- **The listing catches up.** Once the engine answers, `reconcile_executions` lists from the
  last tick that heard it (up to 24 hours back), so inbound calls whose deliveries never
  arrived are recovered too. A gap longer than that raises
  `reconciliation_listing_incomplete` naming where the listing stopped.
- **Abandoned ingests are not lost.** `engine_ingest_abandoned` / `post_call_abandoned`
  during an outage say "the voice platform is not answering": the sweeps re-drive those
  calls, and nothing needs replaying by hand. Minutes are metered once per call whatever
  re-drives it.
- **A call still unfinished after 24 hours** is reported once as `calls_never_finished`,
  with its ids. Check it in the phone company's console.

## What NOT to do

- **Never UPDATE `spend_state.capped`, `platform_state` or a campaign's `status` by
  hand.** Each has an audited write path and a cache to invalidate; the SQL skips both.
  For `spend_state` specifically the flag is derived — the correct lever is the cap, and
  the recompute rides with it: move the ceiling, then press **Check this client's
  limit again** on `/admin/tenants/{tenant_id}/spend` (step 2). There is a route and a screen for
  this now, so there is no longer any reason to reach for the UPDATE.
- **Never clear a hold with SQL.** `kyc_records` is not a flag to flip: the value of the
  row is that a named person recorded what they checked, and the audited routes write
  that record. An account released by an UPDATE is
  an account released by nobody.
- **Never introduce a bypass**, not for a demo, not for one tenant, not for an hour.
  There is no bypass flag on the compliance gate by design (`compliance/service.py` —
  "no bypass flag, not even for testing").
- **Never quote a client's minutes or spend from the `plans` row alone.** A tenant that
  has changed plan has several rows, and every reader resolves the one whose effective
  window contains the instant being priced (D-46) — so a figure read off "the" plan row
  can be next month's price or last quarter's. A join on `tenant_id` alone multiplies them.
- **Never select `phone_e164` or transcript text while investigating** (hard rule 6). If
  you need to refer to one subject in writing, use the hashed `subject_ref` the export
  and erasure paths already share.
