# Open questions for the founder

Nothing here was changed. An answer can be one word.

## Answered on 23 Dec
1. The rate card test file is updated and the faults of `RateCardPanel.tsx` may be fixed: yes.
2. The release to `main` and `production`, while the tests run: yes.
3. The cookie page needs no change: the console remembers its last notice, the height of its lists and the swipe hint only while the page is open
   (`lib/pageMemory.ts`), and stores nothing new in the browser.

## Answered later on 23 Dec
Rows of `audit/TRACKER.md` in brackets.
- Campaigns: a darker gold for the "Integrations" title (09-15) and a darker step badge (02-33): yes. The brown menu badge and the rest of the campaign look: later, by the founder.
- Messages on a computer go to the bottom middle (33-60): yes. The band of symbols on the Go live card goes (04-31).
- One Settings page (13-3): no. "Recompute the cap" loses its typed word (15-102). The consent tick says "call forwarding" (10-157). The Hindi demo line says "noted" (22-16).
- Pip's panel over the page (01-5) and the small print on Verify your business (04-100): fine as they are. The brands' logos (11-77) and "Copy recording again" (17-81): fine.
- To be fixed: call-backs show the person's name (07-25), Undo for "Not something we answer" (32-47), the Airtel sentence after real research (10-138), the padding of the Leads table (39-12), and the names
  "Leads & hours" and "AI help" after an analysis, not a guess (08-106, 13-39).
- The operator's special price form (15-62, 15-63, 15-65, 15-117, 36-13) is no longer to be left alone: no machine ids in the rows, no hints to places that moved, a short note, a finished confirm box,
  and a success message that names the purchase and the price. The session on `feat/client-special-price` builds them.
- Terms 6.1 ("larger packs carry bonus credit") is corrected on `fix/terms-one-price`, approved by the founder.

## Still open
- Licence panel, admin KYC: "Licensed. Calls out only from a 1600 number", though we have none to give (proposed: "Licensed. Outgoing calls blocked"), and "Not a finance business" when nobody has
  checked (proposed: "Not checked. Nothing says it is a finance business").
- The search descriptions of /legal and /legal/terms are 169 and 161 letters long. Shorten?

## Checked
- The live price list says credit lasts 12 months, as the refund policy does.

## Asked 23 Dec 2026, after the third audit wave (public site)

| # | Question | Recommendation | Answer |
|---|---|---|---|
| W3-1 | Home, closing panel: "We build the agent with you" stands above a button where owners build it themselves | Say that they build it in the dashboard and we help when asked | 23 Dec: as recommended |
| W3-2 | "No six-week ramp, no re-hiring in four months" (home, Why WHYB Voice) has no source | "No training weeks, no re-hiring" without numbers | 23 Dec: as recommended |
| W3-3 | /security draws an audit log; the entries are written, but clients have no screen that shows them | Keep the sentence, take the picture off until there is a screen | 23 Dec: as recommended |
| W3-4 | Three pages name two things before the first outgoing call; since 17 Nov owners also confirm their calling numbers (`a2p_declaration_enforced_from`, live value not checked) | Name all three | 23 Dec: as recommended |
| W3-5 | One sentence on where data is processed (home, /security) is hard to follow; legal wording | Rewrite in plain words, the founder reads it before it goes live | 23 Dec: the founder read the new sentence and said yes |
| W3-6 | A partner's code is lost after a cancelled Google sign-up | Keep it on the server with the sign-up, nothing new in the browser | settled by D-1184: the cancelled page names the partner's link, and the set-up form has a field for the code |
