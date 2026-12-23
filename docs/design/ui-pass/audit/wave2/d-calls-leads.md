# Wave 2, d-calls-leads: broken on purpose

How: a leads list kept in memory and changed under the open page, slow, lost and refused answers, names of 120 and words of 60 letters, Telugu, empty fields, unknown words, at 320 to 1920, and the code of every screen of the area.
"Test" names the file that proves it; "seen" was seen in the browser.

| # | A/B/C | place, width, state | what is wrong | cause | fixed in, or why not |
|---|---|---|---|---|---|
| w2d-1 | A | /leads, three ticked, one of them leaves the list (a colleague moved them, a call landed) | the bar still says "3 people on this page selected" over two ticks, and Change stage, Add to a campaign and Run a Follow-up take the third too: somebody nobody can see is changed or called | LeadsScreen kept ticks the re-read list no longer holds | 824443915: unticked, and said; held while a question about them is open (test leadsBulk, seen) |
| w2d-2 | A | /leads, a filter chosen while the answer is slow | "300 people at Contacted" over the old 300: the old number with the new filter's words; the question about "everyone matching" and the export note took the same number | LeadsScreen, LeadsFooter: `leads.data.total` of the filters before | 824443915 (test leadsFilterScope, seen) |
| w2d-3 | A | /leads, Export CSV pressed within 300 ms of typing in the search box | the file holds everybody, with full numbers, not the people searched for | the export read the search a moment late | 824443915 (test, seen) |
| w2d-4 | A | /calls?status=busy (or any status by link), then "Missed" | "Call again the ones who did not answer" plans calls to every unanswered person, though the list shows only the busy ones | CallsScreen offered it without the status, which the plan cannot hold | ab45e6ce1: offered only where the list is the unanswered (test calls) |
| w2d-5 | A | "Assigned to me" kept for the tab, a colleague signs in on the same computer | the chip is on, the list, the bulk bar and the export are the first person's leads | useLeadsLens memory keeps the id | 824443915 (test) |
| w2d-6 | B | /calls, a plan waiting for Approve, then another date or filter | the plan stands over a list it is not about | CallAgain | ab45e6ce1: says "This plan is for the filters you had before" (test callbacksChange) |
| w2d-7 | B | /leads, no match, "Clear the filters", slow | the search and filters vanish and "Nobody here yet. Each answered call adds the caller here." stands until the answer: a full account reads as empty | `nobodyYet` read the old answer | 824443915 (test) |
| w2d-8 | B | /leads, Find, "check a number", "may we message them", connection lost or a gateway page | "We could not confirm that went through. Check whether it did before you try again." for a list that only did not load | client.ts took every POST for a write | 911e3faa5: `reads` (test transportFailure) |
| w2d-9 | B | a stage, owner or name on a row, answer lost | "Not saved. We could not confirm that went through." | RowFailure | 824443915 |
| w2d-10 | B | more than 25 people, the number typed on a Telugu or Hindi keyboard | the box shows its tick and Apply stays grey | three copies of the check, none reading digits as the box does | 824443915: one hook, `useBulkConfirm` (test, seen) |
| w2d-11 | B | /leads Filters, a captured answer pressed | the whole block is replaced by a waiting box at each press: the page jumps and the keyboard loses its place | useLeadFacets kept nothing | 911e3faa5, 824443915: stays, dimmed |
| w2d-12 | B | the same, a chosen answer the list no longer holds (field removed, nobody has it) | the filter is in force and nothing on the page shows it | FacetPanel drew the server's values only | 824443915 (test) |
| w2d-13 | B | Send WhatsApp, "They agreed to calls", Call again, a Follow-up step: Escape while it is sent | the box closes; whether the message went, the consent is on record or the plan was made is told late, over another person's box, or not at all | their own `onClose` without the wait `ConfirmDialog` has | ab45e6ce1 (test followUpActions) |
| w2d-14 | B | a note being typed on a lead or a call, then a link | the note is lost without a question | LeadNotes | b60f2f2cf |
| w2d-15 | B | /leads desk, 320 and 1440, a captured detail with a long name | the name runs out of its card over the next stage; the phone's page scrolls sideways by 75px | LeadDesk `shrink-0` | b60f2f2cf |
| w2d-16 | B | one lead, 320, a long stage name | the page scrolls sideways by 168px, the permission warning is cut | LeadDetailScreen status row | b60f2f2cf |
| w2d-17 | B | /settings/lead-details, How calls end, the save's answer lost | "Not saved. Change it to try again." though it was saved; the next change then met "somebody else changed this" | CallOutcomesView | b60f2f2cf (test leadDetails) |
| w2d-18 | C | /calls and /callbacks, an agent name of 120 letters | 20 lines: every row as tall as a phone | AgentName wraps freely in those columns | ab45e6ce1: two lines, the whole on hover |
| w2d-19 | C | a later read that fails: a stage on the desk, Waiting for you, Permission to call, saved views, a lead's history | what was there is taken away, or "did not load" stands over it | each looked at the error before the data | 824443915, ab45e6ce1, b60f2f2cf |
| w2d-20 | C | /leads desk, a card put back where it was picked up | the stage is sent again and the card greys | LeadDesk drop | 824443915 |
| w2d-21 | C | /leads, page 3 of 3 while slow | "Showing 201–300 of 250" | LeadsFooter: the new place with the old rows | 824443915 |
| w2d-22 | C | /callbacks, a name of spaces only | an empty line and "Select the call-back to " | CallbacksScreen | ab45e6ce1 |
| w2d-23 | C | everyone matching, and nobody matches any more | "Change stage" could be pressed for 0 people | bulk bar | 824443915 |
| w2d-24 | B | any change told in a message (a note, a stage, a mark), answer lost | "Could not save the note" over "We could not confirm that went through"; a mark also offered "Try again" | feedback `raiseFailure` used the screen's title for both | fccc4ca8b: the title is what is known (test kit/feedback, seen) |
| w2d-25 | C | /leads and /callbacks 320, people ticked | the cross stands on a line of its own under "100 people on this page selected" | SelectionBar | fccc4ca8b |
| w2d-26 | C | /leads, all on the page ticked, 1366x650 and 200% zoom | the row behind shows through the gap between the two boxes of the bar | LeadsScreen foot | fccc4ca8b |
| w2d-27 | C | /calls Missed, the agents did not load | "Call again" stands grey over "You see who and the cost first." | CallAgain | 508a6d47f, 6e6dad01e: says so |
| w2d-28 | C | /leads and /calls, Save this view on a slow line, a filter changed meanwhile | when the answer comes the filters jump back to what was saved | SavedViewBar | 4854f1f78 (test) |

