# Wave 3: one product. The operator's journeys from page to page

Seven journeys walked in the preview: a new client; a client who complains; something is wrong; month end; keys, voices and words; a colleague joins and leaves; closing a client. Asked at each hand-over: does the next page
know where I came from, is the figure right everywhere, is the next step clear, can I go back, can it happen to the wrong client.
`A/` is `apps/web/src/app/admin/`, `T/` is `A/tenants/[tenantId]/`.

| # | A/B/C | Place, width, state | What is wrong | Cause | Fixed in, or why not |
|---|---|---|---|---|---|
| 1 | A | Client health and a client's Overview, "Fix deliveries", every width | Leads to `/c/<client>/integrations` on the operator's host, which answers "not found" there (`infra/nginx/whyb.conf.template:589`); on one host it opens without the operator's pass | lib/api/clientHealth.ts `deliveries_failing` | 4542ae983 |
| 2 | A | Closing the account, once closed | "The numbers are not released: only release or port them if the client asks." The server holds each rented number and releases it before its next rent day, at most 30 days (D-860, `tenancy/closure.py:40`). An operator who waits loses the client's number. The form before closing did not mention numbers | T/closure/ClosureScreen.tsx | 70ba2203b. Said before and after closing |
| 3 | B | Outgoing calls halted for every client, any page but Operations | Said nowhere: a client's Overview finds "nothing wrong", and whoever halted them has nothing to remind them to resume | no reader of the platform state outside Operations | f4101b01d, f03cd7f97. One line over every page, with the way there. Only for admins who may read it |
| 4 | B | Money board, month set to November, a client opened | The client's Spend shows December, and so does Invoice after it. Back and reload fell to December too | FleetSpendScreen.tsx, SpendScreen.tsx, InvoiceScreen.tsx: the month lived in each page alone | 95ae1ce9a. It is in the address (`?month=`) and goes with the links between the three |
| 5 | B | New client made, one of the six steps opened, then Back or reload | An empty form: the steps are gone, and nothing else lists them | A/new/NewClientScreen.tsx | e45c40ed8. The menu's "New client", pressed under the steps, now gives an empty form too (it did nothing) |
| 6 | B | View as client, then the browser's Back | It never gets back: the start page in between opens the client's console again, and starts another logged session each time | A/view-as/page.tsx `location.assign` | ab6258050 |
| 7 | B | View as client, Exit | Lands on the list of all clients; the same client has to be found again | app/c/[slug]/ViewAsBanner.tsx | ab6258050. Lands on that client's page |
| 8 | B | A client whose calls out are refused for money: no credit, spending limit, unpaid fee, a dispute, an ended trial | On the health board all lead to the Overview, which settles none of them; on the Overview there was no link at all | clientHealth.ts `causeHref` | 4542ae983. Credits, Spend, Commercials, Payments |
| 9 | B | Overview, "Record a payment" (twice on the page) | Opens Credits, where a button of the same name has to be pressed again | HealthSummary.tsx, CreditsScreen.tsx | 4542ae983. The form is open on arrival; a reload does not open it again |
| 10 | B | Clients, the chip "Identity not filed" of one client | Opens the queue of all held clients, where the same client has to be found | A/page.tsx | 4542ae983. Opens that client's identity page |
| 11 | B | Identity reviews, after Approve or Reject | The page ends there: back to the list for every client | T/kyc/KycReviewPanel.tsx | e45c40ed8. "2 more to review. Next: Godavari Motors" |
| 12 | B | Overview, Last calls | "See the calls below; open one as the client": none of them could be opened | HealthSummary.tsx | 4542ae983. Each row opens its call; "All calls" as before |
| 13 | B | Alerts, an alarm about one client | The client stood there as `tenant_id=0190…` only | A/ops/alerts/AlertsScreen.tsx | a8053694e. The client's name, with its link |
| 14 | C | "Calls almost stopped" on Client health is "Calls stopped" on the client's Overview, over "3 calls this week" | Two names for one signal | HealthSummary.tsx read the label past `signalLabel` | 4542ae983 |
| 15 | C | Closing the account, "refund it on the credits page first" | No link | T/closure/ClosureScreen.tsx | 70ba2203b |
| 16 | C | Spend, "Other blockers are under Compliance, on Before their first call" | No link | T/SpendCapPanel.tsx | f03cd7f97 |

## Listed only: settled by the founder
RateCardPanel, two notes under the margins send the operator to another place without a link: "Record it under Per-minute rates" (that is in the Voice engine section) and "Record the invoice under Voice plan fee" (lower on the same page). C, both; fixed 23 Dec, each name is a link.
The special price form could not be opened in this preview: its made-up answer says no price can be set for the client.

## The A and B fixes of waves 1 and 2 (keys g and h), together
Seen in the preview: the month box, the client list's rows, the words of a dispute, the only owner's removal, the identity decision, halting and resuming, the form open in a drawer over the wallet.
By their tests, run again after everything above: lost answers (credits, refunds, gifts, numbers, new client, roles, halt, engine switch, maintenance, announcements), a panel in an unknown state, a failed re-read over an open form, calling numbers,
Find, payments. None had come apart. Four tests failed on words only (`opsUnsureAnswers`, `adminPanelResilience`), and three cases of the server's `credit_stop_copy_test`: told to b-words-admin.

## Not looked at
What a real host does with the two addresses (one host in the preview); a halt at a real carrier; numbers really released after closing; Safari.
