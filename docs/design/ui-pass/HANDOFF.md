# Handoff: the UI pass of 22 and 23 December 2026

For any other session that works on this repository. Written by the cloud session "UI pass over every WHYB Voice screen", branch `ui/all-screens`.

## Where things stand
- Live since 25 December 2026 (IST): `main` = `production` = `b45bb6c63`: the other session's legal pages in ordinary letters, public pictures and new sign-in pages, on this branch's `dac961425` (two words in normal letters).
- Before it, `8649aa2f7`: the page error on the home and pricing pages, the home page's left edge, price line and tool names, the footer in
  large text, and the empty-credit guard. It stands on the other session's `d64632f1c` (D-1188 to D-1190, the new home page and public pages). Before that, `984239696` and, on 23 December: `207126309` (the pass and its 3,209 rows), `46735e4fe` (a password never lands in the address), `8b0736b2b` (audit waves 1 and 2),
  `0fd0b5c6f` (audit wave 3), each on the founder's yes, and the other session's D-1184 to D-1187.
- `984239696` holds the last small leftovers: text at 200% on phones, plainer words on admin screens, the do-not-call list's Add and Remove, one OAuth sign-in per account across tabs.
- Rollback: run the Deploy workflow with the full `commit_sha`: `dac9614254cb7a0bcc4ca8e30778aa3c91d505eb` is this branch's release before the live one. Nothing since has brought a migration.
- `patches/next@15.5.28.patch` is React's own fix for a page error (#418) that Next.js 15.5 does not carry. `tests/hydrationReplay.test.ts` fails without it. Drop both, and the entry in
  `pnpm-workspace.yaml`, when Next.js moves to a version that has the fix (16.5.3 has it, 15.5.31 does not).
- Beside the web app these releases changed small server parts the founder asked for (call-back names, the undo of a dismissed question, the forwarding sentence, page names in messages) and one
  query, `_SERIES_SQL` in `apps/api/billing/history.py`.
- The backend has had its own audit since, five waves on 25 and 26 December: `docs/evidence/backend-audit-2026-12-26.md` lists every fix.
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
- On `8649aa2f7`: web 8,172 of 8,172, release build, types, eslint, browser accessibility 71 of 71, and the server coverage ratchet: OK.
- On `b45bb6c63`: the server suite passed but for `test_one_unreachable_phone_company_does_not_stop_the_sweep`, which met a call another test had left and asked the real Plivo address about it. `FakeCarrier` now
  answers its own call lists. Four shards can outlast a two-hour job limit; six took 70 minutes.
- `next build` fails on lint errors: run eslint over `src` and `tests` before a round. 58 server tests read the web pages: grep `tests/` and `apps/` for a sentence before you reword it.
