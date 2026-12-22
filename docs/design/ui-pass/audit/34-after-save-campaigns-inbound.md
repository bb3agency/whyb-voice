# After a save: campaigns, inbound lines and phone numbers (second round)

App at localhost:3072 (`paying+saves`), every answer held 3 seconds, at 1440 and 375; 1024 where said. Rows already in 09-campaigns.md and 10-inbound-numbers.md are not repeated.
Pictures: `audit/shots/k34/<tag>-<width>_<n>.png`, n = 0 before, 1 waiting, 2 just after, 3 about 3 s later. The Picture column gives the tag.
Paths: `C/` = `apps/web/src/app/c/[slug]/`, `K/` = `apps/web/src/components/`, `A/` = `apps/web/src/app/admin/tenants/[tenantId]/`.
The sample stores nothing, so a script shrinking to "Namaskaram." or an old value coming back after a save is the sample, not a fault, and is left out.

## Map

"Focus lost" = the keyboard falls to the page itself.

| Screen, action | What it showed | Focus |
|---|---|---|
| Campaign list: Pause / Resume | spinner, then a tick with the wrong word (row 6) | kept |
| Campaign list: Archive, Delete draft, Duplicate, Restore | dialog spinner, toast | lost (archive) |
| New campaign | "Setting up your campaign", then the campaign page | lost |
| Edit campaign, Save changes; 409 | "Saved" tick, toast "Changes saved", back to the campaign; 409 inline, text kept | kept |
| Campaign: Rename; 409 | old name with "Saved" (row 25); 409 inline | lost |
| Campaign: Start (rules ticked); 409 | "Starting", then Progress with counts; 409 said twice (row 27) | - |
| Campaign: Stop, start again (also 1024) | "paused" and "resumed" words (row 7) | lost |
| Campaign: Start later, Cancel scheduled start, Stop repeating | toast (rows 11, 30) | lost |
| Campaign: Restore, Duplicate, Delete draft; 403 | toast; 403 in an error toast | - |
| Main task Save; 409 | box closes silently (row 10); 409 inline, text kept | lost |
| Files and notes save, Add a note; 409 | toast "Files and notes saved" / "Added and picked"; 409 keeps the note | lost (note) |
| Script: Let Pip write it; 409 | "Getting ready to write"; 409 inline | - |
| Script: Copy a script, Paste a script, Put back a version; 409 | dialog spinner, toast; 409 in the dialog | copy returns, put back lost |
| Script: Save one part; 409 | "Saving…", part list closes to the script, toast; 409 off screen (row 9) | "Edit script" |
| Change the campaign's agent | row 13 | lost |
| Test call, delete a test call, save and remove a test number | "Calling you now. Open the call"; toast "Test call removed"; number becomes a pill | next row (1440) |
| People: Add people, mixed rows; 409 | four counted pills stay (row 31) | lost |
| People: Leave out, landlines, Put back; ticks; 403 | toast with counts; 403 toast | lost (put back) |
| Consent, Record this | the check goes (row 32) | lost |
| What it notes: Save, Accept a suggestion; 409 | "Saved"; row 29 | kept / lost |
| Call settings Save; 409 | "Saved"; 409 inline | kept |
| Integrations: switches, Customise, Put back to shared; 409 | rows 12, 14, 15 | mostly lost |
| Results: own spreadsheet | cannot finish without Google (row 17) | kept |
| Save alerts; 403 | "Saved" cut short (row 26); 403 inline | lost |
| Opt-out review confirmed | row 8 | lost |
| Call again on calls cut short | toast "Calling them now" | - |
| Improve: Keep this answer; 409 | row 16; 409 inline | lost |
| Improve: Teach an answer; 409 | "Saved" and toast "Answer taught"; 409 inline | kept |
| Improve: Fix this step | "Asked", then a line (row 18) | kept |
| Improve: Start the test; 409 | "Saving…"; 409 inline, 28 to 48px added | kept |
| Improve: Ring each retry at another time | switch fades, toast "Retries ring after the gap" | lost |
| Improve: best-time switch, Skip recent days | silent (row 36) | lost |
| WhatsApp follow-up: write it, turn on, turn off; 409 | "Asking Pip…"; "Turning on…" by the switch; dialog "Turning off…"; 409 in the dialog, Tab stays inside | lost |
| New line; 409 | "Starting…" until the line opens; 409 inline | lost |
| Line: Put it live; 409 | "Putting it live…", toast "The line is live" | lost |
| Line: Rename, Main task, Voice, Hours, Files, Notes, Script part, Alerts, Test; 409s | as campaigns, and row 5 | mostly lost |
| Line: Missed callers switch; 409 | switch fades, toast "Missed callers get a call back"; 409 right under it | lost |
| Line: Add a number, Archive; 409 | toast; rows 41, 42 | lost |
| Line: answer a question | "Answer saved / Your agents use it from their next call." | - |
| Forwarding guide, Save and show my codes; 403, 409 | the guide is replaced (row 1); refusals inline, answers kept | lost |
| Existing number: Change, Test again, Stop using; 409 | rows 2, 4, 38; 409s inline or in the dialog | lost / kept / lost |
| Buy a number; 409 | "… is yours" notice (row 37); 409 stays in the dialog | its Buy button |
| New number: certificate, My callers have it; 409 | "Certificate sent" toast; row 3; 409 inline | lost |
| Numbers: assign an agent, Release; 409 | "Saved"; row 19 | kept / lost |
| Confirm as a calling number; 409 | notice goes silently (row 20); 409 inline | lost |
| Calls at once: Add a line (added, sent to our team) | row 40 | kept |
| Save our number: switch, Change where it goes from; 409 | silent (row 21); 409 in the drawer, fields kept | lost / kept |
| Line protection: save, remove, turn on, apply, dismiss; 403, 409 | "Saved", toasts; row 43 | lost |
| Admin: archive, restore, delete a campaign; 409 | line above the list (row 44) | - |
| Admin: Record registration, Register template, Registrar approved, mark; 409 | rows 45, 46 | kept |

