# 01-client-frame-pip: check of finished fixes

Looked at the preview (3071) on 22 and 23 Dec 2026 at 375x812, 1024 and 1440x900, plus 640, 767 and 812x375 for the bar. Pictures: `/tmp/claude-0/s/591246920160/scratchpad/check01/p/`. Paths are under `apps/web/src/`.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 01-5 | not fixed (kept on purpose) | 1440, Pip open: the 416px panel lies over the page from x 1024 and hides "Summarise my calls", "Export CSV", the bell, help, Phone view, and the table's Outcome, Length and When. The commit named in the tracker (5cbfbf0) only made the panel give way when Tab lands under it. `globals.css` says "over the page at every width (founder, 2 Nov 2026)" | `components/copilot/panelFrame.ts:24`, `app/globals.css:235` | Mark the row "kept: founder, 2 Nov", not "fixed". `data-copilot-side` (`CopilotPanel.tsx:480`) is read by no style: remove it |
| 01-17 | half fixed | /assistant 375: the open tab is scrolled into view, but its end stays under the fade at the right edge: "Routines (1)" and "Activity" are grey in their last letters and the line under them. Conversation, Approvals, Tasks and Settings are right | `lib/useOpenInView.ts:22-23` (16px of room; the fade is wider, and nothing moves when the tab ends just inside the edge) | Keep the fade's own width (about 40px) clear on both sides unless the row is at its end |
| 01-28 | half fixed | Collapsed sidebar, 1440: Phone numbers, Call-backs and Call notices have their own marks. Call logs is still a phone outline, so Inbound, Make a call and Call logs are three phones that differ only in a small arrow or wave | `lib/clientNav.ts` (Call logs: `PhoneCall`) | A list mark for Call logs, as the row asked |
| 01-39 | half fixed | Error toast, 375: the title is semibold and the code is behind "Details", and the toast is placed under the bar. With an announcement up it still covers the bar: after a refused dismiss it stands at y 68 to 228 over a bar at 61 to 117, bell and Pip included, until closed. The strip had gone while the save was tried, so the bar was 61px higher when it was measured | `components/arc/toast.tsx:266-270` (measured once per toast) | Measure again when the bar moves (a `ResizeObserver` on the strips over it) |
| 01-62 | half fixed | Routines, all widths: ". off" is gone and the words open on a tap. Two time shapes stay: "Weekdays at 9:30am", "Every Friday at 5pm" here, "9:00 am" on Activity, Approvals and the routine's history. At 375 the cut words show no sign that they open | `scheduleWords`; `components/copilot/workspace/Routines.tsx:215-230` | Write "9:30 am" and "5:00 pm" as `formatIST` does; a "More" word under cut words |
| 02-9 | half fixed | One rule gives the green and the size, but a second green is still written by hand: the consent box on Pip's page (375 and 1440), Add voices, and the kit's own Feedback boxes, #17904f beside #00603b. About 35 class strings, no one `CHECKBOX` string | `components/copilot/PipConsent.tsx:105`, `app/admin/ops/voices/hosted/AddVoicesDrawer.tsx:252`, `app/admin/ops/kit/sections/feedback.tsx:48,52` | Take `accent-brand` and the size classes off; one string |
| 02-18 | half fixed | Titles, notes and plain drawers are right. In a drawer with steps at 375 (New routine, Edit routine) the buttons are still small: Next is 96px alone at the right, Back 62px at the left | `components/console/stepFlow.tsx` foot against `components/console/drawer.tsx:39` | Give the step foot the drawer's phone rule: the buttons share the width |
| 02-31 | half fixed | "Show as table" is level with the title. Marks still differ: squares under bars, round dots under the ring and the usage bar | `components/arc/donut-chart.tsx:136`, `components/arc/usage-meter.tsx:153` against `app/look.css:568` | `data-legend="block"` on both |
| 02-33 | not fixed (campaigns, not ours) | White on blue 4.4 to 1 on the step badges, 1440 and 375 | the campaign call-flow badge | Nothing: campaigns keep their look |
| 39-59 | half fixed | Client console while the account loads, 1440: grey shapes stand for the name, and the bar's buttons no longer move. No place is kept for the balance: "540 to 720 min left" adds a 33px row later and pushes the menu's end up, so the last link in view goes | `app/c/[slug]/ClientSidebar.tsx`, `BalanceRow.tsx` | A grey row of the same height until the balance is read |

## New

