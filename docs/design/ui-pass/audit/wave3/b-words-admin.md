# Wave 3, b-words-admin: the operator's console says and shows one thing one way

Read for this list: the visible words, buttons and status chips of all 60 operator pages at 1440 with every fold open, every string the operator console can draw (11,311 literals), and the client
console's words for the same things (16,944 literals). `A` is `apps/web/src/app/admin`, `T` is `A/tenants/[tenantId]`. Counts are from before the fixes.

## 1. The variants, how many of each, and the one that stays

| The same thing | Variants found (count) | Stays |
|---|---|---|
| A read that failed | X did not load (97, and 304 in the client console), X could not be read (43 headlines), We could not load X (32), We could not read X (10), Cannot list / Cannot read X (2) | X did not load. |
| A later read that failed | X did not load again (7), X did not refresh (4, and 21 in the client console) | X did not refresh. |
| The month's limit on a client's spending | Spend cap, Spend ceiling, Ceiling in force, Their own ceiling, Client's own spend cap, Minute ceiling, Capped, Recompute the cap (about 45 lines); the client reads "Your spending limit" | Spending limit; Our limit, Their own limit, Minute limit; Limit reached |
| Calls out and calls in | outgoing (37), outbound (31); incoming (18), inbound (15); the client reads outgoing and incoming | Outgoing, incoming. "Inbound line" is a thing's name and stays |
| Asking somebody to join | invite (27), invitation (24), Invite somebody, Create invite; the client console has invite (26) | Invite someone, Send invite, Cancel invite, Invite sent |
| Who can sign in to a client | People (operator), Team (client) | Team |
| The model the agents use | Language model (operator), AI model (client; also Commercials) | AI model |
| Taking somebody's access away | Remove access (a client's people), Revoke access (admins) | Remove access |
| The box for a reason | Why (14), Reason (5) | Why |
| Why a button waits for the reason | Say why. (8), Say why to go on. (2), Say why, to go on., Say why you are adding them., A reason is required before this can be applied., A reason is required: the client is sent it. | Say why. |
| Why a button waits for the typed word | Type X to go on. (9), Type X above to confirm before this can be applied. (2), Type X first. | Type X to go on. |
| The money a client holds | On the wallet now, The wallet now holds (4), Balance is now (3), ₹X balance (header, overview, client list) | Balance; Balance is now |
| The minutes a client holds | Credit left (5 places), Minutes left (1) | Credit left |
| What free calls cost us | Trial calls we cover (2), Trial cost we cover (1) | Trial calls we cover |
| What calls cost us, no trial that month | Our cost (2), Our cost of calls (1) | Our cost |
| The list of a client's money entries | Wallet history, ledger (9 lines) | Wallet history, entries |
| An entry that puts another right | Correction (forms, client console), Compensating adjustment, Adjustments | Correction |
| Spending on calls | Calls (client console), Call usage | Calls |
| The price of a minute | a minute (about 20), per minute (9), /min (9) | a minute; "/ min" only in narrow table heads |
| Agents that do not run what we published | running something else, drifted, divergence | differ; running something else |
| A vendor key | Save (links from 4 pages), Install, Store, Rotate | Save, Replace, Saved |
| The record of who did what | activity log (Operations), audit log (2), audit entry, activity trail, audit ledger | Activity log |
| Opening a row in place | Open (5), Look at it (2) | Open, Close |
| A switch | Switch on/off (most), Turn it on (5) | Switch on, Switch off |
| Could not, cannot | written out (most), couldn't, can't, haven't, isn't (13) | Written out |
| Try again | Try again (kit and all), Retry (4) | Try again |
| The company's customer | client (all), customer (4, model prices) | Client |
| This console | Operator console (5), admin console (6) | Operator console |
| The time zone in a table head | none (most), (IST) (4) | None: every time is IST. It stays on boxes a date is typed in |
| The way back | the list's name (All agents, All engines, All rounds), Back to clients (2) | All clients |
| An empty list | with a full stop (about 30), without (19) | With a full stop |
| Sample words in a box | bare (most), "e.g." (6) | Bare |
| A call nobody answered | no length (client console), 0:00 (client's overview) | No length |
| "Came back" | amber (healer), red (Call mistakes) | Amber |
| The list as a file | Export CSV (client console, 3), Download CSV (1) | Export CSV |

Already one way: page titles against the menu and the browser tab, dates and times (`formatIST`), rupees, phone numbers, counts, "Saving… / Saved", Cancel at the left of every form, Keep it in the questions, green / amber / red /
grey for well / look / broken / over, "Halt" and "Resume", the bar that says outgoing calls are halted.

## 2. The faults

| # | A/B/C | Place, width, state | What was wrong | Cause | Fixed in |
|---|---|---|---|---|---|
| 1 | B | Every page, a read refused | Four sentences for one event (first row above) | 50 files of A | 84a0a7ec9 |
| 2 | B | Spend, Commercials, Clients, client's header, Client health, New trial | An operator on the phone reads "ceiling" and "capped" where the client reads "spending limit" | T/SpendCapPanel.tsx, T/commercials/, A/page.tsx, lib/api/clientHealth.ts | 84a0a7ec9. `runbooks/calls-stopped.md` names the new title and button |
| 3 | B | Spend, "Recompute the cap" | "It never moves a counter", "metered usage", "Recomputed. The cap is released": nobody says that | T/SpendCapPanel.tsx | 84a0a7ec9 |
| 4 | B | Activity | Acts as code: `agent.published`, `kb.link_added`, on `kb_source` | T/activity/ActivityScreen.tsx | 84a0a7ec9. "Agent published", "Knowledge link added". The code is in the title of the words |
| 5 | B | Operations | One figure, two names on one page: "26 drifted" and "26 running something else" | A/ops/OpsStatusStrip.tsx, EngineDriftPanel.tsx | 84a0a7ec9 |
| 6 | B | Halt, Slowdown, Do-not-call, Maintenance, Identity | "Outbound" and "Inbound calls are unaffected" beside "Outgoing calls are stopped. Incoming calls are still answered" | 12 files | 84a0a7ec9. The button is "Halt all outgoing calls", in Find too, where it was "Stop all outbound calls" |
| 7 | B | Credits | The figure the header calls balance was "On the wallet now", and the same receipt was said two ways | T/credits/ | 84a0a7ec9 |
| 8 | B | Credits, history | "Compensating adjustment", "ledger", "That is what keeps the reference usable as the thing reconciliation keys on" | T/credits/WalletHistory.tsx, GrantPanel.tsx, lib/api/credits.ts | 263c80c2a |
| 9 | B | Team of a client | "Re-sending cuts a fresh link and kills the previous one in the same movement" | T/members/PeopleScreen.tsx | 263c80c2a |
| 10 | B | Vendor credentials | "Install", "Rotate" and "Stored" where every page that sends you there says "Save a key" | A/ops/SecretsPanel.tsx | 84a0a7ec9 |
| 11 | C | Spend, the two (i) | Read out as "About About the cost currency" | T/spend/SpendScreen.tsx | 84a0a7ec9 |
| 12 | C | Invite the owner, an unused invite | The role as a code word, "owner" | T/OwnerInvitePanel.tsx | 84a0a7ec9 |
| 13 | C | A status, source, kind or hold this build has no words for (9 places) | Printed as code (`in_progress`), against `lib/plainWords.ts` | T/HoldsBanner.tsx, A/call-complaints/, A/ops/reply-times/ and others | 84a0a7ec9, 263c80c2a |
| 14 | C | Call quality checks | "Inbound" for a call the client's overview calls "Incoming" | A/qa-sampling/queueWords.ts | with this list |
| 15 | C | Every other row of the table in 1 | | | 84a0a7ec9, 263c80c2a, 225cbcae2, 9bbb7c2c7 |

## 3. Left, and why

| Place | What | Why |
|---|---|---|
| A/ops/RateCardPanel.tsx | "We could not read the rate card" (:128), "This deployment did not send the Studio volume", "No card has been dated on this deployment yet" (:209, :291), "can't be edited" (:1003), "cost per minute" (:315, :458, :535) | Settled by the founder: listed only |
| T/credits/PricePanel.tsx | The title "Price per minute" over a table that says "Price a minute" | Settled by the founder: listed only |
| Do-not-call list | "Suppress", "Release", where the client console says Add and Remove | `runbooks/dnc-complaint.md` tells the operator to type SUPPRESS and RELEASE; the page and the runbook change together or not at all |
| Menu: Switch engine; pages: voice platform, engine, our own call loop | Three words for what carries the calls | The menu's names are the server's too (`apps/api/copilot/admin_screens.py`), and the server's messages say "voice platform" |
| Alerts | The alarm's name is its code (`outbox_stalled`) | `runbooks/alarm-index.md` is looked up by it |
| Commercials | A trade word for the terms of a plan | The page's name in the founder's use; a question, not a fault |
| Admin accounts, "Super admin" in amber | Amber means "look here" elsewhere | On purpose: the code says it marks the most power |
| Copy at the server's end | Readiness, holds and alarms still say "outbound" and "spend cap" in some sentences | server |
