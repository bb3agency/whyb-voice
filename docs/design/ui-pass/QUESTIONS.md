# Open questions for the founder

Nothing here was changed. An answer can be one word.

## Before the release
1. **Rate card test file and panel** (`tests/opsRateCard.test.tsx`, `RateCardPanel.tsx`, both on the "do not edit" list). 17 tests fail only because the panels
   around the rate card have new words. A version that joins both sides passes. The panel itself has 13 faults left; the worst: a refused "Record card" says why
   outside the window. May this session do both, now that the one-price work is on `main`?
2. **Cookie page** (legal wording). The app now keeps three small things in the browser: our last announcement and how tall it was, how tall a few lists were in the operator
   console, and that the swipe hint on Calls was seen. No client data. Proposed entry: "Our last notice to you: local storage. The last announcement we showed at the top of your dashboard and how
   tall it was, so that the page does not jump when it opens, and a mark that you have seen the hint about swiping a call. It is about our service, not about you or your
   callers, and is never sent to us." If not: the three are taken out.
3. **The release itself**: a new yes for `main` and `production`.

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
