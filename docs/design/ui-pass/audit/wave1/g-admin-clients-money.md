# Wave 1: the operator's clients and money

Looked at every page of the area at 1440 and 375 (copy of 23 Dec, 04:55), and read every screen's code against 9009e8c80.

| # | A/B/C | Place, width, state | What is wrong | Cause | Fixed in, or why not |
|---|---|---|---|---|---|
| 1 | B | New client, the owner's mobile; and Invite the owner on a client nobody was invited to | A mobile typed as people write it ("98480 12345") is refused by the server, which takes only `+91…`; the page never says so before the press | new/NewClientScreen.tsx:274, OwnerInvitePanel.tsx:113 sent the words as typed | 6f81e4683 |
| 2 | B | Payments, accept a dispute | The question said the money goes to "Sri Clinic's customer" and the message "The customer is refunded". Every payment there is the client paying us: the money goes back to the client | PaymentsScreen.tsx:405, 589 | 392ca7861 |
| 3 | B | Payments, an open dispute past the bank's date | "1 dispute needs an answer by 16 Dec" on 23 Dec: a missed date read as one still to come, at the top and on the row | PaymentsScreen.tsx:146, 498 | 392ca7861 |
| 4 | B | Clients, open a client, then back | The filter, the search, the order and the page of the list were gone: an operator going through "Suspended" chose it again after every client | page.tsx:104 | c55ee999a |
| 5 | B | Campaign setup, Entity registration | The two lists opened on "Not started" and "Not linked", one press from replacing a live registration with nothing; the page cannot show what is on file and did not say so | DltRegistrationPanel.tsx:66 | a651b9d6a |
| 6 | B | Campaign setup, Entity registration set to Active | The PE id was called optional; the server refuses Active without it | DltRegistrationPanel.tsx:140 | a651b9d6a |
| 7 | B | People, the only owner made staff | The question offered a press the server always refuses; removing the same person explains it first | members/MemberRow.tsx:170 | 23f51840c |
| 8 | B | An agent, Script | The box starts empty and a save replaces the whole script; nothing says so or where today's words are (the version list has none) | sections/script.tsx:128 | 2ac738de0. Reading a version, or starting from it, needs the server: `PromptVersionOut` has no words |
| 9 | C | New client, after one is made | No way to add the next: the menu's "New client" leads to the page already open, and nothing happens | NewClientScreen.tsx:260 | 6f81e4683 |
| 10 | C | New client, after one is made | "The owner has their invitation" stood right over "Account created and owner invited … Invite sent to …" | NewClientScreen.tsx:252 | 6f81e4683 |
| 11 | C | New client, only a business type chosen | Leaving the page threw it away without asking | NewClientScreen.tsx:65 | 6f81e4683 |
| 12 | C | Client, Knowledge awaiting approval | Folding "Reject…" or opening it on another document dropped the reason already written | KnowledgeQueue.tsx:181 | 846508339 |
| 13 | C | Client, a refused rejection | The refusal was drawn above the whole list, away from the button pressed | KnowledgeQueue.tsx:105 | 846508339 |
| 14 | C | Client health, 375 | "Approve knowledge" broke over two lines with its arrow 16px off the middle beside a one-line button | health/page.tsx:320 | d50bf7453 |
| 15 | C | Clients, Client health, Held accounts | The heads of the columns were regular, in every other table of the console semibold | components/admin/kit.tsx:41 | d50bf7453 |
| 16 | C | Identity reviews | The first column is "Business" where the four lists beside it say "Client" | kyc-reviews/page.tsx:20 | d50bf7453 |
| 17 | C | Call complaints, Calling numbers, Disputes | The client's name led nowhere, though the page says to ask the client | CallComplaintsScreen.tsx:184, calling-numbers/page.tsx:155, PaymentsScreen.tsx:491 | d50bf7453, 392ca7861 |
| 18 | C | Payments, recent payments | "Open client" opened the overview; what is done with a payment (a refund) is on Credits | PaymentsScreen.tsx:412 | 392ca7861 |
| 19 | C | Payments, the button that accepts a dispute | "Accept (refunds the customer; cannot be undone)" broke over two lines at 375; the question after it says the same | PaymentsScreen.tsx:530 | 392ca7861 |
| 20 | C | Money board, Spend, Invoice | Emptying the month left a blank box over this month's figures, and an invoice printed without a month in its name | FleetSpendScreen.tsx:145, SpendScreen.tsx:190, InvoiceScreen.tsx:110 | a8b572ca7 |
| 21 | C | Numbers, Add a number, One we have | A refusal about one number stayed under the next one chosen | numbers/AddNumber.tsx:326 | a8b572ca7 |
| 22 | C | Campaign setup, both forms | Leaving with a half-filled form was not asked about | CampaignSetup.tsx, DltRegistrationPanel.tsx | a651b9d6a |
| 23 | C | Credits, Refund a payment | A wrong reference typed to confirm says nothing; the other forms on the page say "These do not match." | credits/RefundPanel.tsx:264 | not ours: feat/client-special-price (patch given) |
| 24 | C | Credits | That nothing can be edited is said three times on one page: under the title, under the history and on "If a credit was wrong" | CreditsScreen.tsx:158, WalletHistory.tsx:247, WalletSummary.tsx:150 | not ours: feat/client-special-price |
| 25 | B | Payments, a dispute, after pressing Contest | "Accept and refund" slid under the pointer, into the place of the Contest button just pressed: a second press opened the question that sends the money back for good | PaymentsScreen.tsx:560 | 9f8a524ff |
| 26 | C | Spend, Recompute the cap (tracker 15-102) | A typed word for a check. The server asks for no typed word: the page sends its tenant-bound header. One question stays, because the check can start or stop their outgoing calls | SpendCapPanel.tsx:250 | dea173e0e, founder 23 Dec |
| 27 | C | Client overview, Credit left | "720 min" over "Clear, Studio 540 min" reads as one voice's figure; it is one or the other | HealthSummary.tsx:415 | 3ec9a42cb |
| 28 | C | Client without agents, or without numbers | The empty list stood on the page's own ground, every other one stands in a panel | AgentsScreen.tsx:88, NumbersScreen.tsx:185 | 3ec9a42cb |
| 29 | C | New client made, 375 | The (i) of three steps stood alone on a line of its own | new/NextSteps.tsx:125 | 9f8a524ff |
| 30 | C | Call complaints, 375 | The copy button of the reference dropped to its own line, 44px of nothing beside it | CallComplaintsScreen.tsx:245 | 9f8a524ff |
| 31 | C | Payments, Reconciliation | Settlements printed without thousands marks ("3600") | PaymentsScreen.tsx:299 | 9f8a524ff |
| 32 | C | Money board, 375 | "Every column" is beside the title; pressed, "Fewer columns" is 2px wider and dropped to the next line under the finger | FleetSpendScreen.tsx:435 | ad68bc2b4 |
| 33 | C | Balances, a service's details | "How we know it" stood 0px under the last fact, 16px over the next line | ServiceDrawer.tsx:134 | ad68bc2b4 |
| 34 | C | Identity & approval, Record a verification | Verified was explained as "Cleared, opens the gates below": there are no gates below | lib/api/kyc.ts:112 | d261c912e |
| 35 | C | Same form, Rejected or Expired chosen | "Verified by: Your admin account" stood under an outcome that clears who verified it | KycRecordForm.tsx:387 | d261c912e |
| 36 | C | Identity & approval, Require DigiLocker | A grey button with no word of what it waits for | KycReviewPanel.tsx:395 | d261c912e |
| 37 | C | Account state, after a move | The grey, waiting Suspend button kept its amber edge and words, so it looked ready | lifecycle/MovePanel.tsx:147 | de17ea4ff |
| 38 | C | Account state | "Suspending stops outgoing calls. Incoming calls still answered." and, under it, the same again | lifecycle/page.tsx:112, commercials.ts:217 | left: both sentences are held by tests on purpose (what a suspension does to incoming calls) |
