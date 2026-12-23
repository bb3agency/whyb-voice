# Check of admin operations (key 18-admin-operations)

Paths: O/ = apps/web/src/app/admin/ops/, C/ = apps/web/src/components/. Pictures: /tmp/claude-0/s/591246920160/scratchpad/check-out/c18/shots and k.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 17-91 | half fixed | The post is a dialog now and Post it is grey until three letters are in, but it still gives no reason, 375 and 1440. | O/healer/StatusNotice.tsx:59 `confirmDisabled` without a word | Say it under the box: “Write what the public reads.”, or let the press mark the empty box |
| 18-24 | half fixed | A typed name or speaker is asked about (seen). Tones and gender are not: choose “Warm”, press Escape, and the drawer closes without a question; the choice is gone (1440, seen). | O/voices/hosted/VoiceDrawer.tsx, tone and gender form: buttons, so the Drawer's own check of typed fields does not see them, and no `useUnsavedGuard` | `useUnsavedGuard(changed)` in that form |
| 18-33 | half fixed | 824 words and 4,627px at 1440 (was 1,117 and 6,060), 6,664px at 375 (was 8,765). Prices are short now; In-call data use and Dashboard AI data-use still open five label lines under every company, 386px a company on a phone. | O/DataUseRow.tsx:75-78 | The five facts behind the same “Details” the prices use; name, chip and Change stay |
| 18-79 | half fixed | Lock line and Details stand level now, but the gap from the value to the description is still two sizes: 1440: 29px on rows with Change, 24 on locked rows; 375: 35 and 24 (Monthly platform fee amount beside its neighbours). | O/config/ConfigRow.tsx: the 32px (44px on touch) line of the Change button sets the gap | Take the button's extra height back from the row (-mb) so both read 24 |
| 18-131 | half fixed | Top gap from the step row to its content is 15 or 16px in every step but Price per minute: 32px at 1440, 36px at 375. | O/engine/[engine]/SetupStep.tsx with O/EngineMinutePricePanel.tsx: the first row keeps its own top padding | No top padding on the first rate row inside a step |
| 18-134 | half fixed | 20px at the foot of most steps now, but 57px under “What hosting a minute costs” (1440) and 58 (375), 36 under Price per minute (32 at 375), 31 to 35 under Phone carrier. | O/engine/[engine]/LoopHome.tsx (folds keep their own foot), O/EngineMinutePricePanel.tsx, O/engine/[engine]/SetupStep.tsx | Trim the last child's own foot |
| 18-184 | half fixed | The words agree now, but on 12 pages (voices, voice comparison, how agents speak, call mistakes, Pip quality, reply speed, voice response time, do-not-call, alerts, healer, maintenance, WhatsApp) the refusal is still one bare grey line on an empty canvas, all widths; only Platform configuration has the panel. | C/ui.tsx RestrictionNote; O/config/ConfigScreen.tsx has the panel | Draw RestrictionNote inside a Panel when it stands for the whole page |
| 19-1 | half fixed | Every table fits and Over target comes first. Left: both tables of Where the wait goes at 1024 are 700px in 687, so they still fade and slide 13px at the right edge (Turns timed). | O/reply-times/columns.tsx (step columns) | Take 13px out: “6 calls” under the figure without its own padding, or hide Turns timed below 1100 |
| 19-31 | half fixed | Right at 1440. At 375 Add still stands alone on a line of its own, between the switch and the search box (53px of button, 256 of nothing). | O/how-agents-speak/StyleEntries.tsx, filter row | Beside the search box on a phone |
| 19-89 | made worse | The offers open under the card and the buttons stay put, but the next press breaks the whole screen (first row under New). | O/how-agents-speak/review/Helps.tsx:106 | Braces round the scroll call |
| 38-44 | half fixed | Not lost to the page any more, but it does not go to “Voice A”: after the first Save and next of a round focus rests on the panel. At 375 the window stays at the foot: the new pair opens with its sentence and Voice A's button above the window; only the score boxes show (1440: they are in view). | O/voice-comparison/VoiceComparisonScreen.tsx:726-752: while `index` is null the pair changes by itself when the list is read again, before `next()` runs; the old card is gone, so its `onSaved` never fires and `takesFocus` is false | Remember in the panel (not in the card) that a pair was saved, and focus Voice A whenever the current pair's id changes after that |
| 38-81 | half fixed | 1440 and 375, Sync secret: one answer now, but its words “Secret queued” are wider than the button (98px at 1440, 103 at 375), so only a bare tick shows; what was queued is never read. | O/PipecatCloudPanel.tsx, SecretSet: successLabel; C/arc/feedback.tsx Face hides words that do not fit | “Queued” (fits), or a line under the button: “Queued. The loop restarts with it.” |

