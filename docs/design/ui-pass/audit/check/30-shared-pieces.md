# 30-shared-pieces (rows of lists 30 and 39, and the kit's pieces)

Seen on the preview copies taken between 01:19 and 01:50 on 23 Dec (sample data), at 1440, 1280, 1024, 768, 375 and 320 as the row asks, with mouse, keyboard and touch size.
Rows marked (code) were read, not seen. 27 test files that cover these pieces pass (369 tests).
An earlier round (01:10 to 01:15) measured blank pages, because the preview was serving a broken copy; nothing from it is used here.
Other agents were changing the same files while this was written; what their unsaved-to-git work already covers at 01:55 is said in the row.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 30-7 | half fixed | "Saving" and "Saved" stand beside the switch now. The switch still does not move when pressed: do-not-call at 375 stays off and grey while it says "Saving", then jumps on. It still fades to half strength, and on Call notices both switches fade when one is pressed. Four never say Saving or Saved: Call back missed callers, and on Improve the retry, quiet-callers and let-Pip switches (code). | components/ui.tsx:186-273; CallNoticesScreen.tsx:240; ConsentPosture.tsx:53; no words: inbound/LineToday.tsx:130, improve/RetrySpreadCard.tsx:57, GiveCallersTimeCard.tsx:61, BestHoursCard.tsx:109 | in ToggleSwitch draw the pressed value while `status` is pending, back on a refusal, no fade; hold the other switch without fading it; give the four a `status` |
| 30-28 | half fixed | Right at 1440. At 375 "Saving" does not fit beside "Say the call is being recorded": it takes a line of its own, starts 8px right of the name and pushes the line under it down 20px, for the save and again until "Saved" goes. | components/ui.tsx ToggleSwitch (`ml-2 inline-flex` inside the name) | on a phone put the word in the line under the name, or keep its room |
| 30-35 | half fixed | Fewer toasts, but at 1440 "Alerts saved" still covers the Daily summary panel's title and first line for 5 s. | components/arc/toast.tsx:297 | for a save whose button stands on screen, say it beside the button |
| 30-37 | half fixed | Alerts and Data rights name the person now. "Invite cancelled" does not say whose (seen). By code also bare: "Saved" and "Removed" in What your agents know, "Saved" on a lead source's fields, "Removed" in How agents speak, "Role changed to Staff". | settings/team/TeamScreen.tsx:106,129; knowledge/ProfileKnowledge.tsx:281,283,340,342; lead-sources/FieldsDrawer.tsx:114; ops/how-agents-speak/StyleEntries.tsx:501 | name the thing or the person |
| 30-40 | half fixed | The rule is verb + "…". Seen keeping their idle words while working: Send invite, Save role, Save (business profile), Add 1 number, Record their opt-in, Record their refusal, Confirm, Send a new code, Add and send code, Undo, Save answer, Turn on Pip, Skip, both WhatsApp alert buttons, both sample buttons. 13 more outside campaigns have the verb and no dots (code), and every switch says "Saving". | the callers' `pendingLabel`; without dots: inbound/InboundLineScreen.tsx:1131, phone-number/AddCallLine.tsx:41, paperwork/PaperworkDialog.tsx:262, improve/OpeningTestCard.tsx:169, improvement/SavedTests.tsx:112, copilot/RunHeader.tsx:72, copilot/PlanCard.tsx:196, scriptDraft/ScriptDraftView.tsx:152,241,253, ops/WebhooksPanel.tsx:193,248, ops/CallServiceTest.tsx:36 | one `pendingLabel` each. The button itself is being rewritten now (arc/feedback.tsx): do this after it lands |
| 30-43 | half fixed | At 1440 the list of steps ticks the answered one. At 375 the next question comes with "Step 7 of 8" and no "Saved", 0.3 s and 3 s after the answer. | settings/business/SetupWizard.tsx:259 has the tick; `save.reset()` (:179, :213) runs as the step changes and clears it | keep the time of the last save apart from the mutation |
| 30-51 | not fixed at 375 | The panel still grows and shrinks: page 1420, 1442, 1462, 1440px through one save. 22px of it is the "Saving" line. Steady at 1440. | as 30-28 | as 30-28 |
| 39-2 | half fixed | Nine old addresses are answered by a redirect before anything is drawn. Six still open a page first: /settings/call-handling is headed "Page not found" on its way to Agents, /admin/ops/call-lines, call-words and spoken-style "Operations", agent /script and /test "Agents". No cream look any more. | next.config.ts (MOVED); settings/call-handling/page.tsx; lib/clientPageTitle.ts:31 | add the six to MOVED |
| 39-13 | half fixed (open in the tracker) | A setting's value stands beside its name. Buttons and menus do not: at 1920, dashboard notes 1,391px, operators 1,357, operations 1,347, call-handling 1,317, spoken-style 1,306, follow-up 1,263, configuration 1,249, readiness 1,187, members 1,090, account 1,040, payments 930. | components/console/settingRow.tsx; app/globals.css:1195 | keep the control beside the words, or cap one-column pages |
| 39-15 | half fixed | On the first visit in a browser the red strip still arrives last and moves the whole console down 39px (56 to 95), on 12 of 12 operator pages with slow answers. The client's notice does the same. Later visits keep the room (code). | components/admin/balances.tsx; being worked on now (lib/stripRoom.ts is new) | look again when that lands |
| 39-17 | not fixed on the preview; being fixed now | All five facts say "Unknown" while loading. The waiting bar is in the working copy, not committed at 01:55. | app/admin/ops/OpsStatusStrip.tsx | look again when it lands |
| 39-20 | half fixed | Ctrl+P prints the whole call with its conversation now. There is still no Print action on a call. | app/globals.css:1391; app/c/[slug]/calls/[callId] | a Print action through `lib/printDocument.ts` |
| 39-23 | half fixed (code) | Kept clear of a drawer and of Pip's side panel. Not of a menu: at 1366x650 Columns reaches the bottom of the window at the right, where the notice stands. A failure notice still never leaves by itself. | components/arc/toast.tsx:96-98, 297 | clear of an open menu; let a failure go once read |
| 39-29 | not fixed (open in the tracker) | Tab stops inside the page at 1440: calls 114, leads 95, integrations 70; at 375 business profile 85, lead details 64. The bar and sidebar are no longer passed first. | components/console/dataTable.tsx; `useRoving` is used by segmented controls only | one stop for a tick column and for a chip row |
| 39-31 | not fixed on a real list | /leads, 1440x700, one person chosen: Tab puts focus on the tick, name, pencil and stage of the next row wholly under the selection bar (row at 604 to 638, bar over it), and "Call now" and the row menu half under it. Every row that reaches the foot does it. | components/arc/filter-toolbar.tsx:227 (`sticky bottom-0`); `scroll-pb-24` on `<main>` (ui.tsx:1620) does not help inside the table's own scroll area | give the table's scroll area, or its rows, a bottom scroll margin while the bar shows |
| 39-32 | half fixed | Drawers are right. Notifications (client) and Waiting on us (admin) still open with focus on Close, so Enter shuts what was just opened. | components/arc/notification-center.tsx:108,148 | pass `toRead` to the Popover, as InfoTip does |
| 39-39 | half fixed | Billing and lead-sources fit at 320. Cut: the period on /admin/ops/alerts and reply-times by 14px ("90 days"), and reply-times' "Waits / Model and voice / Problems" by 100px. | ops/alerts/AlertsScreen.tsx; ops/reply-times | shorter words ("7d", "30d", "90d"), or let the switch fill the row |
| 39-42 | half fixed | "All clients" shows only until the account is read; then the operator's address takes its place, cut by 10px ("operator.one@example.c…") at 1440 and 1024. In the phone's menu it breaks inside a word ("example.co / m"). | app/admin/layout.tsx (`email ?? "All clients"`) | cut before the @ as the Admin accounts list does, or keep "All clients" |
| 39-56 | half fixed | The grey shapes match better. Still moving with slow answers: healer .25, operations .21, payments .06 (a panel drops 380 to 758), balances grows 844, 914, 964, qa-sampling's title goes 88, 119, 158 (39 of it the red strip). | the pages' own waiting shapes | hold the height each panel ends with |
| 39-75 | half fixed | Leads name, Open Asha, Open the sheet and operator folds answer the mouse now. "Ready for calls" on the agent page and the forwarding number on a line still change nothing; the agent's name on the dashboard has no hover style either. | components/console/checklist.tsx:264; the inbound line's number button | `hover:bg-ink/[0.05]` on the fold, underline on the links |

