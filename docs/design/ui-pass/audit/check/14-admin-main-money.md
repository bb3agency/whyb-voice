# 14-admin-main-money: check of rows in 14, 15 and 36

Seen 23 Dec 2026, 01:35 to 02:10, on copies of the app taken after 01:19, at 1440, 1024 and 375, beside origin/main on port 3070; plus the after-save records of 22:50 to 23:23.
T = /admin/tenants/<id>. Figures: every amount on the clients list, Money board, client credits, commercials, spend, invoice, payments and balances is the same as on origin/main (value, sign, two decimals). Twelve lakh and below zero read right too. The services on Balances are empty in the old sample, so those amounts were compared in the code only.

## Not right

| row | verdict | what is seen now, width and state | file:line | what is still to do |
|---|---|---|---|---|
| 14-4 | half fixed (375) | Phone: the bar says only "Calls have stopped. Open balances". Which service is still missing; 1440 and 1024 are right | components/admin/balances.tsx:178 | Name the first service in the short line, as 14-40 asked ("service and link only") |
| 15-127 | half fixed | "Contest" is first but white; "Accept" in red outline is still the louder of the two (1440 and 375) | app/admin/payments/PaymentsScreen.tsx, DisputeRow | Fill Contest, or say why not |
| 15-137 | half fixed (375) | The filters under Wallet history are square now but still run off the edge: "Adjustme" is cut and Refunds and Given are out of sight, as before; 1440 and 1024 are right | T/credits/WalletHistory.tsx, the filter row | Let them wrap, or use shorter words |
| 15-82 | half fixed | Record a payment: the wrong box now turns red and the line under the button names it, but the amount error is still four lines at 1440 (three at 375): "Digits only, with at most two decimal places — no commas, no ₹ sign, no spaces (so 2500.10, not ₹2,500.10). Up to eight digits before the decimal point." | T/credits/RecordForm.tsx, amount error | "At most two decimals, like 2500.10." |
| 15-37 | half fixed (long balances) | The hanging dot is gone and ordinary balances read well. With twelve lakh: at 375 "₹12,73,240.00" ends a line and its word "balance" starts the next, straight before "₹12,77,770.00 not in a pack yet", so it reads as the label of the wrong figure; at 1024 "not in" / "a pack yet" breaks | components/admin/credit.tsx:67 and 74 | Keep each amount and its words on one line |

## New

