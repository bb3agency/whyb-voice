# Open questions for the founder

Nothing here was changed. An answer can be one word.

## Answered on 23 Dec
1. The rate card test file is updated and the faults of `RateCardPanel.tsx` may be fixed: yes.
2. The release to `main` and `production`, while the tests run: yes.
3. The cookie page needs no change: the console remembers its last notice, the height of its lists and the swipe hint only while the page is open
   (`lib/pageMemory.ts`), and stores nothing new in the browser.

## Wording that is yours
4. Terms: "larger packs carry bonus credit" (`lib/legal/terms.ts`). Every pack has one price now.
5. Licence panel, admin KYC: "Licensed. Calls out only from a 1600 number", though we have none to give (proposed: "Licensed. Outgoing calls blocked"), and "Not a finance
   business" when nobody has checked (proposed: "Not checked. Nothing says it is a finance business").
6. The consent tick on the existing-number test: "test the forward" or "call forwarding"?
7. The Hindi example call on /industries says the demo class is booked; another page says agents do not book demo classes. "Noted" instead?
8. The search descriptions of /legal and /legal/terms are 169 and 161 letters long. Shorten?

## Look
9. Campaigns keep their look, so these two stand: a darker gold for the "Integrations" title (hard to read now), and a slightly darker badge on the campaign steps.
10. Messages on a computer: bottom right (your choice of 24 Oct) covers the last row's buttons. Bottom middle?
11. The band of drawn symbols on the Go live card: keep?
12. One Settings page for clients to start from? It needs the server's list of screens too.
13. "Recompute the cap" asks for a typed word though it only checks again. Drop the word?

## Needs the server
- A call-back carries no name. "Not something we answer" has no undo. The special price for one client can only choose among the packs' prices, which are all the same now.
  One sentence about forwarding codes (`apps/api/forwarding/codes.py`). The menu names "AI help" and "Leads & hours". Who checked a licence.

## Please check
- The live credit term is 12 months, as the refund policy says: /pricing prints the live setting.