In every confirm dialog and drawer tried, Tab went round inside and Escape closed it and gave focus back.

## Faults

| # | Severity | Route / state / width | What is wrong (with the measured numbers) | Cause (file:line) | Smallest right fix | Shared? | Picture |
|---|---|---|---|---|---|---|---|
| 1 | A | /phone-number/existing-number, after "Save and show my codes", both widths | The guide vanishes the moment it saves. In its place: "Your existing number is set up / See your number". The codes to dial, "Test it" and "Done" are never seen, and the words are untrue: nothing has been dialled. Shown by letting the list refresh and by holding it back: the codes appear only when it is held back. | `C/phone-number/existing-number/ExistingNumberScreen.tsx:63`: the "has a line" branch wins as soon as `lib/api/forwarding.ts:89` refetches | Once the guide has started, keep it until Done is pressed | no | g-save, g-save-norefetch |
| 2 | A | /phone-number?section=existing, "Stop using this number", both | The dialog says "Also switch the forward off on your phone, or calls keep coming". On success the number, its codes and the promised toast "… removed" all go. The owner has no code left to switch the forward off, and calls keep being sent. | `C/phone-number/ExistingNumber.tsx:166-170, 313-323`: `remove.mutate`, and the card unmounts before the toast effect runs | Use `removeFeedback.run`, and show the switch-off code in the dialog before the red button | yes, cause S1 | x-stop |
| 3 | B | /phone-number, "Yes, they have it", both | The whole step goes with no word. The toast "Thank you. We will stop the old number." never appears. | `C/phone-number/NewNumber.tsx:263` and its `told.mutate(...)` in the dialog | `feedback.run` | yes, S1 | h-told |
| 4 | B | /phone-number?section=existing, Change, Save, both | The form closes with no word, and the one instruction that matters, "Then dial the new codes and test again.", closes with it. The codes fold stays shut. The pill says "Not tested" while below it a green "Working … The test call reached your agent." from the old set-up stays. Cancel can be pressed while it saves. | `C/phone-number/ExistingNumber.tsx:163, 240-290` | After saving, open the codes fold with that line above it; hide the old result; grey Cancel while saving | no | x-change |
| 5 | B | /inbound/[id], choosing another voice agent, both | The choice springs back to the old agent for the whole 3 s wait, with no waiting sign, so it looks refused. Then it changes and a toast says "Voice changed". | `C/inbound/InboundLineScreen.tsx:305-335`: the select shows the saved value only | Show the picked value while it saves, with "Saving…" beside it | no | l-voice |
| 6 | B | /campaigns, Pause on a row, both | The button ends with a tick and "Resumed" for 2 s while the row says Paused. It also grows from 107 to 118px. | `C/campaigns/CampaignsListScreen.tsx:765`: the success word is read from the already refreshed status | Fix the word when it is pressed | no | list-pause |
| 7 | B | /campaigns/[id], Stop campaign, start again, all three widths | Pressing Stop answers "Campaign paused / Calls not yet made wait until you resume." and starting again answers "Campaign resumed". The page has no Resume button, only Start and Stop. The button also says "Stopped", so one press gets two different words, and the header and dialog buttons both spin. | `C/campaigns/CampaignScreen.tsx:140-145` | "Campaign stopped / Start it again whenever you like." and "Campaign started"; one of toast or tick | no | c-stop, c-resume, c-stopW |
| 8 | B | /campaigns/[id], after confirming the opt-out review, both | It says "Reviewed 22 Dec, 10:30 am. You can resume now." but the button says Start campaign. The notice is still headed "Paused: too many people asked not to be called / Read what they said, then confirm below." with nothing left to confirm. | `C/campaigns/CampaignStateNotice.tsx:187-213` | When reviewed, change heading and line: "Reviewed. Press Start campaign to go on." | no | n-review |
| 9 | B | /campaigns/[id] Script and /inbound/[id], saving one part refused (409), both | The reason is drawn at the top of the Script fold, not by the Save just pressed. On a campaign its title is at y −8 of 900 and −144 of 812; on a line at 375, −64: off the screen. The button simply returns to "Save", so nothing seems to happen. (On a line at 1440 it shows at y 121 and pushes the pressed button down 94px.) | `C/campaigns/CampaignWorkspace.tsx:538`; `C/inbound/InboundLineScreen.tsx:586` | Show the refusal above the open part's buttons | no | t-edit409, l-edit409 |
| 10 | B | Campaign and line, "main task" Save, both | The box closes with no tick, toast or word. | `C/campaigns/CampaignWorkspace.tsx:219, 232`; `C/inbound/InboundLineScreen.tsx:348, 379` | Toast "Main task saved" and focus on Edit | no | t-task, l-task |
| 11 | B | /campaigns/[id], Stop repeating, both | Toast: "Schedule cancelled / It will not start on its own any more." while the campaign is still calling. The words belong to a cancelled start. | `C/campaigns/CampaignScreen.tsx:148-151` | "It will not repeat" for this action | no | c-unrepeat |
| 12 | B | Integrations, "Save for this campaign only", both | The drawer closes with no toast or tick. It also saved with its "Campaign name" empty while the field's own hint says "Must be an approved template.". | `C/campaigns/JobIntegrations.tsx:105, 216-219` | Toast "Saved for this campaign only"; check the field before saving | campaigns and lines | c-custom |
| 13 | B | /campaigns/[id], changing the campaign's agent, both | For the whole wait the old agent stays green and all cards fade, with no "Saving". Then the new one turns green with no word. | `C/campaigns/CampaignBoosters.tsx:624-660` | Mark the picked card at once, with a spinner on it | no | t-agent |
| 14 | B | Integrations switches (during and after the call), both | Every switch fades, the pressed one keeps its old position, and nothing is said when it is done. A refusal is printed under the whole list, off the screen at 375. | `C/campaigns/JobIntegrations.tsx:170, 200, 289` | Fade and mark only the pressed row; say the refusal in it | campaigns and lines | c-flip, c-flip409, j-result |
| 15 | B | Integrations, Put back to shared, both | Pressing one row shows "Putting back…" on every changed row (three at y 490, 579, 688). | `C/campaigns/JobIntegrations.tsx:154`: one status for all rows | Show it only where the id matches, as `LeaveOut.tsx:151` does | campaigns and lines | c-putback |
| 16 | B | /campaigns/[id] Improve, "Keep this answer", both | It throws the owner to the Script tab at once. No word says it was kept; the line "Answer added to What your agents know" is never seen, and the questions still waiting are left on the other tab. | `C/campaigns/CampaignQuestions.tsx:111-115`; `C/campaigns/CampaignScreen.tsx:465` | Stay on Improve, show the line, link to the script | no | i-ans |
| 17 | B | Results, "Make the spreadsheet" with no Google account, 375 | "Connect Google Sheets first." appears below the drawer's visible part, so the press seems to do nothing. The button looks ready although "Connect Google" is greyed "Not available on your account yet": a dead end. | `C/campaigns/JobSheetDrawer.tsx:106` | Grey the button with that reason beside it | campaigns and lines | j-sheet |
| 18 | B | /campaigns/[id] Improve, after "Fix this step" or "Rewrite the opening", both | It says "Review it in Set up, under Script." There is no "Set up": the tab is called Script. It is plain text on a campaign but a link on a line. | `K/improve/AskPipFix.tsx:66`; tab names at `C/campaigns/CampaignScreen.tsx:94-111` | The same link, "Review it in Script" | no | o-fix |
| 19 | B | /phone-number, Release this number, both | "… is released. Its monthly charge has stopped." is wiped as soon as the list refreshes, with no toast. Before that it stands under a green "Ready" pill. | `C/phone-number/OwnNumbers.tsx:692-707`: the words live in the row that goes | Toast with those words | yes, S1 | p-release2 |
| 20 | B | /phone-number, Confirm this number, both | The notice disappears with no word; "Confirmed" is never seen. The page shrinks 150px at 1440 and 202px at 375. | `C/phone-number/CallingNumberConfirm.tsx:123` returns nothing once confirmed | Toast "… confirmed as a calling number" | yes, S1 | h-conf |
| 21 | B | /phone-number, "It's approved, use it", and the Save our number switch, both | The drawer closes with no word, on a change that decides whose WhatsApp callers hear from. "Saving…" is plain text on a pale grey button, no spinner. The switch also saves without a word. | `K/whatsapp/CallerMessages.tsx:389` (no toast), `:436-438` | Toast "Sent through … from now on"; use the shared button | no | h-where, h-save |
| 22 | C | Every screen here, both | After an action whose button goes, fades or is replaced, the keyboard falls to the page: the actions marked "lost" in the map. The next Tab starts at the top. | No one moves the focus on; checked on each action listed | One shared rule: focus the row, the next row or the section heading | yes, S2 | l-hours, q-add, c-stop |
| 23 | C | Every toast at 375 | The toast (351x66 at 12,12) covers the whole top bar, menu, search, live calls and bell, for 5 s. At 1440 it covers the last row's "Put back" and the foot Start campaign button. | `K/arc/feedback.tsx` and the toaster's place | Put it above the bottom bar on a phone; keep it off the foot buttons | yes, S3 | t-edit, q-land, k-ans |
| 24 | C | Buttons while they work: Pause, Restore, What it notes Save | The spinner stands beside the button's own icon, so two pictures at once (spinner and disk). | `K/arc/feedback.tsx` ActionButton | The spinner takes the icon's place | yes, S4 | list-pause, c-restore, t-notes, l-notes |
| 25 | C | Rename a campaign or line, all widths | The old name shows with a green "Saved" for about 650 ms before the new one. At 375 the status pill jumps a line. | `C/campaigns/CampaignScreen.tsx:154-156, 502` | Show the new name at once | no | c-rename, c-renameW, l-rename |
| 26 | C | Save alerts, campaign and line | The toast says only "Saved". The button's tick is cut off because the form is rebuilt. | `C/campaigns/JobAlerts.tsx:65, 93` | "Alerts saved"; do not rebuild the form | no | c-alerts, l-alerts |
| 27 | C | Start campaign refused (409), both | The reason shows twice, in the dialog and on the page behind, and both buttons say "Try again". The dialog grows 198 to 292px. On success the page button says "Launching" and "Launched" while the dialog says "Starting". | `C/campaigns/CampaignScreen.tsx:139` | Say it in the dialog only; one word, "Starting" and "Started" | no | c-start409, c-start-rules |
| 28 | C | Buttons whose waiting word is the same as before: What it notes, Call settings, Save alerts, Save answer, Remove backup phone, Dismiss, Customise, admin Register template and Registrar approved | They say "Save", "Remove" and so on beside a spinner, where others say "Saving…". | no `pendingLabel` on each | Give the shared button "Saving…" for a Save by default | yes, S4 | t-notes, l-notes, m-appr, c-custom |
| 29 | C | What it notes, Accept a suggested detail, both | "Accepting…" is bare text, no spinner. The button widens from 38 to about 47px, so "Why?" wraps and the rows jump at 375. No word when it is done and no Undo. | `K/leadFields/LeadSuggestions.tsx` (Row) | Use the shared button; toast "… added" with Undo | yes | l-sugg |
| 30 | C | /campaigns/[id], schedule a start, both | The card disappears. The toast says "Start scheduled" without the day or time, and "Starts 29 Dec, 11:00 am" is off the screen above. | `C/campaigns/CampaignScreen.tsx:147` | "Starts 29 Dec, 11:00 am" in the toast | no | c-sched |
| 31 | C | Add people, both | The old line "Added 4 rows from what you pasted." stays above "1,204 added · 312 already on the list …": two answers. "Added" on the button is never seen. A refusal is shown above the list, away from the button, and moves things 94px. | `C/campaigns/DraftPeople.tsx:122-150`; `C/campaigns/ContactEditor.tsx:95, 124` | Clear that line on success; show the refusal by the button | no | q-add, q-mixed, q-add409 |
| 32 | C | Checks, consent "Record this", both | "Recorded" is never seen. The page shrinks 1729 to 1189 at 1440 and 2567 to 1731 at 375, and at 375 the list that changed is above the screen. | `C/campaigns/ConsentProvenance.tsx:153`: the button goes with the check | Toast "Consent recorded" | yes, S1 | k-src |
| 33 | C | People left out, Put back, 375 | "Putting back" fills the 87px button. The spinner is squeezed to nothing and the words sit about 4px from the right edge against 12px on the left. (121px and right at 1440.) | `C/campaigns/LeaveOut.tsx:151` | Let the button grow, or say "Wait" | no | q-putback, z1.png |
| 34 | C | What it notes, Save, both | "You have unsaved changes." stays beside the spinner and beside "Saved". | `C/campaigns/CampaignNotes.tsx` (kept until the list is read again) | Hide it from the press on | campaigns and lines | t-notes, l-notes |
| 35 | C | /campaigns, archive or delete a draft | "You can restore it" in the dialog, but the toast has no Undo. A deleted draft is "Campaign deleted" from the list and "Draft deleted" from its page. | `C/campaigns/CampaignsListScreen.tsx:517, 602`; `C/campaigns/CampaignHeaderActions.tsx:65` | Undo in the archive toast; "Draft deleted" in both | no | list-archive, list-delete, c-delete |
| 36 | C | Improve and People, small switches: "Let Pip do this once it is clear", Skip recent days, list ticks | They save with no word, where the switches beside them say it in a toast. | `K/improve/BestHoursCard.tsx:44` for the first; the others not traced | One rule for switches | yes, S5 | w-on, n-skip, q-tick |
| 37 | C | /phone-number, after buying a number, both | "… is yours / ₹500 charged now, then monthly." stands above the city search, under the heading "Choose a number", and step 3 still says "Next step" in amber. Bought from low in a long list, the notice is off the screen (read in code) and there is no toast. | `C/phone-number/OwnNumbers.tsx:425-450` | Bring the notice into view; mark the step done | no | h-buy |
| 38 | C | Existing number, Test again, 1440 | The last result is taken away as soon as it is pressed, so the button jumps up 100px (y 856 to 756) and the red "Stop using this number" comes up to 39px from the finger. At 375 the page shrinks 168px. | `C/phone-number/ExistingNumber.tsx`, test part; exact line not confirmed | Keep the last result, faded, while it tests | also the guide | x-test |
| 39 | C | Script, "Let Pip write it"; failed draft, Dismiss | "Let Pip plan what callers might say" also turns to "Pip is planning…", which nobody pressed. Dismissing a failed draft says nothing. | cause not confirmed | Mark only the pressed button | no | t-gen, t-discardfail |
| 40 | C | /phone-number, Add a line when it goes to our team | Said three times: tick "Sent", toast "Sent to our team", and the line below. Then the button comes back ready to send again. | `C/phone-number/AddCallLine.tsx:22-60` | Keep the line only; grey the button while one is waiting | no | p-addline-q |
| 41 | C | /inbound/[id], add a number that another line had | "Number added" only. Nothing says the other line no longer has it. | `C/inbound/InboundLineScreen.tsx:798` | "Moved here from Front desk" | no | l-addnum |
| 42 | C | /inbound/[id], Archive | The dialog sits on "Done" for 1 to 3 s before the page moves. The toast has no Undo and does not say where to find it. | `C/inbound/InboundLineScreen.tsx:1070, 1105` | Close at once; Undo in the toast | no | l-archive |
| 43 | C | Line protection, both | Remove backup phone: "Removed" goes with the button when no number is left, and there is no toast (read in code). Apply and Turn back on: page button and dialog button spin together. | `C/settings/line-protection/LineProtectionScreen.tsx:172-187, 211, 334` | Toast "Backup phone removed"; spin the dialog's button only | yes, S1 | s-remove, s-apply, s-on |
| 44 | C | Admin, a client's Campaigns: archive, restore, delete | "January health camp Already archived." has nothing between the name and the sentence. The line is put above the list and pushes the rows down 46px (1440) and 68px (375). | `A/campaigns/CampaignsScreen.tsx:114-116` | A colon after the name; say it in the row or a toast | no | m-arch, m-rest, m-del |
| 45 | C | Admin, Record registration, both | "Recorded: entity registration …" is put above the form, so the pressed button drops 47px (1440) and 92px (375), where it is half hidden behind the foot. | `A/DltRegistrationPanel.tsx:91` | Put it under the button | no | m-dlt |
| 46 | C | A refused confirm (409): Yes, they have it; Turn it off; admin Archive it | The button returns to its own word, while other refused dialogs say "Try again". | `status` and `error` passed differently to ConfirmDialog; not traced for each | One rule in ConfirmDialog | yes, S4 | h-told409, w-off409, m-arch409 |
| 47 | C | Add a note, campaign | "Adding…" is bare text on a grey button, no spinner. | `C/campaigns/AddSource.tsx` | The shared button | yes, S4 | t-note |
| 48 | C | Edit campaign, both | Said twice: "Saved" on the button and toast "Changes saved", while the page is already leaving. | `C/campaigns/EditCampaignScreen.tsx:52` | Keep the toast only | no | e-edit |
| 49 | C | Toasts that name nothing: "Saved" after a script part, "Turned on" and "Turned off" after the WhatsApp switch (these two read in code) | Five seconds on, or read out alone, they do not say what was saved. A line's script says "Saved and live". | `C/campaigns/CampaignWorkspace.tsx:355`; `C/campaigns/CampaignBoosters.tsx:505` | "Script saved", "WhatsApp follow-up on" | no | t-edit |