## New

| # | A/B/C | place | what is wrong (with numbers) | cause (file:line) | smallest right fix |
|---|---|---|---|---|---|
| N1 | A | How agents speak, review of a language: press Suggest, then Keep, Change, Skip or a key, all widths | The whole screen goes: “This screen stopped working. What was saved is safe…”. Seen every time (6 of 6), 1440 and 375, also when the answer is accepted. A reviewer who asks for a suggestion loses the review page. Caused by the fix of row 19-89. | O/how-agents-speak/review/Helps.tsx:106 `useEffect(() => box.current?.scrollIntoView?.(...))` hands React what scrollIntoView returns; in today's Chrome that is a promise, and React calls it as the clean-up (“u is not a function”) | Braces round the call, so the effect returns nothing; a test that mounts Offers with a scrollIntoView that returns a promise, then takes it away |
| N2 | C | How agents speak, Advanced (375); Voice response time (375) | A three-part switch does not fit: “Needs your words / Edited / All” shows two parts and a shadow, “Waits / Model and voice / Problems” ends at “Problem”. | SegmentedControl in a 309px and a 343px space | Shorter words (“Waiting”, “Edited”, “All”; “Waits”, “Model”, “Problems”) or a select on phones |
| N3 | C | How agents speak, all its forms and Publish, against every other operator form | Here the filled button is first and Cancel after it, at the left; everywhere else in Operations Cancel comes first and the filled button last, at the right. On a phone Publish and “Carry on, 7 left” also fall on two lines of different widths (161 and 118px). | O/how-agents-speak/StyleEntries.tsx, LinesSection.tsx, ListeningSection.tsx, PublishForm.tsx, review/PublishStep.tsx: own button rows | Use FormFoot |
| N4 | C | Pip quality, Answers to review, 1440 and 768 | 43px of blank under the only row, 20 on the other sides. | O/pip-quality/PipQualityScreen.tsx, last row's button height | `last:pb-0` and let the copy button overlap |
| N5 | C | Reply speed, 375 | The period switch is 244px wide and ends in the middle; the same switch fills the row on Voice response time and Pip quality. | O/reply-speed/ReplySpeedScreen.tsx | Full width below sm |
| N6 | C | Voice response time, first figure | “Target 1.6 s · 10 calls of 14” does not read as “10 of 14 calls were timed”. | O/reply-times/ReplyTimesReport.tsx, hint of Usual wait | “Target 1.6 s · 10 of 14 calls timed” |
| N7 | C | Voice response time, 1024 | The jump row takes three lines: six buttons, then By call setting alone, then Collapse all alone. | O/reply-times/ReplyTimesReport.tsx, jump row | The phone's “Jump to” menu up to 1100px |
| N8 | C | Call mistakes, Rules tried, 1440 | “What happened” wraps to four lines in 200px while Rule tried beside it holds 570px for one line. | O/call-mistakes/SpeechFixes.tsx, column widths | Give What happened the growing width |
| N9 | B | Every operator form with the shared foot (halt, slowdown, vendor answer, every settings drawer, prices, keys, attestations, switch engine), save refused, all widths | A refusal carries no colour: the red bar is missing, so “Already changed / Another operator changed this…” reads as one more grey note. The same goes for “The vendor rejected this key” and “This key works”, which look alike. Where no such foot is used (Save copies) the bar shows. | O/FormFoot.tsx:43 `overflow-y-auto` on the box round the notice clips the bar, which hangs 10px outside the notice | Give that box `-ml-3 pl-3` (or drop the scroll below 40dvh) |
| N10 | C | config, all sections, 375 | The search box's example is cut: “Search settings, e.g. trial, carrier, G”. | O/config/ConfigSearch.tsx placeholder | “Search settings” |
| N11 | C | config, Per-minute rates, 1440 and 375 | Under the last row of each list the space is wider than elsewhere: 33px before the line to Fees and number rent, 42px at the panel's foot against 20. | O/EngineMinutePricePanel.tsx: last rows keep their bottom padding | `last:pb-0` |
| N12 | C | config, a row whose value and “Reset to default” meet, 375 | The value breaks in two beside the buttons: “₹650.50 per / block”. | O/config/ConfigRow.tsx value column | Keep value and unit together, or put Reset to default under Change when it does not fit |
| N13 | C | config, language models | Two spellings one card apart: “In-call data use” and “Dashboard AI data-use”. | O/DashboardDataUsePanel.tsx title | “Dashboard AI data use” |
| N14 | C | voices > Studio card, engine checklists, all widths | “Open prices” is a bordered button in the first row and a bare green word in the next. | O/voices/hosted/StudioVoicesCard.tsx with C/console/checklist.tsx (only the next open row gets a button) | One look for both, or drop the second |
| N15 | C | voices > Mayna, 1440 | “Do the steps above first.” stands between two buttons, 5px higher than their words, so it reads as belonging to “Go back to Sarvam” on its right. | O/voices/hosted/MaynaHearingCard.tsx, ActionButton with waitingFor in a wrapping row | Put the closed button last, or its reason on the line below |
| N16 | C | voices list, 375 | The gap between a name and its line is 20px under a one-line name and 9 under a longer one, because the link is 44px tall. | O/voices/hosted/HostedVoiceList.tsx name link | Let the hit area overlap (`-my`) instead of taking room |
| N17 | C | ops > Activity-log tamper check, after a run, all widths | “Checked at 23 Dec, 7:27 am.” | O/AuditChainPanel.tsx | “Checked 23 Dec, 7:27 am.” |
| N18 | C | config, “Voice of the first agent” (375 and 1440) | The four voices are cards without a radio button until one is chosen (then a tick at the right); “Shared trial number”, the same kind of choice, has radios. The voice's gender is written “woman” in small letters. | O/config/DefaultVoicePicker.tsx beside O/config/ConfigInput.tsx cards | The same card as the trial number; “Woman” |
| N19 | C | config, any drawer whose “Now:” line ends on a full line, 375 | “Reset to default” falls to a line of its own 20px in from the edge everything else starts on. | O/config/ConfigForm.tsx, the link's left margin | Put it in a row with `gap-x` and `flex-wrap` |
| N20 | C | config, search with no match, 1440 and 375 | “Try  Voice engine  or clear the search” has 12px holes on both sides of the link, and on a phone its two lines stand 33px apart. | O/config/ConfigSearch.tsx: a button-sized TEXT_ACTION inside a sentence | The link on its own line, or an inline link class |
| N21 | C | ops, Halt and Slowdown forms open, Resend form, all widths | Two bars at two places in one form: the state notice's bar hangs 10px outside the words, the red warning's bar stands on the words' edge with a sign and its words 41px in, so nothing lines up (x 264 and 273 of 1440). | O/opsLanguage.tsx Consequence (its own box) beside NoticeBox | Draw the warning as a NoticeBox tone stop |
| N22 | C | ops, Our telemarketer registration, form, 375 | The day is cut in its box: “11 Dec 2…”; the year cannot be read. | C/admin/istDateTimeField.tsx:52: day and time share the row, the cross takes 24px | Drop the cross on a phone, or let the day take its own row |
| N23 | C | ops, Stuck messages, one message | “1 messages are stuck”, “1 messages have not been sent”, “1 messages wait…”: five titles count without the singular. Code read. | O/OutboxReplayPanel.tsx: formatCount(...) + " messages" | formatCountOf(n, "message") and is/are |
| N24 | C | ops, Webhooks, a row open, 1440 | The Copy button of the address stands at the far right, 860px from the 21-letter address it copies; on Carrier recordings it stands right after the id. | O/WebhooksPanel.tsx, address row (space between) | CopyId, as the recordings use |
| N25 | C | ops, 1440, both forms closed | 228px of blank under Slowdown beside the taller side column (640 to 868). | O/OpsSurface.tsx, two columns of unequal height since the forms are folded | Side column's drift figures behind “Details”, or both switches side by side above the two read-only panels |
| N26 | C | Do-not-call, Suppress numbers, 375 | The chosen reason is cut in its closed box: “A regulator, telecom operator or registra…”. | O/dnc/dncDrawers.tsx, source select | Shorter option: “A regulator or registrar” |
| N27 | C | Maintenance, Schedule and Change drawers, against the other drawers | The reason why the button is grey (“Choose when it opens.”) stands to the right of the button and squeezes Cancel and Schedule it to 80 and 107px at 375; everywhere else it stands above or before the buttons. | O/maintenance/windowForms.tsx, ActionButton waitingFor in the Drawer's footer | FormFoot with `note` |
| N28 | C | Call mistakes and How agents speak, failed reads | “The call mistakes could not be read.” ends in a full stop; the same line on every other page (Alerts, Pip quality, Healer, WhatsApp) has none. | `what` strings in O/call-mistakes/CallMistakesScreen.tsx, SpeechFixes.tsx, O/how-agents-speak/HowAgentsSpeakScreen.tsx | Drop the full stops |
| N29 | C | Voice response time, calls but no timed answer (stand-in zeros) | By client opens on a table head with nothing under it, and a hint reads “Our own server —, getting ready —. 0 openings made before the call.” | O/reply-times/ReplyTimesReport.tsx | One line “No timed calls in this window.”; leave out what is missing |

