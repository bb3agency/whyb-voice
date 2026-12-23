# Check of 09-campaigns-inbound (rows 09, 10, 34 and the single rows)
Working file: rows are added page by page.

## Not right
| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 09-5 | made worse | /campaigns at 1024: the name column is only about 118px (was 138), so "Started 12 Dec, / 7:30 pm" and "January health / camp" break, a long name takes 10 lines (row 380px), and "Can't launch yet: / 2 things to fix" still breaks, with 120 to 170px empty beside the bar | campaigns/CampaignsListScreen.tsx (the `lg:` grid with 12.5rem and 21rem) | the three fixed columns start at 1024: start them at `xl` and keep the stacked layout below |
| 09-28 | not fixed | /campaigns, six-figure counts: "98,431 of 1,28,400 / reached" still takes two lines in the 200px column | campaigns/CampaignsListScreen.tsx (12.5rem column) | make the column wider (14rem) or drop "reached" for long counts |
| 09-8 | half fixed | Campaign header: Start, Edit, Stop, Duplicate are 34px but More is 36 (draft, 1440 and 1024). Archived, 1440: a dark Start campaign still stands beside a dark Restore | campaigns/CampaignHeaderActions.tsx:89-103 | More at 34px; on an archived campaign one dark button (Restore), Start outlined |
| 09-87 | half fixed | Outline is now the same, but the words of a switched-off "Stop campaign" are medium weight on a draft and an archived campaign and bold on a paused and a scheduled one, 1440 | campaigns/CampaignHeaderActions.tsx:116-130 | one weight for the switched-off button |
| 09-80 | half fixed | People on a draft, 1440: Status still about 195px wide, so "Appointment booked - Goal / reached - Try 1 of 3 - Last 14 / Dec, 7:30 am" takes three lines while Person and Phone hold 368px and 60px stand empty before Open call; the ticks still sit 3px above the middle of the name (all widths) | campaigns/ContactResults.tsx (table columns) | narrower Person and Phone or phone under the name here too; ticks down 3px |
| 09-14 | not fixed | Settings, Integrations, 375: "Connect" is 24px under "Use shared settings" and three rows still take 531px | campaigns/JobIntegrations.tsx:250-262 and the shared ActionRow | drop the row gap / the 44px line height under the note |
| 09-35 | half fixed | Pip band, 1440: button and boxes are level (34px), but the labels "Language" and "Tone" still sit 3px above the words in their boxes | campaigns/PipGenerateBand.tsx:96 (`items-end`) | centre the label on the box |
| 09-62 | half fixed | Script tab, Pip failed, 1440 and 375: the notice is above "Start from another script" now, but still 93px (1440) and 140px (375) under the band, after "Add a note for Pip" and "No files or notes picked" | campaigns/CampaignFlow.tsx (order of band, note, status) | put the notice straight under the band |
| 09-119 | half fixed | Pip failed: "Let Pip write it" and "Try again" are both dark and do the same thing, 1440 and 375 | campaigns/PipGenerateBand.tsx:101 and PipScriptStatus.tsx | the band's button outlined while the notice shows Try again |
| 10-60 | half fixed | line, Integrations, 375: rows still 181px high (were 205): name, pill, "Changed here / Use shared settings", then Connect alone on a line of its own | campaigns/JobIntegrations.tsx:250-262 | put Connect on the line of "Changed here" |
| 10-55 | half fixed | "Suggested changes" is still a bordered card inside the What it notes fold; Script, Files and Improve are fixed | campaigns/CampaignNotes.tsx | drop its border, use a heading and a rule |
| 10-56 | half fixed | fold feet at 1440: Voice 28px, Integrations 31, Calls taken 30, Improve 27, others 20 | campaigns/FoldSection.tsx | same 20px foot everywhere |
| 10-188 | half fixed | 1440: the two paused/notice strips still stack (78px) before the page; at 375 the second folds away | app/c/[slug]/ShellNotices.tsx:52-65 | fold the second at 1440 too, or leave it if meant |
| 10-100 | half fixed | line protection, all widths: the hint "An Indian mobile your team answers." still stands between label and box; the label itself is right now | settings/line-protection/LineProtectionScreen.tsx:161 | put the hint under the box |
| 09-73 | half fixed | rename in place, 375: "Draft" still drops to its own line under the box, so the page below moves down about 26px; 1440 is right | campaigns/CampaignScreen.tsx (title row while renaming) | keep the status after the box, or hide it while renaming |
| 09-36, 09-117 | half fixed | Script, call steps bar: the sentence is under the row now, but at 1440 "Open full screen" still stands alone on a second line; at 375 the bar still takes four lines (about 185px) before the sentence | campaigns/CampaignFlow.tsx (toolbar) | hide the greyed "Put back the flow from before Pip" when there is nothing to put back |
| 09-23 | half fixed | Settings, Integrations with some Customise, 1440: Connect and the switch still stand 17px further left in rows without Customise (were 108px) | agents/actions/ActionRow.tsx:104-112 (the empty place is 112px, the button is narrower by its own negative margin) | give the empty place the button's margin |
| 10-201 | half fixed | line, What it notes, Import from another line, 1440: words are the same now, but the menu is still 190px under a 218px button and lies over Save's line | campaigns/CampaignNotes.tsx (import menu) | menu as wide as the button |
| 10-209 | half fixed | line, renaming, 375: Save and Cancel have words and the box is 44px, but "Live" still drops to its own line and the page moves down about 30px | inbound/InboundLineScreen.tsx (title row) | hide or keep the pill in the row while renaming |
| 39-35 | half fixed | Lead details and line folds, 320 and 375: a name of 24 letters or fewer keeps the status beside it, so "Lead fields / job 1" still takes two lines in a 102px column at 375 | campaigns/FoldSection.tsx:222 (`title.length > 24`) | put the status under the name on every phone, whatever its length |
| 10-157 | half fixed | existing number guide, last step, all widths: the tick still says "WHYB Voice may ring it to test the forward."; "call forwarding" everywhere else | components/forwarding/ExistingNumberGuide.tsx (the tick) | consent wording, so the founder decides |
| 10-138 | not fixed | existing number, codes: the server still sends "Airtel's own page lists the all-calls code ..." though no all-calls code is on screen; it stands behind the info button now | apps/api/forwarding/codes.py:99 (server); components/forwarding/ForwardingCodes.tsx:200 | a server wording change, or leave this note out |

