# Follow-ups (D-940): per-lead journeys, built by Pip, run through our own gate

A Follow-up takes one lead at a time through steps the client chose: call them, read how the
call went, wait, send a WhatsApp, call again, hand them to a teammate, tell the team, push
them to the CRM. Each lead goes through on its own, and the client can see where each one is.

## Why our own engine, not a voice platform's workflows

A call placed by a voice platform's own workflow would skip `check_dispatch` (hard rule 5):
KYC, the no-cold-calls pledge, the credit stop, the big red switch, holidays, our concurrency
pool and trial limits. Our clients never see a voice platform's console (D-679), messaging is
the client's own WhatsApp through our Meta Tech Provider set-up (D-784, D-700), and CRM and
calendar connections are ours (D-700). So Follow-ups run the same way on every engine.

We build the same idea out of what we already run: the gate, `dispatch_call`, the call-back
dial path, the post-call outcome, the client's WhatsApp, after-call actions and team alerts.

## Founder decisions (30 Oct 2026)

| # | Decision |
| - | - |
| 1 | Our own engine; every call through `check_dispatch` + `dispatch_call`. |
| 2 | Version 1 triggers: a new lead arrives, a call ends, leads the client picks, a date on the lead. |
| 3 | Pip builds a Follow-up from a sentence. No canvas in version 1. |
| 4 | Without Pip the client can make small edits: change a wait, a WhatsApp template or the calling agent, remove a step, pause, resume, turn off. Bigger changes: "Ask Pip to change it". |
| 5 | Paying and trial accounts alike. A trial's limits are the gate's (`TRIAL_DIAL_REFUSALS`, trial minutes). |
| 6 | "How did the call go" uses OUR call outcome (the agent's business outcomes, D-836; `derive_outcome`, D-718). No extra model call. |
| 7 | The fixed new-lead plan's call part (agent, wait, retries, D-716) is retired into a ready-made **Call new leads** Follow-up for every client, with identical behaviour. The calling hours, days, holidays, after-hours choice and the answering-machine switch stay on **Lead sources & hours** as the account's calling hours, which every Follow-up call keeps to. |

## What a Follow-up is

```
follow_ups            one per journey; trigger, settings, status, the live version
follow_up_versions    the steps, frozen at publish (INSERT-only); runs keep their version
follow_up_runs        one lead going through one version
follow_up_run_events  what happened at each step (INSERT-only), ids and short codes only
```

Every table carries `tenant_id` with FORCEd RLS and a cross-tenant zero-rows test (hard rule 1).
No column holds a phone number except `follow_up_runs.phone_e164` (the number the run calls,
needed when a run has no lead row yet); nothing holds transcript text or message bodies.

### `follow_ups`

| column | |
| - | - |
| `id`, `tenant_id` | uuid7 |
| `name` | up to 80 characters |
| `status` | `draft` · `live` · `paused` · `off` |
| `trigger` | jsonb, see Triggers |
| `settings` | jsonb, see Settings |
| `draft` | jsonb: the steps being edited, NULL when equal to the live version |
| `live_version_id` | FK `follow_up_versions`, NULL until first publish |
| `starter` | NULL or the ready-made key it came from (`call_new_leads`, ...) |
| `campaign_id` | the campaign whose WhatsApp card made it (`campaign_whatsapp`), one per campaign |
| `created_by`, `created_at`, `updated_at` | |

`live` and `paused` require `live_version_id`. At most one `live` Follow-up per tenant may have
the `new_lead` trigger for a given lead source (or "any source"); publish refuses an overlap
(`follow_up_trigger_overlap`), because a lead is never started twice by two Follow-ups.

### `follow_up_versions` (INSERT-only)

`id, tenant_id, follow_up_id, number (1, 2, ...), steps jsonb, trigger jsonb, settings jsonb,
published_by, published_at`. Publishing writes a new row; a run started on version 3 finishes on
version 3. Erasing the whole account empties the steps, trigger and settings (D-1236); nothing else can.

### `follow_up_runs`

| column | |
| - | - |
| `id`, `tenant_id`, `follow_up_id`, `version_id` | |
| `lead_id` | the lead (NULL only for a call-ended trigger whose caller has no lead yet: the run makes one before its first step, as the pipeline already does) |
| `phone_e164` | |
| `status` | `running` (a step is executing) · `waiting` (for a time or a call) · `done` · `stopped` |
| `step_id` | the step it is on |
| `wake_at` | when a waiting run is due (a wait ending, a retry) |
| `waiting_call_id` | the call it is waiting to end |
| `attempt` | tries of the current call step |
| `trigger_ref` | what started it: the lead source delivery, the call id, the date (`visit_date:2026-11-02`), or the manual start's id |
| `started_at`, `ended_at`, `end_reason`, `goal_reached` | |

Unique: one run per (`follow_up_id`, `lead_id`) while `status IN ('running','waiting')`
(nobody is in the same Follow-up twice at once); unique (`follow_up_id`, `lead_id`,
`trigger_ref`) so a date or a call starts a lead once.

`end_reason`: `finished`, `goal`, `stopped_by_client`, `follow_up_off`, `do_not_call`,
`lead_won`, `lead_lost`, `replied`, `max_days`, `lead_erased`, `refused:<rule>` (a gate
refusal that will never clear, e.g. `kyc_missing` is NOT one: it retries; `dnc` is), and since
D-1418 `booked`, `said_no`, `asked_for_person`, `with_colleague`, `asked_for_call` and `not_now` (the
two buttons), and `permission_over` (an enquiry's days to call are gone; before, `do_not_call`).

### `follow_up_run_events` (INSERT-only)

`id, tenant_id, run_id, step_id, kind, result, call_id NULL, at`. `result` is a short code
(`answered`, `no_answer`, `busy`, `blocked:dnc`, `sent`, `not_sent:no_consent`,
`branch:interested`, ...). Never a phone number, a name or text the caller said.

## Triggers

`trigger` is one of:

| kind | fields | starts when |
| - | - | - |
| `new_lead` | `source_ids: [uuid] \| null` (null = any source) | `ingest_lead` stores a lead |
| `call_ended` | `agent_ids: [uuid] \| null`, `campaign_ids: [uuid] \| null` (only calls these campaigns placed), `inbound_line_ids: [uuid] \| null` (only calls these inbound lines took), `calls: "inbound" \| "outbound" \| "both"`, `outcomes: ["missed", "answered", ...] \| null`, `answers: ["undecided"] \| null` (what the call meant, D-1418) | the post-call pipeline finishes a call (test calls never) |
| `manual` | — | the client (or Pip, through an approved plan) starts picked leads, a leads lens or a campaign's contacts |
| `lead_date` | `field` (a lead detail holding `YYYY-MM-DD`), `offset_days` (either side, up to `follow_up_max_days`), `at` (`HH:MM` IST) | the date falls due; once per lead per date |

Only if: `only_if` (optional) narrows any trigger by lead status, lead source or a lead detail
equal to a value.

## Steps

`steps` is an ordered list; each step has an `id` (short, stable, `s1`, `s2`, ...), a `kind`
and its own fields, and says where to go next. A step with no `next` ends the run as
`finished`.

| kind | fields | exits |
| - | - | - |
| `call` | `agent_id`, `wait_minutes` (0..1440, before the first try), `retries` (0..3), `retry_minutes` (15..1440) | `answered`, `not_reached` (every try ended without an answer) |
| `decide` | branches on the call this run last placed (or, for `call_ended`, the call that started it): `on: {<outcome key>: step_id}` over the agent's business outcomes, plus `other` | one per outcome named, `other` |
| `wait` | `minutes` / `hours` / `days`, or `until_field` + `offset_days` + `at` (moved while the run waits: the new date counts; taken off the lead: the run waits for a new one until `max_days`) | `next` |
| `whatsapp` | `template_id` (one of the client's approved templates), `values` (each blank: a lead field, the agent name, the business name, or fixed text) | `sent`, `not_sent` (no consent, blocked, not connected) |
| `assign` | `user_id` (a teammate) | `next` |
| `set_status` | `status` (`contacted`, `interested`, `hot`, `won`, `lost`) | `next` |
| `tell_team` | `contact_id` (NULL = the account default), `why` (up to 120 characters) | `next` |
| `action` | `action_id` (any switched-on action of the account: CRM record, custom API, WhatsApp), run for this lead; a Follow-up started by "call ended" is where after-call work lives (D-966) | `done`, `failed` |
| `end` | `goal: bool` | — |

Each exit names a step id or `null` (end). Version 1 has no loops back to an earlier step
except `call` retries, so a run always ends: the longest path is bounded by the step count,
and `settings.max_days` (default 14, at most the console's `follow_up_max_days`, 30 by default, never past 400) ends anything still waiting.

### How a step runs

* **`call`**: books a `scheduled_callbacks` row with `source_execution_id` =
  `follow-up:<run_id>:<step_id>:<attempt>`, due `now + wait_minutes` (moved to the account's
  next opening by the existing `align` logic). The call-back tick dials it through
  `check_dispatch` and `dispatch_call` exactly as every call-back is dialled, so every refusal,
  busy line, uncertain dial and calling-hours deferral is handled by code that already
  exists. The run waits on the call. The post-call pipeline, on finishing a call whose
  call-back row carries a `follow-up:` key, advances the run with the call's outcome. Not
  answered and tries left: another call-back after `retry_minutes`. A dial refused for good
  (`DO_NOT_CALL_RULES`, DNC, opted out) ends the run `do_not_call`; a refusal that clears
  (hours, lines, halt) is the call-back's own deferral. A call that was accepted and then never
  placed (`calls.not_placed_reason`: every line in use, our account refused, the dial lost)
  rang nobody, so the run stays at the step with its tries instead of leaving `not_reached`.
  A call they picked up and a fault of ours ended before the agent said a word (D-1215,
  `CallEnding.unserved`, result `our_fault`) counts as not answered: the next try is made, and
  when the step has none left the first such call of a run gets one in its place, after the same
  `retry_minutes`. Only one a run, so a fault that lasts cannot ring one person again and again.
  A call the evening ran out on is made at the account's next opening. One whose agent was deleted
  while it waited takes the step again, which chooses who calls. A new person who has talked with
  the business since their enquiry leaves their first call `answered`, unrung.
  **A new lead's first call stays inline in `ingest_lead`** when the first step is a `call`
  with `wait_minutes = 0`: speed-to-lead is the product, and that path's hardening (stale
  submissions, consent, uncertain dials, busy lines) is kept as it is. The run is created in the
  same transaction and `book_retry`'s job becomes the run's retry.
  **One call about one thing** (D-1382). A call step whose run's last call ended in a call back they
  asked for waits until that has been made; a talk on it answers the step. A call step of a
  Follow-up that comes before (or on) a date stands aside (`booking_reminds`) when a booking of
  theirs that day reminds of itself; its messages still go. A call timed by a date tells the agent
  which date it is about.
* **`decide`**: reads `calls.outcome` / the business outcome the pipeline stored for that call
  (and the outcome in `calls.insights` when an older call has one). An outcome not named goes `other`.
* **`whatsapp`**: `crm.lead_message.send_lead_whatsapp` (gate, consent, idempotency key
  `follow-up:<run_id>:<step_id>`), as the system actor `follow-up:<follow_up_id>`.
* **`assign`**, **`set_status`**: `crm.service.set_lead_assignee` / `set_lead_status`, audited
  as the follow-up.
* **`tell_team`**: tells everyone who hears about hot leads (the owner and every confirmed team
  address, `team_alerts.queue_for_follow_up`, D-967) about the run's last call, once per person
  per call, so a call the pipeline already alerted on is not alerted on again. A step saved with
  a `contact_id` loads with it dropped.
* **`action`**: the action executor (`actions/execution.execute_action`) for this
  lead's latest call.

Every step is idempotent on (`run_id`, `step_id`, `attempt`): a worker retry finds the event
row and moves on.

## Stopping

A run stops (`stopped`, with the reason) when:

* the lead or number is added to the do-not-call list or opts out (the DNC addition path stops
  that number's runs before the next dispatch tick, as it already cancels call-backs);
* the lead is marked won or lost (unless the run itself set it, and then only after its step);
* the lead replies on WhatsApp, when `settings.stop_on_reply` (the WhatsApp webhook records that
  a message arrived from that number; it never stores the text);
* the client pauses (runs wait where they are), turns the Follow-up off (runs stop) or stops
  one run, or cancels its call on Call-backs before anybody was rung for that step;
* `settings.max_days` passes;
* they book, say no, ask for a person or are given to a colleague, whichever Follow-up heard it
  ("People first", D-1418);
* the lead or the account is erased.

## Settings

| key | default | |
| - | - | - |
| `goal` | NULL | an outcome key; a run whose `decide` lands on it, or an `end` with `goal: true`, counts as reached |
| `stop_on_reply` | true | |
| `stop_on_won_lost` | true | |
| `again` | `after_last` | `never` · `after_last` · `after_30_days`: can a lead go through it again |
| `max_days` | 14 | 1..`follow_up_max_days` (console, default 30, ceiling 400) |
| `starts_per_hour` | NULL | a cap; the rest wait their turn |

Calling hours are not a Follow-up setting: every call keeps to the platform window, the
account's **Lead sources & hours** and the campaign-free gate, and every WhatsApp to the gate.

## Ready-made Follow-ups (starters)

| key | trigger | steps |
| - | - | - |
| `call_new_leads` | new lead, any source | call; not reached: again `new_lead_retries` times, `new_lead_retry_minutes` apart (console: 2, 60; D-1401) |
| `qualify_new_leads` | new lead | call → decide: interested → assign + tell team; call back → wait 1 day → call; not interested → set lost; not reached → WhatsApp "we tried to reach you" |
| `missed_call_callback` | call ended, inbound, missed | wait 5 minutes → call → decide |
| `appointment_reminder` (not offered where bookings remind of themselves) | lead date `visit_date`, -1 day, 10:00 | WhatsApp reminder → wait 3 hours → call |
| `payment_reminder` | lead date `due_date`, -2 days, 11:00 | WhatsApp → wait 1 day → call |

`win_back` (manual: call → decide → WhatsApp) was withdrawn on 4 Nov 2026: calling a list of
leads the client picks is a campaign, and two ways to do it was one too many. The key stays
valid on `follow_ups.starter` so Follow-ups already made from it keep working; it is no longer
offered. The Follow-ups screen and Pip point a one-off call list at Campaigns.

While the console's `client_new_lead_retry_on` is off (D-1403), a new person who does not pick up is
not rung again by any `new_lead` Follow-up: no next try, not even one booked already, and no later call
step. The run leaves the step as `not_reached`; the number of tries the client set is kept.

`still_deciding` (D-1418) is not offered here either: its card makes it (`follow_ups/deciding`, "People
first").

`campaign_whatsapp` (D-1041) is not offered here: a campaign's "Follow up on WhatsApp" card
(and Pip's `follow_up_campaign_whatsapp`) makes it through `follow_ups/campaign_whatsapp`, one
per campaign (`follow_ups.campaign_id`). Pip writes the message from the campaign and picks
its outcomes; the trigger is `call_ended`, outbound, `campaign_ids: [the campaign]`; the steps
are a wait (`campaign_whatsapp_follow_up_wait_minutes`) and the message; `again: never`. It
is saved as a draft and only the card's On switch, refused until WhatsApp approves the
message, publishes it. HTTP: `GET|POST /v1/campaigns/{id}/whatsapp-follow-up`, `POST
/v1/campaigns/{id}/whatsapp-follow-up/switch {on}`. While the console's
`client_campaign_whatsapp_on` is off (D-1403) the card is not shown (`offered`), setting up, switching
on, publishing and resuming are refused, and a message still waiting is not sent.

An inbound line's "Call back missed callers" switch (W4.2) is a `missed_call_callback`
Follow-up narrowed to the line (`inbound_line_ids: [the line]`), made, published, turned off
and on again by `follow_ups/starters.set_line_call_back` and found by its trigger, one per
line. Its caller is the line's agent when it places calls, else the account's oldest calling
agent. A line made from release 0.5.99 starts with it on when such an agent exists; lines made
before were left as they were. A live Follow-up that already covers the line (inbound, missed,
no campaign or `only_if` narrowing) reads as `covered`, and the line's switch leaves it alone.
HTTP: `GET|PUT /v1/inbound-lines/{id}/missed-call-back {on}`.

## The migration of the new-lead plan

For every organisation, one `call_new_leads` Follow-up, `live`, version 1, with
`call.agent_id = lead_call_policies.calling_agent_id` (or the account's default calling agent),
`wait_minutes = ceil(wait_seconds / 60)`, `retries = retry_attempts`,
`retry_minutes = retry_interval_minutes`. An organisation with no plan row gets the default
plan's behaviour (call at once, no retries). `wait_seconds` below a minute keeps its seconds:
the step stores `wait_seconds` too, and `ingest_lead` honours it exactly as before.

`lead_call_policies.calling_agent_id`, `wait_seconds`, `retry_attempts`,
`retry_interval_minutes` stop being written in this release and are dropped in a later one
(hard rule 8). The hours, days, holidays, after-hours choice and `detect_machines` stay.

Turning **Call new leads** off means new leads are stored and not called, and **Lead sources & hours**
says so with a button to turn it back on.

## HTTP contract (`/v1/follow-ups`, client realm)

Permissions: read `leads:read`; create, edit, publish, pause, resume, turn off, start, stop a
run `leads:dispatch`. View-as: reads allowed; writes follow `rbac.withheld_from_view_as`.

| method | path | body / answer |
| - | - | - |
| GET | `/v1/follow-ups` | `FollowUpListOut {items: [FollowUpSummaryOut]}` |
| POST | `/v1/follow-ups` | `FollowUpCreateIn {name, trigger, steps, settings?, starter?}` → `FollowUpOut` (status `draft`) |
| GET | `/v1/follow-ups/{id}` | `FollowUpOut` |
| PATCH | `/v1/follow-ups/{id}` | `FollowUpEditIn` — small edits only: `{name?, step_edits?: [{step_id, wait?, template_id?, values?, agent_id?, remove?}], settings?}` → `FollowUpOut` (edits the draft) |
| PUT | `/v1/follow-ups/{id}/draft` | `FollowUpDraftIn {trigger, steps, settings}` → `FollowUpOut` (Pip's full rewrite) |
| POST | `/v1/follow-ups/{id}/publish` | `{expected_updated_at}` → `FollowUpOut`; 422 `follow_up_invalid` with `problems: [{step_id, code, message}]`; 409 `follow_up_trigger_overlap` |
| POST | `/v1/follow-ups/{id}/pause` · `/resume` · `/turn-off` | → `FollowUpOut` |
| POST | `/v1/follow-ups/{id}/start` | `{lead_ids?: [uuid] (≤500), lens?: LeadLensIn, expected_count?}` → `{started, skipped, plan_id?}` (over 200: an approved plan, like the leads bulk route) |
| GET | `/v1/follow-ups/{id}/runs` | `?status=&cursor=` → `{items: [FollowUpRunOut], next_cursor}` |
| GET | `/v1/follow-ups/{id}/runs/{run_id}` | `FollowUpRunOut` with `events: [{step_id, kind, result, at, call_id}]` |
| POST | `/v1/follow-ups/{id}/runs/{run_id}/stop` | → `FollowUpRunOut` |
| GET | `/v1/follow-ups/{id}/results` | `?days=&to=` (IST days ending on `to`, 1 to 366; the last 30 when left out, D-1412) → `{days, started, finished, goal_reached, steps: [{step_id, reached, exits: {<exit>: n}}]}` |
| GET | `/v1/follow-ups/starters` | the ready-made list with their filled-in steps for this account |

`FollowUpOut`: `{id, name, status, starter, trigger, settings, steps (the draft if any, else
live), has_unpublished_changes, live_version: {number, published_at} | null, counts: {running,
waiting, done_30d, goal_30d}, problems: [{step_id, code, message}], updated_at}`. Every step in
`steps` also carries `summary`: one plain line the screen and Pip both show ("Call with Riya,
try 3 times, an hour apart").

Errors are RFC-9457 with these codes: `follow_up_invalid`, `follow_up_trigger_overlap`,
`follow_up_not_live`, `follow_up_changed` (409, `expected_updated_at`), `follow_up_run_not_running`.

### The contract as built (backend, 30 Oct 2026)

What the sections above left open, as the server now answers it. `apps/api/follow_ups/
schemas.py` and the OpenAPI snapshot are the exact shapes.

* **Exits.** A step with one exit has `next: step_id | null`. `call`, `whatsapp` and `action`
  have `next: {answered, not_reached}`, `{sent, not_sent}`, `{done, failed}` (each a step id
  or null). `decide` has `on: {<outcome key>: step_id | null}` and `other`. An exit may only
  point to a LATER step (`step_goes_back`); `decide`, `tell_team` and `action` need a `call`
  before them unless the trigger is `call_ended` (`needs_a_call`).
* **`call`.** `agent_id` null is the lead's own agent (what a plan with no calling agent did).
  For a NEW lead, which has no agent yet, see "Who calls a new lead" below.
  `wait_seconds` (0..3600, optional) is an exact wait carried over from the old plan and wins
  over `wait_minutes`; any wait edit clears it. `retry_minutes` is 10..1440, the old plan's
  floor, so every migrated plan stays valid. The next try is booked when a try is dialled
  (as `book_retry` always did) and stands down if they answered meanwhile.
* **`decide`** tries, in order, the agent's business outcome (`calls.business_outcome`), our
  call outcome (`calls.outcome_tag`: `answered`, `missed`, ...) and the voice platform's own
  reading (`calls.insights->>'outcome'`: `converted`, `interested`, `callback`, ...); the
  first one named in `on` wins, else `other`.
* **`whatsapp.values`**: `[{source: lead_field | lead_name | agent_name | business_name |
  text, key?, text?}]`, one per blank of the template. The person's name, where nobody knows
  it, is said as "there" (D-1372); any other blank with nothing to fill it holds the message back.
* **PATCH `step_edits[].wait`** is `{minutes?, hours?, days?}`; it sets a call's
  `wait_minutes` or a wait step's length. A small edit that does not fit the step is 422
  `follow_up_edit_invalid`.
* **Answers.** `POST /v1/follow-ups` is 201. `FollowUpSummaryOut` adds `starts_when` (one
  plain line). `GET /v1/follow-ups?limit=` (<= 200) and `GET .../runs?limit=` (<= 100,
  default 50). `FollowUpRunOut`: `{id, lead_id, lead_name, status, step_id, step_summary,
  attempt, wake_at, started_at, ended_at, end_reason, goal_reached, last_result, events}`
  (`events` only on the one-run read). `GET /starters` is `{items: [{key, name, description,
  trigger, steps, settings, available, needs}]}`: what the account lacks is listed in `needs`
  (`outbound_agent`, `whatsapp_template`, `team_address`) and left as the nil id, which the
  `problems` list then names.
* **Errors beyond the five.** 409 `follow_up_changed` carries the current
  `expected_updated_at`. `POST /start`: neither or both of `lead_ids` and `lens` is 422
  `follow_up_start_unclear`; a lens whose count moved from `expected_count` is 409
  `follow_up_start_set_moved`. More than 200 leads (a filter, or up to 500 ticked) is not
  refused: the route builds Pip's `follow_up_start` plan and approves it in the request, as
  `crm/routes._bulk_as_plan` does, and answers `{started: 0, skipped: <already in it>,
  plan_id}`; a worker starts them in batches and the screen follows the plan. A second "Call
  new leads" is 409 `follow_up_starter_exists`.
* **Overlap.** A new-lead Follow-up for "any source" overlaps every other new-lead one.
* **New leads.** With no live new-lead Follow-up for the source, the lead is stored and the
  ingest answer is `blocked: follow_up_off`; a lead already in it (an enquiry sent twice) is
  not called again, `blocked: follow_up_already_in`. An account that never had "Call new
  leads" (created before this, or by hand) is given it on its first lead. A lead past the
  Follow-up's `starts_per_hour` is not called inline: `blocked: follow_up_turn`, and a
  worker books its call at its turn.
* **`starts_per_hour`.** A run's `started_at` is its turn; the cap is a sliding hour over
  turns, so the leads past it spread over the following hours, `cap` per hour.
* **`only_if.source_ids`** is refused on any trigger but `new_lead`
  (`source_needs_new_lead`): a lead row does not keep its source, so it would match nobody.
* **Won and lost** stop runs only when the status moves (`crm.set_lead_status`); a call
  ending never reads them, so a win-back of lost leads keeps going.
* **A lead date** reads only leads that start: `only_if` and `again` are part of the query,
  so leads refused by them never fill a tick's page ahead of the rest.
* **A new lead's first call reached through a worker** (a step before it, or its turn under
  the cap) takes the account's after-hours choice exactly as the inline call does: waits,
  next opening, or held for the client to release (the release books the run's call).
* **A WhatsApp due at night**, or during a halt or a maintenance drain, waits at its step: the
  run is due again at 9 AM IST, or half an hour later. Any other refusal is `not_sent`.
* **Somebody new who has booked since** is not rung: their run ends `booked` (D-1418; before, its
  first call took `answered`).
* **A missed caller we have talked with since** is not rung back: the first call step of a run
  a missed call started takes `answered`. What counts as talking is the line's owed list
  (`inbound/today`).
* **One ring per missed call.** Where the account's "Call back missed calls" and a line's own
  switch are both live, the line's starts and the other stands aside.
* **A step the run cannot reach** inside `max_days` is the problem `never_reached`.
* **A try unanswered while paused** keeps the step's remaining tries: the run is due again
  at that try and books it once the Follow-up is live.
* **Pause** calls off the run's booked call-backs; **resume** books them again, for when they
  were to ring or at once if that has passed. A next try is not made to somebody who has talked
  with the business since the last one.
* **Who calls a new lead.** The new-lead Follow-up is the one place that says it; a lead
  source has no agent setting (no picker, no `agent_id` on `POST /v1/lead-sources`, no
  `PATCH /v1/lead-sources/{id}`, no Pip `lead_source_edit`). `ingest.service.new_lead_caller`
  takes the first PUBLISHED agent of: the Follow-up's first call step's agent; the agent a
  source was set up with before this (`inbound_webhooks.agent_id`, kept for those rows, never
  written now); the account's oldest published agent that places calls. A named agent that
  is not published is passed over. Nobody named and nobody able to call is 422
  `ingest_no_agent`; an agent named but none published is 422 `agent_not_published`.
  `GET /v1/lead-sources` returns each source's `caller: {agent_id, agent_name, chosen_by
  (follow_up | source | account), called, follow_up_id, follow_up_name}` from the same
  function, and the Lead sources row links to that Follow-up.
* **"Call new leads instantly".** Creating an agent with that job (`POST /v1/agents`
  `starter`, Pip's `agent_create`, the first-run build) names it in the first call step of
  the account's "Call new leads", in a new live version (and its draft, if any)
  (`follow_ups.service.make_new_lead_caller`). It is written there rather than through
  publish because the agent is born a draft; until it is published the order above passes
  over it. A Follow-up that is off stays off.
* **Lead sources & hours** (`/v1/lead-calling`) no longer takes or returns `calling_agent_id`,
  `wait_seconds`, `retry_attempts`, `retry_interval_minutes`; it returns
  `new_leads_follow_up: {id, name, status} | null` so the screen can say "Call new leads is
  off" and offer to turn it back on.

## Pip

Pip builds and changes Follow-ups through the area dispatch (`copilot/areas.py`), so the client
tool array grows by an entry line, not by whole schemas:

* `follow_ups_list`, `follow_up_read` (reads, `leads:read`).
* `follow_up_draft` (write, confirm): Pip turns the person's sentence into `{name, trigger,
  steps, settings}` and the server validates it; refusals come back as the `problems` list, so
  Pip fixes and retries before the person sees a card. The confirm card shows the step
  summaries.
* `follow_up_publish`, `follow_up_pause`, `follow_up_resume`, `follow_up_turn_off` (confirm).
* `follow_up_start` (a plan over leads, like the bulk route).
* `follow_up_stop_person`, `follow_up_change_next`, `follow_up_call_now` (confirm, D-1418): the three
  buttons of one person's page, through `follow_ups/plan.py` (`copilot/follow_up_people_actions.py`).
  A card about what is next carries its token, so one that changed meanwhile is refused. None has an
  Undo.

Pip never invents an agent, a template or a teammate: the tool descriptions point at the reads
that list them, and the server refuses an unknown id.

**As built (`apps/api/copilot/follow_up_actions.py`).** All six actions are `confirm` and
`leads:dispatch`, refused in a view-as session like every Pip action. `follow_ups_list` also
returns the ready-made ones with what each still needs, the calling agents with their outcome
keys, the approved WhatsApp messages with their blank counts, the switched-on actions, and the
step format, so the format is paid for in a tool result rather than in every request's tool
array. `follow_up_draft` takes `starter` (a ready-made one, refused with its `needs` in plain
words) or `trigger` + `steps` + `settings`; the planner runs `parse_steps`, `shape_problems`
and `service.problems_of` and refuses with every problem before a card exists; the card lists
the step summaries. Publish binds the `updated_at` it showed (a later edit is 409
`follow_up_changed`). Pause and resume each carry an Undo that puts the status back through
the screen's own function; turning off and publishing have none. `follow_up_start` is a plan
(`plans.set_action_tool`) that leaves out leads already going through it and runs
`service.start_leads` one lead at a time.

## The screen

`/c/[slug]/follow-ups` (a tab of the people's place). People first (D-1418); the words of each line
are in the chapter "People first", under "Where the pictures and the truth differ".

* **The page**: Needs you, Today and Later on the light; **Who is next** with its four views; the six
  situations as cards; **Your other Follow-ups** under their own names; the ready-made ones. Every
  count is a button to the list it is the length of. A situation's count is its next and its waiting
  people, shown as two lists. **Tell Pip what you want** opens Pip with the request begun.
* **One person** (`/follow-ups/people/{lead_id}`): Call now, Change, Stop, what has happened, what
  comes after. Linked both ways with the person's own page, which keeps what was captured, the notes
  and the calls.
* **One Follow-up** (`/follow-ups/{id}`): its numbers from `/now`, its steps, what ends it, Try it.
  Tabs **Steps**, **People** (where they are, last result, Stop) and **Results**. One of the three
  situations that are Follow-ups opens on its few choices, which a save puts into force at once;
  **Change every step** opens the full editor (drafts, publish, undo). Steps somebody shaped by hand
  have only the full editor, because a card writes its steps whole. While changes wait to be
  published the choices wait too.
* **A message for Still deciding** is written in the WhatsApp editor, opened over the card, with the
  two reply buttons chosen to begin with. Until Meta approves it the card says that it waits and no
  day can send it; approved at once, it is put on the next day, for the owner to save.
* **One nobody has made yet** answers to its own word (`/follow-ups/new`, `missed`, `deciding`).
  Looking makes nothing.
* **Nobody in any list**: what may be switched on, what each needs first, and one button for the next
  two that can run now, named. On a free trial nothing is offered as running.
* **Leads**: with leads ticked, **Call these leads** adds them to a campaign. **Run a
  Follow-up** shows beside it only when a live Follow-up is started by hand.
* **Call-backs**: a call step's booked call-back is listed with the others and names the
  Follow-up that booked it, linked (`GET /v1/callbacks` `follow_up: {id, name}`). On client
  screens "Follow-up" means only these journeys; a call placed again on an earlier call is a
  call-back.

## Where it touches existing code

* `apps/api/ingest/service.py::ingest_lead`: reads the live `new_lead` Follow-up for the source
  instead of `lead_policy.load_plan`'s agent, wait and retries; picks the agent with
  `new_lead_caller`; starts the run.
* `apps/api/ingest/lead_policy.py`: keeps hours, days, holidays, after-hours and
  `detect_machines`; `book_retry` becomes the run's retry.
* `apps/workers/callbacks.py`: a `follow-up:` call-back is dialled like any other; refused for
  good → the run ends.
* `apps/workers/pipeline.py`: after outcomes are stored, `call_ended` triggers and waiting runs
  advance (a job, never inline work in voice-runtime).
* `apps/api/whatsapp/webhooks.py`: an incoming message stops that number's runs when
  `stop_on_reply` (the text is never read or kept).
* DNC additions and opt-outs; lead won/lost; tenant and lead erasure (`retention`).
* Registries: tenant tables, `APPEND_ONLY_TABLES` (versions, events), `QUIET_TABLES` or live
  topics, `BOUNDED_LISTS`, the RLS tests, OpenAPI, the coverage ratchet surfaces.

## People first (D-1418)

The page opens with people, then with the rules that run by themselves. One person is one phone
number (`phone_e164`), with one plan and one next thing, whatever started it. This adds no engine:
runs still move in `runner.drive`, every call still goes through `scheduled_callbacks`, the call-back
tick, `check_dispatch` and `dispatch_call`, and every message through `send_lead_whatsapp`.

### What each truth means here

| # | Truth | In our tables | Was there | Built for this |
| - | - | - | - | - |
| 1 | One next thing | What is planned is read from `scheduled_callbacks`, `follow_up_runs`, `appointments` and the next tries of `campaign_contacts`, each as the time it will really go: opening hours, a time they named and the quiet time moved it, and what would be refused is left out | nothing read them together | `follow_ups/upcoming` |
| 2 | Their words win | A waiting call back they asked for (`callbacks.service.ASKED_SQL`) holds every other call and message of every Follow-up. What a booking sends still goes. A campaign's own tries wait for it too (D-1419) | `runner._promised_call`, for the call a run itself placed; D-1382 for bookings | `follow_ups/standing.hold_until`, asked before each call and message, and again at the dial |
| 3 | Stop everywhere | A booking, a no, asking for a person and being given to a colleague end every run of that number; each run also asks again before a wait, a call or a message. The owner's "Stop it all" (`plan.stop_all`) also calls off every waiting call, leaves them out of every campaign still to try them (`campaigns/controls.leave_out`) and silences their bookings, which stand | do-not-call (`stop_for_phones`), won and lost (`stop_for_won_lost`), a reply (`stop_for_reply`) | `runner.stop_everywhere`, `standing.why_leave_alone` |
| 4 | Quiet time | `follow_up_quiet_hours` (console, 3) after a call they picked up or a message that went, whichever Follow-up, campaign or booking it was of | `person_daily_call_cap`, for rings only | `standing.hold_until`; `standing.campaign_holds` for a campaign's batch |
| 5 | Still deciding | The ready-made `still_deciding`: `call_ended` with `answers: ["undecided"]`, messages on console days, then the team is told | nothing | `follow_ups/deciding`, `standing.undecided` |
| 6 | Buttons | A client's own message may have two reply buttons, by place: the first asks for a call, the second says not now | buttons of a booking's messages (D-1400) | `follow_ups/replies`; making such a message (`template_edit.FOLLOW_UP_REPLIES`) |
| 7 | After the visit | Appointments' own `late` and `after`. Somebody who did not come is already offered another time, by call or WhatsApp (APPOINTMENTS.md sections 3 and 8), so nothing was added | all of it | the card reads and switches `appointment_settings` |
| 8 | Try it | `upcoming.walk` over the published or draft steps for one person | nothing | `GET /v1/follow-ups/{id}/try` |
| 9 | Numbers agree | Every count is the length of the same list, made in one read | nothing | `follow_ups/people` |
| 10 | Old ones stay | Runs keep their version; each existing Follow-up is in one situation or under `others`; the migration changes no row | versions | `follow_ups/situations` |

**Rules that need saying**

* A no is the call's own refusal (`crm/outcomes.said_no_sql`) or a campaign's answer `not_interested`.
  Asking for a person is the refusal `wants_person` or a hand-over on the call. Of the calls since a
  run began, the latest that says anything speaks. A Follow-up its owner made for calls with a named
  result is not ended by the very call that started it.
* The run that heard it goes on to its own `decide`, `assign`, `set_status` and `tell_team`, and ends
  at the next wait, call or message.
* A booking also calls off a call back asked for on an EARLIER call: they have arranged something
  since. One asked for on the call they booked on stays. A plain no does not call off a call back they
  asked for; do-not-call does.
* `stop_on_won_lost` and `stop_on_reply` stay the owner's choices. Booking, a no, asking for a person,
  a colleague and do-not-call are not choices.
* Quiet time does not hold: the first call to somebody new or to a missed caller (they came to us), a
  call they asked for, what a booking sends, and the one message that follows a run's own call. A ring
  nobody answered is no contact, so the tries an hour apart (D-1401) stay. Calls a person pressed for
  are not automatic and do not count.
* Two things due at one minute: a message takes the person's lock and writes `contacting` before it
  leaves, so the other sees it and waits.
* Undecided, for a call: it was a conversation, with no booking, goal, no, request for a person or call
  back on it, and a campaign's answer is `undecided`; for a call of no campaign, its outcome is one the
  business lets move somebody to `interested` and no further, or they put it off (`busy_now`). Never
  the outcome's name. Somebody who has not agreed to WhatsApp is not started.
* An enquiry allows calls for seven days at most (TCCCPR 2026 cl. 2(bb)(ii); the console may shorten it,
  `compliance/inquiry_window`): after them the gate refuses `consent_expired`, and such a call is never
  shown as next. "Call me" records a consent for that one call and lapses with it.
* **A campaign's own try** (D-1419). Once a batch is claimed, `standing.campaign_holds` asks the same two
  questions of everybody in it in one read, and whoever is held goes back with the try given back, the
  end of the hold as `next_attempt_at`, and `waiting_rule` `their_time_first` or `quiet_time`, which the
  campaign's people list says in words. The dial gate is asked first, so a do-not-call entry settles the
  person. The campaign's own calls are spaced by its own tries and hold nothing of it. Nobody held
  takes the place of those behind, and the campaign stays `running` for them. A first call to somebody
  who asked for it on the campaign's own form does not wait for the quiet time, only for a time they
  named. While a call back they asked for is to come, nobody is left out as too late or out of tries
  for the days of their entry: that call rings them.
* **When that call is called off, moved or ended**, whatever waited for it waits no longer
  (`standing.let_go`, from `callbacks/on_call.restate`): a Follow-up's step is taken again, its call and
  a new enquiry's first call are due, and each campaign gives the person the wait that is left (another
  call they asked for, the quiet time) or their turn. A time somebody chose by hand is kept.
* A Follow-up's call that waited goes again inside the account's own hours, as the page says.
* A call back that will not be made holds nothing: its campaign was stopped or archived, or is paused with
  the time gone by.
* **A new enquiry while they wait for a time they named** (D-1419). The same form again, or a first form
  after a call, waits for that time: `ingest_lead` books its call for after it, and the call they asked
  for answers both. An entry through another source than the one they had come in through when they
  asked is another request, which that call is not about: it is answered at once
  (`standing.another_request_sql`). On a linked form their time always comes first.
* **The goal** is one rule (`endings.RUN_GOAL_SQL`) in the list's `goal_30d`, the results, each run and
  Pip: a booking, a last call that reached the goal by the rule of calls (`crm/goal_reached`), a won
  person, or a step marked as the goal. `booked` and `goal` of `/now` add up to it. It counts people who
  went through; Improve and Billing count calls with the same rule.
* A call back they asked for that nobody picks up is tried again `asked_call_retries` times,
  `asked_call_retry_minutes` apart inside the account's hours (console: 2, 120), and stands down once
  they have talked. A call a person scheduled is still made once.

### HTTP

Reads `leads:read`; writes `leads:dispatch`, and the two cards that are Appointments' also need
`org:manage`, as its own settings do. `apps/api/follow_ups/people_schemas.py` has the exact shapes.
Times are instants; the page shows India time. Today is the India day.

| method | path | |
| - | - | - |
| GET | `/v1/follow-ups/people` | `view` (`next`, `needs_you`, `waiting`, `finished`), `when` (`today`, `later`; `next` only), `situation`, `follow_up_id`, `how` (`finished` only), `cursor`, `limit` 1 to 100 (50) → `{counts, first_today, first_later, items, next_cursor}` |
| GET | `/v1/follow-ups/people/{lead_id}` | `{person, next, held, said, happened, after, first_call_from}` |
| POST | `/v1/follow-ups/people/{lead_id}/next` | `{token, at?, by?: "call"}` → the same plan |
| POST | `/v1/follow-ups/people/{lead_id}/call-now` | `{token?}` with `Idempotency-Key` → `{status: "moved" \| "queued" \| "blocked", reason, call_id}` |
| POST | `/v1/follow-ups/people/{lead_id}/stop` | → `{follow_ups, calls, bookings, campaigns}`: Follow-ups ended, waiting calls called off, bookings nothing more is called or sent about (each booking stands), campaigns they were left out of (each campaign's page can put them back). A second press answers four zeros |
| POST | `/v1/follow-ups/people/{lead_id}/handled` | takes them off Needs you → the plan. Not one whose booking needs the owner, which is settled in Appointments: the page sends there instead |
| GET | `/v1/follow-ups/situations` | `{items: [six], others: [...], enquiry_call_days}` |
| PUT | `/v1/follow-ups/situations/{key}` | `{on?, tries?, retry_minutes?, wait_minutes?, messages?: [{after_days, template_id, values?}]}`; for `booked` and `after` only `{on}` → the situation |
| GET | `/v1/follow-ups/{id}/try` | `lead_id` → `{person, starts, steps}`; writes nothing |
| GET | `/v1/follow-ups/{id}/now` | `{in_it, here: [{step_id, people}], ended: {booked, said_no, asked_for_person, goal, no_answer, stopped, with_colleague, other}, days}` |

**People.** Each is `{lead_id, name, phone_e164, view, next, needs, waits, ended, words, talked_at,
booking_at, first_call_from}`, and is in exactly one view. `needs_you`: a call that needs the owner and is not
marked handled, a booking only the owner can settle, a WhatsApp they wrote, or Still deciding that
came to its end. `next`: anything automatic that will go out. `waiting`: nothing will go out until
something else happens (`waits.kind`: `colleague`, `visit`, `date`, `paused`, `release`). `finished`: the last
Follow-up of theirs ended in the last 30 days. `today` + `later` is the length of `next`;
`today_calls` + `today_messages` is `today`. `purpose`, `booking_at`, `talked_at` and `words` (the note
of their last talk or request, redacted) are what the page writes its second line from; `said`, on
one person's plan, is their own redacted line from the call they asked on.

**Next.** `{source, by, purpose, at, moved, agent_name, message, follow_up, situation,
appointment_id, can, token}`; `moved` says what put it off (`their_time`, `quiet`, `hours`). `token`
changes when the thing does; a stale one is 409 `next_changed`. `can.time` and `can.call_instead` say
which changes this one takes. A booking's reminder is changed in Appointments, by moving the booking.

**Campaigns.** A campaign's people are listed on its own page, never here: one list would be thousands.
For somebody who is here for anything else, and on one person's plan, a try whose time is known (tried
before, or held) is one of their things at that time, by the campaign's own hours. A first call has no
time but its turn on the list, so it is `first_call_from: {id, name}`: it may come before `next`.

**After.** What follows a call, from the steps and settings in force, as `{when, does: [{does, by, at,
minutes, days}]}` with `when` one of `books`, `undecided`, `no_answer`, `wants_person`, `says_no`. A
line whose rule is off says so with `does: "nothing"`.

**Situations.** `new`, `asked`, `missed`, `booked`, `after`, `deciding`. `state` is `on`, `off`,
`paused`, `needs` (on or wanted, and something is missing: `needs` lists it) or `not_offered` (the
console has it off: leave the card out). `steps` is the card's own line; `people` is the length of
`people?situation=<key>` over `next` and `waiting`. `asked` has no switch: a call back somebody asked
for is always made, so `can_switch` is false. So it is for `booked` while it is off and the console has
reminders off for every client: its switch turns the reminder on, and there would be none. `new` speaks for, and counts, only people no campaign
calls: whoever comes through a form linked to a campaign (D-1416) starts no Follow-up for new people, and
Try it answers `a_campaigns` for them. `booked` and `after` name `managed_in: appointments`.

**Refusals**: 404 for a person or Follow-up not in reach; 409 `next_changed`, `nothing_next`,
`situation_has_draft` (publish or undo what is half changed first); 422 `next_time_fixed`,
`callback_time_not_allowed`, `situation_no_switch`, `situation_choice_invalid`, `follow_up_invalid`;
business rules `whatsapp_not_connected`, `situation_needs_message`, `feature_switched_off`.

**Runs behind a number.** `GET /v1/follow-ups/{id}/runs` also takes `step_id` (who is at it now) and
`how` (who left it that way in the last 30 days): the lists behind `/now`.

**A message with buttons** is made like any other (`POST /v1/whatsapp/templates`) with `button: {kind:
"replies", texts: [<call me>, <not now>]}`, in that order. `replies` on a message says it has them.

### Where the pictures and the truth differ

| In the pictures | What is so | Words instead |
| - | - | - |
| A person who needs the owner stands on top of Next, and "See all 49" counts without them | One person, one view | Show Needs you first as its own short list; "See all" is `today + later` |
| "They asked for something" has a switch | A promised call is always made | "Always on" |
| "a call at 5pm, the price list now" | Sending something on a call is an action of that agent, and there may be none | Say the message only when `steps` has one |
| "Called back in 5 minutes", then a message "if no" | The ready-made one has one call and no message | The steps the card returns |
| "twice more that day" | Tries stop at closing time and go on the next open day | "twice more, an hour apart" |
| "Read at 11:20am" | We drop read reports from WhatsApp | "Sent" |
| "3BHK in Kompally, up to 80 lakh, this year" | Those are the business's own details of the person | The person's details from `GET /v1/leads/{id}` |
| "Confirmed on WhatsApp at once with the map" | The address is written; there is no map, and it may be off | "with the address" when `address` is true |
| "Tried again at 7pm and the next day at 11am" | Right once asked-for calls are tried again; the times are worked out | The times in `after` |
| "Something new in 3 days" | We cannot know that it is new | "A message after 3 days" |
| "Only when you have added something new" | Each message goes to a person once, which we do know | "Nobody gets the same message twice" |
| "On WhatsApp, in their language" | A message goes in the language it was approved in | The language of the message |
| "Everything stops the moment they book, pay or say no" | We do not see payments | "book, say no or ask for you" |
| "It stops when they" as four switches | Only Reply is a choice | Three facts and one switch |
| "never answered" | Nobody who got messages was asked to answer | "ended with no answer" |
| Change turns any next thing into another | A message can be a call instead. A call cannot be booked as a later message: no message waits on its own | Offer "Call instead" where `can.call_instead`, and a WhatsApp now from the person's page |
| "On since you joined" | Kept only as when it was last published | "On" |
