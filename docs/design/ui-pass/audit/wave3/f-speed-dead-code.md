# Wave 3, f-speed-dead-code: speed, and what the pass left behind

Put together from the commits: the fixer was stopped before writing its own list, so its measurements before and after are not here, and a page not named below is not known to be fast.

| # | What was wrong | Fixed in |
|---|---|---|
| 1 | Six kit components no screen drew, parts of the old campaign and first-agent pages, and their styles | b4dcbd55d |
| 2 | The legal register, with our own notes on it, went out in the scripts of every page, for one address | 5e93e4ddd: `lib/companyFacts.ts`, held to the register by a test |
| 3 | Two month boxes; two hooks named `useLanded` | 1045233e7: `components/monthField.tsx`; `lib/useMadeRow.ts` |
| 4 | The dashboard sent its late reads one after the other, Pip's notes pushed it down, and a write nobody pressed read the whole page again | b647ec5d1 |
| 5 | Things that arrived late pushed the page: bookings on Make a call, keys, a lead's permission, the credit left in the menu, the operator's balances | cad78a8a6 |
| 6 | A notice that never answers kept Alerts and Lead sources away for as long as it hung | f5de0ed68: a few seconds |
| 7 | Typing over a long list: Leads drew its table for every letter (93 ms with 100 rows), Do not call its 500 rows | 29935512e |
| 8 | On a phone Call logs, Leads, Improve, Client health, Held accounts and Spend dropped a line when their sentence arrived | 9d0d66704 |
| 9 | Code only its own tests used, and the drawer's `formId`, passed by nine drawers and read by nothing | 9129af737 |
| 10 | The sentence on top of the dashboard and of Leads said one stage name and then another | a708f5281 |

Script size (gzip, release build, mean per page, before the pass and on 23 Dec): client console 383 and 418 KB, operator's console 317 and 355, public pages 210 and 222. The growth is the new shared pieces.
`/c` (210 to 328) and the return from Google (232 to 331) draw the dashboard's own frame while it opens, so they load what the dashboard needs a moment later. Nothing heavy is loaded where it is not used.
