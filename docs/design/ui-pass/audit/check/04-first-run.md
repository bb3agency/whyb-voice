# 04-first-run, checked

Legal, notice and truthful-answer wording against origin/main (agreements, call notices, pledge, attestation, KYC, "What it says about itself", what it is told, /legal): no difference that changes a meaning. Nothing to report as an A.

## Not right
| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 04-16 | half fixed | 1024, brief: "Answer my calls" wraps to two lines beside one-line "Call people"; the chips stack one per row and wrap inside their pills. 1440 and 375 fine. | agents/first/BriefStep.tsx:415 (`sm:grid-cols-2` follows the window; the step is about 357px wide there) | Two columns by the step's own width (`@container`), one below about 30rem. |
| 04-81 | half fixed | 375, certificate uploaded: "View" still stands beside the name, which takes 4 lines in about 140px, and the "GST registration certificate, uploaded" line 3 more; the card is about 190px high. No mid-word break any more. | components/fileDrop.tsx (FileSummary) | The button under the name on a phone, as the row asked. |
| 04-88 | half fixed | 375 and 1440: the waiting line stands 16px under "Send for review", 12px under "Accept the pledge", 8px under "Confirm numbers" (375). The details form is right. | verify-business/Steps.tsx ManualPath (`space-y-4`), PledgeBody (`space-y-3`); CallingNumbers.tsx form foot (`gap-2`) | One gap: put button and reason in one `space-y-3` box in all three, or let ActionButton own it. |
| 04-128 | half fixed | Staff, one at a time and All answers, all widths: the notice is there and Save is gone, but every field is still a greyed box (14 empty time boxes and two dead "Copy Monday" buttons on Opening hours), and "Needed for calls" is asked of a person who cannot answer. | settings/business/SetupWizard.tsx (fieldset disabled), components/businessProfile/SectionEditor.tsx | The answers as plain words, no boxes, no Copy buttons, no "Needed". |
| 31-13 | half fixed | 375: the file's row now scrolls into view (seen at y 435). But "Add a file" opens its box at y 678 to 770, wholly under the fixed Continue bar, so the press seems to do nothing; and "Over 20 MB. Send a smaller file." is drawn inside that box and is not scrolled to either. | agents/first/BriefDocuments.tsx:116 (`toggle`), :70 (looks only at the list's own refusals, while components/fileDrop.tsx:77 keeps the size refusal to itself) | Scroll the box into view when it opens, with the list's `scroll-mb-44`. |
| 04-31 | question for the founder | The band of typed symbols still opens the Go live card (64 to 80px, inside the card's padding now). | agents/first/ResultStep.tsx:412 | His answer. |
| 04-126 | waits for the kit | "All steps seen" is gone, skipped rows are about 69px and "Answer now" stands at the right. Left: its arrow ends 10px short of the panel's edge at 375 and 1440 ("Open" on Your setup reaches it). | components/console/checklist.tsx; settings/business/SetupDone.tsx (TEXT_ACTION_SM) | Pull the last action 8px right, as the kit's own rows do. |

## New
| # | Severity | Place | What is wrong | Cause (file:line) | Smallest right fix |
|---|---|---|---|---|---|
| N1 | C | /agents/first Hear it, "Before it rings", 375 | The agreements tick is a 20px hand-made rounded box with its words at 56px; the pledge and own-number ticks under it are the 24px kit box with words at 60px (see 04-148). | agents/first/AgreementsTick.tsx:44-59 against shell.tsx:404 | `TICK_BOX`, as TickRow. |
| N2 | C | same, a document opened | Its words open under the LAST name, not under the one pressed. The names start 8px right of the tick's words and take four 48px rows at 375. | AgreementsTick.tsx:65-105 | Open it under its own name; `-mx-2`. |
| N3 | C | Hear it, agent without a voice | "Asha needs a voice before it can ring you." while "Call me now" stays bright (read in code). | agents/first/HearItStep.tsx:268 | Let `waitingFor` count the voice, with that reason. |
| N4 | C | Team step, Go live card | "Verify my business", "Get your number" and "Put it live" only open /go-live, where a button of the same name must be pressed again (what 04-68 was). | agents/first/ResultStep.tsx:396-407 | "See your steps", or link to the thing itself. |
| N5 | C | Team step, "Go to my dashboard", finish refused (409) | The page leaves all the same and the Dashboard shows a red "Could not finish the guide. This was already finished", about which the owner can do nothing. Same as 31-9 and 31-18, which were fixed for Skip. | agents/first/ResultStep.tsx:255-266 (`onSettled`) | Say nothing when it was already finished; stay and say it here for anything else. |
| N6 | C | Hear it, while the phone is still being dialled | A screen reader hears "Its first call is done." as soon as the call is listed, before it was answered. | lib/firstAgent.ts:314 (`calls.length > 0`), AgentTakingShape.tsx:366-374 | Count only a call that ended. |
| N7 | C | /agents/new longer flow, 1440 | Two counts on one screen that disagree: the box says "Step 2 of 3", the rail beside it still "1 Name" of 3 (Name, Voice, Job). At 1024 "Step 1 of 3 · Name" stands above "Step 2 of 3". | agents/new/BuildAgent.tsx (NewAgentRail beside StepFlow) | No "Step n of 3" in the box here: only its bar. |
| N8 | C | /agents/new, "Set which way it calls…" pressed with the name untouched | "Front desk" silently becomes "Reception", and changes again with the direction. | agents/new/BuildAgent.tsx DEFAULT_NAME; NameStep.tsx DEFAULT_NAME | Carry the name shown. |
| N9 | C | /agents/new longer flow, step 2, 375 | "Longest one call may run" no longer says what it is set to; "10 minutes (standard)" shows from 640px only. | agents/new/BuildAgentForm.tsx CallCapField (fold's subtitle hidden on phones) | Keep the value on a phone. |
| N10 | B | Rehearse, staff, all widths | The panel opens and says "Type what a caller would say", but the box and Send are grey with no reason; it is only in a hover title, so never on a phone. | components/rehearse/RehearsePanel.tsx form (`title={refusal}`) | `RestrictionNote` with the reason, no box. |
| N11 | C | Rehearse, after the first line is sent | "Send" grows from 55 to 89px and the box shrinks by as much. | RehearsePanel.tsx; ActionButton reserves its waiting words only once pressed | Reserve from the start, or no waiting words here. |
| N12 | C | /go-live step 1, 375 | "Needed before your agent calls out" is squeezed to three lines of about 100px beside the button; the row is 150px high. | go-live/GoLiveGuide.tsx ItemRow (`shrink-0` link beside the words) | On a phone the reason under both, full width. |
| N13 | C | /go-live step 3, one line waiting and exactly one agent off (read in code) | Two filled buttons: "Put it live" and "Switch on". | GoLiveGuide.tsx:491 (`only={toSwitch === 1}` does not look at waiting lines) | `only` also asks that no line is waiting to be put live. |
| N14 | C | Every "Only an account owner…" line above a form (new agent, set-up, go live), all widths | It starts 2px left of the words under it (1579 against 1581 at 375, 1566 against 1568 at 1440). | components/ui.tsx RestrictionNote | Start at the edge. |
| N15 | A | A voice whose sample fails to play, 375 (seen on the voice tab; New agent draws the same list) | The error line does not wrap and pushes the play button over the voice's name: the name is covered and its facts stand one letter per line down a card taller than the screen. Seen with a 503. At 1440 the round button only jumps 200px to the left. | components/voicePreviewButton.tsx:125, 140 (no width on the line; `items-start`), in the `extra` place of components/engineCatalogueList.tsx:237 | As VoiceAudition: `items-end`, `max-w-48 text-right`; on a phone better under the words, full width. |
| N16 | B | /agents/new, voice step | "Our choice, In use, We pick a voice for you" is already ticked, but the only way on is "Skip", and the finish then says "Voice not chosen yet. Choose one" with "Choose a voice" filled. Keeping our choice cannot be done. | agents/new/VoiceStep.tsx (Continue only when `engine_voice_id` is set); NewAgentSteps.tsx (`voice` "skipped") | "Continue" with our choice, and at the end "We picked a voice for you. Now give it a job." |
| N17 | C | /agents/new, finish after Skip, 1440 | The rail ticks "Voice" green while the words beside it say "Voice not chosen yet." Goes away with N16. | agents/new/setupStep.tsx NewAgentRail (`current` alone decides) | No tick for a step that was skipped. |
| N18 | C | Voice list filters, 375 | "Telugu" is the language chosen from the start but stands off the right edge (367 of 342), so the row shows Any language, English and Hindi with none chosen. | components/interior/segmented-control.tsx LongRow (its scroll to the chosen one did not happen on arrival) | Bring the chosen one into view once the row has its width. |
| N19 | C | /setup hours, one day half filled, 1440 | Pressing "Save and continue" straight from the time box: the error line appears under the pointer, the button drops 32px (765 to 797) and the click is lost, so focus stays on the button and not on the empty box. Works at 375. | components/businessProfile/HoursEditor.tsx (`onBlur` marks the day before the press ends) | Keep the error's line height, or mark on blur only when focus stays in the week. |
| N20 | C | Pledge dialog, 1440 | "Tick each box first." squeezes in at the right of the filled button and 8px higher than its words, so the two buttons are pushed to the left of the dialog. | components/paperwork/PaperworkDialog.tsx:253 (reason is a third item of the actions row) | The reason on its own line, as at 375. |
| N21 | C | /agreements, not accepted, 375 | "Review and accept" twice within 160px: the button at the top and the link in the first row, both the same jump. | agreements/Readiness.tsx (PageTop action and BlockerRow) | Drop the row's one, or the top button. |
| N22 | C | Voice tab, staff | Told twice: "Only an account owner can change its voice and most settings." and, in the panel, "Only an account owner can choose this agent's voice." | agents/[agentId] head and components/engineCatalogueList.tsx's restriction line | Keep the first. |
| N23 | C | Voice tab, 1440, "Background sound" card | Its heading starts 42px under the card's top, the cards above and below 30px; as much empty at its foot. | the Background sound panel on the voice tab (SettingRow's own 14px inside a Panel) | No row padding for a single row in a panel. |

## Ok
04-1 to 04-15, 17 to 30, 32 to 37, 39, 41 to 69, 71 to 80, 82 to 87, 89 to 125, 127, 138 to 144, 147, 149, 150
31-6 to 31-12, 14, 15, 16, 18, 22, 23, 28 to 32
05-6, 9, 10, 15, 38, 39, 41, 42, 51
13-158

Go live with two lines waiting: seen at 1440, 1024 and 375, only the first "Put it live" is filled. 31-29: the heading node is kept, focus goes to "Its voice", no jump to the top.

## Only read in code or tests
N3 and N13 (states read in code); 31-6 (held tick) and 31-28 (toast) in components/arc; 31-11 "DigiLocker confirmed you" (the waiting and asking states were seen).
A real call, microphone, DigiLocker visit and voice sample were stood in for.

## Round 2
| row | fixed in commit | or why not |
|---|---|---|
| 04-16, 04-81, 04-88, 04-126, 04-128, 31-13 | 2d12b84b5 | |
| 04-31 | | founder: keep or drop the band of drawn symbols |
| 04-100 | 2d12b84b5 | founder: wording stays. The Income Tax Department line and the DigiLocker line stand in the open again, in main's words |
| N1 to N13 | 2d12b84b5 | |
| N14 | in app/look.css, by the kit fixer | |
| N15 | 2d12b84b5 | the message is the card's own last line, at every width |
| N16, N17 | 2d12b84b5 | not as asked: "Our choice" is gone. The server publishes no agent without a voice (`engine_voice_required`, apps/api/agents/engine_choice.py), so "We picked a voice for you" would be untrue. The list says "No voice yet. Pick one: it needs one before it can take or make calls."; a skipped step has no tick |
| N18 to N23 | 2d12b84b5 | |
| "The next call uses this." | 2d12b84b5 | back under the switch that was pressed, on a line kept for it |
