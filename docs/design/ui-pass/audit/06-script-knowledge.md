# Script, test and knowledge (06-script-knowledge)

Short names used below, all under `apps/web/src/`:
**KN** = `app/c/[slug]/knowledge/`, **AG** = `app/c/[slug]/agents/[agentId]/`, **CA** = `app/c/[slug]/campaigns/`, **IL** = `app/c/[slug]/inbound/InboundLineScreen.tsx`, **IM** = `components/improvement/`, **C** = `components/`.
Pictures are in `audit/shots/`. Sizes are CSS pixels, read from the page or off the picture. "Seen" means seen in a picture; "by code" means read, not seen.

## Which look the three addresses wear

| Address | What it really is | Look | Written down? | What converting would take |
|---|---|---|---|---|
| `/agents/<id>/script` | A server redirect (`AG/script/page.tsx` through `AG/tabRedirect.ts`) to `/agents/<id>?section=overview`, "What it says". It draws nothing | The WHYB look, from the page it lands on (`/c/*/agents/*`, `lib/look.ts:27`) | Yes: `docs/design/redesign-whyb/map/agents.md` §0.1 and §4 ("Nothing to restyle on either address; both must keep redirecting"), `docs/design/redesign-2026-11-28/PLAN.md:80` | Nothing. Listing it in CONVERTED has no effect. Keep the redirect |
| `/agents/<id>/test` | The same, to `?section=training`, "What it knows" (tests are the "Test your agent" fold there) | The same | Yes, the same places | Nothing |
| `/agents/new` | A real screen with no entry of its own | The WHYB look, but by accident: `new` matches the `*` in `/c/*/agents/*` (`look.ts:27`) | **No** | One explicit line or comment in `look.ts`, so a later change to that pattern does not drop it. The screen is another area's |