## New

| # | Severity | Place | What is wrong | Cause (file:line) | Smallest right fix |
|---|---|---|---|---|---|
| 1 | B | Every date box, date range box and multi-choice box, client and admin | The box is a button whose name is its label alone ("Campaign starts", "Outcomes"), so a screen reader that reads the name says neither the date nor the choice. | components/arc/calendar.tsx:284 and the range box; arc/multi-select.tsx; arc/field.tsx passes only hint and error | give the shown words an id and add it to `aria-describedby` |
| 2 | B | Team, Remove a person, 375 | The answer "Kiran Kumar can no longer sign in" with "Give their leads to me" comes above the list, off the top of the screen, and pushes the list down 238px. There is no toast, so on a phone nothing seems to happen and the leads are missed. | settings/team/TeamScreen.tsx:316 | bring the notice into view and give it the focus |
| 3 | C | /admin (Clients), 375, keyboard | Focus on "Identity not filed" is 3/5 hidden: the client's pinned name cell lies over it. | the pinned first cell (components/console/dataTable.tsx) | scroll margin as wide as the pinned cell on what stands beside it |
| 4 | C | Operator menu, every width | "Reply speed by language" is cut: 6px, and 16px beside a lock ("Reply speed by langu…"). It is the only name cut; "Planned maintenance" is whole, 11px clear of its lock. | app/admin/adminNav.ts:282 | "Reply speed" |
| 5 | C | Team, a refused role change, 375 | The refusal's words are pushed to the right edge while its red line stands at the left, and "Role" is written a second time beside Save role. | the card form of a table cell, components/console/dataTable.tsx:139 | left-align a notice inside a card cell |
| 6 | C | Your privacy notice, "Download as Markdown" in the row menu | Nothing says it was downloaded; the Download button beside it does. | caller-notice/page.tsx:179 | the same "Downloaded" as a toast |
| 7 | C | Data rights, Log a request; an action's Try it | The browser's own date field where the kit's DatePicker is the rule (KIT.md:274) (code). | data-rights/RightsDesk.tsx:366; agents/actions/TryIt.tsx:128,223 | DatePicker; `istDateTimeField` for the time |
| 8 | C | "Why?" on many screens | Three shapes for one thing: a fold with an arrow, a pop-up with a question mark, and the ⓘ (code). | components/why.tsx; agreements/_ui/WhyTip.tsx; components/console/infoTip.tsx | one shape; WhyTip has one user |