| number | A/B/C | place | what is wrong, with numbers | cause file:line | smallest right fix |
|---|---|---|---|---|---|
| N1 | C | Find on a phone, 375, words typed | "Ask Pip: ..." is the first row but the green row is the third thing down (the first lead), so Enter does not take the first row | `app/c/[slug]/ClientFind.tsx`, `components/interior/command-palette.tsx` | Start on the first row shown |
| N2 | C | Credit strip under the bar, 375, stopped | "Calls in and out stopped: no credit" is plain weight and its dot stands half way down two lines; every other strip is semibold with the dot on the first line | `app/c/[slug]/ClientTopHeader.tsx:254-258` (own strip, `items-center`) | Use `SITE_STRIP`, `mt-1.5` on the dot, `font-semibold` |
| N3 | C | Stopped credit, 1440 | "Calls stopped" is written twice in the frame: in the bar beside Add credit, and at the menu's foot | `ClientTopHeader.tsx` CreditChip, `BalanceRow.tsx` | One of them; the bar has the button |
| N4 | C | Top bar, 375, every page | The logo starts at x 12 and the last button ends at 363; the page and the strips over it run 16 to 359 | `ClientTopHeader.tsx:74` (`px-3`) | `px-4` below `sm` |
| N5 | C | Top bar, 640 to 767 | The bar's menu button and "More" in the bottom bar open the same menu (01-30 is right below 640 only) | `ClientTopHeader.tsx:80` (`sm:hidden`), `PhoneBar.tsx:60` (`md:hidden`) | Both turn at the same width |
| N6 | C | Top bar, 1024 and phone | Find is a bare mark with no box beside boxed buttons, and its mark stands 10px right of the page's left edge at 1024 | `ClientTopHeader.tsx`, `ClientFind.tsx` | The same 36px box as Help and the bell, on the page edge |
| N7 | C | /assistant and /admin/assistant, 375 | The conversation runs edge to edge, then a 17px strip of page colour and a second line stand between it and the phone's bar | `components/copilot/panelFrame.ts` page form, `usePageFit.ts` | On a phone let it reach the bar, no bottom line |
| N8 | C | Pip page, consent box, 375 and 1440 | The box stands about 6px (375) and 2px (1440) below the middle of its first line of words | `components/copilot/PipConsent.tsx:105` (`mt-1` on a box that is 24px on touch) | `mt-0.5`, none on touch |
| N9 | C | Pip page, Approvals, 1440, pointer on a row | The grey under the row ends exactly at its words, no room at either side; other lists run it past the words | `components/copilot/workspace/ApprovalsInbox.tsx:117` | `-mx-2 px-2 rounded-md` |
| N10 | C | Pip page, Approvals and Routines, 1440 | 10 and 18px over the first words, 28 and 36 under the last | `ApprovalsInbox.tsx`, `Routines.tsx`: `py-3.5` rows inside a padded panel | No bottom padding on the last row |
| N11 | C | Pip page, Conversation, 1440 | Its words start 16px in from the panel's edge, the panels beside it 20px | `CopilotPanel.tsx` page form | 20px from `sm` up |
| N12 | C | Pip page, viewing as a client, 1440 and 375 | The bar keeps "Ask Pip" on Pip's own page, and it opens a panel that says a second time that Pip is off. For the owner the button is hidden there | `components/copilot/CopilotDock.tsx:184-186` (left on purpose for view-as) | Hide it on this page too: the page already says why |
| N13 | C | A routine's history drawer | Its title is only the routine's name; nothing says "History" | `Routines.tsx:192` | "History: Morning call-backs" |
| N14 | C | A routine's history drawer, 375 | The first line is about 11px wider at each side than the row lines; a Sort control stands over three rows | `components/console/dataTable.tsx` phone sort row | Same inset; no Sort where the caller has one order |
| N15 | C | Pip page, 1440, all reads failed | "Couldn't check" and "Try again" are written three times side by side in one panel | `components/copilot/workspace/AssistantWorkspace.tsx` | One line and one Try again when all three fail |
| N16 | C | Agent page while it loads, 375 | "Loading..." stands 48px in from the page edge with nothing drawn at its left, and 80px of nothing stands under the grey line | `app/c/[slug]/agents/[agentId]/AgentWorkspace.tsx:178-190` (`mark` and `actions` are empty spans) | Fill both with the grey used for the other shapes |
| N17 | C | A call while it loads, 1440 | Two frames follow each other with different words and bars: a grey title over 5 and 3 thick bars, then "This call" over thin bars of other lengths | `app/c/[slug]/ClientPageTop.tsx:146`, the call screen's own loading | One shape for both |
| N18 | C | /account, 375 | "Sign out" stands at the right edge, "Sign out everywhere" at the left under its words, in the same panel | `components/authn/accountSections.tsx`, `components/console/settingRow.tsx` | Same side for both |
| N19 | C | /account, 1440 | "For WhatsApp alerts and automatic top-/ups." breaks inside "top-ups" while 270px stay free at its right | same | A no-break hyphen, or a wider words column |
| N20 | C | A page that stopped, admin, 1440 | The card stands in the middle of the page, 68px under a title at the left edge; "Page not found" uses a panel on the title's edge | `components/failureScreen.tsx` | The panel "Page not found" uses |
| N21 | C | Records loading, words | "All Follow-ups" and "Opening the Follow-up..." carry a capital in mid sentence; "All calls", "All leads", "All agents" do not | `ClientPageTop.tsx:53`, `follow-ups/[followUpId]/FollowUpScreen.tsx:95` | "All follow-ups", "Opening the follow-up..." |
| N22 | C | Pager, 375, twelve pages | The number after the open page is cut in half by the Next arrow | `components/interior/pagination.tsx` | On a phone show the arrows and "4 of 12" |
| N23 | C | Folding row with a state, 375 | "Leads that arrive after hours" breaks into three lines in about 80px while its state "Call when you open" keeps one line of 120px | `components/ui.tsx` Disclosure, row form | On a phone put the state under the title |
| N24 | C | Script boxes, 375 | A box of two or three lines cuts the next line of its own words through the middle ("time?" on the opening line) | `components/arc/script-editor.tsx:213` (`rows`) | Let the box grow with its words (`field-sizing: content`) |
| N25 | C | Kit page only | Two samples run together: "(23 Dec, 7:22 am)Trial has ended" at 1440; "Add credit" stands 8px left of the words over it at 375 in the strip sample (the real strip is right) | `app/admin/ops/kit/sections/` | Space between the two; sample only |
| N26 | C | Task steps, all widths | "320 of 1,200" is in the typewriter face; every other count is in Nilo | `components/interior/task-steps.tsx:291` | `tabular-nums`, not `font-mono` |

