# Check: Calls, Leads, Follow-ups, Call-backs, Make a call (07, 08, 33 and 39-8, 39-11, 39-12, 39-67, 06-107, 06-128, 04-38)

Preview copies of 23 Dec, 00:16 to 01:45. 33-15 was looked at again in the copy of 01:43, after commit 6fda36be3: focus now rests on the panel that takes the place of the button (bulk stage, add to campaign, delete a view, replace, delete an outcome). Rows marked in the last list were judged from the code, because the sample data cannot reach the state.

## Not right

| row | verdict | what is seen now (width, state) | file:line | what is still to do |
|---|---|---|---|---|
| 07-38 | half fixed | 375, owner, /calls/<id>: the copy button no longer adds height, but 20 px stand on each side of its icon where the other facts have 12, and the line with "Front desk" stands 36 px under the one above where the others stand 26 | C/calls/[callId]/CallHeader.tsx (copy button box), C/calls/callSource.tsx:80 `touch:min-h-11` | Negative margins on the copy button's sides and on the line's link, so the 44 px touch box takes no room |
| 07-65 | half fixed | 1440 and 375, staff, /calls/<id>: two grey buttons (Call back, Show full transcript) and still two sentences, "The full transcript is for account owners." and "Only an account owner can place a call-back." | C/calls/[callId]/transcriptAccess.tsx, CallBackAction.tsx | One sentence for the page |
| 07-73 | half fixed | 375, /callbacks: the note says "Note:" and the number is in normal weight, but "Waiting" still has no "Status" label while "Agent" beside it has one | C/callbacks/CallbacksScreen.tsx:371-375 (`card: "block"`) | Label it, or drop the "Agent" label too |
| 07-74 | half fixed | 375, staff, /calls/<id>: "Only an account owner can place a call-" / "back." breaks at the hyphen, the very place the row names. No non-breaking hyphen exists anywhere in the source | C/calls/[callId]/CallDetailScreen.tsx:199; shared words | Non-breaking hyphen (or `whitespace-nowrap`) for "call-back" in shared sentences |
| 07-85 | half fixed | "going now" is one wording; the goal still has two: heading "Reached goal, 30 days", sentence "39 reached the goal (30 days)", all widths | C/follow-ups/FollowUpsScreen.tsx:129,149; [followUpId]/FollowUpScreen.tsx:144 | One wording |
| 08-106 | not fixed | All widths: title and menu still "Leads & hours" while the page's button, drawer and lists say "source". The commit named for it (02da7fa) does not touch the title or lib/clientNav.ts:175 | lib/clientNav.ts:175 | "Lead sources & hours", with the five help pages that name it; or mark it as decided to stay |
| 08-14 | made worse at 375, better elsewhere | /leads: the first person starts at 409 px at 1440 (462 before) and 445 at 1024 (546 before), but at 554 on a phone, where it was 504. The phone gained a row "Choose people" and "Calls go from" with its line still has two rows of its own, 80 px | C/leads/LeadsScreen.tsx:548 (dialer row), LeadsPhoneList.tsx ("Choose people" row) | On a phone put "Choose people" on the Stage row or beside Filters, and "Calls go from" inside Filters |

## New