Shared causes:
- **S1, the lost word** (2, 3, 19, 20, 32, 43): the success is told by a part of the page that the success itself removes. `feedback.run(...)` in `K/arc/feedback.tsx` raises the toast whatever happens to the page; `mutation.mutate(...)` with `successToast` does not. `K/callLines/AskForMoreLines.tsx` (about line 95) already explains and avoids it.
- **S2, focus falls to the page** (22). **S3, where the toast stands** (23). **S4, the shared button and dialog in their waiting and refused looks** (24, 28, 46, 47). **S5, switches: some speak, some do not** (14, 21, 36).

## Better, not broken

1. Stop, Pause, Archive and Turn off could carry Undo in the toast instead of a dialog first.
2. After Start campaign, say when the first calls go out.
3. After a script part is saved, stay in "Edit your script" so the next part can be opened, instead of closing all parts.
4. "Add people" could offer "Go to Checks" next to its counts.
5. After a number is confirmed, bought or moved, light its row for a moment.
6. In the forwarding guide, send the codes to the owner's phone, since they are dialled there.

## Not ours to change

- Server answers and refusal words; the ₹500 and other prices; the attestation and consent wording; Telugu text; AI and recording notices.
- Stop campaign greyed beside Start, Duplicate everywhere, the coloured folds and the old campaign look.
- What the sample gives back after a write: shorter script, old values, "Connect WhatsApp" after the switch.

## Not checked

- Pip's finished draft and keeping it part by part: the sample stays at "Getting ready to write".
- The WhatsApp switch's final look and its toast: the sample's answer turns the card into "Connect WhatsApp". Waiting, the dialog and the 409 were seen.
- "Start the test" once running, "Undo" and "Compare in practice" on the second opening.
- "Use one I have" in the spreadsheet drawer, and any connected Google account; "Try it" in Customise.
- "Add a file or note" does not exist on a line, so nothing to press there.
- Real calls, dialling a code, recordings, the microphone.
- The very first campaign screen; the trial and staff accounts; the menu and dragging on call-steps boxes.
- 1024 only for Stop, Rename, Save alerts and the Save our number switch: same as 1440.
- Screen readers, the dark palette, print, larger text, a real phone.
