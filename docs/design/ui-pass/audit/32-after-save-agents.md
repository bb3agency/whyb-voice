# After a save: the agent's page, the inbound script and Knowledge (32-after-save-agents)

Second round. App at localhost:3072, signed in as `paying+saves` and `trial+saves`, at 1440 and 375. Answers were held about 3 seconds to see the waiting face. Pictures are in `audit/tool2/32-after-save-agents/out/` as `<name>-<1wait|2done|3later|pN>-<width>.png`; the Picture column gives `<name>`. Code paths are under `apps/web/src/`: AG = `app/c/[slug]/agents/`, SEC = `AG/[agentId]/sections/`, KN = `app/c/[slug]/knowledge/`, IM = `components/improvement/`, LINE = `app/c/[slug]/inbound/InboundLineScreen.tsx`. Sample words ("Tool 1", "Note 2", "Someone since removed", "Agent mistake 1") are sample data. Nothing is stored, so a list that looks as before is not a fault.

## Map

"Lost" means keyboard focus fell to the page itself.

| Where | Action | While waiting | After it works | Focus after |
|---|---|---|---|---|
| Agents list | Delete… on a working agent, Switch it off | Red button spins, "Switching off…" | Dialog closes, toast "Asha switched off", row moves down | Back on ⋯ |
| Agents list | Delete… on a switched-off agent | Spins | Dialog closes, toast "Lakshmi deleted" | Lost |
| Agents list | Delete dialog, Tab and Escape | | Tab stays inside, Escape returns to ⋯ | Right |
| Agent header | Taking calls off, on | "Switching off…", "Switching on…" | Chip and side panel change, no toast | Lost |
| Agent header | Put it live | "Putting it live…" in the dialog and on the button behind | Dialog closes, small grey words | Lost |
| Agent header | Undo waiting changes | Spins in the dialog | Toast "Changes undone. Callers hear the same as before." | Back on ⋯ |
| Agent header | Get it ready (trial) | Spins | Toast "Ready to try in the chat", chip "On for test calls" | Lost |
| Agent header | Bring it back | Spins | Toast "Agent brought back, ready to try in the chat" | Lost |
| What it knows | Save answer; Not something we answer | Spins, fields greyed | Toast "Answer saved"; toast "Removed from the list" | Lost |
| What it knows | Undo our fix | "Undoing…" | "Undone" on the button 2 seconds | On the button |
| What it knows | Chat, Send | "The agent is answering…" | Answer appears, box clears | Lost |
| What it knows | Teach (How it should sound) | Spins, word stays "Teach" | "Taught" on the button and a toast | Lost |
| What it knows | Stop following a note (✕) | ✕ becomes a pale block | Toast "No longer followed" | Lost |
| What it knows | Test again | Replaced at once by "Testing your agent, Getting ready" | Bar and "Round 2 of 3" fill in by themselves | Lost |
| What it knows | Ring my phone (paying) | "Calling…" | A card under the button: "Placing the call. Your phone rings in a moment.", agent and time; the page keeps the card in view | On the button |
| What it knows | Write a test, Save test; Delete test | Spinner; "Deleting" | Toast "Test saved"; "Test deleted" | Lost; back on Delete |
| What it knows | Fixes after a test, Keep 3 facts | "Saving…", Not now greyed | A "Kept" box says what is live and what is left to review | Lost |
| Actions | Switch on an action | Switch pales | Green notice under the whole list | Lost |
| Actions | Switch off, with its dialog | "Switching off…" | Dialog closes, nothing said | Back on the switch |
| Actions | Use the shared ones | "Putting back…" on every row | Nothing said | On the button |
| Actions | Weather for callers | Switch pales | Nothing said | Lost |
| Actions | Run test in Details | "Running…" | "Ran", then the result under it | On the button |
| Actions | Details drawer, Tab and Escape | | Order right, Escape returns to Details | Right |
| Voice | Use this voice | "Saving…" | Toast "Voice saved", bar goes | Lost |
| Voice | How it sounds, Save | Spinner beside "Save" | "Saved" on the button and a line that stays | On the button |
| Voice | Hear it | "Getting it…" | "Playing" | On the button |
| Settings | Limit, pauses, hang up, greeting, quiet, filler words, for this agent and for all | "Saving…" | Editor closes, toast "Saved for this agent" or "Saved for all your agents" | Lost |
| Settings | Most one call can cost (Set limit) | "Saving…" | Form closes, nothing said | Lost |
| Settings | Give callers time | "Saving…" | "Done" on the button and a toast | Lost |
| Settings | Hand-over list, Save the list | Spinner, word stays | "Saved" for 2 seconds, then the bar goes | Lost |
| Settings | Remember callers, off | Switch pales | Nothing said | Lost |
| Settings | Typing and screen calls, on | Switch pales | A line appears above the switch and stays | Lost |
| Settings | Team alerts | "Saving…" | "Saved" on the button and a toast | On the button |
| Settings | How it works (model) | "Saving…" in the bar | Bar vanishes; a tick at the top of the panel | Lost |
| Settings | Name and purpose | "Saving…" | Toast "Changes saved" | Lost |
| Settings | Main language | "Saving…" | A notice at the top of the panel | Lost |
| Settings | Switch it off, in Delete | Word changes, no spinner | Toast "Switched off. You can delete it now." | Lost |
| Inbound line | Pip writes, from start to ready | Phases and lines arrive one by one with their times | "Waiting for you", Keep and Discard | Lost at the start, on the review at the end |
| Inbound line | Stop writing | "Stopping…" | The view vanishes | Lost |
| Inbound line | Keep; Discard | "Keeping…", "Discarding…" | Toast "Kept. The new script is live."; "Draft discarded. Your script is as it was." | Lost |
| Inbound line | Edit script, open a part, Save | "Saving…", Cancel greyed | Whole editor closes, toast "Saved and live" | On Edit script |
| Inbound line | A line needs fixing (422), Let Pip fix it | "Asking Pip…" | "Asked" and toast "Pip is fixing those lines. Review them in Script." | On the button |
| Inbound line | Rehearse, Send | "The agent is answering…" | Answer appears | Lost inside the drawer |
| Inbound line | Rehearse and What it is told, Tab and Escape | | Order right, Escape returns to the button | Right |
| Knowledge | Add service; add question and answer; add pinned fact | "Saving…" | "Added" for 2 seconds; the pinned form just closes | Dead button; lost |
| Knowledge | Pin a fact | Spinner beside "Pin" | The row leaves for the Pinned list above, nothing said | Lost |
| Knowledge | Edit fact, edit service | "Saving…" | Form closes, nothing said | Lost |
| Knowledge | Remove fact, remove service | Spinner beside "Remove" | Toast "Fact removed", "Removed" | On the button |
| Knowledge | Move a pinned fact up or down | Arrow spins | Row moves, focus goes with it | On the arrow; lost at the ends |
| Knowledge | Rename note | Spins | "Saved" by the name | Back on the name |
| Knowledge | Remove note; Undo; Put it back | "Removing…" | Toast with Undo; Undo says nothing; toast "Note 1 is back" | Back on the bin; lost |
| Knowledge | Send a file | Drop box pales, a progress row | Toast "Price list received. Reading every page now. See the list below." | On Photo or file |
| Knowledge | Save link | "Saving…" | "Saved" and toast "Link saved. Your agents get the page in a minute." | On the button |
| Knowledge | Yes, this is right | Spins | Panel closes, row says In use | Lost |
| Knowledge | Throw this away | Spins | Toast "Threw away what we read from Price list" | Lost |
| Knowledge | Remove file; Replace file; Read it again; Rename | Each spins | Toasts | Lost, except the ⋯ after Remove at 1440 |
| Knowledge | Staff may add | Switch pales | Nothing said | Lost |
| Company training | About the business | "Saving…" | Form closes, nothing said | Lost |
| Company training | Training words | "Saving…" | Toast "Saved. Every agent gets it now." | Lost |
| Company training | How to say names | "Saving…" | Buttons vanish, nothing said | Lost |
| Company training | Rewrite now | "Starting…" then "Rewriting…" | Chip "Pip is rewriting it" | On the button |
| Refusals | 403 and 409 on 26 of the above | | Reason in plain words beside the hand, typed words kept | On the button; lost after a switch |

