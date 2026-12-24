# Wave 1: campaigns, inbound, phone numbers, make a call, line protection

Lens: somebody uses it for the first time, for real work. `C` = `apps/web/src/app/c/[slug]`.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| 1 | A | /campaigns/[id], Script, Call steps changed and not saved, all widths | Pressing Edit script (or "0 facts"), or a script Pip has written, takes the call steps off the page and every unsaved change with them, without a word | `C/campaigns/CampaignWorkspace.tsx` drew the steps only while no part was edited and no draft waited | 467482db2 |
| 2 | A | /campaigns/[id], Script, Call steps changed, a menu link or a reload | The changes are lost without a question | `C/campaigns/CampaignFlow.tsx` never told `useUnsavedGuard` | 467482db2 |
| 3 | A | /campaigns/[id] and /inbound/[id], Edit script open with typed words, Pip's draft arrives or is put away | The editor closes and the typed words are gone | `CampaignWorkspace.tsx`, `C/inbound/InboundLineScreen.tsx` | 467482db2 |
| 4 | A | /campaigns/[id]/edit, a change typed, back link or a menu link | The whole form is lost without a question; Pip, the other way round, always asked, even with nothing changed | `C/campaigns/EditCampaignScreen.tsx` | 467482db2 |
| 5 | A | /campaigns/[id], People, a file read in but "Add N people to the campaign" not pressed | "240 ready" reads as done; leaving the page drops the whole list without a question | `C/campaigns/ContactEditor.tsx` | 467482db2 |
| 6 | B | /campaigns/[id], Files and notes, a tick not yet saved, then Add a file or note | The ticks waiting to be saved are dropped when the note is added | `CampaignWorkspace.tsx` drew the list anew for each saved change | 467482db2 |
| 7 | B | /campaigns/[id], Settings, hours, days, tries, calls at once or number changed | Nothing says they are not saved, and leaving or starting uses the old ones | `C/campaigns/OtherCallSettings.tsx` | 467482db2 |
| 8 | B | /make-a-call, number and reason typed, any link ("Move or cancel", "Add credit") | The typed call is lost without a question | `C/make-a-call/MakeCallScreen.tsx` | 533f7c4be |
| 9 | B | /make-a-call after a refusal | "This number is on your do-not-call list" stays after another number, agent or time is chosen, so it reads as being about the new one | `MakeCallScreen.tsx` | 533f7c4be |
| 10 | B | Campaigns list, New campaign or Duplicate; Inbound list, New line | The new page's way back is "Agents › Ravi" though the owner came from the list; Edit and back loses the list as well | the links left out `from=list` | 467482db2 |
| 11 | B | /campaigns/[id], Start campaign, the box that asks, 375 | It says neither the hours nor the cost; on a phone both are only in the folded "Before it dials" | `C/campaigns/StartCampaign.tsx` | 467482db2 |
| 12 | B | /campaigns/[id], started and then stopped | "Calling 240 people." still stands under the word Paused | `C/campaigns/CampaignScreen.tsx` | 467482db2 |
| 13 | B | /campaigns/[id], Progress of a stopped campaign | The last step says "Stopped for good" beside a Start campaign button that starts it again | `C/campaigns/campaignProgress.ts` | 467482db2 |
| 14 | B | /campaigns/[id], Improve: an answer, a second opening, an answer to teach typed and not saved | Lost without a question | `C/campaigns/CampaignQuestions.tsx`, `components/improve/OpeningTestCard.tsx`, `RefusalReasonsCard.tsx` | 467482db2 |
| 15 | C | /campaigns/[id], People, Leave people out, on a stopped campaign | Box and buttons are grey and nothing says why | `C/campaigns/LeaveOut.tsx` | 467482db2 |
| 16 | C | /campaigns/[id], Leave people out: numbers typed; Add a file or note: a note typed | Lost without a question | `LeaveOut.tsx`, `C/campaigns/AddSource.tsx` | 467482db2 |
| 17 | C | Leave people out, 375 | The number's line begins with a loose dot: "· +91 90000 00010" | `LeaveOut.tsx` | 467482db2 |
| 18 | C | /campaigns/[id], Settings, If nobody answers | "At most 5 days, so no one is called every day", though 5 days is a call on each of them | `OtherCallSettings.tsx` | 467482db2 |
| 19 | C | Start campaign with one person | "It calls the 1 people on the list." | `StartCampaign.tsx` | 467482db2 |
| 20 | C | /campaigns/[id], Checks, all done | "It cannot start until each one is answered." stands above "Everything checks out." | `C/campaigns/LaunchGate.tsx` | 467482db2 |
| 21 | C | /campaigns/[id], Script, a script is there | The filled button still says "Let Pip write it", as if there were none; a line's page says "Write it again" | `CampaignWorkspace.tsx` | fixed 24 Dec: "Write it again", as on a line; the look is unchanged |
| 22 | C | /campaigns/[id], Script, 375 | "Each column is a step of the call", but a phone draws no columns | `CampaignFlow.tsx` | 467482db2 |
| 23 | C | /campaigns/[id], Progress, How it calls, 1440 | A line stands over "Dialling" and none over "The call"; the two groups' rows are 1px apart | `C/campaigns/CampaignSettings.tsx` | fixed 24 Dec: no line over either, both begin at one height |
| 24 | C | /campaigns/[id] and /inbound/[id], Integrations, After the call, 1440 | The switches stand 112px in from the edge the ones above touch, keeping room for a Customise button no row has | `C/campaigns/JobIntegrations.tsx` | 467482db2 |
| 25 | C | /phone-number, a number's agent picked and not saved | Lost without a question | `C/phone-number/NumberAssignment.tsx` | aa0a23624 |
| 26 | C | /phone-number?section=existing, Change, then Save with nothing changed | "Saved. Now dial the new codes.", though the codes are the same | `C/phone-number/ExistingNumber.tsx` | aa0a23624 |
| 27 | C | /make-a-call, the number box | The "+91" is 14px beside a 15px number | `MakeCallScreen.tsx` | 533f7c4be |
| 28 | B | /phone-number?section=existing, the number it forwarded to is gone | Under "Not working" and "Its calls have nowhere to go" it also says to check the phone's own forwarding and offers "Test now" and "Test again", which cannot work | `C/phone-number/ExistingNumber.tsx` | bf67115d4 |
| 29 | C | /phone-number, Calls at once, all widths | "Most at one time" stands 23px under the panel's title, where the panels beside it leave 29 to 36 | `ExistingNumber.tsx` | bf67115d4 |

The founder's answers of 23 Dec: 09-15 801a8d275, 02-33 4287b4ef1, 10-157 c598bc2dd.
02-33: on the campaign pages the badge was already 8.6 to 1 (white on #2f4d73) and is unchanged. The 4.4 to 1 was only where the same steps are drawn on the admin kit page; there the blue went from #3b74e0 to #366dd6 (4.9 to 1).
10-157: the sentence is stored nowhere. The api keeps who ticked and when (`forwarding/models.py`, `attested_by`, `attested_at`) and `attested: true` in the audit record; no text, version or hash.

Looked wrong and is not: the people on a campaign's Start button. The server already leaves out the people left out (`campaigns/service.py`, `_progress`), so the total is right.
Only in the sample data: "Every no day at 2026-12-14T01:00:00Z", "0 of 0 people called", "38 on a call now" beside 9 lines, dates of the chart running backwards.