## Asked for by name

- Hover of the date box and the multi-choice box: right. The edge darkens and the ground turns 3% grey; the ring is green, red on a faulty box; focus goes into the list and back to the box.
- "Why?" on /data-rights: no such button is left, only the ⓘ. It opens inside the window at 1440 and 375, takes the focus, and Escape gives it back to the ⓘ.
- "Planned maintenance" beside its lock: whole at 1440 and 375. The reason comes on a press.

## Ok

- 30: 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29, 31, 32, 34, 36, 38, 39, 41, 42, 44, 46, 47, 48, 49, 50, 52, 54, 55
- 39: 1, 3, 4, 5, 7, 10, 16, 19, 24, 25, 26, 27, 28, 30, 33, 38, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 62, 66, 72, 73, 74

By code only: 39-38, 39-44, 39-72, and 30-48 (the sample still prints "until —" because its date is not a date; the code leaves the words out when there is none).
Measured for cut or overflowing words, not judged by eye: 39-46, 47, 48, 51, 52. TRACKER.md still shows 39-30, 38, 43 and 45 as open; they are done.

Skipped, still in work: 39-60, 61, 63, 64.
Not done: every piece on three screens with each of mouse, keyboard and touch; charts were looked at on the dashboard and performance only, tabs and side sheets on two to four screens.

## KIT.md

`docs/design/KIT.md` was last changed by the merge 904a6d7c1; `git log` shows no commit of this pass on it. Taken from the code.
The button (lines 97-108) is being rewritten in arc/feedback.tsx at this moment: from then on it is as wide as its own label in every state and `labelAt` is gone, so write those lines last.

### Lines that are out of date

