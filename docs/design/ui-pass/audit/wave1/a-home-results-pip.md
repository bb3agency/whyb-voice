# Wave 1: the client frame, Dashboard, results screens, Pip

`s` = apps/web/src/app/c/[slug], `p` = apps/web/src/components/copilot. The lens: somebody uses it for the first time, for real work.

| # | Sev | Place, width, state | What is wrong | Cause | Result |
|---|---|---|---|---|---|
| 1 | A | /attention, every width, when "mark as seen" is refused | The page sends the same mark again at once, without end: 51 POST and 51 GET in 8 seconds, for as long as it is open | s/attention/page.tsx, the effect on `newestUnseen`: a refusal puts the items back as unseen | fixed a9b16109c |
| 2 | A | Pip's panel, every width | Words typed and files chosen are gone when the panel closes: Escape pressed in the page's own form does it, and so does opening another screen | p/CopilotPanel.tsx `question`, p/CopilotDock.tsx keeps the panel only while an answer is on its way | fixed c357ef60a |
| 3 | B | Dashboard, 375 | The folded "Needs you" says "Nothing to do" while its reads are still out, then "6 things to do" | s/NextSteps.tsx, `ranked.length` counted before the reads answered | fixed 0c940c486 |
| 4 | B | Every screen, staff, credit low, stopped, or a trial ending | "Add credit" in the bar, the phone strip, the trial strip and the trial panel leads staff to a page without any way to add it | s/ClientTopHeader.tsx `CreditStrip`, `CreditChip`; s/TrialBanner.tsx | fixed 0172946a3 |
| 5 | B | Pip's panel, reading further up | Your own question and its answer land below, out of sight, with nothing to say so | p/CopilotPanel.tsx `askWith` leaves `stick` false | fixed c357ef60a |
| 6 | B | /performance | Dates, filters and switches are back at the start after opening a person or a call and coming back | s/performance/PerformanceScreen.tsx, Breakdowns.tsx: plain state | fixed 6d2e362b9 |
| 7 | B | Dashboard, "6 waiting", Follow up | Opens every lead, not the six counted; Improve's own row for the same people opens them only | s/NextSteps.tsx `to: "/leads"` | fixed 0c940c486 |
| 8 | B | Find, 375 | A name typed and Enter pressed asks Pip, though the person stands right under it | components/interior/command-palette.tsx: the first row drawn was the chosen one | fixed 2bdb21789 |
| 9 | B | /quality, a refresh that fails | The report on screen is taken away and replaced by the failure | s/quality/QualityScreen.tsx tests `error` before `data` | fixed 2fd82a90b |
| 10 | B | The bell, a refresh that fails with a list there | Its words say "Open to try again", and the panel has no Try again and does not say the list is old | components/arc/notification-center.tsx draws the failure only without a list | fixed 2bdb21789 |
| 11 | B | Dashboard on a trial | The number to call and the agent must be given again after each change to the agent | s/TrialCallPanel.tsx plain state | fixed 0c940c486 |
| 12 | C | /quality, a report set against the month before | "No trend yet. Needs two reports to compare" stands under it all the same | s/quality/QualityReport.tsx fixed words | fixed 2fd82a90b |
| 13 | C | Dashboard, Agents now | "1 calls so far", "0 calls so far" | s/AgentsAtAGlance.tsx | fixed 0c940c486 |
| 14 | C | Dashboard, Credit and spend | "Captured after hours" gives no period; every figure beside it does | s/DashboardScreen.tsx | fixed 0c940c486 |
| 15 | C | Dashboard, Calling credit left, 0 min | "No minutes left. Estimated from ₹0" | s/CallingCreditTile.tsx | fixed 0c940c486 |
| 16 | C | /performance, one lead | "1 new leads", "1 interested people" | s/performance/PerformanceScreen.tsx, Breakdowns.tsx | fixed 6d2e362b9 |
| 17 | C | /performance, Who called, nobody twice | Said twice: "0 people had more than one call." and "Nobody had more than one call in this period." | s/performance/Breakdowns.tsx | fixed 6d2e362b9 |
| 18 | C | /assistant, Tasks | A finished task keeps "Open approvals" after its change was decided; it opens an empty list | p/workspace/TasksList.tsx reads the task's history, not the approvals | fixed c357ef60a |
| 19 | C | Pip's page and panel, 10 failed reads | The notice does not name what failed (approvals, tasks, plans, routines, history, activity, settings, a task card, the AI help left) | `ProblemNotice` without `what` | fixed c357ef60a |
| 20 | C | /improve, more than five questions | Shows five and does not say there are more | components/improve/account/KnowledgeGapsCard.tsx | fixed 29ca39f33 |
| 21 | C | /improve, Compare | "Stop early" and "Hang up in 20 seconds" stand beside "Answered" and "Goal reached", and nothing says how the first two differ | components/improve/account/CompareCard.tsx | fixed 29ca39f33 |
| 22 | C | /attention, a kind chosen | Back from the call it opened, the list shows every kind again | s/attention/page.tsx plain state | fixed a9b16109c |
| 23 | C | Phone credit strip, 375 | Its words stand 12px over the middle of the button beside them | s/ClientTopHeader.tsx `CreditStrip`, start-aligned | fixed 0172946a3 |
| 24 | C | /quality, one trick call | "1 of these are trick calls" | s/quality/copy.ts | fixed 2fd82a90b |
| 25 | C | Top bar, 375, a call on now | A green dot and "1" with nothing to say what is counted, beside 120px of empty bar | components/console/liveCalls.tsx hides "call" under 640px | fixed 2bdb21789: "1 call" from 360px |
| 26 | C | Find, 375 | The end of a person's row ("ends 7345 · Ready to book") is cut at 45% of the row, and a phone has no way to read the rest | components/interior/command-palette.tsx `truncate` | fixed 2bdb21789: it wraps |
| 27 | B | Every client and admin page, the browser's own tab | All read "WHYB Voice": two tabs, the history and the Back button's list cannot be told apart, and a screen reader is not told that the page changed | no page of a console names the document; app/layout.tsx `title` stands for all | fixed 70c1a4b86: "Leads · WHYB Voice", and one client's name in admin |
| 28 | B | Every list, computer | A toast at the bottom right lies over the last rows' buttons for five seconds (33-60; the founder chose the middle on 23 Dec) | components/arc/toast.tsx | fixed a941aef7c |
| 29 | B | /performance, a new account that has only made test calls | Ten panels say "No calls in this period", and nothing near them says the owner's own test calls were left out | s/performance/PerformanceScreen.tsx: only the switch at the top knows | fixed 6d2e362b9: it is said under the figures, with a button that counts them |
| 30 | C | /performance, no calls | "Drag the window below to look closer" with no window below | s/performance/PerformanceScreen.tsx, fixed description | fixed 6d2e362b9 |
| 31 | C | Dashboard, Latest calls, 375 | The number of a caller who has a name is drawn on a computer only, though ringing back from the phone is what the list is for (D-436) | s/LatestCalls.tsx `hidden @xl:inline` | fixed b93aedeba |
| 32 | C | Dashboard, Latest calls, a call on now | "On the line now" and "On the line" in one row | s/LatestCalls.tsx, the summary's stand-in beside the result | fixed 6014eb2b9 |
| 33 | C | /improve, Compare, 1024 | "Per goal" is cut at the panel's edge by about 15px and must be slid to | components/improve/account/CompareCard.tsx, the long heading "Hung up in 20 seconds" | fixed 6014eb2b9: "20 s" |