## New
| number | A/B/C | place | what is wrong with numbers | cause file:line | smallest right fix |
|---|---|---|---|---|---|
| N1 | C | /campaigns, load failed | the notice says only "We could not load this." and not what; it starts 44px under New campaign, 20 elsewhere | CampaignsListScreen.tsx:253 (ProblemNotice without `what`) | pass what="your campaigns" and drop the extra gap |
| N2 | C | Campaign, load failed, 1440 and 375 | title "Campaign" and "We could not load this.", not what failed | campaigns/CampaignScreen.tsx | "We could not load this campaign." |
| N3 | C | Campaign header, long name, 1440, draft | the pencil falls alone onto a third line under a two line name | CampaignScreen.tsx (title and rename button) | keep the last word and the pencil together (no-wrap span) |
| N4 | C | Progress, How it calls, 1440 and 375 | two lines 17px apart open the fold: the fold's own, then one above "The call" | CampaignSettings.tsx:53-59 (Group) | `border-t-0` on the first group of each column |
| N5 | C | Progress, Results, 1440 | "How calls went" stands 6px lower than "What calls led to" beside it since Ask Pip moved into its line | CampaignResults.tsx:167 | same minimum height for both heading lines |
| N6 | C | People, Leave people out, 375 | a dot hangs at the end of the line: "Left out person 1 -" then the number below | LeaveOut.tsx | put the dot in the second piece, or stack name and number |
| N7 | C | Script tab, no purpose yet, 1440 | the band says "Save what this campaign is for first." and 100px below "Say what this campaign is for first. Then Pip can write the script." | CampaignFlow.tsx | keep one |
| N8 | C | Script tab while Pip writes, 1440 | "Stop writing" stands above "Getting ready to write", so the button comes before the thing it stops, and both under three other buttons | CampaignFlow.tsx / PipScriptStatus.tsx | the status line first, Stop writing beside it |
| N20 | C | /inbound list, 1440 and 1024 | the counts column is about 260px, so "1 missed" drops to a second line while about 400px stand empty; in that row the arrow hangs under "Call back" instead of at the row's middle | inbound/InboundScreen list row | let the counts column grow |
| N21 | C | one line, not live | the header pill says "Draft", the list says "Not live yet" for the same line | inbound/InboundLineScreen.tsx header | "Not live yet" in both |
| N22 | C | one line, all widths | fold titles come in two kinds on one page: ink (Voice, Script, What it notes, Integrations ...) and coloured (What this line is for, Files and notes, What callers will ask, Test call, Calls taken) | campaigns/FoldSection.tsx tones | one kind on an Inbound line |
| N23 | C | one line, Test call | "Saved numbers", "Number to call" and the number in the box are semibold; every other label and box on the page is regular | campaigns/CampaignBoosters.tsx | the kit's label and box styles |
| N24 | C | one line, Script, 375 | the "..." button beside Edit script and Rehearse has no outline | inbound/InboundLineScreen.tsx | same outline |
| N25 | C | one line, 375, long agent name | the back link takes two lines and stands 8px above the title | inbound/InboundLineScreen.tsx | cut the name to one line |
| N26 | C | existing number guide, step 1, 1440 | the Mobile/Landline/Office system control is 341px wide, boxes above and below 320px | components/forwarding/ExistingNumberGuide.tsx:195-205 | cap it at the boxes' width |
| N27 | C | existing number guide, step 1 | two weights for one kind of error: "Enter 10 digits ..." regular, "Choose your mobile network." semibold | components/forwarding/ExistingNumberGuide.tsx | one error style |
| N31 | C | campaign paused by a person | "Resume to carry on where it stopped." on a page whose buttons are Start and Stop | campaigns/blockerCopy.tsx:353 | "Start to carry on ..." |
| N32 | C | campaign, follow-up messages | "{n} sent · {n} replied" without thousands commas | campaigns/CampaignBoosters.tsx:587 | formatCount |
| N28 | B | regulated callers: Make a call | no notice at all, though the dial gate refuses every call for this business | make-a-call/MakeCallScreen.tsx; apps/api/compliance/service.py:1362-1387 | show CallingOutNotice there |
| N33 | C | /campaigns, deleting a draft | the question "Delete this draft?" stays open beside the toast "Draft deleted" until the list has loaded again (seen at 1440 and 375; the sample list never drops the row, so there it never closes) | campaigns/CampaignsListScreen.tsx:611-645 | close it on success |
| N29 | B | regulated callers: the campaign page, 1440 and 375 | no notice at the top. "Your business can only answer calls for now." stands small and green, like a link, beside a dark, pressable "Start campaign" (twice on Checks); pressing it says "Fix these first" about a thing the owner cannot fix; Checks says "Required by law ... until each one is answered" over a row that says "We handle this". New campaign still makes such a draft and moves on, so its notice only flashes | c/[slug]/CallingOutNotice.tsx (used only by CampaignsListScreen and NewCampaignScreen); campaigns/CampaignScreen.tsx:447,561; campaigns/blockerCopy.tsx:99-105 | show the notice on the campaign page, grey Start with that reason, and leave this row out of "Fix these first" |
| N30 | C | regulated callers: the way out | "contact us and we will check" stands only behind the info button and under Why?, with no button or link | c/[slug]/CallingOutNotice.tsx:14; campaigns/blockerCopy.tsx:103 | a "Contact us" link in the notice |
| N34 | C | campaign, Settings, 320 | the From and To time boxes are 278px wide in a 251px row: To runs 10px past the card's right edge | campaigns/CampaignSettings.tsx (When to call) | let the two boxes shrink or stack |
| N35 | C | campaign header with checks left, 1024 | "4 checks and 2 other things left. Open Checks" pushes Duplicate alone onto a second line at the right | campaigns/CampaignScreen.tsx:561 | put the line of words above the buttons at 1024 |
| N36 | C | Make a call, Booked for later, 1440 and 375 | phone numbers are in typewriter letters; everywhere else on these pages they are in the normal face | make-a-call/MakeCallScreen.tsx (MonoValue) | the normal face |
| N37 | C | staff notes: Phone numbers (number card), Make a call, 1440 and 375 | the sentence "Only an account owner can ..." starts 2px left of everything above and below it | components/ui.tsx:1185 (RestrictionNote: the 2px bar is taken away but not its width) | keep the words on the card's line |
| N38 | C | Call them back, 375 | a one-line name stands in a 44px box, so it has 28px above and 20px under it, while a two-line name sits close: four rows with two spacings | inbound/LineCallersScreen.tsx:158 (`touch:min-h-11`) | give the 44px by a hidden larger press area |
| N39 | C | Call them back, all widths | the pill "Missed" is red for one caller and grey for the next, with the same word | inbound/LineCallersScreen.tsx:150 (owedFamily) | one colour for one word |
| N40 | C | one line, Script, 1440 | Edit script, Rehearse and What it is told are 12px apart; other button rows on the page and the same row on a campaign are 8px | inbound/InboundLineScreen.tsx | gap-2 |
| N41 | C | Phone numbers, new account, 375 | "Ask callers to save your number" is a card with a title and nothing in it (seen with the empty sample account) | phone-number/PhoneNumberScreen.tsx:174 | leave the card out, or say what is needed first |
| N42 | C | campaign, What it is for, after Save | the code means to put the keyboard on "Edit", but that button has no ref; the keyboard lands on the section instead (not lost). The Inbound line has the ref and still lands on the section | campaigns/CampaignWorkspace.tsx:218-236 | add ref={editButton}, or drop the unused line |

