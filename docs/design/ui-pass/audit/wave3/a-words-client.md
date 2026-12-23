# Wave 3, a-words-client: the client console says and shows one thing one way

Read for this list: the visible words of every client page at 1440 as owner, on a trial, as staff, empty and failing (50 pages each), the tops of the 51 pages side by side, and every string the client
console can draw (26,103 literals of 1,112 files, taken from the source). `~` is `apps/web/src/app/c/[slug]`, `C` is `apps/web/src/components`.

## 1. The variants, how many of each, and the one that stays

| The same thing | Variants found (count) | Stays |
|---|---|---|
| A switch | Switch on/off (about 80), Turn on/off (about 45) | Switch on, Switch off. Pip's own switch and its consent card keep "Turn on Pip" (section 4) |
| Something we failed to do | Could not (176), Couldn't (64) | Could not |
| Something that may not be done | cannot (55), can't (37) | cannot |
| A save that was refused | Could not save X (kit, about 45 with its other verbs), X did not save (13), X was not saved (9), X was not removed / added / made / put back (13) | Could not + the act |
| A read that failed | X did not load (about 170), We could not load / list X, X could not be loaded (14), Couldn't load X (12) | X did not load |
| Open a call, a lead, a campaign | Open the call (8), Open call (4), Open this call (3), See the call (1); Open lead, Open line, Open campaign (5) | Open the call, the lead, the line, the campaign |
| A link to a page of the menu | Open Agents / Open Campaigns (9), Open agents, Open your agents, See your agents, See agents, Go to Agents, Go to phone numbers, Open Phone number, Open knowledge (11) | Open + the name in the menu |
| The way home | Go to Dashboard (2), Go to my dashboard (2), Go to dashboard, Back to your dashboard | Go to Dashboard |
| Making an agent, a campaign, a line | New X (12), Make an agent, Create an agent, Create a campaign, Start a campaign (2), Make a line | New agent, New campaign, New line |
| Paying in | Add credit (31), Top up, Top up credit, the chip "Top-ups" over rows called "Credit added" | Add credit; Credit added. "Auto top-up" is the name of a feature |
| The phone call an owner makes to try an agent | Test call (100+), Practice call (3); the button: Call me, Call me now, Ring my phone, Make a test call | Test call; Call me. "Practice calls" are ours, on Quality |
| Giving up what was typed or drafted | Discard (15), Throw away (5), Undo changes | Discard |
| Starting afresh | Start again (3), Start over (2) | Start again |
| Clearing filters | Clear filters (4), Clear the filters, Clear these filters | Clear filters |
| All of a list | See all (6), View all (1); View on two buttons beside Open | See all; Open |
| A call to make later | call-back, call-backs (the page and 40 lines), "a call back" (12) | call-back for the thing, call back for the act |
| Page names inside sentences | Business profile / business details (28), What your agents know / Knowledge (4), Credits & billing / Billing (2), Call logs / the call log, Inbound line / inbound line (28 / 17), Follow-up / follow-up (27 / 4) | As in the menu |
| The month's AI | AI help (40), AI allowance (7) | AI help (MENU-NAMES.md: an allowance is part of a salary) |
| Who to ask | contact us, ask us (40), talk to us (3), your WHYB Voice team (2), please contact us (2) | contact us, ask us |
| A do-not-call list in a sentence | do-not-call list (18), Do not call list (2), Do-not-call list (1) | do-not-call list |
| The price of a minute | a minute (12), /min (3), per minute (2) | a minute |
| Hours of a day | 9am to 6pm (12 screens), 09:00 to 18:00 (2) | 9am to 6pm |
| A moment | 14 Dec, 10:30 am (112 uses), 2026-12-14 10:30 IST (1 on screen) | 14 Dec, 10:30 am |
| How long a missed call was | nothing or "—" (Call logs), 0:00 (Dashboard, Inbound line, a campaign's calls) | "—" |
| The same filters on Call logs and Performance | Both ways / In and out; Any line or campaign / Every campaign and line; Include test calls / Include my test calls | Both ways; Any campaign or line, Any agent; Include test calls |
| First line of an empty list | with a full stop (30), without (6) | With a full stop |
| Sample words in a box | bare (22), "e.g." (7) | Bare |
| Waiting for us to look at something | In review (6), Waiting for review (2) | In review |
| Paused | amber (lines, campaigns, alerts, destinations), grey (Follow-ups) | Amber |
| The page's own Add button | with a plus (New agent, New line, New campaign, Add credit), bare (Add source, Add destination, Make a key) | With a plus |
| The list as a file | Export CSV (2, one with its arrow), Download CSV (1) | Export CSV with the arrow |

Checked and already one way: page titles against the menu, sub-titles, the way back ("All agents", "All calls", or the page's name), the main button at the top right, "Try again", "Saved", "We could not confirm that
went through", phone numbers, counts, Keep it / Keep editing in the questions, Remove (a line of a list) and Delete (a thing gone for good), status words of agents, lines and campaigns, the balance on three pages.

## 2. The faults

| # | A/B/C | Place, width, state | What was wrong | Cause | Fixed in |
|---|---|---|---|---|---|
| 1 | B | Dashboard, Latest calls; an Inbound line, Calls taken; a campaign, Calls; every width | A call nobody answered had the length 0:00 and in Call logs none | ~/LatestCalls.tsx, ~/inbound/InboundLineScreen.tsx, ~/campaigns/CampaignCalls.tsx | ef6be0946 |
| 2 | B | Inbound line, Outside hours; What your agents know, Hours | Opening hours as 09:00 to 18:00, everywhere else 9am to 6pm | ~/inbound/InboundLineScreen.tsx, ~/knowledge/BusinessBasics.tsx | ef6be0946 |
| 3 | B | Lead details, a campaign, a line: Suggested changes, nothing to change | "checked 2026-12-14 10:30 IST", a time for machines | C/leadFields/LeadSuggestions.tsx | ef6be0946 |
| 4 | B | What your agents know, first run, Lead details | "Edit in Business details": no page has that name, and step 1 of Verify your business has it | 11 files | ef6be0946 |
| 5 | B | Script writing, a WhatsApp message, a second reading, Lead details | "Your AI allowance is used up" beside a page that calls it AI help | 5 files | ef6be0946 |
| 6 | B | Dashboard on a trial, first run, an agent, a campaign | One act, four buttons: Call me, Call me now, Ring my phone, Make a test call | ~/TrialCallPanel.tsx, ~/agents/first/HearItStep.tsx, ~/agents/[agentId]/sections/tryIt.tsx | ef6be0946 |
| 7 | B | Call logs, lines and campaigns unread | Said so with no Try again; Performance has one for the same list | ~/calls/CallsScreen.tsx | ef6be0946 |
| 8 | B | Checks of a campaign | "Open Phone number", "Pay in Billing": neither is in the menu | ~/campaigns/blockerCopy.tsx | ef6be0946 |
| 9 | B | Follow-ups, paused | Grey, as if it were off; amber everywhere else | ~/follow-ups/followUpCopy.ts | ef6be0946 |
| 10 | B | Transactions | The chip "Top-ups" shows rows called "Credit added" | ~/billing/WalletLedgerPanel.tsx | ef6be0946 |
| 11 | B | Performance, Spent | "What left your wallet": nothing else in the console is called a wallet | ~/analyticsFigures.ts | ef6be0946 |
| 12 | B | A campaign's test calls | The button says Delete, the message said "removed" | ~/campaigns/TestCallList.tsx | ef6be0946 |
| 13 | C | All | The other rows of the table above | 197 files in all, words only | ef6be0946 |

## 3. Two names for one figure: looked at, left

- Dashboard "Calls each day" says Completed and No answer, Performance says Answered. The figures are not the same: Answered also counts a call that failed after somebody spoke (`CONNECTED_SQL`), and
  the chart must split all calls in four. One name would put two values under it.

## 4. Not changed, and why

- "Turn on Pip" (Pip's card, its switch, What your agents know, mistakes to fix): consent wording, and the Terms say "turn it on".
- Messaging consent: "Asking for a callback is not opting in" would be "call-back": consent wording.
- `server`: "ask your WHYB Voice team to enable it" (AI model), "Asked for a call back" (Needs attention), "held until you turn it back on" (Line protection), "Open leads" on Pip's notes, and the end of a
  script, "Offer a call back", which the server prints and stores: the web says it the same way.
- A quality report's month reads "2026-12-13T02:00:00Z" only in the sample data; the server sends a month.
