# Wave 1, key f: integrations, lead sources, WhatsApp, billing, team, alerts, AI model, account

`c/` is `apps/web/src/app/c/[slug]/`. Money was followed from the screen to the server's field: nothing adds, divides or rounds a rupee in the browser, and what is
paid, owed on a document or priced a minute is exact to the paisa. One decimal elsewhere on the screen is the founder's rule of 27 Oct 2026.

| # | | place, width, state | what was wrong | cause | fixed in |
|---|---|---|---|---|---|
| 1 | A | Lead sources, Add source, Meta Lead Ads, all widths | A source added with the form as it opens refuses every real lead: it told the server to read "phone" and "name", and Meta sends "phone_number" and "full_name" (`ingest/recorded.py`). "Send test lead" passed, because the sample is built from the same wrong names | `c/lead-sources/AddSourceDrawer.tsx` one pair of names for every kind | ac8942e9c |
| 2 | A | Lead sources, Meta with no consent question | Every lead is saved and none is ever called (`ingest_lead(require_form_consent=True)`), while the row names the agent that "calls" them; the form had it as "Consent (optional)" inside a closed fold | same file; `SourcesList.tsx` CalledBy | ac8942e9c: asked for openly, and the row says "Saved, not called: no consent question" with the button that fixes it |
| 3 | A | Credits & billing, Unfinished payments, all widths | "Still settling. Don't pay again yet." with a "Try again" button under it, as soon as any older payment had failed: an invitation to pay twice | `c/billing/UnfinishedPayments.tsx` the button looked at every payment, the line at the newest | 427efa6c6 |
| 4 | B | Billing, staff | The page's one filled button, Add credit, and "Try again" opened a drawer that only refuses | `BillingScreen.tsx` | 427efa6c6: one line, "Only an account owner can add credit." |
| 5 | B | Billing, overdrawn | What is owed was said in two cards, each with "your next top-up clears it first" | `WalletHero.tsx`, `LotsPanel.tsx` | 427efa6c6 |
| 6 | B | Transactions, narrowed to Top-ups | Download CSV took every entry, not the rows on screen | `TransactionsTab.tsx` | 427efa6c6 |
| 7 | B | Usage, By agent and by call | The month box could be cleared, or set to a month to come, and asked the server for it; a past month with no calls read "No calls this month", twice | `UsageTab.tsx`, `SpendPanel.tsx` | b6d085c1a |
| 8 | B | Auto top-up, first approval | "Approve a payment method" did not say for how much; the amount stood below the button | `AutoRechargePanel.tsx` | b6d085c1a |
| 9 | B | Integrations, Recent deliveries, filtered | A filter with no match read "Nothing sent yet." | `DeliveryLog.tsx` | 719b9c237: "No delivery matches these filters.", Clear filters |
| 10 | B | Integrations, Add a key, saved | The form vanished: nothing said that it was saved or what to do next | `ConnectedAccounts.tsx` | 719b9c237: said on the key's box, Test focused |
| 11 | B | LeadSquared, extra field with one side filled in | Left out of what is sent without a word | `LeadSquaredForm.tsx` | 719b9c237 |
| 12 | B | Alerts, staff | The first row said "You: email always on" and offered "I agree" (dead) to a member who gets none of these alerts; "You and 3 from your team hear now" | `AlertsScreen.tsx` | 7425b9dbd: "The owner" |
| 13 | B | Team, 375 | The invite, what the page is opened for, stood under every person (1,150px down with six), and its answer came up behind the bottom bar | `TeamScreen.tsx`, `InviteForm.tsx` | 0482da8f8 |
| 14 | B | WhatsApp, provider guides | "Paste the token here. Add the Phone number ID.": the key form has no such box; it is in the message's set-up | `whatsapp/KeyGuides.tsx` | 8774043a3 |
| 15 | C | Alerts, loading (old row 39-58) | A general word for a hot lead showed first and changed | `AlertsScreen.tsx` | 4fac315d5 |
| 16 | C | Billing, month card and the fold under it | "Spent this month ₹1,168.2", then "Total so far ₹1,168.2" 40px below, prepaid | `UsageTab.tsx` | 427efa6c6 |
| 17 | C | Auto top-up, on while the bank has the approval | "On" beside "Set up" | `AutoRechargePanel.tsx` | 427efa6c6 |
| 18 | C | Billing, failed reads (12 of them) | "We could not load this." did not say what | each panel | 427efa6c6 |
| 19 | C | Add credit, Other amount chosen and empty | The foot said "Choose an amount" though it was chosen | `TopUp.tsx` | 427efa6c6: the range |
| 20 | C | Platform fee, an older month unpaid | "This month's platform fee is unpaid" | `PlatformFeeCard.tsx` | 427efa6c6 |
| 21 | C | Transactions, nothing yet | "Nothing to download yet" beside "Nothing has moved on your credit yet" | `TransactionsTab.tsx` | 427efa6c6 |
| 22 | C | After a payment, live updates down | "Credit added in December" and the month's statement kept the old figure | `lib/api/wallet.ts` | 427efa6c6 |
| 23 | C | A month's breakdown, prepaid | "Before the monthly fee" beside "Monthly fee: None"; "of 120 this month" for any month | `SpendPanel.tsx` | b6d085c1a |
| 24 | C | Statement drawer | The month in the title, the line under it and the document | `StatementsView.tsx` | b6d085c1a |
| 25 | C | Add a lead source, opened again | The last form's field names were still in it | `AddSourceDrawer.tsx` | ac8942e9c |
| 26 | C | API keys, "Refused only" with none | "Nothing yet."; every Renew and Revoke had the same name for a screen reader | `developers/DevelopersScreen.tsx` | 719b9c237 |
| 27 | C | WhatsApp PIN, shown once | No way to copy it | `whatsapp/WhatsAppSection.tsx` | 719b9c237 |
| 28 | C | WhatsApp, quality line | "Why?" 15px beside 13px words | same file | 719b9c237 |
| 29 | C | WhatsApp, Disconnect refused, asked again | The old refusal was still in the new question | same file | 719b9c237 |
| 30 | C | WhatsApp, business details filled in for them | "-14 characters left" | `whatsapp/ProfileFields.tsx` | 8774043a3 |
| 31 | C | Recent deliveries, 375 | "Did not arrive" cut to "Did not arriv" in its filter | `DeliveryLog.tsx` | 8774043a3 |
| 32 | C | LeadSquared keys | A press on "Access key" or "Secret key" did not go to the box | `LeadSquaredForm.tsx` | 719b9c237 |
| 33 | C | AI model, where the model is included | The ⓘ spoke of a charge that "each option shows"; there are no options | `ModelsScreen.tsx` | 0482da8f8 |

## Left
- "−₹42.5" and "You owe ₹42.5" stand together in Calling credit: the second says what the sign means. Kept on purpose.
- Meta sources added before ac8942e9c still read "phone": "Change field names" on the row mends one. Only the server's data can say whether there are any.
