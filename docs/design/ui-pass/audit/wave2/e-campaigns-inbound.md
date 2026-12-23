# Wave 2: campaigns, inbound, phone numbers, make a call, line protection

Lens: break it. `C` = `apps/web/src/app/c/[slug]`. "Lost answer" = the server did what was asked and its reply never came.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| 1 | A | /phone-number, Buy, lost answer, then the dialog closed and Buy pressed again, or another agent chosen in it | Every reopening and every other agent made a new request key, so the server saw a new purchase of a number that was gone: "Taken, or your details are in review. Nothing charged.", of a number bought and paid for | `C/phone-number/OwnNumbers.tsx` `open`, the agent box | ebcc17668: one key a number until the server gives a clear answer |
| 2 | A | /phone-number, Buy, lost answer | The dialog stood open with "check whether it did" over a list that already held the number | `OwnNumbers.tsx` | aae33de6e: it closes and says the earlier try bought it |
| 3 | A | /make-a-call, a slow answer (4 s), the number or the reason changed meanwhile | The result says "Calling +91 90000 00099" and shows the new reason, while +91 90000 00010 is ringing | `C/make-a-call/MakeCallScreen.tsx` built the result from the form | b50ae5cbd |
| 4 | A | /make-a-call from a lead or a call, "Someone else" pressed while it is being placed | The call is made and nothing ever says so; the page shows an empty form ready to call | `MakeCallScreen.tsx` reset the request under way | b50ae5cbd |
| 5 | A | /make-a-call, Enter pressed twice before the button shows it works | The second is refused as under way, and that refusal stands over the first one's call | `MakeCallScreen.tsx` `send` | b50ae5cbd |
| 6 | A | /campaigns/[id], People, "Add N people" while more rows are pasted or typed | All rows go when the answer comes, the ones never sent included | `C/campaigns/DraftPeople.tsx` emptied the list | 572871c36: only what was sent goes |
| 7 | A | same, a list with numbers that cannot be read | They vanish with the ones sent; "240 added" and no word that 12 were not | same | 572871c36: they stay, marked, to be corrected |
| 8 | A | same, a file of more than 5,000 people | "Remove some, and add the rest afterwards", and the only way to remove is one bin a row: 7,000 presses for 12,000 rows | `C/campaigns/contactList.ts` `refusalFor` | 572871c36: "Add the first 5,000 people", the rest wait for the next press |
| 9 | A | same, an Excel sheet still being read and a number typed meanwhile | The typed number is dropped when a sheet without column names arrives | `C/campaigns/ContactEditor.tsx` `addRows` used the list as it was at the start | 572871c36 |
| 10 | A | Campaigns list, Pause pressed twice within 2 seconds | The button still reads "Paused" but its next press is Resume: the second press starts the calls again | `C/campaigns/CampaignsListScreen.tsx` `RowMainAction` | 8f277f6cd |
| 11 | A | /phone-number/existing-number, saved and any later read of the numbers fails | The steps, or the codes the owner is dialling, are replaced by "Your numbers did not load" | `ExistingNumberScreen.tsx` `forwarding.error \|\| !data` | 83dff0821 |
| 12 | B | same, "Save and show my codes", lost answer | The number is saved, the codes never come, and a second press is refused as there already | `components/forwarding/ExistingNumberGuide.tsx` | 83dff0821: it goes on to the codes |
| 13 | B | /phone-number, Add a line, lost answer, "Try again" | The line was added; the second press asked for one more | `C/phone-number/AddCallLine.tsx` | ebcc17668: it says "Added. You now have 3 calls at once." |
| 14 | B | /campaigns/[id], Settings, Save, two tabs open | Save sent the hours, the days, the calls at once and the number whatever was changed, so a page left open put back what the other tab had changed | `C/campaigns/OtherCallSettings.tsx` `save` | 8f277f6cd: only what was changed is sent, and Save waits for a change |
| 15 | B | /campaigns/[id], People: a title or a date over the column names | The column names are not found: every row, the names included, is "We can't read this number" | `contactList.ts` read only the first line | 572871c36 |
| 16 | B | same, no column names and the number not in the first column ("1, Priya, 98…") | Every row unreadable | `contactList.ts` `rowsToEntries` | 572871c36 |
| 17 | B | same, a PDF, a picture, an old .xls, or a workbook saved as .csv | Read as text: rows of noise, all "can't be called"; an empty file says "No rows found" | `ContactEditor.tsx` `validate` checked the size alone | 572871c36: a workbook is read whatever its name, the rest gets "Save it as Excel (.xlsx) or CSV" |
| 18 | B | same, a big .xlsx on a slow line | Nothing on the page says the sheet is being read, and a second file can be chosen over it | `ContactEditor.tsx` | 572871c36 |
| 19 | B | same, Add contact, Enter | Nothing happens: the two boxes were in no form | `ContactEditor.tsx` | 572871c36 |
| 20 | B | /campaigns/[id], Duplicate; Add people; Call me; pressed twice before the button shows it works | Two drafts; "0 added, 240 already on the list" over the first answer; "already calling" over a call that rings | `CampaignHeaderActions.tsx`, `DraftPeople.tsx`, `CampaignBoosters.tsx` | 572871c36, 8f277f6cd |
| 21 | B | Stop campaign, Turn line back on: done from another tab or by a press whose answer was lost | The question stays over a campaign that is stopped | `CampaignHeaderActions.tsx`, `C/settings/line-protection/LineProtectionScreen.tsx` | 8f277f6cd |
| 22 | B | Delete a draft, Stop using a number, Archive a line: lost answer, pressed again | "Not found", as if it had failed | `lib/api/campaigns.ts`, `forwarding.ts`, `inboundLines.ts` | 09e72c094 (`lib/api/gone.ts`) |
| 23 | B | /inbound/[id], Numbers, Move it here, lost answer | The number is in the list above and the form still says it failed, with the same number chosen | `C/inbound/InboundLineScreen.tsx` | 09e72c094 |
| 24 | B | Test it (forwarding), lost answer | "We could not confirm" stands under "Testing. This takes about two minutes." | `components/forwarding/TestPanel.tsx` | 09e72c094 |
| 25 | B | /campaigns/[id], /inbound/[id], /phone-number, Checks, numbers on a card: a later read fails | Either nothing said the page was old (a running campaign), or the form in use was swapped for "did not load" | the screens' `error \|\| !data` | aae33de6e |
| 26 | B | /campaigns/[id], every tab, 320, a goal with a 60 letter word (a web address) | The page scrolls 332px sideways | `C/campaigns/CampaignScreen.tsx` meta line | aae33de6e |
| 27 | B | /campaigns/[id] and /inbound/[id], Integrations, 1440, an agent with a long name | "Change what … may use" runs 261px and 334px out of the page | `C/campaigns/JobIntegrations.tsx:160` | 8f277f6cd |
| 28 | C | Alerts, 320, an outcome that is one long word | The ticks' names push the page 436px sideways | `C/agents/panels/teamAlerts.tsx` fieldset | 8f277f6cd |
| 29 | C | /phone-number, 320, a line's name that is one long word | 463px sideways | `C/phone-number/NumberAssignment.tsx` | ebcc17668 |
| 30 | C | /make-a-call, Recent calls, 320, an outcome of 40 letters in Telugu | Its chip leaves the page by 245px | `C/make-a-call/RecentOneCalls.tsx` | b50ae5cbd |
| 31 | C | /make-a-call, the call cannot be looked up any more (404) | "Couldn't check on the call just now. Trying again.", though nothing is tried again | `C/make-a-call/CallStatusCard.tsx` | b50ae5cbd |
| 32 | C | /make-a-call, "91 90000 00010" typed | The result says "919000000010" | `MakeCallScreen.tsx` `numberTyped` | b50ae5cbd |
| 33 | B | /campaigns/[id], People, a list read in, 375 | The table is 40px wider than its frame, so the bin beside each row is cut off; with one 60 letter "number" the whole page scrolls 309px sideways and neither button is on the screen | `C/campaigns/ContactEditor.tsx` | c4e79c4ff: the status stands under the number |
| 34 | B | /campaigns/[id] and /inbound/[id], one read refused | Ten parts say only "We could not load this", not which part | the notices had no `what` | c4e79c4ff |
| 35 | C | /inbound/[id] and /campaigns/[id], Improve and Results, one read refused | "What these calls show did not load" four times, "This campaign's results did not load" twice, each with its own Try again | `components/improve/DiagnoseCards.tsx`, `C/campaigns/CampaignResults.tsx` | c4e79c4ff, d68b4543d |
| 36 | C | /campaigns/[id], Leave people out, 21 people and 3 sent | "21 people left out" over three names, and no word of the other 18 | `C/campaigns/LeaveOut.tsx` | c4e79c4ff |
| 37 | C | /campaigns/[id] and /inbound/[id], 375, letters at 200% | 77px sideways: the box for a test number; 14px: "Use the shared settings" | `CampaignBoosters.tsx`, `JobIntegrations.tsx` | b9cf45843, the last commit of this list |
| 38 | C | Every campaign page, 320 | The phone bar breaks its title inside the word: "Campaign / s" | `C/ClientTopHeader.tsx` | not ours: asked of its fixer in KIT-REQUESTS |
| 39 | C | /campaigns/new, New line, Duplicate: lost answer, then Try again | A second draft or line can be made. The notice says to look first and the lists are read again, but only a request key kept by the server can rule it out | `apps/api/campaigns/routes.py`, `apps/api/inbound/routes.py` take none | left: the server |

Row 2 was seen before and after in the browser with the answer dropped; rows 1, 3, 5, 6, 7, 8, 9, 10, 14 to 17 have a test. Rows 4, 12, 13, 21, 23 and 24 have none: 13, 21 (Stop) and 23 were watched in the browser,
4, 12, 24 and "Turn line back on" are from the code.

Watched and found right: Start with the answer lost (one request, the page shows Running), Start refused with 401, 403, 409, 422, 429 and 500, Start offline (nothing goes out later), every nullable field empty, amounts of
12,34,567, unknown status words, Telugu at 320, 768, 1366x650, 1920 and 200% zoom. The global answer to lost writes (653b09c1e) reads the page again after each.
Not looked at: forced colours, a session that ends in the middle of typing, a request cut off half way on these pages.