Notes, not counted: `/calls` at 1024 cuts "January healt..." with no title for the whole text (belongs to the calls list).

## Ok

- 01-: 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 31, 32, 33, 34, 35, 37, 38, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 77, 78, 79, 80, 82, 83, 84, 85, 86, 87, 88, 89 (88 is the campaigns' old look, kept)
- 02-: 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 34
- 39-: 6, 14, 21, 22, 54, 55, 65, 71
- 30-: 13, 14, 15, 27, 33, 45, 53, 56
- 04-: 40, 145, 146
- 14-: 21, 22, 23, 134, 135, 136, 144, 145, 146, 147
- 08-127, 31-19

Known, not judged again: 01-36, 01-76, 01-81.

### Of these, passed from the code only, not seen working

The machine restarted and the preview was down before the last run, so these were not seen or pressed:
01-23 (console closed: the notice now sits in a panel), 01-78 (month used up), 01-82 (account chooser: only its loading shape was drawn), 01-84 (failed read of the account; the loading shape was seen), 30-27, 30-45, 39-6 (Escape goes back to the page's own button), 31-19 on the client console (seen right on /admin only), 02-4 (typed words asked about on Escape), 02-7, 02-11, 02-13, 02-23, 02-24, 02-25, 02-27, 02-28, 02-29, 02-30.
Also: 01-39 was only seen with an announcement up; 39-14 still moves the page once, on a person's very first visit.

## Round 2

| row | fixed in commit, or why not |
|---|---|
| 01-5 | kept: founder, 2 Nov 2026. `data-copilot-side` stays: components/arc/toast.tsx:297 reads it, so a toast stands beside the open panel |
| 01-17 | a48172d9b |
| 01-28 | a48172d9b (Call logs has a list mark, in the menu and in the phone bar) |
| 01-39 | a48172d9b (seen: bar 61 to 117, toast from 129 after a refused dismiss) |
| 01-62 | a48172d9b |
| 02-9 | 3c3fea818 (one rule in globals.css; the classes are gone everywhere but campaigns) |
| 02-18 | a48172d9b |
| 02-31 | a48172d9b |
| 02-33 | campaigns keep their look |
| 39-59 | a48172d9b |
| strip pushes the page (B, from 11) | a48172d9b (measured from the first frame: the bar stands at 39px at 1440 and 61px at 375 and never moves; only a first ever visit, when nothing is known, moves once) |
| N1 | a48172d9b |
| N2 | a48172d9b |
| N3 | a48172d9b (the menu keeps the row on a phone, where the bar has no words) |
| N4 | a48172d9b |
| N5 | a48172d9b |
| N6 | a48172d9b (client; the admin bar is a line in KIT-REQUESTS) |
| N7 | a48172d9b |
| N8 | a48172d9b |
| N9 | a48172d9b |
| N10 | a48172d9b |
| N11 | a48172d9b |
| N12 | a48172d9b |
| N13 | a48172d9b |
| N14 | a48172d9b (the history has one order now; the inset is the kit fixer's, in the same file) |
| N15 | a48172d9b |
| N16 | a48172d9b |
| N17 | a48172d9b (calls, leads, lines, follow-ups and agents) |
| N18 | a48172d9b |
| N19 | a48172d9b |
| N20 | a48172d9b |
| N21 | a48172d9b |
| N22 | a48172d9b (a choice, "4 of 12", so a page can still be reached at once; five pages or fewer keep their numbers) |
| N23 | a48172d9b |
| N24 | a48172d9b |
| N25 | a48172d9b (the first sample; the strip sample was right when looked at again: the link now stands under its words) |
| N26 | a48172d9b |

Pressed in the preview: 02-4 (Escape and the cross both ask "Close without saving?", "Keep editing" keeps the words; 1440 and 375), 39-6 (Escape goes back to "Summarise my calls"; 1440 and 375), 31-19 on /calls (bell, announcements and attention read malformed: menu, title and page stay, the bell says it could not check; 1440 and 375).