| line | it says | what is true now |
|---|---|---|
| 14-15 | the converted look "adds" PageTop and eight more, described elsewhere | both consoles wear the look on every page except campaigns (`lib/look.ts`); these are now the main pieces and KIT.md gives none of them its props |
| 32 | `rounded-card` (14px) | 12px under the look (`app/look.css:83`), 14px only where the look is off |
| 33-34 | "there is no global outline rule to lean on" | there is one: any control without its own ring gets the 2px green outline, and all ring recipes are drawn alike (`app/look.css:613-650`); only on pages with `data-look="whyb"` |
| 56, 65-71 | seven `@radix-ui` packages, three unused, removing them is a founder call | only popover, dropdown-menu and tooltip are installed |
| 82 | returns `{ status, run, error, reset }` | also `retryable`; `run` drops the same press while it is in flight |
| 85-92 | `errorDisplay` is `"toast"` or `"inline"` | also a function `(error) => "toast" or "inline"` |
| 77 | a failure's toast carries "its error code" | the code is only for a fault we must look into, and stands behind "Details" |
| 102 | four statuses | five: `refused` (final answer: the button keeps its own label, no "Try again") |
| 105 | errorLabel default "Try again" | only when another press can help; otherwise the button's own label |
| 106 | six variants | also `text` |
| 97-106 | props table | lacks `retryable`, `waitingFor` (greyed, with the reason in a line after it), `labelAt`; `useOnePress` is not named |
| 103 | pendingLabel: the idle label beside a spinner | the spinner takes the place of the label's icon |
| 108 | "the button never changes width" | it is as wide as its label until the first press, then as wide as its longest face |
| 125 | toast `code?` | see 77 |
| 128-129 | bottom right; on a phone at the top | phone: just under the console's bar; from 640px bottom right, but bottom left while a drawer is open and left of Pip's side panel |
| 165-166 | Popover's props | lacks `anchorClassName`, `toRead` (focus on the panel, not on its first link) |
| 173-174 | InfoTip: "focus moves in" | focus goes to the panel itself; props `align`, `afterWords`, `className` and `TipAlign` not named |
| 185 | Tooltip's props | lacks `at`, `off`, `opensOnPress` (the operator menu's locked rows use them) |
| 193 | Escape rule | also: Shift+Tab from the panel wraps, a fold (`summary`) and a round-choice group count as stops, and focus goes back to the button of the menu it was opened from |
| 215 | SegmentedControl: 2 to 4 one-word options | also long rows: 5 or more options, or `labels`, are drawn as separate labels that wrap (one sliding strip on a phone) |
| 222 | Field: `FIELD_FLUSH` only | lacks `FIELD_PRESS` (boxes that are pressed: date, multi-choice) |
| 266 | SegmentedControl, 21 callers | 53 files; props `count`, `dot`, `fill`, `labels` not named |
| 267 | ToggleSwitch "stays", no more | has `status` (spinner and "Saving", tick and "Saved" beside its name), `describedBy`, and keeps focus while it saves |
| 298 | LineChart's props | lacks `axisWidth` |
| 301 | BarChart's props | lacks `categoryFills`, `maxBarWidth`, a series' `color` |
| 304 | DonutChart's segments | lacks `color` |
| 313 | Ridgeline's props | lacks `color`, `medianColumn`, `middleColumn`, `countColumn` |
| 316 | Gauge's props | lacks `fixesHeadingLevel` |
| 319 | Metric | lacks `status` |
| 325 | UsageMeter's props | lacks `stateWords` |
| 340-343 | "Screens still to migrate" | names files that are gone (`ScriptToolbar.tsx`); a list of moves, not of the kit |
| 349-355 | Drawer | lacks: focus starts on the panel (or in its first box with a mouse), never on the close cross; the title and foot scroll away in a window under 512px tall; it notices typing by itself (`dirty={false}` to switch that off); `DrawerSubmit` with `formId`; `useInDrawer` |
| 354 | ConfirmDialog's props | lacks `tone`, `cancelLabel` |
| 361 | item tones default, warn, danger | also success, info; `retryLabel` |
| 395 | PageHeader "Still THE page header (73 callers)" | 6 files: the campaign screens and one unlooked branch of `CallDetailScreen.tsx:374`; everywhere else `PageTop` |
| 399-400 | FilterToolbar, SelectionBar | lacks `FilterSelect` |
| 404 | DataTable, 28 callers | 42 files; lacks `hideBelow`, `pin`, `card` (how a cell stands in a phone's card), `width`, `flash`, `maxRows`, `partialNote` |
| 428 | TierComparison: `rateTo`, `guidance` | neither prop exists |
| 431 | Checklist: 25 callers | 15 files; lacks `counted`; `ChecklistRows` not named |
| 434 | EmptyState | lacks `align` |
| 456 | ScrollRegion "keyboard reachable" | a stop for Tab only while it scrolls; `edgeCue` (true, false, "fade"); brings a focused link into view |
| 461-499 | "What the screen lanes still move", "the 352 entries in feedbackBaseline.ts" | the list is empty since; `ScriptBuilder`, `VariableBar` are gone; ScriptEditor, TagInput, SplitButton, Countdown stand on no screen but the kit page |
| 510-514 | checked at 375, 768, 1280 | the pass checks 1440, 1024, 375 and 320 |

### Pieces it lacks

Named by the fixer, all present in the code and none in KIT.md: `FilterSelect` (arc/filter-toolbar.tsx:151; used by the hosted voices list and its Add voices sheet), `FrameGuard` (components/frameGuard.tsx),
`WaitingTable` and `WaitingFigures` (arc/waiting.tsx), `useLastAnswer` (lib/lastAnswer.ts), `useCurrentRowInView` (sidebarCollapse.tsx:345), `FIELD_PRESS` (arc/field.tsx:76), Popover `toRead` (arc/popover.tsx:50),
`TaskSteps hold="waiting"` (interior/task-steps.tsx; `TaskSteps` itself is not in KIT.md at all).

Also in use on many screens and not in KIT.md: `Why`, `WhyTip`, `Term`, `StatusPill`, `SettingRow`, `SaveBar`, `SavedTick`, `SettingsLayout`, `FormFoot` with `FootedDrawer`, `Chooser`, `HowItWorks`, `StepFlow`, `Tabs`, `ProgressBar`, `Pagination`,
`LoadMore`, `NewItemsPill`, `ServiceLogo`, `IconTile`, `LeaveGuard` with `useUnsavedGuard`, `MainFocus` (lib/mainFocus.ts), `TypedConfirmation`, `RestrictionNote`, the text actions (`TEXT_ACTION`, `TEXT_ACTION_SM`, `TEXT_ACTION_DANGER`),
`FIELD_GROUP`, `FIELD_NOTE`, `ANY_LENGTH_LABEL`, and the operator's own pieces `RupeeInput`, `writeEnd`, `leaveDraft`.

New in the working copy and not committed at 01:55: `useKeptAnswer` (lib/lastAnswer.ts), `lib/stripRoom.ts`, `WrapAddress` (components/wrapAddress.tsx).


## Round 2, arc half

| row | fixed in commit | note |
|---|---|---|
| 30-7, 30-28, 30-51 | 307472491 | the switch moves at the press and goes back on a refusal; the other one is held, not greyed; the word stands beside the label where it fits, else the knob turns and ticks alone and the word is read out. Call notices and Do not call measured at 1440 and 375: no height changes while saving. The four silent switches have a status |
| 30-35 | 307472491 | Alerts: "Saved" on the bar that was pressed, no toast |
| 30-37 | f9bb60235 | |
| 30-43 | f9bb60235 | seen at 375: "Step 8 of 8, Saved" after the answer, gone 3 s later |
| 39-2 | f9bb60235 | six more addresses answered before a page is drawn |
| 39-15 | not on a first visit | the strip's room is kept from the visit before; a browser that has never been here cannot know there is a strip, so there it still arrives once |
| 39-20 | 2eb7e0414 | Print in the call's menu |
| 39-23 | 307472491 | clear of an open menu; a failure leaves 15 s after somebody is there |
| 39-31 | 307472491 | 40 Tab presses on /leads, 1440x700: every row 57px or more clear of the bar |
| 39-32 | 307472491 | |
| 39-39 | f9bb60235 | 0px cut at 320 and 375 on the three pages |
| 39-42 | 307472491 | an address too long for the line goes on after its @ |
| 39-56 | f9bb60235 | lists hold the height they had last time; first visit has the shapes only |
| new 1 | 307472491 | |
| new 2, 4, 8 | done by others | seen in the code |
| new 6 | f9bb60235 | |
| new 7 | 2eb7e0414 | |
| KIT.md | 2eb5caf11 and after | |