The script itself is written, checked and rehearsed in two other places: `/inbound/<line>` (WHYB look, but its sections are the campaigns' coloured folds) and `/campaigns/<id>?tab=script` (LEFT_ALONE, old look on purpose).

## Map

### /c/sri-clinic/knowledge, "What your agents know"
For: seeing, adding and correcting everything every agent may tell a caller. Main action: "Teach this".
Files: `KN/KnowledgeScreen.tsx`; side column `AddArea.tsx`, `TeachBox.tsx`, `AddDocument.tsx`, `ProfileKnowledge.tsx` (service and question forms), `permissions.tsx` (staff switch); tabs `WhatItKnows.tsx`, `ProfileKnowledge.tsx`, `UploadList.tsx`, `uploadCopy.ts`, `NotesList.tsx`, `ReaderDrawer.tsx`, `FileContents.tsx`, `CallInstructions.tsx`, `KnowledgeNotices.tsx`, `HowTheySpeak.tsx`, `SaidNames.tsx`; `IM/QuestionsToAnswer.tsx`.

| Opens from | What |
|---|---|
| "Teach your agents", five pills | Type or say it, Service and price, Question and answer, Photo or file, Website link |
| Teach this | "Check these" review list (tick, edit, Save N facts, Discard); offer to add a service after a note |
| Tabs | What they know; Questions to answer (`?tab=questions`, `?question=`); Company training (`?tab=training`) |
| ⓘ on each section | Popover |
| "Add a pinned fact"; Edit on a fact, service or question | Forms inside the section |
| File or link name, or ⋯ on the row | Reader drawer; menu: rename, send again, download, remove |
| Remove on a file or a note | Confirm dialog. A fact, service or question has none (fault 1) |
| Show what it learned / Show call instructions / Read it and confirm | Folds in the row; the last has "Yes, this is right" and "Throw this away" |
| Removed notes | Fold with Put back |
| Answer / Review answer | Inline form; "Not something we answer" opens a reason form |

States looked at at 1440 and 375: full, long words, first use, loading, failed read, staff, viewing as, search with and without a match, save failed, every upload state in `uploadCopy.ts` (sending, being read, could not read, refused, check what we read, going live, in use, page changed).

### "Test your agent" and "Facts and answers", on `/agents/<id>?section=training`
For: running the callers' questions past the agent and fixing what it gets wrong. Main action: "Run the tests", then "Fix N with Pip".
Files: `AG/sections/training.tsx:239,298`, `AG/sections/knownFacts.tsx`, `AG/sections/tryIt.tsx`, `AG/test/*` (TestSection, TestSummary, TestResults, TestConversation, HolderPicker, testCopy), `AG/script/ImprovementReview.tsx`, `IM/SavedTests.tsx`, `IM/TryChat.tsx`, `IM/MakeCallTest.tsx`, `IM/CallMistakes.tsx`.
Opens: "How this works" popover; "Why?"; "See the chat" (chat 1 to 3); "Write a test" form; delete-test dialog; the line or campaign picker.
States: never run, running, finished, did not finish, fixes ready, no script yet.

### "Put it live", in the header of `/agents/<id>`
`AG/sections/agentHeader.tsx` (`PutLiveButton`), `AG/script/PutLive.tsx`, `AG/script/PromoWarning.tsx`. Dialog "Put the waiting changes live?" (sheet on a phone). States: waiting, dialog open, failed.

### The script section, on `/inbound/<line>` (and the campaign workspace)
For: having Pip write the script, or editing it part by part.
Files: `IL:560-700`, `CA/PipGenerateBand.tsx`, `CA/PipScriptStatus.tsx`, `CA/ScriptVersions.tsx`, `CA/CampaignWorkspace.tsx:685` (ScriptSummary), `AG/script/ScriptPartsEditor.tsx`, `ProposalEditors.tsx`, `StepExamplesEditor.tsx`, `GeneratePart.tsx`, `ProposalReview.tsx`, `C/scriptChecks/*`, `C/scriptDraft/*`, `C/rehearse/*`.
Opens: Edit script (parts list, one part open at a time); Rehearse drawer; "What it is told" drawer; Put back the script from before Pip (dialog); Versions (dialog); Pip's suggested changes (tick, Review, Why?, Add all, Discard).
States: script saved, no script, Pip writing, draft ready, a change open in the review, Pip failed, changed elsewhere, needs a fix, staff, viewing as.

### "Need more? Ask us."
`C/callLines/AskForMoreLines.tsx`, used only by `app/c/[slug]/phone-number/ExistingNumber.tsx:137`. Dialog: how many, a note, Cancel, Send. By code only (see Not checked).

## Faults

Rows 1 to 24 are the ones to do first. Every row names each place the fault was seen.

| # | Severity | Route / state / width | What is wrong (with the measured numbers) | Cause (file:line) | Smallest right fix | Shared? | Picture |
|---|---|---|---|---|---|---|---|
| 1 | B | /knowledge, any, all widths: a fact, a pinned fact, a service, a common question | Remove deletes at once: no question, no Undo, 6px from Pin. A removed file or note does ask. The kit's own rule asks for one or the other (`KIT.md:354`) | `KN/WhatItKnows.tsx:586,703`; `KN/ProfileKnowledge.tsx:241,291` | Undo in the "Removed" toast, or `ConfirmDialog`, the same on all four | No | 06-rmfact-1440 |
| 2 | B | /knowledge, pinned facts, 1440 | Five equal buttons (up, down, Edit, Unpin, Remove, 102 to 105px each) take 537px, so the fact gets 134px: two or three words a line, seven lines for one rule | `KN/WhatItKnows.tsx:470-499,683-706`; `ActionButton` keeps the width of its longest word, `C/arc/feedback.tsx:427` | Fact on its own line, arrows at icon size, the rest in a ⋯ menu | Yes: ActionButton | 06-rich-1440, 06-pinform-1440 |
| 3 | B | /knowledge, facts, 375 | Edit and Pin on one line, Remove alone under them (103+6+105+6+104 = 324 in 309). A pinned fact has three button rows, about 150px of buttons | Same as 2 | Same as 2 | Yes: ActionButton | 06-rich-375, 06-notesr-375 |
| 4 | B | /knowledge, reads failed, all widths | Four identical red notices that do not say what failed. Each says "Try again in a minute" with no button beside it | No `what`: `KN/WhatItKnows.tsx:189,191,262`, `KnowledgeScreen.tsx:98`, `TeachBox.tsx:251`, `permissions.tsx:36`. The kit hides the retry when `what` is missing and the problem is not marked retryable (`C/ui.tsx` ~1000-1035) | Pass `what` everywhere. The other sites are in row 25 | Yes: ProblemNotice | 06-know-broken-1440 |
| 5 | B | /knowledge, all tabs, 375 | The Teach card is 720px tall and comes before the tabs, so a link to `?tab=questions` or `?tab=training` opens about 990px above what it points to | `KN/KnowledgeScreen.tsx:108-119` | On a phone, tabs first and Teach as one button that opens it; or scroll to the tabs when the address names one | No | 06-train-375 |
| 6 | B | /knowledge, staff who cannot add, 375 | The same card comes first, all of it dead | As 5 | For someone who cannot add, one sentence in place of the form | No | 06-know-staff-375 |
| 7 | B | /knowledge, tabs, 375 | "Company training" is cut to "Cc". Opened by `?tab=training`, the chosen tab is still off the edge: only 16px of its underline shows | `C/interior/tabs.tsx`: nothing scrolls the chosen tab into view | Scroll the chosen tab into view on load and on change | Yes: Tabs | 06-train-375 |
| 8 | B | /inbound/<line>, save refused, all widths | The refusal is drawn above the whole editor, not at the part being saved: about 600px above Save at 375, off the screen. Save stays filled and pressable, so nothing seems to happen | `IL:585-597` | Show it in the open part, by its Save; or scroll to it | Same pattern: `CA/CampaignWorkspace.tsx:540` | 06-lschg-375, 06-lsfix-375 |
| 9 | B | /inbound/<line>, Pip failed, all widths | Two filled "Try again" buttons for one thing in one section | `IL:571-581` relabels the band; `IL:627` PipFailed has its own | Keep the one in PipFailed; the band keeps its own word, unfilled | Yes: PipGenerateBand, PipFailed | 06-lsfail-1440 |
| 10 | B | /inbound/<line>, "A line needs fixing", all widths | Three filled buttons at once: Let Pip write it, Let Pip fix it, Save | `C/scriptChecks/ScriptNeedsFix.tsx`; `IL:571` | Fill only "Let Pip fix it" while it shows | Yes: ScriptNeedsFix, PipGenerateBand | 06-lsfix-375 |
| 11 | B | /inbound/<line>, a step with examples, all widths | Shows a code to the owner: "In te-IN. Each one a little different." | `AG/script/ProposalEditors.tsx:421` falls back to the raw tag for a language the line no longer speaks; shown by `StepExamplesEditor.tsx:103,150` | Name it with the shared language-name helper that `CA/ScenarioFlow.tsx:1821` uses | Yes: StepExamplesEditor | 06-lspart-375, 06-lspart-1440 |
| 12 | B | /inbound/<line>, Quick facts open, 375 | The bin has a column of its own, so every box is 192px in a 375 screen; "How much is a root canal?" is cut at "ca" | `AG/script/ProposalEditors.tsx:200,221,319,353` (row flex, 44px bin) | Bin on the label's line; boxes full width | Yes: all four lists there | 06-lsfacts-375 |
| 13 | B | /agents/<id>, What it knows, test results, 375 | "Add answer" and "See the chat" fill their buttons: 2 to 3px of air at the sides where 12px is the kit's | `AG/test/TestResults.tsx:101` `flex-1 … whitespace-nowrap` with four controls in a row | Let the row wrap, or move See the chat beside Why? | No | 06-tdone-375 |
| 14 | B | "Fix N with Pip", all widths | Pip's mark is lost on the filled button: green trail and outline on the same green, so only a pale dot shows, floating off centre | `C/illustration/pip.tsx` colours are fixed to `--brand`, `--brand-strong`; used filled at `AG/test/TestSummary.tsx:345` | A light version of the mark for filled buttons | Yes: PipMark | 06-tdone-1440, 06-tdone-375 |
| 15 | B | /knowledge, Teach pills, 1024 and 1440 | The five ways fall into four ragged rows in the 372px column (one, one, one, two) | `KN/AddArea.tsx:100` keys on the window width, not on its own | A two-column grid inside the card at every width | No | 06-know-1440 |
| 16 | B | /knowledge, an upload "Could not be added", a link "Agents couldn't read it", all widths | The reason is printed twice, one under the other | `KN/uploadCopy.ts:120` makes it the meaning; `KN/UploadList.tsx:166` prints it again | Print it once | No | 06-rich-1440 |
| 17 | B | /knowledge, failed read, first use, loading, no search match | Words, buttons and skeletons sit on the bare page, not in a panel, unlike every other section; the no-match block has 60px of nothing under it | `KN/WhatItKnows.tsx:109,155` and the no-match block; `ProfileKnowledge.tsx:98,102,554`; `KnowledgeNotices.tsx:24` | Put each in a `Panel` | EmptyState has no panel of its own | 06-know-broken-1440, 06-know-empty-1440, 06-mean-1440 |
| 18 | B | /knowledge, five ways to add, empty submit | Three behaviours. Service and Question: "Add" is grey with words beside it. Teach this: press it, then a red line. Save link: press it, then a red line under the button | `KN/ProfileKnowledge.tsx` forms; `TeachBox.tsx`; `AddDocument.tsx:198-213` | One way: enabled button, message under the field | No | 06-linkno-375, 06-teachempty-375 |
| 19 | B | /knowledge, Website link, empty address | The message appears under Save link, not under the address | `KN/AddDocument.tsx` AddLink: `valid.error("url")` after the button's row | Move it under the field | No | 06-linkno-375 |
| 20 | B | /agents/<id>, header, changes waiting | The "Changes waiting to go live" notice comes from one read, the Put it live button from another. If that one fails or disagrees, the notice shows with no button and no reason. Also, the notice does not say where the button is | `AG/sections/agentHeader.tsx` PutLiveButton returns null with no `/script` data. Two reads by code; notice without button seen | Put the button in the notice, or show a failed read there | No | 06-pendhead-1440, 06-pendhead-375 |
| 21 | B | /inbound/<line>, "Stick to the steps", all widths | The chosen radio is the browser's own blue (by eye, not measured); every other ticked control is green | `AG/script/ProposalEditors.tsx:272,306` have no accent colour and `globals.css` sets none | One `accent-color` rule for checkbox and radio in `globals.css` | Yes: every bare radio or checkbox | 06-lssteps-375, 06-lssteps-1440 |
| 22 | B | /inbound/<line>, a script exists, all widths | "Let Pip write it" stays the only filled button and the loudest thing in the section when the owner most likely came to edit | `CA/PipGenerateBand.tsx`; `IL:571` | Unfilled "Write it again" once a script exists | Yes: PipGenerateBand | 06-ls-1440 |
| 23 | B | Every row where a box sits beside a button | The box is 4px lower and the row is out of line: chat 35 beside Send 39 (44 beside 48 on a phone), in Try it and Rehearse. The rule meant to cancel the box's top margin never wins | `FIELD` has `mt-1` (`C/ui.tsx:1194`); `mt-0` is earlier in the stylesheet, so `${FIELD} mt-0` still has 4px. Confirmed in the built CSS: `.mt-0` at 34105, `.mt-1` at 34249 | Take `mt-1` out of FIELD, or use `mt-0!`. Every site is listed under this table | Yes: FIELD | 06-timp-1440, 06-lsreh-1440 |
| 24 | B | /knowledge, saving a "staff may add" change that failed, 375 | The notice opens under the switch behind the bottom bar | `KN/permissions.tsx:54`. Position seen; scrolling reaches it | Say it in a toast as well, or bring it into view | No | 06-swap-375 |
| 25 | C | The rest of row 4 | Notices that never say what failed | `KN/AddDocument.tsx:98,213`, `HowTheySpeak.tsx:153,233`, `NotesList.tsx:266`, `ProfileKnowledge.tsx:124,219,483,537`, `ReaderDrawer.tsx:231,291`, `SaidNames.tsx:154`, `TeachBox.tsx:214,312,313`, `UploadList.tsx:226,353`, `WhatItKnows.tsx:427,560,713`, `permissions.tsx:54`; `IM/CallMistakes.tsx:215`, `MakeCallTest.tsx:66,132,133`, `QuestionsToAnswer.tsx:101,329,335,382`, `SavedTests.tsx:206`, `TryChat.tsx:97,164`; `AG/test/TestSection.tsx:181,223,239`; `AG/script/ImprovementReview.tsx:195-197`, `PutLive.tsx:95`; `C/rehearse/RehearsePanel.tsx:150`, `ToldView.tsx:16`; `C/callLines/AskForMoreLines.tsx:157` | `what` on each read. For a save, only where the button is not beside it | Yes: ProblemNotice | none |
| 26 | C | Small filled button beside a small outlined one | 28 beside 30px (37 beside 35 in the large size). Seen: Save and Cancel in every script part; Save test; Save 3 facts and Discard; Add all 4 to my draft and Discard; Keep 1 fact and Not now; Yes, this is right and Throw this away; Let Pip fix it and Show me; Try again and Dismiss; Update and Cancel; Fix 2 with Pip (37) and Test again (30) | `C/ui.tsx:1275` has no border, `:1277` has one | A clear border on the filled one | Yes: button classes | 06-lsopen-1440, 06-tdone-1440 |
| 27 | C | Questions to answer, answer form, all widths | "Save answer" 28 beside "Say it" 35 and "Cancel" 30: three heights and two word sizes in one row; Cancel drops to its own row at 375 | `IM/QuestionsToAnswer.tsx` form buttons | One button size | No | 06-qans-375, 06-qdis-375 |
| 28 | C | Try it, the call test number, 1440 | Number box 35 beside "Call me" 30 | Inbound line's test-call row; `C/ui.tsx:1213` beside the small button | One size | Yes: FIELD_INLINE with small buttons | 06-ls-1440 |
| 29 | C | /knowledge, file and link rows, 375 | The name is pushed down 11px (44px tall) while the icon stays at the top, so icon and name are out of line | `KN/UploadList.tsx:101,108` `touch:min-h-11` | Centre the icon on the name, as the notes row does | No | 06-notesr-375 |
| 30 | C | /knowledge, rows in general | Three patterns for the same act on one page: files use ⋯, notes use Preview and a bin, facts use three buttons | `KN/UploadList.tsx`, `NotesList.tsx`, `WhatItKnows.tsx` | ⋯ on all | RowMenu exists | 06-rich-1440 |
| 31 | C | /knowledge, a photo or file waiting for the owner | A spinner turns on "Checked by you", as if we were working, while we wait for them | `KN/uploadCopy.ts` uploadSteps (id `checked`); `TaskSteps` has no waiting-on-you mark | A still mark for that step | Yes: TaskSteps | 06-confirmocr-1440 |
| 32 | C | /knowledge, moving files | The step list adds about 110px to each moving row, and three files fill a phone screen | As above; `KN/UploadList.tsx` TaskSteps | One line, "Read, now going to your agents", steps on tap | Yes: TaskSteps | 06-rich-375 |
| 33 | C | /knowledge, a file's drawer | The same fact twice: "Your agents use this." and "Your agents use this on calls and in their scripts." | `KN/ReaderDrawer.tsx` | Keep one | No | 06-reader-1440 |
| 34 | C | /knowledge, a file's drawer with call instructions | A box repeats the whole file name already in the title, and holds another ruled block with "See them" and "Show" | `KN/CallInstructions.tsx` in `ReaderDrawer.tsx` | "1 call instruction", no inner box | No | 06-reader-1440 |
| 35 | C | /knowledge, a file's drawer, 375 | Four foot buttons wrap; Remove is alone on a second row and the foot is about 120px | `KN/ReaderDrawer.tsx` foot | Two buttons and a ⋯ | No | 06-reader-375 |
| 36 | C | /knowledge, editing a pinned fact | Placeholders only ("What callers ask (optional)"), gone once you type; the Add form has labels above | `KN/WhatItKnows.tsx:617-645` | Use the Add form's labels | No | 06-factedit-1440 |
| 37 | C | /knowledge, section links, 375 | "Business details" sits under the title in About your business and Common questions, and to the right in What you offer | `Section` action wraps by the title's length | Always under, or always right, on a phone | Yes: Section | 06-rmfact-375 |
| 38 | C | Folds in Company training, all widths | The title starts 24px in, the body and the hint on the chevron's edge, against "words begin on the heading's left edge" | `foldPanel.tsx` (chevron 16 + gap 8) | Chevron at the right, as in Disclosure | Yes: FoldPanel | 06-train-1440, 06-train-375 |
| 39 | C | Fold rows "Facts and answers", "Test your agent" | The title is 28px in, the body below starts at 0 | `C/ui.tsx:365` | As 38 | Yes: Disclosure row | 06-tdone-1440 |
| 40 | C | Folds in Company training, 375 | The ⓘ is at a different place on each fold (x 330, 264, 310), pushed by "Version 1" or "3" | `foldPanel.tsx` header end | ⓘ right after the title | Yes: FoldPanel | 06-train-375 |
| 41 | C | Folds in Company training, 1440 | The hint sits about 4px lower than its title (239 beside 243). Measured on boxes, not on the letters | `foldPanel.tsx` header row; cause not confirmed | Line them on the baseline | Yes: FoldPanel | 06-train-1440 |
| 42 | C | Three fold styles on two screens | Chevron left (FoldPanel, Disclosure row), "Show" and chevron right (Removed notes, Looks up 30 facts), bare chevron ("OK 1 test") | `foldPanel.tsx`; `C/ui.tsx`; `AG/test/TestResults.tsx:134` | One fold | Yes | 06-tfacts-1440, 06-notesr-1440 |
| 43 | C | /knowledge, Removed notes | A bordered box inside a panel | `KN/NotesList.tsx:224` Disclosure, default style | The row style | Yes: Disclosure | 06-notesr-1440 |
| 44 | C | /knowledge?tab=questions | The count is said three times: under the title, on the tab, in the badge | `KN/KnowledgeScreen.tsx`; `IM/QuestionsToAnswer.tsx` | Drop the badge here | No | 06-know-questions-1440 |
| 45 | C | /knowledge, staff | The same refusal up to three times, and "No approval needed. You never wait for us." to someone who cannot add | `KN/AddArea.tsx`, `permissions.tsx`, tabs | Say it once; hide the approval line | No | 06-know-staff-1440 |
| 46 | C | /knowledge?tab=training | "your first agent, knowledge changed, business details changed": a lower-case list with no sentence | `KN/HowTheySpeak.tsx:196,336,351` | "Because: …" with a capital | No | 06-train-375 |
| 47 | C | /knowledge, first panel, 375 | The small links ("3 from business details", "1 web page") are 44px tall with a gap, so two rows of 13px words stand 48px apart | `KN/WhatItKnows.tsx` tally | Smaller row gap | No | 06-pinform-375 |
| 48 | C | Every search box, 375 | "Search" is 12px, the smallest words on the screen, in a box whose typed words are 16px, so the text jumps | `C/arc/search-field.tsx:138` `max-sm:placeholder:text-[12px]` | Remove that class | Yes: SearchField | 06-pinform-375 |
| 49 | C | /knowledge, Pinned facts with nothing pinned | "Nothing pinned yet." is 4px under the last orange sentence and reads as part of it | `KN/WhatItKnows.tsx` pinned section | The section's normal gap | No | 06-offer-1440 |
| 50 | C | /knowledge, Pinned facts, 375 | The orange sentences are 48px apart, so three short lines take 140px | Links 44px tall inside the sentence | Row gap, or one sentence naming all agents | No | 06-mean-375 |
| 51 | C | /knowledge, search | "Nothing matches your search." is followed by the whole Pinned facts section, so it looks as if something matched | `KN/WhatItKnows.tsx:223-232` draws it whatever the search | Hide a section with no match while searching | No | 06-mean-1440 |
| 52 | C | /knowledge, Links | The only section of its kind with no ⓘ | `KN/WhatItKnows.tsx` Links | Add one or drop the others | No | 06-notesr-1440 |
| 53 | C | /knowledge, Links | A web page wears the file icon | `KN/UploadList.tsx` icon choice | The link icon | No | 06-notesr-1440 |
| 54 | C | /knowledge, Photo or file | A server refusal is above the drop box and does not name the file; too big or empty is under it | `KN/AddDocument.tsx:98`; `C/fileDrop.tsx` | One place, with the file's name | Yes: FileDrop | 06-fileno-375, 06-filebig-375 |
| 55 | C | /knowledge, sending a file | "Sending ok.txt — 0%" uses a long dash | `C/fileDrop.tsx:179` | "Sending ok.txt, 0%" | Yes: FileDrop | 06-fileup-1440 |
| 56 | C | /knowledge, a file, "Check what we read" | The grey box starts at the icon, 28px left of everything else in the row | `KN/UploadList.tsx` review block outside the text column | Put it inside the column | No | 06-confirmocr-1440 |
| 57 | C | /knowledge, Show what it learned | "Hide" in place of "Show what it learned": with two folds the reader cannot tell which it hides | `KN/UploadList.tsx` "Hide" | "Hide what it learned" | No | 06-learned-1440 |
| 58 | C | /knowledge, a file, opened contents | The rules stop 41px short of the panel's right edge, under the ⋯ | `KN/FileContents.tsx` inside the text column | Full width | No | 06-learned-1440 |
| 59 | C | /knowledge, a service or question row | "Edit" and "Remove" are 103px wide for four to six letters, and the 15px name sits 5px higher than the button's words | `KN/ProfileKnowledge.tsx:200-211`; row aligned to the top | Natural width; centre a one-line row | Yes: ActionButton | 06-learned-1440 |
| 60 | C | /knowledge, first pill | Icon gap 10px in "Type or say it", 6px in the other four | `KN/AddArea.tsx:108` `first:gap-2.5` not reset at `sm` | `sm:first:gap-1.5` | No | 06-know-1440 |
| 61 | C | /knowledge, Teach box, all | "Say it" and "Teach this" are 35 and 37px | As 26 | As 26 | Yes | 06-know-1440 |
| 62 | C | /knowledge, Say it as, 375 | The bin is centred on the second box only, at the edge of a 40px empty column | `KN/SaidNames.tsx` | Bin on the Name line | No | 06-train-375 |
| 63 | C | /knowledge?tab=training, 375 | "Collapse all" and "Expand all" are both always shown, whatever is open | FoldPanels header | One button that says the next step | Yes: FoldPanels | 06-train-375 |
| 64 | C | /knowledge, staff switch, 375 | The switch is centred on the first of two lines; the words under it repeat the switch's state | `KN/permissions.tsx` | Keep the second line only when it adds something | No | 06-mean-375 |
| 65 | C | Questions to answer, 375 | "Latest call" is 12px further in when no count comes before it | `IM/QuestionsToAnswer.tsx` text button padding | Pull it back by its padding | No | 06-qans-375 |
| 66 | C | Questions to answer, answer open, 375 | "Not something we answer" is 12px further in than the buttons above | The same | The same | No | 06-qans-375 |
| 67 | C | Questions to answer, "Not something we answer" | The answer box and its three buttons stay above the "Why not?" form: two forms, five buttons | `IM/QuestionsToAnswer.tsx:365-400` | Replace the answer form while this one is open | No | 06-qdis-375 |
| 68 | C | Questions to answer, a drafted answer | The draft is cut in a three-line box that does not grow, so the owner approves words they cannot see | `IM/QuestionsToAnswer.tsx:317` | Let the box grow with its words | FIELD has no growing kind | 06-qans-375 |
| 69 | C | Mistakes on real calls, /agents and /inbound | The panel's foot is 38 to 44px, its top 20 to 22 | `IM/CallMistakes.tsx` last text button's height | Pull the last row back | No | 06-timp-1440, 06-lsrev-375 |
| 70 | C | Mistakes on real calls, 1440 | "Undo" is 106px wide for four letters | ActionButton keeps the width of its longest word | Natural width | Yes: ActionButton | 06-timp-1440 |
| 71 | C | Test your agent, running | Two headings one above the other: "Test your agent", "Testing your agent" | `AG/test/TestSummary.tsx:193` | Drop the second | No | 06-knows-1440 |
| 72 | C | Test your agent, result | The result is said three times: the fold's line, "Now 1 of 4 OK", the coloured bar | `AG/sections/training.tsx:298`; `TestSummary.tsx:323` | Hide the fold's line while it is open | No | 06-tdone-1440 |
| 73 | C | Test your agent, result | A large red cross beside "2 fixed, 1 broke", most of which is good news | `AG/test/TestSummary.tsx` mark choice | Amber when some were fixed | No | 06-tdone-1440 |
| 74 | C | Test your agent, result, all widths | Uneven gaps: 48px over the first result, 54 under the last, 17 between; "How this works" floats alone on its own line | `AG/test/TestSummary.tsx`, `TestResults.tsx` | Put it by the heading; one gap | No | 06-tdone-1440 |
| 75 | C | Test your agent, 1440 | Name at the far left, its pill 890px away at the far right, the buttons on a second row | `AG/test/TestResults.tsx:198-209` | Pill after the name, buttons at the right | No | 06-tdone-1440 |
| 76 | C | "OK 1 test" | A 17px heading "OK" that does not say what is OK; heavier than the failed ones above it | `AG/test/TestResults.tsx:134` | "1 test passed", at row size | No | 06-tdone-1440 |
| 77 | C | Test your agent, 375 | Buttons under one result stretch, under the next do not, so each row has other widths (121, 78, 250px) | `AG/test/TestResults.tsx:101` `flex-1` | Natural width on a phone | No | 06-tdone-375 |
| 78 | C | Test your agent, no prices yet | "Add prices" is underlined black; other links here are green with no line | `AG/test/TestSummary.tsx` first run | The text-button style | No | 06-tnone-1440 |
| 79 | C | Test your agent, no script yet | "Tests open once your agent has a script." gives no way to a script | `AG/test/TestSection.tsx` | Link to its line or campaign | No | 06-toff-1440 |
| 80 | C | Your own tests, 1440 | The row's name is 15px semibold, exactly like the group heading "Your own tests" 66px above | `IM/SavedTests.tsx:60,224-250` | Lighter names | No | 06-tdone-1440 |
| 81 | C | Your own tests | Every test shows all its caller lines, about 129px each; twenty tests is 2,600px | `IM/SavedTests.tsx` CaseRow | Name and "Should", lines on tap | No | 06-tdone-1440 |
| 82 | C | Write a test, open | "Save a test from a call" sits 4px under Save test and looks like part of the form | `IM/SavedTests.tsx:90-96` one wrapping row | Space it, or hide it while the form is open | No | 06-twrite-1440 |
| 83 | C | Write a test, 1440 | Boxes 1,079px wide for a short sentence | `IM/SavedTests.tsx` form | A width limit | No | 06-twrite-1440 |
| 84 | C | Write a test | "Enough to walk through a whole guided call." is our words, not the owner's | `IM/SavedTests.tsx` hint | "One line for each thing they say, up to 20." | No | 06-twrite-1440 |
| 85 | C | Facts and answers on an agent | The panel repeats the whole Teach form, so two "Teach" forms exist, and the fold is a page long | `AG/sections/training.tsx:239` | Facts, then one link to the knowledge page | No | 06-tfacts-1440 |
| 86 | C | Facts and answers, facts with no pin | Words start at 22px with nothing before them | `AG/sections/training.tsx:213-231` | Words at the edge | No | 06-tfacts-1440 |
| 87 | C | Try it, Ring my phone | The button is grey above the tick it waits for; the reason is only on tap or hover | `AG/sections/tryIt.tsx:285-306` | Tick first, button after | No | 06-timp-1440 |
| 88 | C | Try it, 1440 | The number box is 224px and Ring my phone sits under it; chat's box and Send share a line | `AG/sections/tryIt.tsx:284` `w-56` | One line | No | 06-timp-1440 |
| 89 | C | Try it and the training panel | "Nothing here reaches a real caller." is a line at 1440 and hidden behind ⓘ at 375 | `AG/sections/tryIt.tsx` head | The same at both | PageTop, Panel hint | 06-tdone-375 |
| 90 | C | /agents/<id>, changes waiting | A bar drawn inside a panel, so its words are 34px in where others are 20 | `AG/sections/agentHeader.tsx` notice in a Panel | No bar inside a panel | Yes: notice in Panel | 06-pendhead-1440 |
| 91 | C | Put it live, failed | "Try again" keeps a red edge on a green button | `C/arc/feedback.tsx` failed style on the filled button | No red edge when filled | Yes: ActionButton | 06-putlive2-1440 |
| 92 | C | Put it live, success | "Saved; callers hear it once it is on" joins two thoughts with a semicolon | `AG/sections/agentHeader.tsx` setDone | "Saved. Callers hear it once it is on." By code | No | none |
| 93 | C | /inbound/<line>, script summary | A step with no name shows as a bare "4."; the editor calls it "Step 4" | `CA/CampaignWorkspace.tsx:689` | "Step 4" here too | Yes: ScriptSummary | 06-ls-1440 |
| 94 | C | /inbound/<line>, script summary | Quick facts and answers show only a count ("2 facts") while the goal is shown in full | `CA/CampaignWorkspace.tsx:718-724` | Make the counts open those parts | Yes: ScriptSummary | 06-ls-1440 |
| 95 | C | /inbound/<line>, summary buttons, 375 | Five or six controls wrap to three or four ragged rows | `IL:655-700` | Edit script, Rehearse, then ⋯ | No | 06-lsback-375 |
| 96 | C | /inbound/<line>, "Put back the script from before Pip" | Shown grey with "This is already your version." when there is nothing to put back | `CA/ScriptVersions.tsx` | Leave it inside Versions | Yes: ScriptVersions | 06-lsstaff-1440 |
| 97 | C | /inbound/<line>, staff | Let Pip write it and Edit script are grey; the reason is only a hover title | `CA/PipGenerateBand.tsx` refusal; `IL:672` `title={refusal}` | One line of words in the section | Yes: PipGenerateBand | 06-lsstaff-1440 |
| 98 | C | /inbound/<line>, Edit your script | A bordered box inside the section's panel; so is the Pip band above it | `IL:640`; `CA/PipGenerateBand.tsx` inline | Rules, not boxes | Yes: PipGenerateBand | 06-lsedit-1440 |
| 99 | C | /inbound/<line>, Edit your script | Ten general parts and then the steps, all alike, with no "Steps" heading or numbers | `AG/script/ScriptPartsEditor.tsx` | A small heading before the steps, and numbers | Yes: ScriptPartsEditor | 06-lsedit-375 |
| 100 | C | /inbound/<line>, Edit your script, 375 | Each part's line is cut and no title gives the rest (six of fourteen). Opening the part does show it | `AG/script/ScriptPartsEditor.tsx` truncate | Two lines | Yes: ScriptPartsEditor | 06-lsedit-375 |
| 101 | C | /inbound/<line>, Edit your script | "Close" is alone at the foot, 1,000px from the title | `AG/script/ScriptPartsEditor.tsx` | "Done" at the top right | Yes: ScriptPartsEditor | 06-lsopen-1440 |
| 102 | C | /inbound/<line>, Stick to the steps | The same words as row title and as the label under it | `AG/script/ProposalEditors.tsx:268` | Hide the label from sight | Yes: ProposalEditors | 06-lssteps-1440 |
| 103 | C | /inbound/<line>, a step | The label "Then go to… 1: when" does not read as words | `AG/script/ProposalEditors.tsx:475` | "Go to another step when" | Yes: ProposalEditors | 06-lspart-1440 |
| 104 | C | /inbound/<line>, Quick facts | "In your callers' language, as callers should hear it." is repeated under every answer | `AG/script/ProposalEditors.tsx` Text hint | Once, at the top | Yes: ProposalEditors | 06-lsfacts-375 |
| 105 | C | /inbound/<line>, editor labels and hints | Label and hint are the same 12px and look like one label in two lines | `C/ui.tsx:1246` FIELD_HINT over FIELD_LABEL | Hint under the box | Yes: Text field | 06-lspart-375 |
| 106 | C | /inbound/<line>, a step, 375 | "If they're confused" and "If they're busy" boxes are 244 by 40; 44 is the rule for touch | `AG/script/StepExamplesEditor.tsx:292` `min-h-10` | `touch:min-h-11` | Yes: StepExamplesEditor | 06-lspart-375 |
| 107 | C | /inbound/<line>, 375 | "Why?" is 32 by 16 to touch, in Suggested changes under What it notes | The suggestion row there; that section is area 10's | A 44px target | Not found | 06-lsrev-375 |
| 108 | C | /inbound/<line>, Let Pip write this part | The language list and box are squeezed (`px-1.5 py-0.5`, `px-2 py-1`), unlike every other field | `AG/script/GeneratePart.tsx:67,100`; text actions `:57,81` | Use the kit's field classes | Yes: GeneratePart | none |
| 109 | C | /inbound/<line>, 4 suggested changes | Three rules round one row of buttons: two above (16px apart), one under, then nothing | `AG/script/ProposalReview.tsx:309` (`border-y`) and `:366` (`border-t`) | `divide-y` only | Yes: ProposalReview | 06-lsrev-1440, 06-lsrev-375 |
| 110 | C | /inbound/<line>, 4 suggested changes | The count is said four times: the heading, "4 changed", a pill on each, "Add all 4" | `AG/script/ProposalReview.tsx` head | Drop "4 changed" when all are changes | Yes: ProposalReview | 06-lsrev-1440 |
| 111 | C | /inbound/<line>, a change open to edit | The row turns wholly green with its own edge and sticks out 12px on both sides; the "added" colour then no longer means added | `AG/script/ProposalReview.tsx:542` and the open row | No fill, only the box | Yes: ProposalReview | 06-lsrevopen-1440 |
| 112 | C | /inbound/<line>, 4 suggested changes | Two names for one act: "Review" opens a box to edit, then "Update" keeps it | `AG/script/ProposalReview.tsx` | "Edit", then "Save" | Yes: ProposalReview | 06-lsrevopen-1440 |
| 113 | C | /inbound/<line>, "Pip could not fix everything" | "Edit it after you keep this, or keep your lines." has no button and "it" has no name | `AG/script/ProposalReview.tsx` notice | Name the part and link to it | Yes: ProposalReview | 06-lsrev-1440 |
| 114 | C | /inbound/<line>, Pip band while a draft waits | "Let Pip write it" grey beside "Review Pip's script below first." | `IL:571`; the band is no use here | Hide the band | Yes: PipGenerateBand | 06-lsrev-1440 |
| 115 | C | /inbound/<line>, Pip's draft, 375 | "thousand rupees…." has four dots, and Show all hides one last line | ExpandableText clamp in `ProposalReview.tsx` | Do not clamp when one line is left | Yes: ExpandableText | 06-lsrev-375 |
| 116 | C | Checkboxes in the review and the teach list, 1440 | 16px, 24px on a phone by the shared rule, and set 1px low against the title | `AG/script/ProposalReview.tsx:467`; `KN/TeachBox.tsx:370` | The kit checkbox | No kit checkbox used | 06-lsrev-1440 |
| 117 | C | Versions, all widths | "Put back" is beside a short reason but under a long one | `CA/ScriptVersions.tsx` `flex-wrap justify-between` | Always at the right | Yes: ScriptVersions | 06-lsvers-375 |
| 118 | C | "The script changed" | The button is made by hand and sits outside the notice's bar, 14px left of its words | `C/scriptChecks/ScriptChangedElsewhere.tsx` | The notice's own action | Yes | 06-lschg-375 |
| 119 | C | "The script changed" | "Reload it and make your change again." The typed words are lost and it does not say so | The same | "Copy your words first", or keep them | Yes | 06-lschg-375 |
| 120 | C | "The script changed" beside "A line needs fixing" | Two designs for the same kind of notice: bold title or none, button outside or inside | `C/scriptChecks/*` | One notice | Yes | 06-lschg-375, 06-lsfix-375 |
| 121 | C | Checks could not be read, /inbound/<line> | The retry is a small text button with no touch height | ChecksUnread, by code | The notice's retry | Yes | none |
| 122 | C | Rehearse | "NOT RUN" is 11px in capitals, the smallest words in the app and our jargon | `C/rehearse/RehearsePanel.tsx:109` | "Only shown, not booked", 12px | Yes: RehearsePanel | 06-lsreh-1440 |
| 123 | C | Rehearse | Two lines say one thing: "Talk to the saved script as a caller would." and "It answers with your saved script…" | `C/rehearse/RehearsePanel.tsx` | Keep the second | Yes: RehearsePanel | 06-lsreh-1440 |
| 124 | C | Rehearse, 1440 | "Fix this in the script" ends 46px short of the edge; "Start over" 12px short | Text buttons' padding in `RehearsePanel.tsx` | Line both on the edge | Yes: RehearsePanel | 06-lsreh-1440 |
| 125 | C | Rehearse, 375 | "Fix this in the script" is 8px further in than the words above it | The same | The same | Yes: RehearsePanel | 06-lsreh-375 |
| 126 | C | Rehearse | The typing box follows the chat instead of staying at the foot, so it moves with each answer; "Start over" is larger than its neighbour | `C/rehearse/RehearsePanel.tsx` | Fix it at the drawer's foot | Yes: RehearsePanel | 06-lsreh-1440 |
| 127 | C | What it is told | A box that scrolls inside a drawer that scrolls. It stops at 60% of the height with 250px empty below, and the last line is cut across | `C/rehearse/ToldView.tsx:26` `max-h-[60dvh] overflow-y-auto` | Let the drawer scroll | Yes: ToldView | 06-lstold-1440, 06-lstold-375 |
| 128 | C | Need more? Ask us. | While loading, or if the read fails, the words show as plain text that looks like a dead link | `C/callLines/AskForMoreLines.tsx:38` (by code) | Show nothing until it is known | No | none |
| 129 | C | "Add a detail" empty box under What it notes, /inbound/<line> | "No details yet." has 48px on the left and 24 on the right | EmptyState in a bordered box; belongs to area 10 | Equal sides | EmptyState | 06-lsrev-1440 |
| 130 | C | This area's code, 35 uses in 20 files | `font-medium` asks for a weight the Nilo face does not have, so it looks like regular text | 10 in 8 `KN/` files, 1 in `IM/QuestionsToAnswer.tsx`, 11 in `AG/test/`, 10 in 5 `AG/script/` files, 2 in `C/scriptDraft/`, 1 in `C/scriptChecks/`; also `CA/CampaignWorkspace.tsx` ScriptSummary | `font-semibold` where weight is meant, else remove | The rule is in HOW-TO-CONVERT | none |
| 131 | C | Code comments | Two say what is no longer so: "One Add area at the top", "The Add area above" | `KN/KnowledgeScreen.tsx:26`; `KN/WhatItKnows.tsx` ~148 | Correct them | No | none |

**Row 23, every place `${FIELD} mt-0` is written** (whether each shows depends on its neighbour): `KN/TeachBox.tsx:384`, `KN/WhatItKnows.tsx:636,644`, `IM/MakeCallTest.tsx:101`, `IM/TryChat.tsx:183`, `IM/QuestionsToAnswer.tsx:317,380`, `C/rehearse/RehearsePanel.tsx:170`, `AG/script/ProposalEditors.tsx:355,367`; with `mt-0.5`, `AG/script/StepExamplesEditor.tsx:292` and `CA/ScenarioFlow.tsx:1907,1921,1935,1957`. Outside this area: `agents/first/BriefStep.tsx:196`, `agents/actions/BookingSetup.tsx:51`, `AccountRow.tsx:142`, `KindFields.tsx:456`, `ActionForm.tsx:240`, `calls/CallsScreen.tsx:646,662,700,717`, `performance/Filters.tsx:77,93,123`, `leads/[leadId]/LeadDetailScreen.tsx:407,422`, `leads/LeadNotes.tsx:92,180`, `billing/UsageTab.tsx:334`, `integrations/ConnectedAccounts.tsx:606`, `campaigns/ColumnPicker.tsx:71`, `lead-sources/AddSourceDrawer.tsx:198` (all under `app/c/[slug]/`).

## Better, not broken

1. /knowledge on a phone: one "Teach your agents" button at the foot of the screen that opens the five ways as a sheet.
2. Open the Questions tab first when there are questions to answer.
3. One "Needs you" strip at the top of /knowledge for a failed file, a photo to check and a rejected note, instead of hunting the list.
4. After a pinned fact is saved, offer "Try it" with that question already typed.
5. In the script editor, keep a "Rehearse this" button in the open part.
6. In Versions, show what changed between two versions, using the same view as Pip's changes.
7. In Your own tests, show each test's last result beside its name.
8. Put "Put it live" in the "Changes waiting" notice and in the test result once all is OK.
9. Let the owner edit Pip's drafted answer and hear it read in the agent's voice before keeping it.
10. In Quick facts and the like, let the next empty row appear by itself in place of "Add a question and answer".

## Not ours to change

- Low contrast of the coloured fold titles on /inbound/<line> (4.5 is the usual floor): Voice 3.8, Integrations 3.8, What it notes, Numbers and Archive 4.1, Script and Improve 4.4. The colours come from the campaigns' `FoldSection`, whose coloured folds are a founder decision. A darker shade of the same colours would pass; that is his call.
- Voice, script and notice words in Telugu, and "I am an AI assistant and this call is recorded." in the sample opening.
- Sample data: "Sentence", "Teach note", "Word", "Say as", "Agent job 1", "Overview 8 / 2", "The sample API saves nothing.", "Caller, English" over Telugu words.
- False alarms, looked into: the readiness dial drawn 7 to 11px past its box is only its frame; the hidden second word in "Say it" and "Teach this" is what keeps the button's width.

## Not checked

- **A real save, upload or go-live succeeding.** The sample API refuses every write, so success messages, Undo, the row right after a save and "Live from the next call" are read from code only.
- **"Need more? Ask us." and its dialog.** `/phone-number/existing-number` drew only 24 words and no such button; read from code.
- **Pip writing a script live** (words arriving, Stop). I saw it held at "Getting ready to write" and then the finished draft; the stream itself was not run.
- **`GeneratePart`** ("Let Pip write this part"): not opened; the button was not on the lines I had. Row 108 is by code.
- **Checks could not be read** (row 121), **PromoWarning** in the Put it live dialog, and the **fix review after a test** (`ImprovementReview`): by code only.
- **Recording by voice** ("Say it"): needs a microphone.
- **The campaign's script tab** (`?tab=script`) uses the same parts; I did not look at it there (area 09).
- **Dark colours, 1920 wide, Telugu or Hindi typed into the boxes, keyboard-only use and a screen reader.**
- 1024 wide: /knowledge, What it says, What it knows and the line page only, not their dialogs.
- Causes given as a file with no line were read as belonging there, not traced to the line.
- Rows 41 (exact cause) and 107 (which file) are seen but not traced.