## Rate card panel, for its owner

O/RateCardPanel.tsx, looked at as it is now (config, Billing and pricing, 1440, 1024 and 375, sample card). Nothing here was changed by the fixers.

| row | now | what is seen | file:line |
|---|---|---|---|
| 38-6 | open, A | A refused “Record card” still says why only at the top of the form: at 1440 and 375 the button stays where it was, keeps its name, and nothing in the window tells why | O/RateCardPanel.tsx:1059 |
| 38-32 | open, B | After Record card the form closes and the window shows the middle of the “Prices” settings (1440 and 375); focus is on the card's section, which is out of view; only a toast says it worked | :1030-1160 |
| 38-79 | open, C | A refused Withdraw puts its reason above the fields and pushes the button down 94px (1440, y 733 to 827) and 116px (375) | :831 |
| 38-29 | half, B | Record card with no day: the box turns red and says “Pick the day these rates start.”, in view at 375 with this shorter form; focus still stays on the button | :1092 |
| 18-35 | open, B | Three barred blocks of explanation, about 200 words, stand before the prices | :430-690 |
| 18-36 | open, B | “assumed 540 chars/call-min (unmeasured - pilot gate 12)”, `frankfurter:FBIL`, `pro`, `starter`, “rungs”, “30.00 of 30 days” | :434-560, 420 |
| 18-37 | open, B | The price table keeps a 640px floor, so half of its columns lie off a phone's screen | :225 |
| 18-38 | open, B | The small volume table keeps a 420px floor and is cut at 375 | :553 |
| 18-69 | open, C | 9 places still use the weight the font does not have | :227, 434, 441, 502, 511, 555, 699, 700, 952 |
| 18-99 | open, C | “Record a new card” is green words under the panel; every panel beside it has a bordered Change button at the top right | :982 |
| 18-100 | open, C | “2 of 2 rungs earn less than 20%” lists again what the table above it shows | :340-410 |
| 18-101 | half, C | The title is “Rate card” now; prices still carry four decimals (₹4.5000, ₹6.0000) | :225-300 |
| 18-102 | done | The two boxes stand level (1440 and 375) | - |
| 18-103 | open, C | “the earliest day is 2026-10-09” | :1085 |
| new | C | With one price for all packs (D-1182) rows still name a pack: “₹2,000.00 starter” for Clear and “₹50,000.00 max” for Studio, and the notes repeat it | :416-420 |
| new | C | Main button first and at the left, 34px; every other form here has Cancel first and a 36px main button at the right | :863, 1158 |
| new | C | “Thin margin” breaks over two lines beside its sign at 1440 | :699 |
| new | C | The example in “Why are these rates changing?” is cut at 375: “e.g. Cartesia raised its per-character p” | :1100-1120 |

