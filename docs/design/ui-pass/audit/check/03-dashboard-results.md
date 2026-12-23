# Check: 03-dashboard-results

Looked at on the preview (3071) at 1440, 1024, 768, 720 and 375, as owner, staff, trial, empty, broken and view-as. Paths start at `apps/web/src/`; `[s]` = `app/c/[slug]`.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 03-3 | half fixed | /performance, broken, all widths: every panel now has Try again, but Totals, Who called, and Goals and mistakes by week all say "We could not load this." without naming the panel. | `components/console/emptyState.tsx` (variant "error": the caller's `message` is thrown away whenever `error` is passed); used in `[s]/performance/Breakdowns.tsx:108,295`, `QualityWeeks.tsx:81`, `[s]/campaigns/CampaignsListScreen.tsx:242`, `ContactResults.tsx:187` | Give `ProblemNotice` `what={message}`. One line mends every list that uses it. |
| 03-23 | half fixed | Dashboard and /performance, all widths: margins are right, but two greens still stand side by side: "Completed" is rgb(31,174,99), the other charts' bars and lines rgb(23,144,79). | `[s]/DailyCalls.tsx:18` (`RESULT_FILL.won`) against series 1 of `components/arc/bar-chart.tsx` | One green for "completed" and series 1. |
| 03-37 | not fixed | /attention, all widths: chips read "Ready to book, Needs you, Delivery failed" while the first row of the list is "Needs you". | `[s]/attention/page.tsx:62` sorts by `rank`; `lead_hot` and `call_needs_you` are both rank 3 (`rows.tsx:34,36`), and the rows then go by time | Order the chips by the first row of each kind in the sorted list. |
| 03-48 | half fixed | /quality 1440: What we tested ends at 660, Known limits at 658; their table heads stand at 494 and 492. 2px, from the (i) in the first card's heading row. | `[s]/quality` What we tested heading row | Give both heading rows one height. |
| 39-75 (dashboard part) | half fixed | 1440: the lead's name now underlines and the job cards turn grey. The headline row ("Details") still changes by a 2% grey nobody sees, and "Details" does not underline. | `[s]/homeNotices.tsx:11` (`hover:bg-ink/[0.02]`), `[s]/LineNotice.tsx:40` | 5% grey as on the job cards, or underline "Details" on hover of the row. |

## New

| number | A/B/C | place | what is wrong | cause | smallest right fix |
|---|---|---|---|---|---|
| N1 | B (worst) | /performance when the account's wording cannot be read, all widths | "From calls to ..." and "This period" stay grey skeletons for good (still grey after 20 s, with only `/v1/business-copy` failing and everything else fine), and the page asks the server for the wording without end: 19 times in 6 s. No words, no Try again. | `[s]/performance/PerformanceScreen.tsx:131` `wordsKnown = !copyRead.isPending && !roster.isPending`. Read from the code: after the failure the panels are drawn; they read the same wording themselves (`useBusinessCapabilities`), which starts the failed read again and makes it pending; the panels are taken away; the failure draws them again; and so on. | `copyRead.isFetched && roster.isFetched`: once a read has ended, well or badly, the panels stay and use the general words. Add a test with that read failing. |
| N2 | B | "Fix this step", "Rewrite the opening", "Use what works", all pages | When Pip's draft FAILED, or the script cannot be read, the line says "Pip is done. Review it in Script". There is nothing to review. The server does send `status: "failed"`. (From code: the sample never fails.) | `components/improve/AskPipFix.tsx` `usePipIsWriting` returns only writing / not writing; the words follow from that | Read the proposal's status: "ready" says "Pip is done", "failed" says "Pip could not write it" with the button free, unreadable says only "Review it in Script". |
| N3 | C | /performance broken | One failure in two looks: chart panels have a bar inside the panel, an underlined "Try again" and 61 to 95px of empty foot; the others the green notice with an error code. | `[s]/ChartRetry.tsx`, `components/arc/chart-core.tsx` error box | One failure look; no fixed height on it. |
| N4 | C | Trial, test-call form, 375, 720, 1024 | "Make a test call" stands ABOVE the tick it waits for, and its reason ("Type a number to call") below the tick. At 720 and 1024 the button also has 36px over it. The other two test-call forms have the tick first. | `[s]/TrialCallPanel.tsx:383` (button in the fields' row, `sm:mt-6` kept after it wraps) | Below xl put the button after the tick, with its reason beside it, as in `CampaignBoosters.tsx`. |
| N5 | C | Trial, 375, 720, 1024 | Earlier test calls: about 37px of air between the last row and the rule, against about 20 in every other list. | `[s]/TrialCallPanel.tsx`, last row keeps its foot | `last:pb-0` on the row. |
| N6 | C | Dashboard, This week, 375, 720, 1024 | The Calls figure's little line takes a row of its own, so its "+17.4%" stands 38px lower than the change of the figure beside it. | `components/console/metric.tsx:109` `max-xl:basis-full` | Keep the little line on the figure's own row, or put it last. |
| N7 | C | Dashboard, credit tile | "Estimated from ... in your account" is 15px; every other small line on the row is 13.5. | `[s]/CallingCreditTile.tsx:108` `text-body` | `text-meta`. |
| N8 | C | /performance 375, When it gets busy, table shown | Sunday is cut off at the right edge (Mon to Sat fill the 309px), with only a sliver of its heading showing. | chart table cells' side padding, `components/arc/chart-core.tsx` | Smaller side padding for this table on a phone, so seven days fit. |
| N9 | C | /performance, How long calls last | The plot ends 8px short of the card's right edge (1125 of 1132; 334 of 342 at 375), and at 1440 the card has about 50px of white under it beside the busy-hours card. | `components/arc/ridgeline.tsx:101` `width - labelW - 8` | Drop the 8. |
| N10 | C | /performance empty | Totals draws its table head with no rows and no words when the only figure is a spend of 0; the last-hour strip shows a dash, a gap, then "every 5 minutes"; empty sentences come in three styles (left grey, centred grey, centred ink). | `[s]/performance/Breakdowns.tsx:115` (`spent_inr === null`), `LastHour.tsx` | Count a spend of 0 as empty; no little line and no "every 5 minutes" without figures; one empty style. |
| N11 | C | /performance and other sorted lists, 375 | The rule under "Sort" is 11px wider on each side than the rows' rules (22 to 354 against 33 to 342), and the box is 274px wide in Totals, 222 in Who called. | shared data table, phone view | Same side edges as the rows; the box fills its row. |
| N12 | C | /performance 375 | Filters card: 32px under the last control, 16 over the first. | the switch's 44px box adds to the card's foot | Pull the switch's extra height out of the foot. |
| N13 | C | /improve 1024 | The "Best" chip drops under the campaign's name and stands 8px in from it. | `components/improve/account/CompareCard.tsx` | Use a flex row with gap instead of a left margin. |
| N14 | C | /improve, Number health, all widths | The dot at the end of the little line runs 3px past the card's inner edge. | little line drawn to the full width without room for the dot | Keep the dot's half inside. |
| N15 | C | /improve empty | "0 reached the goal" is still bold with an "Open these leads" button that opens nothing. | People waiting on you card | No button at 0, plain words. |
| N16 | C | /quality, /performance failure words | "did not load." in most panels, "could not be loaded" in two. | `[s]/quality/copy.ts:11`, `[s]/performance/LastHour.tsx:15` | "did not load". |
| N17 | C | /quality 1440 | The (i) after "28 of these are trick calls" ends 4px short of the card's edge (736 of 740). | (i) hit box | Pull it to the edge. |
| N18 | C | Renaming a dashboard card after a refusal, 1440 and 375 | The field shrinks from 187 to about 133px while Save and Cancel spread apart; at 1440 the failure sentence takes two lines. | `components/arc/inline-edit.tsx`, error state | Keep the field's width; put the sentence on a line of its own. |
| N19 | C | Test call on a campaign and an inbound line, all widths | "A number you call is saved for next time" stands about 5px under the "Call me" button, tight against 8 to 20 everywhere else in the form. | `[s]/campaigns/CampaignBoosters.tsx:341` `mt-1` | `mt-2` or `mt-3`. |
| N20 | C | Test call on an inbound line, 1440 and 375 | The number in the field is drawn semibold; every other field's text is normal weight. | `[s]/campaigns/CampaignBoosters.tsx` around 279: the field sits inside a `font-emphasis` label and takes its weight | `font-normal` on the field, or the label's words in their own span. |
| N21 | C | /quality, both folds open, 1440 | The two folds under each other space their bullets differently: 26px a line in the first, 30 in the second. | the two lists' own spacing in `[s]/quality` | One spacing. |
| N22 | C | Improve cards on a campaign, 375 | The (i) stands about 18px after the title; on an inbound line's same cards it stands about 5px after it. | the (i)'s 44px hit box is not pulled in on the campaign's card heading | Pull it in as on the inbound line. |

## Ok

03-1, 03-2, 03-4, 03-5, 03-6, 03-7, 03-8, 03-9, 03-10, 03-11, 03-12, 03-13, 03-14, 03-15, 03-16, 03-17, 03-18, 03-19, 03-20, 03-21, 03-22, 03-24, 03-25, 03-26, 03-27, 03-28, 03-29, 03-30, 03-31, 03-32, 03-33, 03-34, 03-35, 03-36, 03-38, 03-39, 03-40, 03-41, 03-42, 03-43, 03-44, 03-45, 03-46, 03-47, 03-49, 03-50, 03-51, 03-52, 03-53, 03-54, 03-55, 03-56

30-1, 30-30, 30-57, 30-58, 30-59, 30-60, 39-50, 39-58 (Performance part), 39-68, 07-62, 09-81, 09-85, 10-39, 10-40, 10-54, 10-109, 10-183, 10-195, 10-196, 10-204, 33-63, 34-18

Of these, judged from the code and not seen on screen: 03-51 (an answer in the agent's chat), 03-39 ("WhatsApp stopped" row), 03-16, and the page that opens from 34-18's link. 03-53 was seen on the agent's page and an inbound line, not on /knowledge. 07-62 and 33-63 were seen at 375 with a made-up draft; the 1440 pictures failed. The preview went down before the last look.

## Round 2

| row | fixed in commit, or why not |
|---|---|
| 03-3 | ed06f06db |
| 03-23 | 164c79eba (completed now takes the first chart green) |
| 03-37 | 164c79eba |
| 03-48 | 164c79eba (both cards 421 to 658.6, both table heads at 476) |
| 39-75, dashboard part | 164c79eba. "Details" underlines while the row is under the mouse; a notice in a panel has no ground to turn grey |
| N1 | ed06f06db, with a test. 6 requests for the wording over the page's whole life instead of 19 in 6 s |
| N2 | ed06f06db, with tests. Tests only: the sample never fails a draft |
| N3 | ed06f06db |
| N4 | 164c79eba. At every width, also 1440: tick, then button with its reason beside it, as the other two forms |
| N5, N6, N7 | 164c79eba |
| N8 | ed06f06db |
| N9 | ed06f06db. Up to four agents, the rows stand taller, so the drawing ends about where the busy-hours grid does |
| N10 | ed06f06db, c7cf1e5f2 |
| N11 | 164c79eba |
| N12 | ed06f06db |
| N13, N14, N15 | ed06f06db |
| N16 | ed06f06db (last hour), 164c79eba (quality) |
| N17, N18 | 164c79eba |
| N19, N20 | 164c79eba, seen on a campaign; the inbound line draws the same component |
| N21 | 164c79eba |
| N22 | ed06f06db |
| seen on the way | c7cf1e5f2: on a phone, what follows a table in a panel had lost its 12px |