## Ok
09: 1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 22, 24, 25, 26, 27, 29, 30, 31, 32, 33, 34, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 58, 59, 60, 61, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 74, 75, 76, 77, 78, 79, 82, 83, 84, 86, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 113, 114, 115, 116, 118
10: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 38, 41, 42, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 57, 58, 59, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 101, 102, 103, 104, 105, 106, 107, 108, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 174, 177, 178, 179, 180, 181, 182, 184, 185, 186, 187, 189, 190, 191, 192, 197, 198, 199, 200, 203, 205, 206, 211, 212, 213, 215, 216, 218, 219
34: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46, 47, 48, 49
04: 70, 129, 130, 131, 132, 133, 134, 135, 136, 137, 148
08: 41
11: 90, 91, 93, 95
31: 17
39: 36, 37, 75

Not judged: 09-15 (waits for the founder); 10-210, 10-214, 10-217 (a row opened in the agent's "How it handles calls": the page opened, the opened form was not reached).
Judged from the code, not from a picture: the spreadsheet form (09-58, 09-59; the sample account has no Google), 39-36, 11-90 to 95, and the 34 rows whose saving the sample server cannot finish.

## Round 2
| row | fixed in commit | or why not |
|---|---|---|
| N28 N29 N30 | 10c446d50 | read from `/v1/me` `needs_1600_number` and the launch check; the server's gate is untouched |
| 09-5 09-28 09-8 09-87 09-80 09-35 09-62 09-119 09-73 09-36 09-117 | 379b65a92 | |
| 09-14 09-23 10-60 | ba8306584 | on a phone Connect stays on its own line, 8px under "Changed here": the two and "Use the shared settings" need 330px and have 254 |
| 10-55 10-100 10-209 39-35 | 379b65a92 | |
| 10-56 | 379b65a92 ac741813f ba8306584 | |
| 10-201 N3 | fccc4ca8b (kit) | |
| N27 | 971f36adf (kit) | seen |
| 10-188 | | meant: `ShellNotices` shows two strips in full on a wide screen, each one line, and folds from the third |
| 10-138 | | the server's wording (apps/api/forwarding/codes.py) |
| 10-157 | | consent wording: founder |
| N1 N2 N4 N6 N7 N8 N22 N23 N24 N26 N32 N33 N38 N39 N40 N42 | 379b65a92 | |
| N5 | 379b65a92 ac741813f | |
| N20 | ac741813f 096dccc3e | |
| N34 | ac741813f | |
| N31 N36 | 10c446d50 | |
| N35 | 10c446d50 ac741813f | |
| N21 | | not a fault: one piece (`LineStatusPill`) draws both; the check had taken the script out of the page's answer only, so the page said Draft and the list did not |
| N37 | 85a31af45 (kit) | |
| N25 | 971f36adf (kit), a6a5fe082 | |
| N41 | 971f36adf | seen |
| 05 N27, on a campaign | d11781ce0 | |