## Ok

17-1, 17-3, 17-4, 17-5, 17-6, 17-7, 17-8, 17-9, 17-11, 17-12, 17-13, 17-14, 17-15, 17-19, 17-21, 17-25, 17-26, 17-27, 17-47, 17-69, 17-70, 17-71, 17-72, 17-73, 17-74, 17-75, 17-76, 17-77, 17-78, 17-79, 17-80, 17-81, 17-82, 17-83, 17-84, 17-85, 17-86, 17-87, 17-88, 17-89, 17-90, 17-92, 17-93, 17-94, 17-95, 17-96, 17-97, 17-98, 17-99, 17-103, 17-104, 18-1, 18-2, 18-3, 18-4, 18-5, 18-6, 18-7, 18-8, 18-9, 18-10, 18-11, 18-12, 18-13, 18-14, 18-15, 18-16, 18-17, 18-18, 18-19, 18-20, 18-21, 18-22, 18-23, 18-25, 18-26, 18-27, 18-28, 18-29, 18-30, 18-31, 18-32, 18-34, 18-39, 18-40, 18-41, 18-42, 18-43, 18-44, 18-45, 18-46, 18-47, 18-48, 18-49, 18-50, 18-51, 18-52, 18-53, 18-54, 18-55, 18-56, 18-57, 18-58, 18-59, 18-60, 18-61, 18-62, 18-63, 18-64, 18-65, 18-66, 18-67, 18-68, 18-70, 18-71, 18-72, 18-73, 18-74, 18-75, 18-76, 18-77, 18-78, 18-80, 18-81, 18-82, 18-83, 18-84, 18-85, 18-86, 18-87, 18-88, 18-89, 18-90, 18-91, 18-92, 18-93, 18-94, 18-95, 18-96, 18-97, 18-98, 18-104, 18-105, 18-106, 18-107, 18-108, 18-109, 18-110, 18-111, 18-112, 18-113, 18-114, 18-115, 18-116, 18-117, 18-118, 18-119, 18-120, 18-121, 18-122, 18-123, 18-124, 18-125, 18-126, 18-127, 18-128, 18-129, 18-130, 18-132, 18-133, 18-135, 18-136, 18-137, 18-138, 18-139, 18-140, 18-141, 18-142, 18-143, 18-144, 18-145, 18-146, 18-147, 18-148, 18-149, 18-150, 18-151, 18-152, 18-153, 18-154, 18-155, 18-156, 18-157, 18-158, 18-159, 18-160, 18-161, 18-162, 18-163, 18-164, 18-165, 18-166, 18-167, 18-168, 18-169, 18-170, 18-171, 18-172, 18-173, 18-174, 18-175, 18-176, 18-177, 18-178, 18-179, 18-180, 18-181, 18-182, 18-183, 19-2, 19-3, 19-4, 19-5, 19-6, 19-7, 19-8, 19-9, 19-10, 19-11, 19-12, 19-13, 19-14, 19-15, 19-16, 19-17, 19-18, 19-19, 19-20, 19-21, 19-22, 19-23, 19-24, 19-25, 19-26, 19-27, 19-28, 19-29, 19-30, 19-32, 19-33, 19-34, 19-35, 19-36, 19-37, 19-38, 19-39, 19-40, 19-41, 19-42, 19-43, 19-44, 19-45, 19-46, 19-47, 19-48, 19-49, 19-50, 19-51, 19-52, 19-53, 19-54, 19-55, 19-56, 19-57, 19-58, 19-59, 19-60, 19-61, 19-62, 19-63, 19-64, 19-65, 19-66, 19-67, 19-68, 19-69, 19-70, 19-71, 19-72, 19-73, 19-74, 19-75, 19-76, 19-77, 19-78, 19-79, 19-80, 19-81, 19-82, 19-83, 19-84, 19-85, 19-86, 19-87, 19-88, 19-90, 19-91, 19-92, 19-93, 19-94, 19-95, 19-96, 19-97, 19-98, 37-2, 37-22, 37-23, 37-24, 37-42, 37-57, 37-58, 37-59, 37-61, 37-62, 37-63, 37-64, 37-65, 37-88, 37-89, 37-90, 37-91, 38-1, 38-2, 38-3, 38-4, 38-5, 38-7, 38-8, 38-9, 38-10, 38-11, 38-12, 38-13, 38-14, 38-15, 38-16, 38-17, 38-18, 38-19, 38-20, 38-21, 38-22, 38-23, 38-24, 38-25, 38-26, 38-27, 38-28, 38-30, 38-31, 38-33, 38-34, 38-35, 38-36, 38-37, 38-38, 38-39, 38-40, 38-41, 38-42, 38-43, 38-45, 38-46, 38-47, 38-48, 38-49, 38-50, 38-51, 38-52, 38-53, 38-54, 38-55, 38-56, 38-57, 38-58, 38-59, 38-60, 38-61, 38-62, 38-63, 38-64, 38-65, 38-66, 38-67, 38-68, 38-69, 38-70, 38-71, 38-72, 38-73, 38-74, 38-75, 38-76, 38-77, 38-78, 38-80, 38-82, 38-83, 38-84, 38-85, 38-86, 38-87, 38-88, 38-89, 38-90, 38-91, 38-92, 38-93, 38-94, 38-95, 38-96, 38-97, 38-98, 38-99, 38-100, 38-101, 38-102, 38-103, 38-104, 38-105, 38-106, 38-107, 38-108, 38-109, 38-110, 38-111, 38-112, 38-113, 38-114, 38-115, 38-116, 38-117, 38-118, 38-119, 38-120, 38-121, 38-122, 38-123, 38-124, 38-125, 38-126, 38-127, 39-49