## Faults

| # | Severity | Route / state / width | What is wrong (measured) | Cause (file:line) | Smallest right fix | Shared? | Picture |
|---|---|---|---|---|---|---|---|
| 1 | A | /inbound/<line>, Pip's draft, "Review part by part" | The screen says "Kept ones go to your draft, not live." and the button says "Add all 4 to my draft". Pressed, it saves the parts and puts them on live calls at once: the toast is "Saved and live". An owner who means to look again first has already changed what callers hear | `AG/[agentId]/script/ProposalReview.tsx:294,378-380` is worded for a campaign; `LINE:459` and `:519-523` save live | On a line say "Kept ones go live at once." and "Use all 4 on live calls" | Campaign and line share it | x-addall, w-part |
| 2 | B | Agent header, Put it live, both widths | The most important press on the page gets the weakest answer: the dialog closes and the button turns into one small grey line, "Live from the next call". No tick, no toast. At 375 the line runs to the very edge of the screen | `SEC/agentHeader.tsx:416`, `setDone` | Toast "Live from the next call", and a tick before the line | No | p-live |
| 3 | B | Every save that closes its own form, hides its own bar, or uses a switch, all widths | Keyboard focus falls to the page, so the next Tab starts at the top. Seen after most actions in the map (every "Lost") | Forms unmount; `components/console/saveBar.tsx`; `components/ui.tsx:185-235` really disables the switch while it saves | In the kit: a switch stays focusable while saving; a closing form gives focus back to the button that opened it | Yes, same as row 15 of 33 and row 1 of 31 | cap, voice, h-off |
| 4 | B | Settings, Most one call can cost, Set limit | The form just closes: no tick, no toast. The "Saved" face can never be seen because the form is gone. Its sisters beside it do toast | `AG/panels/delivery.tsx:130-205`, `successLabel` only | `successToast: "Saved for this agent"` | Same cause as 5, 6, 7 | cap |
| 5 | B | Knowledge: edit a fact, edit a service, add a pinned fact | The form closes and nothing says it was saved | `KN/WhatItKnows.tsx:518,584`; `KN/ProfileKnowledge.tsx:239,289` | Toast "Saved" and "Added" | Same as 4 | r-edf, s-offer, s-pinned |
| 6 | B | Company training, About the business | The form closes and nothing says it was saved, while Training right under it toasts | `KN/HowTheySpeak.tsx:100` | Toast "Saved. Every agent gets it now." | Same as 4 | s-about |
| 7 | B | Company training, How to say names | The words "Saved. Every agent says it this way now." are written but never appear: the form resets the save before it can be announced. The buttons vanish in silence | `KN/SaidNames.tsx:42,60-73`, `onSuccess: cancel` calls `save.reset()` | Use the kit's `run()`, or reset later | Same cause as rows 4 and 5 of 33 | s-names, t-name |
| 8 | B | Knowledge, Remove note, then Undo in the toast | Undo says nothing. "Note 1 is back" is written but never shows, since the row that owns it is gone | `KN/NotesList.tsx:112-117`, `restore.mutate` instead of `run` | `restoreFeedback.run(...)` | Same cause as 7 | s-rmnote |
| 9 | B | Knowledge, Remove note, then Undo | "3 scripts still say what you removed." stays at the top although the note is back. The owner is sent to change scripts that are right | `lib/api/stillInScripts.ts`; `useRestoreNote` in `lib/api/kb.ts` never clears it | Clear that note's scripts when it is put back | No | s-rmnote |
| 10 | B | Knowledge, any removal that is still in a script, both widths | The page jumps to the top by itself to show that notice (375: 1849 to 758; 1440: 543 to 0), so the owner loses the place in the list. Removing five facts means scrolling back five times | `KN/KnowledgeNotices.tsx:55-90` | Do not scroll; say it in the toast with a link, "3 scripts still say it" | No | r-rmf, n-rmfact, n-rmnote |
| 11 | B | /inbound/<line>, Pip has finished writing, both widths | The decision is below the screen: "Waiting for you", Keep and Discard stand at 911 to 1205 on a 900 screen, and at 1214 to 1359 on an 812 phone. All that shows is a grey "Review Pip's script below first." | `components/scriptDraft/ScriptDraftView.tsx:155-162` focuses it with `preventScroll` | Scroll the decision into view when it arrives, if the person has not scrolled away; or make Keep and Discard stick to the foot | Campaigns too | w-go |
| 12 | B | /inbound/<line>, after Keep or Discard, both widths | 440 to 640px of page disappears above the finger, so the person is left at "What callers will ask" or "What it notes" and never sees the new script | `LINE` ScriptSection: the live path does not do what `closeEditor` does | Bring the Script card into view, as `closeEditor` does | No | w-go, w-disc |
| 13 | B | /inbound/<line>, Stop writing | The whole view vanishes. The words "Stopped. Nothing was saved." exist but are never seen | `components/scriptDraft/ScriptDraftLive.tsx:65,90`, no `successToast`; the cancelled row in `ScriptDraftView.tsx` is unmounted | Toast "Stopped. Nothing was saved." | Campaigns too | w-stop |
| 14 | B | /inbound/<line>, Pip could not finish | "Pip's last try did not finish. See why below." with two "Try again" buttons one above the other, and, when the server gives no known reason, no reason below | `LINE:536`; `app/c/[slug]/campaigns/PipScriptStatus.tsx:109-129` | Drop the upper line and its button while the notice shows; always print one plain reason | Campaigns too | w-fail |
| 15 | B | Settings, How it works (model) | The bar vanishes and the only "Saved" tick is at the top of the panel, off the screen. At 1440 the cards jump 20px | `AG/AgentModel.tsx`, `components/modelTierSetting.tsx` | Toast "Saved", no tick at the top | Settings page too | model |
| 16 | B | Settings, main language changed | The answer is a notice at the top of the panel. It pushes the form down 61px, then 40 to 50px more when its buttons load. On a phone, lower in the form, it is off the screen and nothing seems to happen | `AG/AgentIdentity.tsx:81,353` | Toast "Saved" as for a name, and put the notice under the language box | No | ident2 |
| 17 | B | Agents list and header, agent switched off after 86 calls | The side panel says "Before its first call, 5 of 6 done", which is false | `SEC/whatItSays.tsx:376` decides from `working` only | Use "Still to set up" when the agent has made any call | No | h-off |
| 18 | B | Agents list, Delete… on a working agent | The owner asked to delete. After "Switch it off" the dialog closes and nothing offers Delete; the row also moves below Ravi | `AG/Roster.tsx:435-490` | Turn the dialog into "Delete Asha?" once it is off | No | l-off |
| 19 | B | Knowledge, rename a note, 375 | The name box is 45px wide: "ours" is all that shows of "Diwali hours" | `KN/NotesList.tsx`, InlineEdit in a row with Preview and the bin | On a phone give the box the full row while editing | InlineEdit | s-note, n-rename |
| 20 | B | Knowledge, rename in the file's drawer, 375 | The toast "Renamed" lies over the drawer's title, which is the thing that changed, and over its close button for 5 seconds. Its own ✕ then sits beside the drawer's | `components/arc/toast.tsx` top of screen on a phone; `KN/ReaderDrawer.tsx:74` | No toast in the drawer; "Saved" by the name, as in the notes list | Toasts over any phone drawer | s-upname |
| 21 | B | Knowledge, Add service and Add question and answer, both widths | The success is drawn as a failure: "✓ Added" on a greyed button with "Write the service." or "Write the question." beside it, though the last one was just added | `KN/ProfileKnowledge.tsx` FormButtons, `waitingFor` while the success face shows | Hold back the "Write the…" line and the grey for the 2 seconds; move focus to the first box | Any add-another form | s-svc, r-qa |
| 22 | B | Actions, switching an action on, both widths | The answer, "Setup 1 is on for Asha. For the campaigns and lines you have, switch it on there.", is printed under the last row of the list. With 6 rows it is 182px below the switch at 1440 and about 375px below at 375, behind the tab bar, and it is an instruction the owner needs | `AG/actions/Actions.tsx:288-292` | Put the notice in the row that was switched on, with a link to its lines | No | a-on |
| 23 | B | Actions, "Use the shared ones" | It throws away this agent's own settings with one press: no question, no Undo, and no word when it worked | `AG/actions/Actions.tsx:69-70,255-264` | Ask once, "Use the shared settings? Its own are removed."; toast "Now uses the shared settings" | No | a-own |
| 24 | C | Actions, "Use the shared ones", waiting | "Putting back…" with a spinner shows on every row with its own settings, not only the one pressed (3 rows seen) | `AG/actions/Actions.tsx:258`, one `dropOwn` for all rows | Compare `dropOwn.variables` with the row | No | a-own |
| 25 | B | Every refusal that a second press cannot cure (403, 409 "Already answered", "You have used today's test calls", "Nothing changed") | The button loses its own name and says "Try again", though trying again can only fail the same way | `components/arc/feedback.tsx:136` `retryCanCure` exists, and the shared save bar uses it (right on "That name is taken"), but none of the 50 other buttons in these areas pass it on | Let ActionButton read the error itself, so no screen has to pass it | Yes, same as row 8 of 31 and 22 of 33 | e-ring409, e-ans409, e-voice403, e-time403 |
| 26 | C | Confirm dialogs after a final refusal (403) | The red "Switch it off" and "Remove it" stay lit and pressable under the reason | ConfirmDialog in `components/ui.tsx` | Leave only the closing button when the server says it is final | Yes, same as row 21 of 33 | e-list403, e-aoff403 |
| 27 | C | Agent header, refusal of the switch, 375 | The reason is printed 80 to 100px below the switch, under "Try it", and pushes the page down 102 to 124px. The switch springs back with nothing beside it | `SEC/agentHeader.tsx`, notice after the buttons | Put the notice straight under the switch | No | e-off403, e-on409 |
| 28 | C | Questions, Save answer refused, both widths | The reason comes between the box and the button and pushes Save down 90px (1440) and 112px (375), under the tab bar on a phone | `IM/QuestionsToAnswer.tsx:325-345` | Print the reason after the buttons | No | e-ans409 |
| 29 | C | Test your agent, Test again refused (nothing changed), 375 | The button reads "Try again" at 711 to 755 and the reason is under it, behind the tab bar | `AG/[agentId]/test/TestSummary.tsx` | Scroll the reason into view, or put it above the button | No | t-same |
| 30 | C | Every one-line toast | The words sit high in the card: at 375 the card is 66px and the words are centred at about 23px, the ✕ at 31; at 1440 the card is 54px and the words about 4px high | `components/arc/toast.tsx`, `items-start` with the ✕ setting the height | Centre the row when there is no second line | Yes, same as row 28 of 31 | l-del, k-not, g-teach |
| 31 | C | Every toast at 375 | It covers the announcement and most of the top bar for 5 seconds. With Undo it is 142px tall | `components/arc/toast.tsx`, `top` on phones | Stand it above the tab bar, which is also near the hand | Yes | s-rmnote, n-file |
| 32 | C | Teach, Save link, Read it again, Give callers time, Team alerts, How it sounds | Success is said twice at once: on the button and in a toast (or in a line that stays) | `AG/panels/voiceNotes.tsx:30,100`; `KN/AddDocument.tsx:143,202`; `KN/ReaderDrawer.tsx:301-308`; `AG/panels/callHandling.tsx:89`; `AG/panels/teamAlerts.tsx:157,192`; `AG/panels/voiceTuning.tsx` | One of them: the button when it stays, the toast when it goes | Kit rule | g-teach, n-link, alerts, tune, time |
| 33 | C | "Save", "Save the list", "Teach", "Remove", "Send" while waiting | Only a spinner is added and the word stays; most others here say "Saving…". The same page has both | No `pendingLabel` in `AG/panels/voiceTuning.tsx`, `handover.tsx`, `voiceNotes.tsx`; `KN/WhatItKnows.tsx:701` | Give each its waiting word | Yes, same as row 23 of 31 | tune, hand-off, r-rmf |
| 34 | C | Hand-over, Save the list, waiting and refused | "Not saved yet." stays beside the spinner, and beside "Try again" | `AG/panels/handover.tsx:327` | Hide it while saving | No | hand-add, e-hand403 |
| 35 | C | Voice notes, ✕ pressed | The ✕ turns into a 104px wide pale block with a spinner, 8px past the panel's text edge. At rest the ✕ stands 35 to 45px in from the edge, since room is kept for hidden words | `AG/panels/voiceNotes.tsx`, ActionButton with words round an icon | The kit's icon button, 44 by 44 | ActionButton with only an icon | retire |
| 36 | C | Voice notes, when full | "Retire one to add another" uses a word that is on no button. Read in code | `AG/panels/voiceNotes.tsx`, also `:31` "Could not retire the note" | "Remove one to add another" | No | |
| 37 | C | Typing and screen calls, switched on | "Callers now get more time to answer." appears above the switch, pushes it down 34px at 375 under the finger, and stays | `AG/panels/callerScreen.tsx:45-49` | Print it under the switch | No | screen-on |
| 38 | C | Taking calls switch, Remember callers switch, 1440 | The switch moves while busy: about 19px left for Taking calls, 12px for Remember callers | The waiting words are added beside it, `SEC/agentHeader.tsx`, `AG/panels/callerContinuity.tsx` | Keep room for the words, or put them under | No | h-off, mem-off |
| 39 | C | Remember callers off, weather, staff may add, action off | Only the switch moves; no word that it was saved, while Taking calls and Give callers time do speak | `AG/panels/callerContinuity.tsx:64`; `AG/actions/PublicLookups.tsx`; `KN/permissions.tsx`; `AG/actions/Actions.tsx` | One rule for switches: a small "Saved" beside it for 2 seconds, in ToggleSwitch | Kit rule | mem-off, a-weather, n-staff, a-off |
| 40 | C | Settings, Delete, "Switch it off" | A plain button, not the kit's: no spinner, and it grows from 83 to 108px while waiting | `SEC/settingsTab.tsx:162` | Use ActionButton | No | s-off |
| 41 | C | Trial, Get it ready, 375 | A "Make a test call" link appears, wraps to its own row and pushes the tabs down 48px | `SEC/agentHeader.tsx` | Keep it in the row, or show it from the start | No | prep |
| 42 | C | How it sounds, saved | The line "Saved. The next call uses these." stays for good and makes the panel 28px taller | `AG/panels/voiceTuning.tsx` | Let the button say it | No | tune |
| 43 | C | Run test in an action's drawer | The green result bar touches the button: 0px between them. After it the button goes back to a plain "Run test", though it "Runs for real" | `AG/actions/TryIt.tsx` | 12px of room | No | a-test |
| 44 | C | Chat and Rehearse, after Send, both | The box and Send jump down when a question is sent (Rehearse 47px; the chat 85px at 1440 and 99px at 375, where it ends behind the tab bar) and again with the answer; and focus leaves the box, so the next question needs a tap first | `components/rehearse/RehearsePanel.tsx:160-185`, `IM/TryChat.tsx:175-195` | Put focus back in the box; in the drawer keep the box at the foot | The two chats | g-reh, k-chat |
| 45 | C | Chat and Rehearse, waiting | The question just sent stands in the chat and still in the box, so it looks unsent | `RehearsePanel.tsx:60`, `TryChat.tsx:69` clear only on success | Clear at once; put it back if it fails | The two chats | g-reh, k-chat |
| 46 | C | Undo our fix | It works and says "Undone" for 2 seconds, then the row looks as before with "Undo" still offered. By the code the chip should change to say the script is as it was; not provable on sample data | `IM/CallMistakes.tsx:194-200` | Hide Undo once undone | No | k-undo |
| 47 | C | Questions, "Not something we answer" | A question callers asked 6 times leaves the list with "Removed from the list" and no Undo. At 375 the page shrinks 444px | `IM/QuestionsToAnswer.tsx:264` | Undo in the toast. Needs a server call that does not exist today, so see "Not ours" | No | k-not |
| 48 | C | Agents list, agent deleted | "Lakshmi deleted" has no Undo, though Bring it back exists in "Deleted" | `AG/Roster.tsx` | Undo in the toast, using the same restore | No | l-del |
| 49 | C | Knowledge, Read it (waiting for a yes), 375 | Two filled green buttons together: "Hide what we read" and "Yes, this is right". "Throw this away" can still be pressed while Yes is being saved, and "Confirmed" can never be seen, since the panel closes | `KN/UploadList.tsx:293-390` | Hide… as a plain button; block the other while one saves; toast "Your agents use it now" | No | r-read |
| 50 | C | Knowledge, drawer: rename | "Cancel" looks live while the save runs. After it, focus is lost inside the drawer, and Escape then leaves it on the page, not on the file | `KN/ReaderDrawer.tsx:72-74,238` | Block Cancel; focus the name | No | s-upname |
| 51 | C | Knowledge, pinned facts, 1440 | When a row reaches the top or the end its arrow goes dead and focus is lost | `KN/WhatItKnows.tsx:391-489` | Move focus to the other arrow | No | r-last |
| 52 | C | Knowledge, Throw this away | "3 scripts still say what you removed." comes up for a file no agent ever used. The three are the sample's; that the screen would show them is not | `KN/KnowledgeNotices.tsx` | Say it only for things that were in use | No | r-throw |
| 53 | C | Knowledge, send a file | The toast says "See the list below", but the list is about 2,000px down at 375 and nothing leads there | `KN/AddDocument.tsx:54` | Make the toast's words a link to the list | No | n-file |
| 54 | C | Pip writing, the button and the first row | "Writing…" on the button and "Writing the script" just under it say one thing twice | `components/scriptDraft/ScriptDraftView.tsx` | Take the button away while Pip writes | Campaigns too | w-go |
| 55 | C | Pip writing, Stop writing | It moves down with every line that arrives, so it runs from the finger. It also stands 15px right of the lines (339 against 324 at 1440) | `components/scriptDraft/ScriptDraftView.tsx` | Put Stop beside the heading, which does not move | Campaigns too | w-stop |
| 56 | C | Review part by part, opened | It opens at the foot of the list with the first part above the screen. Three rules stand close together at the foot, two of them 16px apart | `AG/[agentId]/script/ProposalReview.tsx:367` and its frame | Start at the first part; keep one rule | Campaigns too | w-part |
| 57 | C | Company training, Rewrite now | The chip's second part starts with a small letter, "you asked". At 1440 the button jumps 192px up (790 to 598) as the notes above it go | `KN/HowTheySpeak.tsx` | "You asked for it"; keep the notes until the rewrite is done | No | s-rewrite |
| 58 | C | Put it live, waiting | Both the dialog's button and the page's own button behind it spin | `SEC/agentHeader.tsx:380-405` | Spin only the one pressed | Same as row 27 of 33 | p-live |
| 59 | C | Voice note box, 375 | The example is cut: "e.g. Speak a little slower, an" | `AG/panels/voiceNotes.tsx` | "e.g. Speak slower" | No | retire |
| 60 | B | Knowledge, Pin | The fact vanishes from under the finger and nothing says where it went. It is now in Pinned, higher up; the page moves by itself to hide the jump (375: 1799 to 1937), so at 375 the new place is off the screen | `KN/WhatItKnows.tsx:675-692`, only a button face that is gone with the row | Toast "Pinned. Agents always have it." | Same as 5 | r-pin |
| 61 | A | /inbound/<line>, a script part refused (403, 409, needs fixing), both widths | The reason is printed above "Edit your script", not by the part. On a lower part ("Stick to the steps") it lands off the screen, at -281 (1440) and -379 (375): the button spins, turns back to "Save", and nothing in view says the change was refused. On the first part it shows, but pushes the editor down 94 to 168px under the finger | `LINE:586-596` | Print it in the open part, over its Save | Campaigns too | m-lastpart, g-part409, g-part403 |
| 62 | C | Same | Here the button keeps the name "Save" after a refusal, where every other form says "Try again" | `AG/[agentId]/script/ScriptPartsEditor.tsx` | Keep the name everywhere (see 25) | No | g-part403 |
| 63 | C | /inbound/<line>, one part saved | The whole editor closes, though the owner opened a list of parts to change. For three parts: Edit script, open, Save, three times over | `LINE:462`, `closeEditor` on every save | Close only the part; leave the list open | Campaigns too | g-part |
| 64 | C | /inbound/<line>, "A line in the script needs fixing", after Let Pip fix it | The notice, the filled "Let Pip fix it" and Save look exactly as before once "Asked" fades, so it can be asked again. The toast says "Review them in Script" to a person who is in Script | `components/scriptChecks/ScriptNeedsFix.tsx` | Replace the notice with "Pip is fixing them" | Campaigns too | g-fix |
| 65 | C | Settings, Most one call can cost, refused, 375 | The reason stands between the present value and the box, touching the label "Seconds" (6px), and pushes the button to 815, below the screen | `AG/panels/delivery.tsx`, notice before the fields | Print it after the button | No | e-cap409 |
| 66 | C | Test your agent, after Keep facts, 375 | "These fixes are from before." stays above the green "Kept" box, about fixes that are no longer there | `AG/[agentId]/test/TestSummary.tsx:435` | Drop the line once they are kept | No | t-keep |
| 67 | C | Call, Ring my phone, while the call is being placed | "Ring my phone" is live again at once, over the card that says the phone rings in a moment. A second press places a second billed call | `SEC/tryIt.tsx:285-300`; only `can_call` and the number hold it | Hold it until the call on the card is over, "One call at a time" | No | k-ring |
| 68 | C | Test your agent, three buttons in a row, 375 | "Add practice callers" is wider than its button: 114px of words in 98px, 8px out on each side, over the border and against the button beside it | `AG/[agentId]/test/TestSummary.tsx:70`, `whitespace-nowrap` with `flex-1` | Let the row wrap: no `flex-1`, or one button to a line | No | t-keep, m-keep |

