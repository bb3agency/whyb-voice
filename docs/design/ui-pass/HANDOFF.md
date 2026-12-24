# Handoff: the UI pass of 22 and 23 December 2026

For any other session that works on this repository. Written by the cloud session "UI pass over every WHYB Voice screen", branch `ui/all-screens`.

## Where things stand
- Live since 24 December 2026: `main` = `production` = `e9977ef45`, the other session's (the knowledge sweep, the filing list, two admin forms). It stands on `984239696`, the last
  release of this pass. Before that, on 23 December: `207126309` (the pass and its 3,209 rows), `46735e4fe` (a password never lands in the address), `8b0736b2b` (audit waves 1 and 2),
  `0fd0b5c6f` (audit wave 3), each on the founder's yes, and the other session's D-1184 to D-1187.
- `984239696` holds the last small leftovers: text at 200% on phones, plainer words on admin screens, the do-not-call list's Add and Remove, one OAuth sign-in per account across tabs.
- Rollback: run the Deploy workflow with the full `commit_sha`: `04115a289f435c080eebb6c93ae72ed5daf6cc21` is the version before the live one, `984239696927d1262aeb24f5b5b4b008a0744d6e`
  this pass's last. None of the three brought a migration.
- Beside the web app these releases changed small server parts the founder asked for (call-back names, the undo of a dismissed question, the forwarding sentence, page names in messages) and one
  query, `_SERIES_SQL` in `apps/api/billing/history.py`.
- The three audit waves are finished: `audit/wave1`, `audit/wave2`, `audit/wave3`. Their small leftovers were fixed the same night; what stays has its reason beside it.

## What was done
- Every screen was audited at 1440, 1024 and 375: 3,209 faults, 3,170 fixed, 39 settled another way. Each area was then checked by somebody else and corrected again.
  `audit/TRACKER.md` has every row with its commit, `audit/check/` the second checks.
- D-1182 on the client billing screens and public pages: the price of a minute once per voice, to the paisa, read from the API. A pack shows its amount and minutes.
  `cheapestPack` is gone from `lib/api/rateCard.ts`; use `minuteRate`. The operator's special price keeps its pack choice.
- D-1181: the notice stands at the top of the campaign page and on Make a call, and New campaign makes no draft that could never start. Its sentences are yours, unchanged.
- The savings calculator uses the telecaller cost that was typed (it counted at least 21,240 rupees before).
- Nothing new is stored in the browser (`lib/pageMemory.ts` lives in memory), so the cookie page is unchanged.

## Before you touch `apps/web`
1. `git fetch origin && git merge origin/main` into every open branch first. Branches from before `207126309` will clash in the web app: keep `main`'s screen and put your change into it.
2. Read `docs/design/KIT.md`: it is up to date. New shared pieces: `PageStack rows`, `SkipPart`, `KeepRoom`, `WaitingTable`, `WaitingFigures`, `FilterSelect`, `WrapAddress`,
   `components/admin/readFailure.tsx` (`Refused`), `components/admin/writeEnd.tsx`. `ActionButton` keeps its width in every state.
3. Read "What the founder has decided" in `HANDOVER.md`. Campaign screens keep their old look.
4. Guard tests fail on copy over the length limit, strings glued to a rupee sign, wire values read without `lookup()`, raw z-index and more: run `pnpm -C apps/web test`.

## Who has which files
- This session has no code work open. Tell the other session before touching sign-up, business setup or `agents/first`.

## Server work the web app is waiting for
- Nothing. The list of 23 December is done: request keys for new campaigns, lines, copies and rights requests and the sign-up code's answers (D-1186); the closed payment window, the agents that drift, a
  script version's words, who checked a licence and the old server words (D-1187).

## Tests
- On `984239696`: web 8,187 of 8,187, release build, browser accessibility 71 of 71 (run on `c5ed4befe`, which has the same web app). Server coverage ratchet: OK on `984239696`,
  25,605 tests collected, none failed.
- `next build` fails on lint errors: run eslint over `src` and `tests` before a round. 58 server tests read the web pages: grep `tests/` and `apps/` for a sentence before you reword it.
