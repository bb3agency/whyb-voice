# Wave 2 ("Break it"), key f: integrations, lead sources, WhatsApp, billing, team, alerts, AI model, account

`c/` is `apps/web/src/app/c/[slug]/`. Every read of these pages was refused one at a time (cut off too on billing and alerts), and the pages were fed 200-letter names, 60-letter words, Telugu
and Hindi, crores, four paise, minus amounts, nulls and words the app does not know. In the browser the order, the API key, the invite, the removal of a person, the limit and the lead source were pressed twice, left,
or answered late or never; the platform fee, auto top-up and signing secrets were attacked in tests; the other buttons were read in the code.

| # | | place, width, state | what was wrong, with numbers | cause | fixed in |
|---|---|---|---|---|---|
| 1 | A | Add credit, the drawer closed while the order is being made (3 s) | The payment window opened all the same, over the page the owner had gone back to | `c/billing/useTopUpPayment.ts`; the order's answer opened it whatever had happened since | 18ab59126 (`lib/usePaymentWindow.ts`): closing drops it, and so does leaving the page. Auto top-up and the platform fee too |
| 2 | A | Platform fee, just paid, one failed re-read of the fee (it is read every 4 s) | The card turned into "did not load", then came back with "Do not pay again" gone and "Pay ₹999" live for a fee already paid | `c/billing/PlatformFeeCard.tsx`: the error took the card and what it knew away | 18ab59126 |
| 3 | A | Make an API key, Add destination, Add lead source, New secret: the drawer closed, or another kind chosen, before the answer | The key or signing secret was made and never shown. It cannot be shown again, and the list has a key nobody holds | `console/drawer.tsx` closed over a save; `create.reset()` on close | 6a1a18773: the drawer waits for the answer, as a dialog does |
| 4 | A | Auto top-up on, an amount box empty or below the least | The switch could not be turned off (greyed, or the server refused the amount with it), so the next debit was still taken | `c/billing/AutoRechargePanel.tsx` sent what was being typed | 18ab59126: off is never held back and sends the saved amounts |
| 5 | A | Auto top-up, the approval's check got no answer | "Try again" on "Approve a payment method": a second approval at the bank for one top-up | same file | 18ab59126: "Do not approve again yet", and the card looks for the bank's answer every 10 s |
| 6 | B | Add credit and platform fee, paid, the check got no answer | "Do not pay again", and under it "Check whether it did before you try again" | the words for any write that may be repeated | 18ab59126 |
| 7 | B | Platform fee, the check got no answer but the payment was good | "Do not pay again" and "Checking" stayed after the record said paid; "within about a minute" stayed for ever | `lib/api/platformFee.ts` waited only after a good check | 18ab59126 |
| 8 | B | A secret on the screen (key, signing secret, lead source, WhatsApp PIN), page reloaded or a link followed | Gone without a question | no `useUnsavedGuard` | 6a1a18773 |
| 9 | B | Add a key, destination or lead source, no answer came | "Check whether it did before you try again": the list then shows a key or source whose secret nobody saw, and a second press makes a second one | the general words | c8e5e6461: says to revoke it, or to issue a new secret on it |
| 10 | B | Unfinished payments, Refunds, Calling credit, one failed re-read | "Don't pay again yet", the refund or the balance was replaced by "did not load" | `UnfinishedPayments.tsx`, `RefundsOnTheWay.tsx`, `BillingScreen.tsx` asked for the error before the answer they had | d0e03721f: it stays, with a line that it is from a moment ago |
| 11 | B | Statements, "Show earlier months" fails | Every month already on the screen went | `StatementsView.tsx` | d0e03721f |
| 12 | B | Alerts, ticks not saved yet; the owner changes something on another computer, or a second change is made while the first saves | The ticks went without a word (the form was drawn afresh for every new answer) | `c/settings/alerts/AlertTable.tsx` `key={JSON.stringify(...)}` | 487292862 |
| 13 | B | Lead sources & hours, hours being changed; a Follow-up is paused elsewhere, or the save lands | The saved hours were put back over what was being changed | `c/lead-sources/CallingPlan.tsx` | 487292862 |
| 14 | B | Alerts, a daily limit of 15; call-backs kept trying for 45 minutes | The list showed its first choice: "5", "30 minutes" | a `select` whose value is not in it | 487292862 (`lib/withSaved.ts`) |
| 15 | B | Change what is sent, Field names: closed while it saves, another one opened | The first save closed the second one's drawer, with what was typed in it | `EditEndpointDrawer.tsx`, `FieldsDrawer.tsx` | 6a1a18773 |
| 16 | B | Team, a second address typed while the first invite is sent (8 s) | The box was emptied when the first one went | `c/settings/team/InviteForm.tsx` | 6a1a18773 |
| 17 | B | Integrations, Add a key and Replace, a key pasted with a space after it | Saved with the space, and refused by the service on every call | `ConnectedAccounts.tsx` | c8e5e6461 |
| 18 | B | Disconnect an account, delete an integration, remove a person from alerts: the answer lost, pressed again | "Not found", though it was done; of an integration in two halves the second stayed | `lib/api/actions.ts`, `teamAlerts.ts` | c8e5e6461 |
| 19 | B | WhatsApp, Messages we sent, an outcome this build does not know | The whole WhatsApp section went | `whatsapp/AccountControl.tsx` read a word from the server off a plain list | c8e5e6461 |
| 20 | B | Lead sources, Waiting for you, words at 200%, 375 | "Don't call" stood 91px off the screen | `console/actionRow.tsx` | c8e5e6461 |
| 21 | B | Voices and rates beside the month's figures | 12.96 minutes read "12.9" on the card and "13" above it | `billing/VoiceTiers.tsx` cut where the rest rounds | 300b456b5 |
| 22 | B | Spending limit, saved, then changed in another tab | The boxes kept the old limit, and the next save put it back | `billing/UsageTab.tsx` | 18ab59126 |
| 23 | C | Owing a few paise; ₹0.04 left | "You owe ₹0", "₹0 left. All calls stop at ₹0." | one decimal, for an amount to be paid | 18ab59126, d0e03721f |
| 24 | C | Spending limit and low-credit line of ₹812.55 | "₹812.6" beside a box that says 812.55 | same | 300b456b5 |
| 25 | C | Less than a day of credit left | "About 0 days left" | `billing/WalletHero.tsx` | d0e03721f |
| 26 | C | Where your credit went, in crores | ₹1,23,45,67,890 ran over the ring | `arc/donut-chart.tsx` | d0e03721f |
| 27 | C | Billing, words at 200%, 375 | The page moved sideways by 53px: amounts with a chip, the fee table | the three cards | d0e03721f |
| 28 | C | Platform fee, a status this build does not know | The server's own word, "something_new_here" | `lib/api/platformFee.ts` | d0e03721f |
| 29 | C | Auto top-up, an amount empty | "Approve a payment method" grey with its reason 300px below | `AutoRechargePanel.tsx` | d0e03721f |
| 30 | C | Platform fee paid, or a colleague paid it, another tab still open | The refusal left "Pay" live | `PlatformFeeCard.tsx` | 18ab59126: reads the fee again |
| 31 | B | Integrations, API keys, Your account, any of 17 reads failing | "We could not load this." did not say what; five of them together on one page | each panel | e06b24c28 |
| 32 | C | Remove somebody from the team | "They are signed out now." before the press, and still there when nobody knew whether it had worked | `c/settings/team/TeamScreen.tsx` | 761a094d5 |
| 33 | C | A destination without an address | A row with no name at all | `EndpointList.tsx` | e06b24c28 |
| 34 | B | Windows contrast themes, every page | A switch could not be seen, on or off; a chart's key had lost its colours | backgrounds are taken away there | b56c9bdce (`app/globals.css`) |

## Held under attack (nothing to do)
- Pressed twice: one request each (order, key, invite, limit, removal). Wave 1's A rows were read again in the code and hold.
- Every read of billing, integrations, lead sources, team, alerts and AI model failing alone: the rest of the page stands and a retry is offered. A reply cut off half way was still being asked for again after 25 s; what it ends in was not seen.
- Names of 200 letters, words of 60, Telugu, Hindi and emoji, crores, minus and zero, every nullable field null, words the app does not know; 320, 768, 1920, 1366x650, 200% zoom: nothing cut, nothing sideways, no page error.

## Left
- Credit history and the balance show one decimal (founder, 27 Oct 2026): a charge of 4 paise reads "₹0" there. The CSV, the receipt and the statement are to the paisa.
- A payment window closed without paying is listed as "Still settling. Don't pay again yet." for as long as the server calls it `settling`: only the server can know it was closed (not ours: apps/api).
- Two tabs open on Integrations when a Google, Zoho or HubSpot sign-in comes back: both may finish it, and one then shows an error although the account is connected. Telling them apart needs a new mark in the browser's storage, which is not allowed.