| # | Severity | Route / state / width | What is wrong | Cause (file:line) | Smallest right fix |
|---|---|---|---|---|---|
| 1 | C | /follow-ups/<id>, Publish pressed, 375 (1440 too) | The button grows when pressed (78 to 134 px) and at 375 falls under its text, so the panel grows about 56 px under the finger | components/arc/feedback.tsx:468,597,673 (`used` gives it its longest face); C/follow-ups/[followUpId]/PublishPanel.tsx | Give this button a least width from the start, or keep its size |
| 2 | C | /calls saved view or link with an agent, no call on screen, all widths | The chip reads "Agent: the chosen agent" while the line under it says "agent Asha" | C/calls/CallsScreen.tsx:410 (name read from the rows on screen only) | Take the name from the agents already loaded |
| 3 | C | /calls/<id> and lists, all widths | Two spellings side by side: chip "Call-back booked", then "Call back overdue", and the row label "Call back" | C/calls/callColumns.tsx `NeedsYouMark`; CallVerdict.tsx row label | "Call-back overdue", "Call-back" |
| 4 | C | /calls/<id> Call-back row, 1440 and 1024 | "Booked for Tue, 15 Dec, 12:30 am · Overdue" breaks so that the dot starts the second line at 1440, and inside the date ("15 / Dec") at 1024 | C/calls/[callId]/CallVerdict.tsx, Call-back row | "Overdue" on its own line; the date does not break |
| 5 | C | /calls/<id> live call, 375 | In "After the call" the link "Open … lead" stands above "The summary is written when the call ends."; at 1440 it stands under it | C/calls/[callId]/CallVerdict.tsx (phone order) | Sentence first |
| 6 | C | /calls/<id> missed and live, all widths | "Nobody spoke on this call" and "The call is still going" have no full stop; every other such sentence has one | C/calls/[callId]/TranscriptCard.tsx | Add it |
| 7 | C | /follow-ups empty, 1440 and 375 | Two buttons "New Follow-up" on a page that holds nothing else: the filled one at the top and one in the panel, about 100 px apart | C/follow-ups/FollowUpsScreen.tsx empty branch | Leave out the top one while the list is empty |
| 8 | C | Staff notes, /calls/<id>, /callbacks, /follow-ups, all widths | "Only an account owner can…" does not start where the text around it starts: 2 px left inside a panel, 1 px right on the page | components/ui.tsx:1181 (`border-l-2 pl-3` cancelled by an outer margin) | Offset by exactly 14 px, or no bar and no padding where the bar is hidden |
| 9 | C | /callbacks and /leads tables, 1440 and 1024 | Tick boxes stand 3 px higher than the middle of their row, and the one in the heading 3 px above the heading words | components/console/dataTable.tsx (label `inline-flex` on the text's baseline) | `align-middle` on the label |
| 10 | C | Lists that did not load, 375 (/calls, /callbacks) | 34 px under "Try again" against 16 above the first words | components/ui.tsx `ProblemNotice` (44 px button in the last line) | Negative foot margin on the button |
| 11 | - | (taken out: fixed by 6fda36be3 while this was being checked) | | | |
| 12 | C | /calls, Call again, plan card, 1440 and 375 | A card with an amber border inside a white card: two borders 20 px apart round one thing | C/calls/CallsScreen.tsx (Panel round `CallAgain`), components/copilot/PlanCard.tsx | No panel round the plan card |
| 13 | C | /lead-sources, Add source refused for good (403), 1440 and 375 | "Only an account owner can do this." stands over a filled green "Add lead source" that can still be pressed and refused again | C/lead-sources/AddSourceDrawer.tsx:150-160 | Grey the button after a final refusal, as the dialogs do |
| 14 | C | /lead-sources, Meta setup drawer, 1440 and 375 | 44 px over the first line where every other drawer has about 20 | C/lead-sources/MetaSetupDetails.tsx:45 `mt-4` over the first notice | No top margin on the first block |
| 15 | C | /leads and /callbacks tables, a ticked row under the pointer, 1440 and 1024 | The row is two colours: name and Call cells stay green, all between turn grey | components/console/dataTable.tsx (hover tint of a selected row, pinned and other cells) | Leave a ticked row green on hover in every cell |
| 16 | C | /leads table scrolled sideways, a long name, 1440 and 1024 | The pencil after a long name hangs 6 to 10 px out of the held Name cell and lies over the next column | C/leads/InlineName.tsx (`min-w-40` wider than the cell's inside), cell width in leadsTable.ts | The name wraps so that the pencil stays inside the cell |
| 17 | C | /leads, five default columns, 1280 | 1,030 px of table in 943: the Stage chips are cut in mid-word ("Contacte") behind the held Call cell and their arrows cannot be seen | C/leads/leadsTable.ts `cellWidth` | Narrower text columns under 1440, so the five fit |
| 18 | C | /leads Filters open, 1024 | The Detail picker cuts its own words: "What they want" loses its last letter under the arrow | C/leads/MoreFilters.tsx, Detail select in a quarter column | Let Detail take two of the four columns |
| 19 | C | /leads, after a bulk action that needs approving, 1440 and 375 | The amber plan card stands in a white raised card, and that over the list: two frames 11 px apart. Same as 12 | C/leads/BulkActionBar.tsx `renderPlan`, LeadsScreen.tsx `plan` | One frame |
| 20 | C | /leads/<id>, stage saved, 1440 | When "Saving…" turns to "Saved" the stage line jumps up beside the name and the whole page moves up 34 px (948 to 918 high), then back down when "Set by your team" returns. At 375 it stands still | C/leads/[leadId]/LeadDetailScreen.tsx, status row (`max-sm:min-w-[80vw]` holds it only on phones) | Give the line its own row at every width |
| 21 | C | /leads/<id>, stage being saved, 1440 and 375 | The chip shows the old stage beside "Saving…"; in the table the same chip shows the new one at once | C/leads/[leadId]/LeadDetailScreen.tsx `value={person.status}` | Show the stage that is being saved |
| 22 | C | /leads panel with no rows under it (Desk, empty, not loaded), 1440 and 375 | 31 to 46 px under the last line against 16 to 18 above the first | C/leads/LeadsScreen.tsx `Panel space-y-3`: the hidden filter part and the empty foot part still leave their 12 px | `flex flex-col gap-3`, which skips hidden parts |
| 23 | C | /leads Filters open, 375 | "What they want" reads "What they wa" and "Everyone (no view)" reads "Everyone (no vie" | C/leads/MoreFilters.tsx Detail select; components/console/savedViewBar.tsx picker beside "Save this view" | Full width for both on a phone |
| 24 | C | /leads not loaded, 1440 and 375 | "Who to call first" and "Export CSV" stay on over "Your leads did not load." | C/leads/LeadsScreen.tsx PageTop actions | Hide or grey them while there is no list |
| 25 | C | /leads/<id> not loaded, 1440 and 375 | Two notices one under the other look different: "The history did not load." has the red bar, "This lead did not load." has none | C/leads/[leadId]/LeadDetailScreen.tsx, first Panel (`space-y-3 empty:hidden`) | Same look for both |
| 26 | C | /settings/lead-details, How calls end, an outcome open, 1440 and 375 | The state line held at the foot ("Name the new outcome to save it.") lies across the form with 30 to 50 px of the form showing again under it, so the box "What it means" is cut in two | components/leadFields/CallOutcomesView.tsx, `sticky bottom-0` line (the page's own foot room stays under it) | Hold it at the real foot of the screen, with its ground down to the edge |
| 27 | C | /lead-sources, two sources of one kind, all widths | The date that tells them apart is the long form, "added Saturday, 12 December"; the same source's drawer says "added 12 Dec, 2:30 pm" | C/lead-sources/sourceKinds.ts:103 `formatISTDay` | "added 12 Dec" |
| 28 | C | /follow-ups/<id>, Change the wait, a wrong number, 1440 and 375 | "Enter a whole number." stands under the Minutes picker, not under the number box it is about | C/follow-ups/[followUpId]/StepEditDialog.tsx (one Field round both boxes) | The line under the number box, or both boxes on one row |
| 29 | C | /calls, Missed chosen or an empty list, 1440 and 375 | "Call again the ones who did not answer" stands over a list with no calls in it | C/calls/CallsScreen.tsx, Panel round `CallAgain` | Hide it at 0 |
| 30 | C | /calls Filters, 375 | "No call-back waiting" and a view's name are cut under their arrows ("No call-back w", "Call saved view 1" half gone) | C/calls/CallsScreen.tsx call-back select; components/console/savedViewBar.tsx | Full width for each on a phone |
| 31 | C | /calls, all filters in use, 1440 | "Include test calls" drops alone to a second row | C/calls/CallsScreen.tsx filter row | Put it with the chips, or let the pickers narrow |
| 32 | C | /lead-sources, How new leads are called, 375 | "Always applied" has its lock alone on a second line, where the other rows have words | C/lead-sources/CallingPlan.tsx, `status={<Lock …>}` in a fold whose state goes under the title on a phone | Keep the lock beside the title |
| 33 | C | /leads, Dismiss on the result of a bulk action, 1440 and 375 | The keyboard goes to the top of the page, so the next Tab starts from the first control again | C/leads/LeadsScreen.tsx `onDismissResult` (the whole foot part goes, nothing around it is left) | Put focus on the list |

## Ok

07: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 63, 64, 66, 67, 68, 69, 70, 71, 72, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100
08: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 128
33: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 61, 62, 64, 65, 66, 67, 68, 69

Others: 39-8, 39-11, 39-12 (agreed not a fault on 1440; at 1280 the five default columns do not fit, see New), 39-67, 06-107, 06-128, 04-38

Judged from the code only: 07-17, 21, 92, 93; 08-33, 57 (long dash), 107; 33-6 (undo half), 21 (0 of 3), 30, 33, 34, 35, 38, 39, 44, 45, 55, 62; 06-128; 04-38.

Needs the server: 07-25 (the API sends no name with a call-back). Question for the founder: 33-60 (the toast still lies at the bottom right over the last columns). Other checkers: 07-62, 33-63, 08-127.

## Round 2

Seen again in the preview copies of 23 Dec, 02:12 to 02:51, at 1440, 1024 or 1280, and 375; a test where the sample data cannot reach the state.

| row | fixed in commit, or why not |
|---|---|
| 08-14 | 2ed20ac65: the first person starts at 502 on a phone (554 at the check, 504 before) |
| 07-38 | a7ccc07c2 |
| 07-65 | a7ccc07c2: one sentence beside the actions; both buttons stay grey, the decided way |
| 07-73 | 0478fdacf |
| 07-74 | a7ccc07c2, 0478fdacf: the two staff sentences no longer hold the word |
| 07-85 | bf390ed9a |
| 08-106 | kept: the server's list of screens |
| 1 | with the kit fixer (the shared button) |
| 2, 12, 29, 30 (call-back), 31 | 2f3727b0f |
| 3, 4, 5, 6 | a7ccc07c2 |
| 7, 28 | bf390ed9a |
| 8, 9, 10, 15 | in the shared kit, asked for in KIT-REQUESTS and answered there by the kit fixer; 9 and 15 seen right at 03:05; the last 1px of 8 on Call-backs and Follow-ups: 49b93015b |
| 13, 14, 27, 32 | d20a026c2 (13 has a test) |
| 16, 17, 18, 19, 22, 23 (Detail), 24, 25, 33 | 2ed20ac65 (17 measured: 943 of 943 at 1280; 33 has a test) |
| 20, 21 | 2ed20ac65, e6bc1cea6: the top is 125, 175 and 272 high at 1440, 1024 and 375 from the choice to the end of the save |
| 23, 30 (saved view picker) | 971f36adf (kit fixer): the picker has the whole row, seen right at 03:05 |
| 26 | c1f7d08a2: the line ends on the foot of the screen (900 of 900, 755 of 755) |
