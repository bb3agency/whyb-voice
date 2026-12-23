# Check: 05-agents-knowledge

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 05-81 | not fixed | Voice, 1440 and 375: the Background sound panel still has about 33px over its one row and 40 to 50px under it (other panels 20) | apps/web/src/app/look.css:348-351; agents/panels/delivery.tsx:112-126 | the rule trims only a row that is a direct child of `.divide-y`; make it reach this row |
| 05-34 | half fixed | Settings: What it is is in the wide column, but Transfer, What it is and the model are not folded. About 600 words (was 700), about 5,730px long at 375 (was over 6,000); at 1440 the right column ends about 1,575px above the left (was 385px) | agents/[agentId]/sections/settingsTab.tsx | fold the long rows, and share the panels between the columns |
| 05-107 | half fixed | hints under a switch are still 12px (3 on Settings, 1 on Actions) beside 13.5px small text elsewhere | components/ui.tsx, ToggleSwitch, `block text-xs` twice | use `text-meta` for both |
| 05-85 | half fixed | 375: the button now stands beside the heading and squeezes "What it says at the start of every call" to 139px, three lines | components/console/section.tsx | on a phone, put the action under the heading and its text |
| 06-80 | not fixed | test names in "Your own tests" are still 15px semibold, the same as the heading over them | components/improvement/SavedTests.tsx:230; globals.css about 1313-1322 | the unlayered h1-h6 weight rule beats `font-normal`; use a `p`, or put the rule in the base layer |
| 11-92 | half fixed | campaign and line rows hold their own writes; on the agent's Actions tab pressing one switch still greys every other switch | agents/actions/Actions.tsx, `toggle.disabled` | disable only the pressed row |
| 06-113 | half fixed | "Pip could not fix everything" now names each part, but "Edit that part before you keep the script, or after." still has no button to it (by code) | agents/[agentId]/script/PipProposal.tsx:40-44 | make the part's name open that part |
| 32-64 | half fixed | after Let Pip fix it the button goes and "Pip is fixing it" stands there, but it still says "Review it in Script when it is ready." to a person who is in Script | components/scriptChecks/ScriptNeedsFix.tsx, FixButtons | "Its fix shows here when it is ready." |
| 06-54 | half fixed | Photo or file: refusal, too big and empty now all stand under the box with the file's name. Left: "Replace file" in the file's drawer still says "That file is empty." and "That kind of file cannot be sent here." with no name (by code) | knowledge/ReaderDrawer.tsx, ReplaceFile; components/fileDrop.tsx:305-306 | put the file's name into FileDrop's own messages |
| 05-30 | half fixed | agent page while it loads, 1440 and 375 (read in code, not seen on screen): the head is a grey bar and there are two columns, no longer "Agents" and a list; but no room is held for the tabs, so the panels drop by one tab row when the agent arrives. The second waiting drawing prints "Loading…" as the title where the first shows a bar | app/c/[slug]/agents/[agentId]/AgentWorkspace.tsx:177-202; app/c/[slug]/ClientPageTop.tsx:138-144 | draw a row of tab bars under the head, and the same grey bar as title in both |
| 06-116 | not fixed | review part by part and the teach list: both still use a raw checkbox with `mt-0.5`; 16px at 1440, 24px on a phone, where measured in the review: 1px high at 1440, 3px low at 375 against the title's middle | app/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:487-494; app/c/[slug]/knowledge/TeachBox.tsx:371-378 | the shared `Tick` of agents/panels/teamAlerts.tsx:100 (it already pulls the box up on a phone) moved to the kit and used in both |
| 05-79 | half fixed | What it says, How ready it is, "How the score is made" open: 1440 35px under against 23 over (was 42 and 22); 375 33 and 21 (was 40 and 20) | app/c/[slug]/agents/AgentReadiness.tsx:156; components/ui.tsx:440 and :468 (the fold's own foot) | take the fold's foot off when it is the last thing in a panel (N7 is the same fold shut) |
| 32-19 | half fixed | Knowledge, Notes, rename, 375: the box is about 110px wide (was 45), because Save and Cancel share its row; a name of more than about 12 letters is still cut | app/c/[slug]/knowledge/NotesList.tsx:131-145 | box on a full row, Save and Cancel under it |
| 39-57 | half fixed | measured at 1440: the panels themselves are settled (agent .008, was .026; inbound line .024, was .029; knowledge 0 of its own, was .081), but on all three the notice strip at the very top comes in late and pushes the page down 39px (.072 each). On the line page the head also drops from 95 to 194 | the notice strip of the client shell; app/c/[slug]/inbound (loading head) | hold or slide the strip without moving the page; give the line's loading head its full height |
| 32-47 | known | needs the server; already passed on | - | - |

## New

| number | A/B/C | place | what is wrong | cause | smallest right fix |
|---|---|---|---|---|---|
| N1 | C | Settings of a working agent, Delete panel | "Switch off…" carries the bin icon, so switching off looks like deleting | sections/settingsTab.tsx (Trash2) | no icon, or a power icon |
| N2 | C | Settings, most one call can cost you | "₹12.5" stands beside "₹2.50 a minute" | agents/panels/publishing.tsx, WorstCaseCost, `formatINR` | print two decimals |
| N3 | C | Agents list, Deleted fold open, 1440 | call counts start at x 855, in the main list at 795: the columns do not line up | agents list, deleted rows | keep the main list's columns in the deleted rows |
| N4 | C | What it says, 375 | "Change what it says" starts at x 33, the job's words at x 61 | sections/agentJobsList.tsx | start the button under the words |
| N5 | C | Settings, 375, calling hours | the two lines of "Calling hours are set once… Open leads and hours" are about 32px apart, because the link is 44px tall inside the sentence | sections/settingsTab.tsx | put the link on its own line, or give it its height with a negative margin |
| N6 | C | Actions, 1440 | a row with "Use the shared settings" has about 26px under it and 19px over it | agents/actions/Actions.tsx | even the row |
| N7 | C | What it says, How ready it is | about 31px under "How the score is made", 21px over the heading | readiness panel | trim the fold's foot |
| N8 | C | Knowledge, Teach your agents tiles, 1440 | "Service and price" stands 10px lower than "Question and answer" beside it (icon at y 317 against 307), because the second label takes two lines and each tile centres its own words | knowledge/AddArea.tsx, WAY_TILE | start both tiles at the top |
| N9 | C | Knowledge, Notes you wrote earlier, 1440 | 35px under the last note, 23 over the heading; and 48px from heading to first row against 40 in Files and Links | knowledge/NotesList.tsx (its `space-y-4` box keeps the rule that trims first and last rows from reaching the list) | let the trim reach the list |
| N10 | C | Knowledge, Company training, 1440 | panels stand 13px apart; on What they know and in the right column they are 20px apart | FoldPanels gap | same gap as other panels |
| N11 | C | Waiting words on buttons | most say "Saving…", "Undoing…", but "Deleting" (your own tests), "Stopping", "Keeping", "Discarding" (Pip's draft on a line), "Archiving" (a line) and "Putting it back" (versions) have no dots; the same on many campaign buttons | `pendingLabel` in components/improvement/SavedTests.tsx:112, components/scriptDraft/ScriptDraftView.tsx:152,241,253, inbound/InboundLineScreen.tsx:1131, campaigns/ScriptVersions.tsx:161 and about 20 in campaigns/ | add the dots in one place, inside ActionButton |
| N12 | C | Agent page and /knowledge as staff, 1440 and 375 | "Only an account owner can…" starts 2px left of the panel's other words (x 306 against 308 on What it knows; the same in Teach your agents and under the staff switch) | look.css:243-248, `[data-restriction]` inside a panel | no pull to the left inside a panel |
| N13 | C | Put it live, done, 1440 and 375 | the same sentence twice at once: the toast "Saved. Callers hear it once it is on" and the same words in the header under the switch | sections/agentHeader.tsx | keep the line in the header, drop the toast |
| N14 | C | Put it live, dialog and the waiting notice | "Waiting since —" when the change has no date | agents/[agentId]/script/PutLive.tsx:100, agents/panels/publishing.tsx:68 | leave the line out when there is no date |
| N15 | C | Opening hours | "09:00–18:00" on /knowledge, "09:00 to 18:00" on the line page | knowledge/BusinessBasics.tsx:29 | "09:00 to 18:00" everywhere |
| N16 | C | Your own tests, 1440 and 375 | "Should: Expected" stands 39px (1440) under the test's name, other two-line rows 22 to 23, because the name's line is as tall as the Delete button beside it | components/improvement/SavedTests.tsx | name and "Should" in one column beside Delete |
| N17 | C | Question answer form, waiting | "Save answer" and "Remove from the list" only gain a spinner; the buttons beside them on this page say "Undoing…", "Sending…" | components/improvement/QuestionsToAnswer.tsx, no `pendingLabel` | "Saving…", "Removing…" |
| N18 | C | Settings as staff, What it is, 1440 and 375 | name, what it does and languages look open and can be typed in, then Save is grey; Transfer on the same page is greyed whole | agents/AgentIdentity.tsx:303 holds only the save bar | hold the fields as Transfer does |
| N19 | C | Any button with a waiting word, 1440 and 375 | the button grows when pressed and moves what is beside it: "Switch it off" 111 to 153px, "Save answer" 104 to 128, "Send" 57 to 108 (the chat box shrinks), "Add" 52 to 107, "Undo" 59 to 109 | components/arc/feedback.tsx, the width of the longest hidden face after the first press | grow only as far as the waiting word needs |
| N20 | C | Knowledge, Pinned facts, 1440, after a fact is moved | the arrow that was pressed grows from 40 to 106px and stays so, so the top row's arrows no longer line up with the rows below | components/arc/feedback.tsx:686, `errorLabel ?? "Try again"` turns the empty label the arrows pass (knowledge/WhatItKnows.tsx, Arrow) into hidden words | keep an empty label empty |
| N21 | C | Knowledge, Notes you wrote earlier, "Removed notes", 1440 and 375 | its title starts 20px in (16 at 375) from the panel's words and its arrow stops 20px short, with no line over it | knowledge/NotesList.tsx:231, Disclosure `row` inside a panel | flush with the panel's words, one rule above |
| N22 | C | Knowledge, Photo or file, 375 and 1440 | after a file is refused, a second file that is too big gives two messages at once, and the older one ("prices.pages was not added") stays under the newer | knowledge/AddDocument.tsx, AddFile: `validate` never clears the last upload's error | clear the old refusal when a new file is chosen |
| N23 | C | Knowledge, Website link | "Save link" is an outlined button while "Teach this" and "Add", the same step on the other tiles, are filled; "Save link" is 36 tall and "Add" 34 at 1440 | knowledge/AddDocument.tsx AddLink; knowledge/AddArea.tsx forms | one look and one size for the four |
| N24 | C | Knowledge, Photo or file | "Over 20 MB. Send a smaller file." is 15px red, errors under every other field are 13.5px | components/fileDrop.tsx | the field error's size |
| N25 | C | Knowledge, Scripts panel, 375 | 33px under "Open Campaigns", 21 over the heading (the link is 44px tall) | knowledge/ScriptsPanel (last row's link) | pull the last link's height back |
| N26 | C | Knowledge, Facts and answers, Edit, 1440 and 375 | while a fact is being edited the question it answers ("How much is a root canal?") is gone from the screen, so one edits "Text" without seeing what it answers | knowledge/WhatItKnows.tsx, FactRow while editing | keep the question above the box |
| N27 | C | Inbound line, Script, "Pip could not write the script" | the present script and "Edit script" are gone from the screen until Dismiss is pressed, though "Nothing was changed" | inbound/InboundLineScreen.tsx, ScriptSection | keep the script and its buttons under the notice |
| N28 | C | What it knows, Try it, after Ring my phone, 1440 | "Placed" breaks over two lines ("12 Dec," / "8:30 pm") although half the row beside it is empty; at 375 it is on one line | app/c/[slug]/TestCallStatus.tsx:227 (four columns from `sm`, by the window's width, in a 370px side panel) | two columns here, or columns by the panel's own width |
| N29 | C | Script, Review part by part, 1440 and 375 | the bar with "Use all 4 on live calls" stops short of the edge, so the next row's words show under it (at 1440 about 30px, "Quick facts" touches the button; at 375 "Suggested" is seen cut between the bar and the tab bar) | app/c/[slug]/agents/[agentId]/script/ProposalReview.tsx:388 (`sticky bottom-0` inside a page with its own space at the foot) | hold the bar at the true foot, or give it the same space below in the panel's colour |

## Ok

05: 1, 2, 3, 7, 8, 14, 15, 16, 17, 18, 20, 21, 22, 23, 27, 31, 32, 33, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 49, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 63, 64, 65, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 82, 83, 84, 86, 87, 91, 93, 94, 95, 96, 101, 102, 103, 104, 105, 110, 111
06: 81, 87, 89, 130
11: 26, 27, 30, 31, 32
05: 4, 5, 6, 10, 11, 12, 13, 19, 24, 25, 26, 28, 29, 48, 50, 53, 62, 66, 78, 80, 89, 90, 97, 98, 99, 100, 106, 108, 109
06: 1, 2, 3, 4, 5, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 82, 83, 84, 86, 88, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 115, 117, 118, 119, 120, 121, 122, 123, 126, 127, 128, 129
10: 37, 43, 61, 171, 175, 202, 207, 208
32: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17, 18, 21, 22, 23, 24, 26, 27, 28, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 41, 44, 45, 46, 49, 50, 51, 52, 53, 54, 55, 57, 58, 59, 60, 61, 62, 63, 67, 68
37: 80, 81
09: 57
10: 172, 173, 176
06: 6, 20, 85, 90, 114, 124, 125
32: 40, 42, 43, 48, 65, 66
06: 25, 10
32: 11, 12, 13, 14
05: 9, 88, 92
06: 131
32: 20, 25, 29
32: 56

## Could not check

- 05-30: the loading head was read in code, not seen on screen.
- 39-57: only the 1440 shift of /knowledge, one inbound line and one agent; the 375 run and the other pages in that row were not measured by me.
- Refusals read in code only, their pictures failed on a changed button name: calling hours, most one call can cost, remove a voice note, remove a knowledge note, remove a service, move a pinned fact on a phone.
- The test sheet's "Keep n facts" and "this is wrong" were not reached on screen.
- 05-92: ringing works and says why it waits, right under the button; the refusal itself was read in code (tryIt.tsx:340).
- 32-47 needs the server.

## Round 2

| row | fixed in commit | or why not |
|---|---|---|
| 05-34, 05-79, 05-85, 06-54, 06-80, 06-113, 06-116, 11-92, 32-64 | d2ee6fb5f | Settings at 375 is 3,300px long (was 5,730); Transfer, What it is and the model are one row each that says how it stands |
| 05-81 | 971f36adf | measured 19 over and 19 under at 1440, 17 and 17 at 375 |
| 05-30 | e2aca7c2a | panels at y 304 before and after at 1440 |
| 05-107, 32-19 | fccc4ca8b | kit |
| 39-57 | e2aca7c2a | the line's loading head holds the row over its folds; the late notice strip is the client-frame fixer's |
| 32-47 | - | needs a server call |
| N1 to N9, N13 to N18, N21 to N23, N25 to N29 | d2ee6fb5f | N19 and N20 are the kit's. On a campaign N27's fault is a line in KIT-REQUESTS |
| N10, N11, N12 | 971f36adf | kit; N12 seen on /knowledge and an agent as staff |
| N19, N20 | 7e6b9c225 | the kit fixer's; not measured by me |
| N24 | e2aca7c2a | |

Seen in code or tests only: N13, N14, N17, N22, N28, 06-54's Replace file, 32-64.