## Tried and found right

- Every read of these pages failing on its own (500): the page's own lists and cards say what did not load and offer Try again; a missing extra (stage names, saved views, agents, lines) leaves the page standing on its usual words. No "undefined", "NaN" or lost page. The check whether a call may be called back is not drawn on the sample call, so its failure was read in the code only.
- Pressed twice fast: a bulk change, a cancelled call-back and a note are sent once. A call-back's answer lost: the box stays, says to look first, offers no "Try again"; the list is read again.
- "Everyone matching" and the set moved: the server refuses, the dialog says so and the new number has to be typed.
- Offline: the strip says so; the search runs by itself once the connection is back.
- Open a person from page 2 and go back: page 2, same filters.
- 320, 768, 1366x650, 1440, 1920 and 200% zoom: no page wider than its screen after the fixes. Two lines of an agent's 120 letter name are cut by design, whole when pointed at.
- Wave 1's A fixes of this area hold, by their tests and the code: the desk and the count are the same people, a link to one stage opens the table, the hours ask before they are thrown away.

## Not ours, told to the others

- tests/responsive.test.ts: CampaignBoosters.tsx:285 (campaigns). tests/surfaceStatesGuard.test.ts: NewClientScreen.tsx:51 (admin), signup/page.tsx:210 (sign-up).