Counts: A 2, B 24, C 42. Total 68.

## Better, not broken

1. One rule for "it worked": said on the button when the button stays, in a toast when the form goes, beside the switch for a switch. That one rule answers rows 4 to 8, 15, 32, 39 and 60.
2. Let ActionButton toast its own success word when it is taken away before it could show it. No screen could then be silent by mistake.
3. After "Put it live", offer "Try it" beside the words, since that is the next thing an owner does.
4. After a file is sent, keep its row under the drop box until it is read, so the owner watches one place.
5. "Kept. The new script is live." could carry "Rehearse", so the owner hears the new script at once.
6. After an answer is saved, open the next question by itself; 15 wait, and each needs a press on Answer first.
7. While Pip writes, a phone could hold the phase and Stop in one line at the foot of the screen.

## Not ours to change

- Row 47: a question that is not answered cannot be brought back; the server has no call for it. Undo needs the server first, or a question before the press.
- "Reload the page, then make your change again." and the other words in the refusals come from the server (here, from the sample answers).
- What the server says after Put it live decides between "Live from the next call" and "Saved; callers hear it once it is on". The second was seen on a live agent because the sample answers so.
- "Asha rings you from +91 80000 00010" and "It rings from +91 90000 00010" differ in the sample data only.
- The campaign script has the same Pip views (rows 1, 11, 13, 14, 54 to 56, 61, 63, 64), and keeps its folds and old look; only the behaviour above would change there.

## Not checked

- 1024 wide: not run after a save.
- Trial test call: the sample trial shows "Test calls open once you add credit", so the call form is not there.
- `staff+saves` on these pages.
- "Mark as wrong" on a test answer, and the Remember callers statement with its tick.
- Put back the script from before Pip, and putting back an older version: greyed in the sample ("This is already your version.").
- "Need more? Ask us." on lines; the campaign's own Script tab.
- Hand-over: Save after adding a person at 1440 (seen at 375).
- Whether lists, chips and the "Undone" row change for real once the server stores a save.
- Screen reader speech: only the live text in the page was read, not heard.
