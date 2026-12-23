# Check: Integrations, Billing, settings (11, 12, 13, 35, part of 39)

Founder's rule D-1182 (one price a minute): kept on every client billing screen seen. Add credit (1440, 375, 320) says once "₹4.50 a minute on Clear, ₹6.00 on Studio", and once "From 19 Dec 2026: ₹5.00 a minute on Clear, ₹6.50 on Studio" while a change is coming (absent when none is). Packs show amount and minutes only: ₹2,000 = 444 min Clear, 333 min Studio, up to ₹50,000 = 11,111 and 8,333. No "from", no price on a pack, no words that a bigger pack is cheaper. Usage > Your credit, by purchase still shows the price and date of each past purchase.

Known and waiting, not counted as faults: 13-3 and 13-39 (founder or server), 13-43 (kit). 11-77 judged not a fault. Rows marked (code) were judged from the code and its test, not seen running.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 11-15 | made worse | Integrations with ordinary data is longer than before: 5,839 px at 1440 (was 5,525), 10,548 px at 375 (was 9,245), 11,145 px at 320. Nothing on the page jumps between the eight sections; WhatsApp and Recent deliveries stand fully open. (With all five WhatsApp steps done, two parts fold.) | integrations/IntegrationsScreen.tsx | Put Recent deliveries behind its own Open (first 3 rows, "See all"), and a row of links to the sections at the top on a phone |
| 11-17 | half fixed | 1440 is good: two account cards to a row. At 375 one card with one account is 333 px high (was 260): name, line, line, account, used by, buttons, line, Connect another. | integrations/ConnectedAccounts.tsx | On a phone: Connect another on the same row as Test and Disconnect, or in a menu |
| 39-69 | half fixed | 320: the account emails and Test + Disconnect are right now. Still: "frontdesk@sriclinic.exampl / e.in" breaks inside a word in How customers see you; under Send results to, the words of Sends and the buttons still start at the panel's edge (x=33), 52 px left of the name (x=85), at 320 and at 375. | integrations/whatsapp/ProfileCard.tsx; EndpointList.tsx:147,167 (`card: "block"`) | The same break-after-@-and-dots helper for the profile card; indent the block cells of a card by the icon's width |
| 11-86 | half fixed | A phone is right. At 1440 Messages to your callers still has 35 px under its last "Read message" against 22 over its title, and the WhatsApp panel 30 under "Send again". | components/whatsapp/CallerMessages.tsx:323 pulls up only for touch (`touch:-my-2.5`), and an empty `pt-1` box follows | Pull up at every width; drop the empty box |
| 11-87 | half fixed | 32 px under "Connect another" against 20 over the card's first word at 1440; 34 against 16 to 20 at 375. | integrations/ConnectedAccounts.tsx | Pull the last action up by its spare height |
| 12-66 | half fixed | Statement is right. Payment receipt at 1440 and 375: the email still breaks at its hyphen, "owner@sri- / clinic.example.com", in the half-width Paid by box. | billing/ReceiptSheet.tsx, Paid by | The same break-after-@-and-dots helper; Paid by and Paid to one under the other when the email does not fit |
| 12-8 | half fixed | The screens carry the year. The file from Download CSV does not: "14 Dec, 1:30 am","Calls on 13 Dec". A client's bookkeeper gets a 27-month ledger with no year. | billing/statementCsv.ts:62 `formatIST(entry.occurred_at)` | `{ year: true }`, or a sortable date |
| 35 Billing 8 | half fixed | Platform fee and auto top-up approval: when the payment window closes the focus lands on the page as a whole (`main`), not on "Payment received", "Do not pay again" or the refusal. (Add credit does move it to the outcome.) | billing/PlatformFeeCard.tsx, billing/AutoRechargePanel.tsx | Give the outcome notice the focus, as Add credit does |
| 35 Integrations 2 | half fixed | Add a key, Disconnect, Connect, Reconnect, Revoke, Renew keep the focus well. Replace a key, 1440 and 375: the form goes away, the focus falls to the page body, and nothing says it worked (only the last four characters change). | integrations/ConnectedAccounts.tsx:566 `onSuccess: onDone` removes the form with its "Replaced" button | Focus back on that key's Replace button, and "Replaced" said in the row |
| 35 Integrations 19 | half fixed | "Test sent" now goes when its row arrives. "Resumed. Sending 12 kept deliveries, oldest first." still stays until the page is left. | integrations/DeliveryLog.tsx:304 | Take it away after a while, as "Saved" is |
| 35 Integrations 9 | not fixed | Add a destination, own system, refused (already on the list), 1440: the red notice is at y 905 of a 900 px window, hidden under the drawer's foot. Seen by the owner: press "Send to this address", nothing changes. At 375 the notice is at y 1,183 of 812, also out of sight, and the button keeps its old words. Before, it was 208 px above at 375. | integrations/WebhookForm.tsx: the notice is last in the scrolling form while the button is pinned below it | Print it directly above the pinned button (in the foot), or scroll it into view; same for every add form |
| 12-15 | half fixed | The failed cards carry their name now, but four of them no longer say that anything failed: "Your calling credit / Try again / Error code …" (also Auto top-up, Your spending limit, The credit packs), 1440 and 375. The name also changes: "Calling credit" when it loads, "Your calling credit" when it fails. Beside them three cards still say "We could not load this." with a red line, so there are two looks for one state. | components/ui.tsx:1121-1126 drops "We could not load this" when `what` is given; billing/BillingScreen.tsx:413, AutoRechargePanel.tsx, UsageTab.tsx (SpendLimit), TopUp.tsx:233 pass a bare name | Pass a sentence ("Your calling credit did not load."), as voiceTuning.tsx:270 does, or keep the sentence when the name is not one |
| 12-5 | half fixed | The balance is on the first screen at every width. The switch Usage / Transactions / Statements still starts at y 1,030 of a 900 px window at 1440 and at about y 1,400 at 375 with three unfinished payments and three refunds. | billing/BillingScreen.tsx (InOrder place 2 before place 4) | Fold each list to its newest row, the rest behind "Show all", as the row asked |
| 12-44 | half fixed | Even at 1440 and 1024. At 375 Credit history still has 16 px over the first words and 35 px under the last row; Your credit, by purchase the same. | billing/WalletLedgerPanel.tsx, LotsPanel.tsx (phone card rows keep their bottom padding) | No bottom padding on the last row below 640 px too |
| 12-58 | half fixed | Your spending limit moved to the side, as asked. At 1440 the page is still 3,160 px tall and the side column ends near 1,690: the lower half has an empty right side. | billing/BillingScreen.tsx, UsageView.tsx | Put Voices and rates or Where your credit went at full width, or beside each other, after the side column ends |
| 12-77 | half fixed | Empty Spending: 46 px under the last words against 26 over the first at 1440, 44 against 20 at 375; the message box still adds its own 16 px inside the panel's 20. | chart kit empty box in billing/SpendChart.tsx | No inner padding in the empty box |
| 13-9 | half fixed | Each failed card says its name now ("Your alerts", "Your team", "Your daily summary", "Your unused invites"), but not that it failed: "Your alerts / Try again / Error code …", 1440 and 375, six times on Alerts. Same cause as 12-15. | components/ui.tsx:1121-1126 with bare names in settings/alerts/*.tsx, team/TeamScreen.tsx | One sentence: "Your alerts did not load." (Business profile and Verify your business already say it so) |
| 13-7 | half fixed | Team, 1440 and 375: the list of people still has no heading (nor one for a screen reader); its first word stands 6 px lower than "Invite someone" beside it. The other named panels have one now. | settings/team/TeamScreen.tsx (panel around the table) | "People" as the panel's title |
| 13-28 | half fixed | The page line no longer names the model. The row "Model your agents use … Standard" and the title "Model for all your agents" still follow each other over the cards, where "In use" says it a third time. 1440 and 375. | models/OrganizationDefault.tsx, components/modelTierSetting.tsx | Drop the row, keep the cards and their chip |
| 13-58 | not fixed | Team, own row, 1440: the words are shorter ("Another owner can change it.") but still take two lines in the Role column, so the row is 85 px against 66 for the others. | settings/team/teamRows.tsx (role cell note) | Behind the ⓘ, or let the note run on into the empty Actions column |
| 13-148 | half fixed | "You can skip this" is gone. "No questions yet." and "Nobody yet." still stand under a green "Done". | settings/business/BusinessProfileScreen.tsx:333 (chip from the server's step state) | No chip, or "None yet" in grey, when a finished section is empty |
| 13-151 | not fixed | If data leaks, 1024: words, chip and button still stand under each other, a step is about 155 px tall and the page over 1,000 px. The two-column grid starts at 42rem of the panel; at 1024 with the menu open the panel is about 35rem wide. | breach-playbook/page.tsx:56 `@2xl:` | Start the two columns at `@lg` (32rem) |
| 13-139 | half fixed | Alerts: Quiet hours and Daily summary now agree ("9pm", "8am"), but every other time in the app has a space ("11:30 pm", "3:30 pm"), also on Team and Business profile. | lib/clock.ts:24 hourWords; settings/alerts/DailySummary.tsx | "9 pm" in both |
| 11-88 | not fixed | A line's Integrations section, 1440: switches during the call at x 959, after the call at x 1071: still two columns in one section. | campaigns/JobIntegrations.tsx AfterRow (row without a Customise column) | Keep the column of "Customise ›" empty in the after rows |
| 11-85 | half fixed | Test, View and Renew are snug now. "Connect" and "Reconnect" on the agent's Actions, campaign and line rows are 128 px wide around 55 and 66 px of words. | agents/actions/ActionRow.tsx `fix` button (ActionButton keeps room for its longest word) | Same snug button |
| 11-48 | half fixed | The amount, the time and the choices are in plain words. Still there: "Sent with: WhatsApp Cloud API", "Template", "Type a template name instead", "What fills the message's blanks, in order / Use link, amount or description. For example: amount, link.", "It fills the value called “amount”, under Advanced." 1440 and 375. | agents/actions/KindFields.tsx (payment link part) | Use the message picker and named blanks of "Send a WhatsApp message" here too |
| 11-49 | half fixed | Gone from the rows. Still on owner forms: "Each value under Advanced goes into the Zoho field it is named after, like Last_Name", "mx_Call_Outcome", "API address (host)", "Signed with secret 9f3a". | agents/actions/KindFields.tsx, integrations/LeadSquaredForm.tsx, EndpointList.tsx | Say it for owners, the field name behind the fold for a developer |
| 11-36 | half fixed | Green now everywhere. The tick rows of "Send when…" are 34 px apart on a phone (Add a destination and Change what is sent, 375), under the 44 px touch height; the words stand 5 px above the middle of their box. | integrations/EventChoices.tsx | 44 px rows, words centred on the box |
| 11-103 | half fixed | Opens in a drawer with breaks between words, but one block still: at 375 "su / mmary" breaks inside a word, and there is no view laid out by field. | integrations/DeliveryLog.tsx (What we sent) | Indent the copy that is shown; keep the exact bytes for Copy |
| 39-18 | half fixed | The balance now stays first and nothing is drawn above it. The page still jumps: "Unfinished payments" and "Refunds on the way" arrive late and push the view switch (Usage, Transactions, Statements) from y 205 to below the screen at 1440 (shift .424) and from y 435 at 375 (.36). | billing/BillingScreen.tsx, the two place={2} blocks | Hold a waiting row for them, or put them under the view switch |
| 39-57 | half fixed | Alerts, Leads & hours, What your agents know and agent pages now stay still (0 to .04). Still moving: a campaign, 1440 .223 and 375 .149 ("Where it stands" goes from y 393 to 784 when "Calls we cut short" arrives over it); Improve .13 at both widths. | campaigns/[campaignId] Progress (CutShort panel over Where it stands); improve page | Draw "Calls we cut short" under "Where it stands", or hold its place |
| 35 Billing 19 | half fixed | 1440 and 375: "Limit reached" is said once and the warning stands beside the box. After Save the warning stays, as the typed value is kept: "Outgoing calls stop when you save." over "Outgoing calls stopped this month." | billing/UsageTab.tsx SpendLimit, `belowSpent` | Hide it once `save.data` is there |
| 35 Integrations 17 | half fixed | (code) Both speak now, in two ways: agent page "Use the shared settings" and "It uses the shared settings now"; campaign and line page "Use shared settings" and "Back to the shared settings". | agents/actions/Actions.tsx:78,296; campaigns/JobIntegrations.tsx:230,261 | One wording |

## New

| # | Grade | Place | What is wrong | Cause | Smallest right fix |
|---|---|---|---|---|---|
| N1 | B | Integrations, Send results to, 1024 | The Sends column is squeezed to about 78 px: one word a line, so the Zapier row is about 540 px high and the whole table over 1,250 px. The buttons take their full width and never wrap. | integrations/EndpointList.tsx:173 `lg:flex-nowrap` starts at exactly 1024, where the list has only about 660 px | Start it at `xl`, or give Sends `min-w-48` |
| N2 | C | Integrations, Send results to, 375 and 320 | A sheet's name breaks early and the arrow floats away from it: "Sri Clinic / call results" then 50 px of nothing, then the icon, although the name fits on one line at 375 ("Dental check-up reminders" does). At 320 "Dental check- / up reminders". | components/spreadsheetField.tsx:220: the link takes `button-words` (balanced lines, centred) from `TEXT_ACTION_SM`, inside a flex row that keeps the unbroken width | A link that holds a name is not a button label: normal wrapping, the icon inline after the last word |
| N3 | C | Integrations, Send results to, 320 | The "···" menu of a webhook falls alone on a line of its own under Change and Stop sending events. | integrations/EndpointList.tsx:173 | Word "Stop" on a phone, or smaller gaps under 360 px |
| N4 | C | Integrations, Used on calls, 375 | "Open" is at the left under the text in most rows and at the right edge in the rows that also have Connect. Rows run 97 px at 1440 but 183 to 223 px on a phone, mostly because Open has a line of its own. | integrations/SharedSetups.tsx:165-175 | Open at the right on the title's line on every row; Connect under the text |
| N5 | C | Integrations, Send results to, 1440 and 375 | A webhook's address breaks inside its number ("/catch/1234 / 567/") and its word ("/abc / defg/") rather than after a slash. | integrations/EndpointList.tsx:115 `[overflow-wrap:anywhere]` | Break after "/" first, as the emails now do after @ and dots |
| N6 | C | Integrations, Recent deliveries and Used on calls, 375 and 320 | Recent deliveries ends with 37 px under its last words against 20 px over its first. | integrations/DeliveryLog.tsx (last card's View button) | Same pull-up as the other lists |
| N7 | B | API keys, Make an API key, 1440 and 375 | "Make the key" is grey from the start and nothing says why (the name is empty). Every other form on Integrations now marks the empty box on press. | integrations/developers/DevelopersScreen.tsx:425 `disabled={!name.trim() \|\| create.isPending}` | Keep it pressable and mark Name, as `WebhookForm` does |
| N8 | C | API keys, First request, 375 | The example's address breaks inside a word: "/api/v1/m / e \". (Bearer YOUR_KEY is right now.) | integrations/developers/DevelopersScreen.tsx (First request) | Smaller type on a phone, or let the box scroll sideways |
| N9 | B | Credits & billing, 375, after paying the platform fee | The moment the fee shows as paid, its card jumps from under Calling credit to about 3,200 px further down; the owner who just paid sees no card and no word that it worked ("Payment received. Fee paid." is off the screen). | billing/BillingScreen.tsx, the fee card's place depends on due or paid | Keep the card where it is until the page is left |
| N10 | C | Statements list, 1440 | "₹0.00 expired" stands under Spent in every month, also when nothing expired. | billing/StatementsView.tsx:83 | Print it only when it is not nought |
| N11 | C | Integrations, an account box after Connect or Reconnect, 1440 and 375 | "Sri Clinic HubSpot is connected" touches the line under it: the notice's green edge ends on the rule above Connect another, no gap. | integrations/ProviderBox.tsx:75 `mt-3` with no space below when there are accounts | `mb-3` when `children` is there |
| N12 | C | Integrations, Recent deliveries, Destination filter, 375 | The chosen place is cut under the arrow: "hooks.zapier.cc". | integrations/DeliveryLog.tsx:311, `min-w-40 flex-1` puts two filters side by side | Destination on a line of its own on a phone |
| N13 | C | Add a destination, the three choices, 1440 | "LeadSquared" ends about 5 px from its card's edge while the others keep 12 or more. | integrations/AddDestinationDrawer.tsx, three equal cards in 470 px | Logo beside the name, one choice per line as on a phone |
| N14 | C | Statements, 375 | "Show earlier months" touches the "Open" button of the last month: 0 px between two buttons | billing/StatementsView.tsx: the foot has no gap once the rows are phone cards | 12 px over the button |
| N15 | C | Credits & billing, balance did not load, 1440 and 375 | Add credit, Monthly platform fee, Auto top-up, Low-credit email, Partner link and Unfinished payments vanish without a word: only the balance card shows a failure. An owner cannot find the monthly fee | billing/BillingScreen.tsx: all of them are drawn only `money ?` (the wallet read) | Draw the panels that have their own read whatever the balance read did |
| N16 | C | Your spending limit, "Used so far", trial, 1440 and 375 | The label breaks in two ("Used so / far") and the value too ("free during your / trial") | billing/UsageTab.tsx SpendLimit row | Keep the label on one line; put "free during your trial" under the figures |
| N17 | C | Voices and rates, open, "Two voices, Clear and Studio, set per agent" | Sends the owner to a card "How it sounds, and how long a call may run"; the card on the agent is called "How it sounds" | billing/WhatCallsCost.tsx:161, agents/panels/voiceTuning.tsx:309 | "under How it sounds" |
| N18 | C | Statement on screen, large | "568610.57 minutes across 14 calls": no commas, beside "66,60,860.57" in the table; at 375 a long line's amount drops to the left while the others stand at the right | components/invoiceDocument.tsx foot line and phone rows | Group the digits; keep the amount at the right |
| N19 | C | Team "Send again", Messaging consent and Do not call "Check", after one press, all widths | The button grows and stays wide: Send again 79 to 98 px, Check 66 to 104 px, beside untouched ones; after a failure the red ring stays too | components/arc/feedback.tsx: the kept room for "Try again" is never given back | Give the room back when the answer goes |
| N20 | C | Team, dialogs and notices, 1440 and 375 | An email address breaks at its hyphen in "Cancel the invite to …?" and "Invite sent to …" | team/TeamScreen.tsx, InviteForm.tsx (no unbroken span) | Keep the address on one line, as 12-66 asks for papers |
| N21 | C | Alerts > Remove, after a failure | "Try again in a minute." stands over a Remove button that is grey for good: only Close can be pressed | components/confirmDialog.tsx:127 `final` | Keep Remove live, or drop "Try again in a minute." |
| N22 | C | Alerts, page line, 375 and 320 | Breaks as "What we tell you, and / where. You and 3 …" with an empty right half | components/console/pageTop.tsx (the figure is kept on one line) | Put the figure on its own line on a phone, as Team does |
| N23 | C | Data rights drawers (Export, Erase), 375 | The ⓘ falls alone onto a line of its own | data-rights/SubjectExport.tsx, Erasure.tsx | Keep the ⓘ with the last word |
| N24 | C | Data rights > Log a request, 375 | "Log it" is a small button at the right of the foot; Export and Erase fill the foot | data-rights/RightsDesk.tsx foot | Full width on a phone, like the other two |
| N25 | C | Data rights > Close this request | "Close this request" is grey and does not say why until one of three answers is picked | data-rights/RightsDesk.tsx dialog | "Pick how it ended." beside it |
| N26 | C | If data leaks, step 1, 1440 | Its three buttons break over two lines while every other step has one, so step 1 is a third taller | breach-playbook/page.tsx:56, last column 16rem | Leave "Tell WHYB Voice" and put the address under its ⓘ, or widen the column |
| N27 | C | Do not call, 375 | "Complaints about your calls" stands above "Check or add a number", the page's own job, which starts at y 440 | do-not-call/page.tsx (side first) | The check first on a phone |
| N28 | C | Do not call, "Leaving this off is not permission…" ⓘ | Speaks of customers and "their own bookings"; many clients book nothing | do-not-call/copy.ts:37 | "about something they asked for" |
| N29 | C | Send a payment link (1440), Send a WhatsApp message > Change (1440) | Choices are cut in half-width boxes though the other half of the row is empty: "Choose an approved mes", "Your agent fills it from the" | agents/actions/KindFields.tsx, two-column grid with one field in it | Full width when a field is alone on its row |
| N30 | C | Use your own API, 1440 | The address box, the one long thing on the form, is 207 px wide beside a 100 px Method in a half-empty column: "https://api.yourbusiness.in/loc" is cut | agents/actions/KindFields.tsx (two equal columns) | Method 100 px, address the rest |
| N31 | C | Send a payment link, WhatsApp key steps, 1440 and 375 | The AiSensy mark is a wide one squeezed over its place: it starts 4 px left of the panel's edge line and touches the number beside it | provider mark for AiSensy (components' ProviderMark) | Use the round part of the mark only |
| N32 | C | WhatsApp from your own number > key steps, 375 | The third way ("Meta (WhatsApp Cloud API)") is out of sight and the second is cut at "Inter" | integrations/whatsapp key guide, segmented switch of three long words | A drop-down, or three rows, on a phone |
| N33 | C | Set-up drawers, 1440 | "Open" stands 4 px lower than the agent's name and switch on every row | integrations/SetupDrawer.tsx agent rows | Centre them on one line |
| N34 | C | Set-up forms, 1440, "Sent from" and "Account" | "WhatsApp · WhatsApp +91 / 98765 43210": the name is said twice and the number breaks in the middle; with an account "Change" drops under it, with none it stands at the right | agents/actions account row (settingRow.tsx in a narrow drawer) | "+91 98765 43210" unbroken, Change always at the right |
| N35 | C | New message (WhatsApp), empty, 1440 and 375 | "Send to Meta" is grey and nothing says what is missing | integrations/whatsapp message form foot | "Name the message first." beside it |
| N36 | C | WhatsApp set-up, 1440 | Continue stands at the far right end of the panel, Connect WhatsApp one step later at the left | integrations/whatsapp/WhatsAppSection.tsx | One place for both |
| N37 | B | Every client page, loading, 1440 and 375 | The strip over the top ("Calls may connect a little slower…") arrives after the page is drawn and pushes everything down 39 px (1440) or 61 px (375): shift .07 on every page opened, right when an owner reaches for something | components/arc/announcement-bar.tsx, ClientAnnouncements.tsx: drawn when its own read answers | Remember the last strip and draw it at once, or lay a late one over the page's top edge |
| N38 | C | Make a key (Integrations > API keys), 1440 and 375 | (code) The last bare DrawerSubmit: grey while waiting, no spinner, no tick, other drawers have both | integrations/developers/DevelopersScreen.tsx:425 | ActionButton as submit |
| N39 | C | Your privacy notice > Full notice, 1440 and 375 | Two sizes of button side by side: "Copy" in 13 px words, "Download" in 14 px and taller | caller-notice/page.tsx:172, CopyButton beside ActionButton `secondary-sm` in a section head | One size |
| N40 | C | Add credit, once a payment has started or ended, 1440 and 375 | The line under the title still says "Pick a pack." beside "Do not pay again" and "Credit added", where there are no packs | billing/AddCredit.tsx:47 | Drop those three words once there is an order |
| N41 | C | Paperwork dialog, start a campaign as staff | "Only the account owner can…" there, "Only an account owner can…" on every other screen | components/paperwork/PaperworkDialog.tsx, campaigns/CampaignHeaderActions.tsx | "an" in both |

## Ok

11 (list 11): 1, 2, 3, 6, 7, 9, 16, 18, 20, 21, 22, 23, 37, 53, 55, 56, 58, 59, 61, 63, 66, 67, 70, 71, 74, 98, 99, 100, 101, 105, 106, 108, 110, 111, 112, 114, 116, 14, 25, 28, 113, 117
35 Integrations: 4, 11, 13
35 Billing: 9, 11, 12, 13, 14, 15, 21, 22, 23, 24, 25, 26
12: 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 14, 16, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59, 60, 61, 62, 63, 64, 67, 68, 70, 71, 72, 73, 74, 75, 76, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90
13: 1, 2, 4, 5, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 31, 32, 33, 34, 35, 36, 38, 40, 41, 42, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 140, 141, 142, 143, 144, 145, 146, 147, 149, 150, 152, 153, 154, 155, 156, 157, 158
39: 9 (Business profile), 34
11 (list 11): 4, 5, 8, 10, 11, 12, 13, 19, 24, 29, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 50, 51, 52, 54, 57, 60, 62, 64, 65, 68, 69, 72, 73, 75, 76, 78, 79, 80, 81, 82, 83, 84, 89, 94, 96, 97, 102, 104, 107, 109, 115
12: 65, 67, 69 1, 17, 18 (seen)
13: 37, 121
39: 70, 9 (/setup by code, same HoursEditor)
35 Integrations: 1, 3, 5, 6, 7, 12, 14, 15, 16, 18, 20, 21 (seen); 8, 10 (code)
35 Billing: 1, 2, 3, 4, 5, 6, 7, 10, 16, 17, 18, 20 (seen)
13: 152, 153, 154, 155, 156, 157 (seen), 158 (code)

## Round 2

| row | fixed in commit, or why not |
|---|---|
| 11-15 | bab1d85aa, 64ae2c535: row of jumps; done steps and "What WHYB Voice can do" folded; 3 deliveries shown. 1440: 5,485 px (was 5,839), 375: 8,907 (was 10,548), 320: 9,730 (was 11,145) |
| 11-17 | bab1d85aa |
| 39-69 | bab1d85aa |
| 11-87 | bab1d85aa |
| 11-88 | bab1d85aa |
| 11-85 | bab1d85aa |
| 11-48 | bab1d85aa |
| 11-49 | bab1d85aa |
| 11-36 | bab1d85aa |
| 11-103 | bab1d85aa |
| 35 Integrations 2 | bab1d85aa |
| 35 Integrations 19 | bab1d85aa |
| 35 Integrations 9 | bab1d85aa |
| 35 Integrations 17 | bab1d85aa |
| 11-86 | bab1d85aa, 64ae2c535 |
| 12-66 | c454077c8 |
| 12-8 | c454077c8 |
| 35 Billing 8 | c454077c8 |
| 12-15 | c454077c8 |
| 12-5 | c454077c8 |
| 12-44 | c454077c8 |
| 12-58 | c454077c8 |
| 35 Billing 19 | c454077c8 |
| 39-18 | c454077c8, 64ae2c535: after the first draw only the strip on top still moves the page (.07 / .12) |
| 39-57 | 64ae2c535: campaign and Improve; only the strip still moves them |
| 12-77 | 64ae2c535: no box is drawn when there are no days |
| 13-9 | 67146e73c |
| 13-7 | 67146e73c |
| 13-28 | 67146e73c |
| 13-58 | 67146e73c |
| 13-148 | 67146e73c |
| 13-151 | 67146e73c |
| 13-139 | b29ad3aaa: lib/clock.ts sets one rule for the app, a set hour is "9pm" and a moment is "11:30 pm". Alerts follow it already; the booking hours of an integration broke it and are now "9am – 6pm". The instruction stored for the agent keeps its form, because it is read back. |
| N1 | bab1d85aa |
| N2 | bab1d85aa |
| N3 | bab1d85aa |
| N4 | bab1d85aa |
| N5 | bab1d85aa |
| N6 | bab1d85aa |
| N7 | bab1d85aa |
| N8 | bab1d85aa |
| N11 | bab1d85aa |
| N12 | bab1d85aa |
| N13 | bab1d85aa |
| N23 | bab1d85aa |
| N24 | bab1d85aa |
| N25 | bab1d85aa |
| N29 | bab1d85aa |
| N30 | bab1d85aa |
| N31 | bab1d85aa |
| N32 | bab1d85aa |
| N33 | bab1d85aa |
| N34 | bab1d85aa |
| N35 | bab1d85aa |
| N36 | bab1d85aa |
| N38 | bab1d85aa |
| N9 | c454077c8 |
| N10 | c454077c8 |
| N14 | c454077c8 |
| N15 | c454077c8 |
| N16 | c454077c8 |
| N17 | c454077c8 |
| N18 | c454077c8 |
| N40 | c454077c8 |
| N20 | 67146e73c |
| N21 | 67146e73c |
| N26 | 67146e73c |
| N27 | 67146e73c |
| N28 | 67146e73c |
| N41 | 67146e73c |
| N19 | done in the kit by its owner, 7e6b9c225 |
| N22 | kit (console/pageTop.tsx): line in KIT-REQUESTS |
| N37 | the client-frame fixer has it |
| N39 | kit (interior/copy-button.tsx, as 13-43): line in KIT-REQUESTS |
| 30 New: Team, after a removal | 67146e73c: the answer comes into view with the focus |