## Notes

- Dangerous acts compared with origin/main, one by one: halt and resume (reason, HALT / RESUME), slowdown (reason, name of the mode), resend (REPLAY), registration (WITHDRAW / RECORD), switch engine and go back (reason, drawer), move calls (check, reason), close an engine's records (question), release a do-not-call number (RELEASE), suppress (SUPPRESS), prices and attestations (CONFIRM; fee: the month), rate card (RECORD, WITHDRAW), keys: rotate and remove (the key's name), re-lock (REWRAP), high-risk settings (the new value or the name), end or call off a window (question). None is lost. Added: a question before deleting a carrier recording, stopping a session and dismissing a mistake, and CONFIRM for in-call data use.
- /admin/ops/call-mistakes always drew its <main>: 14 loads at 320 and 375, also with its reads, the operator's own record and every request failing. The one page without a <main> is app/global-error.tsx, drawn when the shell itself breaks (as when a new copy of the site takes the place of the one that is open).
- The refused “Save copies” (403, 409, 503) is right: reason under the button, the name kept for 403 and 409, Try again for 503; both boxes marked when “Kept warm” is more than “Most at once”. After a save the boxes keep what was typed, not what the server answered (O/PipecatCloudPanel.tsx, Scaling: state set once); the line “Kept warm” above does follow the server.
- TRACKER.md still says `open` for 37-23, 37-24 and 37-42: all three are done.
- The confirmation strings sent to the server with each dangerous act were compared too (lib/api, origin/main against now): the same, none missing.
- Read in code, not seen: 17-81, 18-23, 19-15 (one page of three), 19-90, 37-22, 37-63, 37-64, 37-65, 37-88, 37-89 (no recording alarm and no list of 500 numbers in the sample). Not pressed: sound (Hear it, Play).