| # | A/B/C | place | what is wrong | cause | smallest right fix |
|---|---|---|---|---|---|
| N1 | C | T/commercials, platform fee, a paid month | "Grace ends" is no longer shown once the month is paid; origin/main showed raised, grace end and paid | T/commercials/PlatformFeePanel.tsx:239 | Say all three dates |
| N2 | C | T/spend, How these figures are made, the i about currency | "we treated it as INR . We chose that": a space before the full stop | T/spend/SpendScreen.tsx:338 | Join the dot to the word |
| N3 | C | T/credits, Refund and Give credit | "Why" is required but is the only reason box without "(required)"; Record, Correct, Restate, trials and Make paid say it | RefundPanel.tsx:235, GrantPanel.tsx:207 | "Why (required)" |
| N4 | C | T/credits, Correct, receipt | "Corrected: -₹2,000.00 taken back": a minus and "taken back" say it twice, and read as the opposite. Same on origin/main | CorrectionForm.tsx:368 | Show the amount without its sign |
| N5 | C | T/credits, Record, Correct, Restate | The label says "(₹)" and the box draws ₹ too | RecordForm.tsx:259, CorrectionForm.tsx:205, RestatementForm.tsx:186 | Drop it from the label |
| N6 | C | /admin/new-numbers, 375 | A phone number breaks over two lines ("New number +91" / "80471 10001") | NewNumbersScreen.tsx, Numbers | nowrap on each number |
| N7 | B | T/spend, Where it went, Agents, 1440 and 1024 | The Margin column is squeezed to about 65px, so "₹4,856.93 trial covered" stands on three lines ("₹4,856.93" / "trial" / "covered") while about 250px beside the agent's name is empty; every row is 95px high instead of 66. It was one line on origin/main. Came with today's last two commits | T/spend/SpendBreakdown.tsx, margin cell (sm:whitespace-nowrap taken off) and the agent column's width "grow" | Put sm:whitespace-nowrap back, or stop the agent column growing at the margin's cost |
| N9 | C | T/spend, Every cost, 1440 and 375 | Counts follow the amount on the same line ("₹1,273.17 32 actions", "₹861.15 12 jobs", "₹2,135.20"), so the amounts end at three different places: the fault row 15-18 fixed in Spend cap. "₹2,022.51 21 jobs" is at the left | T/spend/SpendScreen.tsx, Every cost | Amount on the right edge, count under it |
| N10 | C | /admin/spend, Every column, 1440 | Twelve columns do not fit 1080px: Minutes is half under the fade and Not priced is out of sight; nothing but the fade says so | admin/spend/FleetSpendScreen.tsx:413 | Put minutes under calls, as T/spend does |
| N12 | C | T/commercials, Every agreement, 1440 | Eight columns with years no longer fit: Recorded is cut to "12 Dec 2026, 10:3" under the fade | T/commercials, agreements table | Dates without the time in this table (the time in the row's i), or From and Until in one column |
| N13 | C | T/credits, Credit lots, 1440 | The Frozen rates column is about 190px, so "Studio" ends a line and its rate "₹6.50/min" starts the next | T/credits/WalletHistory.tsx, lots table | One voice on each line: "Clear ₹3.50/min" over "Studio ₹6.50/min" |
| N14 | B | /admin/balances, calls stopped, 1440, 1024, 375 | "No calls since 13 Dec, 5:30 pm" has lost its red edge: the panel that says every call is down looks like any other panel. origin/main has the red bar; other notices in panels keep theirs | app/look.css:215 takes the edge off any notice that is alone in its panel; admin/balances/BalancesScreen.tsx:124 | Keep the edge, or a red dot before the words as on /admin |
| N15 | C | Side menu, every admin page: 1440 and 1024, and the phone menu | The signed-in address is cut to "operator.one@example.c…" (whole only on hover); in the phone menu it breaks inside the last word, "operator.one@example.co" / "m". The line was added by the fix of 14-32 | app/admin/layout.tsx, the account card at the foot | Smaller side space in the card, or cut before the @; on a phone one line |
| N16 | C | Side menu, 1440, Calls and quality open | "Reply speed by langua…" is cut | app/admin/layout.tsx, nav entries | "Reply speed" is enough under this group |
| N17 | C | /admin/payments, 375 | The i after "Recent payments at Razorpay" stands 5px below the middle of the words (40 against 34.5); after Disputes it is level | app/admin/payments/PaymentsScreen.tsx, the title with the logo | Centre title and i in one row |
| N18 | C | /admin/operators, Add admin, 1440 | The line "Type ADMIN first." is at the right of the buttons, so they stand 100px in from the edge; Announcements puts its line at the left. It also names the last box while the address and the reason are still empty | app/admin/operators/AddOperatorDrawer.tsx | Line at the left; name the first empty box |
| N19 | C | Every page an ordinary admin may not use | "Ask a superadmin." while the menu, Admin accounts and the drawers say "Super admin" (14-31, 14-116) | app/admin/access.ts:137 | "Ask a super admin." |
| N20 | C | /admin/new, ordinary admin | Under the line that says you may not add a client, every box and business type still looks open to fill | app/admin/new/NewClientScreen.tsx | Only the line, as Payments and Admin accounts do |
| N21 | C | T/commercials, Agree new terms | "AI model surcharge" opens as 4776.36, "Spend ceiling" beside it as 3,071.55 | T/commercials/TermsForm.tsx | Same commas in both |
| N22 | C | /admin/call-complaints, a complaint | Phone numbers are raw, "+918000000010"; New numbers and Calling numbers write "+91 80000 00010" | app/admin/call-complaints/CallComplaintsScreen.tsx | formatPhone |
| N23 | C | T/credits, Trial period, after a trial | "Their trial ended 15 Nov 2026, 7:30 am (ended)" says ended twice. Same on origin/main | T/credits/TrialPanel.tsx | Leave out the bracket when it only repeats |
| N24 | C | T/credits, ordinary admin | The wallet table keeps an empty "Actions" column | T/credits/WalletHistory.tsx | Leave the column out |
| N25 | C | Drawers that stay open after a save, 375 (Balances warning levels) | The message lies over the drawer's Close cross until it goes (seen in the 23:00 pictures) | the toast's place on a phone | Under the drawer's head |
| N26 | C | T/spend, How these figures are made | A code stands inside the sentence: "(number_rental)". The Units list already has plain names for the codes. Same on origin/main | T/spend/SpendScreen.tsx | Use the plain name |

## Ok

Judged from the pictures or the after-save records; where neither shows the state, from the code. Spacings of a few pixels were judged by eye, not each measured again.

14: 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 137, 138, 139, 140, 141, 142, 143, 148, 149, 150, 151, 152, 153

15: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 128, 129, 130, 131, 132, 133, 134, 135, 136, 138, 139, 140, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 174, 175, 176, 177

36: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 66 (66 read in the code only)

## Waiting for the founder, or left by his word

- 15-102: Recompute still asks for the typed word.
- 36-13: the receipt of the special price again names neither the lot nor the new rates ("Re-priced. The lot now carries that pack's rates"), because the form was put back to origin/main. Not a fault of the fixer. 15-117 likewise: the box is off until a lot is chosen (done), the old words are back.

## Not seen

- 14-49: the shape while a page opens (the sample answers at once; pictures begin after it).

## One price per voice (D-1182)

- No page of this list says a bigger pack is cheaper or asks which pack a price belongs to. The only pack names left are in the operator's special price for one lot, as the founder asked.
- What each purchase was bought at stays: Credit lots shows Clear and Studio rates per lot, and who changed them.
- The special price does all it did on origin/main: choice of lot, choice of pack with its rates, before and after in one line, reason, typed lot id, the same request to the server (checked in the code and by sending it), and the entry in each lot's menu. No lost ability. It gained a way back, a line saying what is missing, and the refusal beside the button.
- Known and not changed: lib/legal/terms.ts:369 "larger packs carry bonus credit".

## RateCardPanel.tsx (another session's file)

| # | A/B/C | what is wrong | where |
|---|---|---|---|
| R1 | B | "with the payment gateway's fee at — of the minute's price": a dash inside a sentence when the fee is not recorded, though the next line says so | the cost floors paragraph |
| R2 | B | 375: price, extra-minute cost, margin, break-even and verdict are in one table that scrolls sideways; margin and verdict, the point of it, are off the screen | the card's table |
| R3 | C | Builder's words: "TRD 10.1, unmeasured - pilot gate 12", "2 of 2 rungs", "un-recordable", "frankfurter:FBIL" | the three grey paragraphs |
| R4 | C | "published 2026-09-08", "30.00 of 30 days", "7 Sept": three ways of writing a date or a count the other pages do not use | same |
| R5 | C | Five paragraphs stand between the title and the prices; at 375 the prices start about 1,200px below the title | order of the panel |
| R6 | C | Its amber notices are hand-made, with an icon and a title of ordinary weight | MarginVerdict |

## Round 2

| row | fixed in commit, or why not |
|---|---|
| 14-4 | 846ee94ea: the phone bar names the first service; its link reads "Open" there, or the bar was two lines |
| 15-127 | 846ee94ea: Contest is filled |
| 15-137, 15-82, 15-37 | 526b68ce0 |
| N1, N3, N4, N5, N12, N13, N21, N23, N24 | 526b68ce0 (N12: From and Until in one column) |
| N2, N7, N9, N10, N26 | 5bc4207dc (N10: margin with its share, calls with their minutes; fits at 1440, still scrolls at 1280 with the client pinned) |
| N6, N16, N17, N18, N19, N20, N22 | 846ee94ea |
| N14 | addf23417 (look.css, went in with another fixer's commit) |
| N15 | 307472491 (another fixer): the address goes on after its @, whole at every width |
| N25 | 1d4d96c99: under the drawer's head |
| R1 to R6 | not ours, file left alone |