## Round 2

| row | fixed in commit | or why not |
|---|---|---|
| N1, 19-89 | afce2eb8b |
| 18-24 | c13ddea5e | the name and the consent form report their edits too, else the guard would have switched their question off |
| 38-44 | 0cc74b3b7 |
| 19-31, N2 (lists), N3 | b0e95dc31 |
| 19-1, N2 (voice response time), N6, N7, N29 | f67a55a24 | 19-1: the head is "Turns", the note says they are timed |
| N27 | 6908a4de6 |
| 17-91, N8 | 3d131f03d |
| N14, N15 | c13ddea5e |
| N16 | c13ddea5e, 521146347 |
| N4 | 9845c9e2a (landed with the other fixer's commit), 521146347 |
| N5, N26, N28 (the pages) | 9845c9e2a (landed with the other fixer's commit) |
| N28 (the lists and folds) | b0e95dc31, 3d131f03d |
| N9 | 9845c9e2a | |
| 18-33 | 9845c9e2a | |
| 18-79 | 9845c9e2a (value to description: one gap on every row, 1440 and 375) | |
| 18-131 | 9845c9e2a | |
| 18-134 | 37f53cda2, d7494e9e1 (feet of 20 to 25px, 1440 and 375) | |
| 18-184 | 9845c9e2a, d7494e9e1 (one notice, `Refused` in ops/ReadFailure.tsx; the healer page in its own commit after) | |
| 38-81 | 9845c9e2a ("Queued" shows in the button) | |
| N10 | 9845c9e2a | |
| N11 | 9845c9e2a | |
| N12 | 9845c9e2a ("Reset" alone in a narrow row) | |
| N13 | 9845c9e2a | |
| N17 | 9845c9e2a | |
| N18 | 9845c9e2a | |
| N19 | 9845c9e2a | |
| N20 | 9845c9e2a | |
| N21 | 9845c9e2a | |
| N22 | 9845c9e2a | |
| N23 | 9845c9e2a | |
| N24 | 9845c9e2a | |
| N25 | 37f53cda2 (the two switches side by side, the two read-only panels under them) | |
