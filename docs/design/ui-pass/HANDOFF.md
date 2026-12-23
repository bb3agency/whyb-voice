# Handoff: the UI pass of 22 and 23 December 2026

For any other session that works on this repository. Written by the cloud session "UI pass over every WHYB Voice screen", branch `ui/all-screens`.

## Where things stand
- Live since 23 December 2026, 20:07 UTC: `main` = `production` = `0fd0b5c6f`. Four releases that day, each on the founder's yes: `207126309` (the pass and its 3,209 rows),
  `46735e4fe` (a password never lands in the address), `8b0736b2b` (audit waves 1 and 2), `0fd0b5c6f` (audit wave 3).
- Rollback of the last one: run the Deploy workflow with `commit_sha` = `8b0736b2bb94a9abd89a332b2bb39e89a871deca`. No migration came with any of them.
- Beside the web app these releases changed small server parts the founder asked for (call-back names, the undo of a dismissed question, the forwarding sentence, page names in messages) and one
  query, `_SERIES_SQL` in `apps/api/billing/history.py`.
- The three audit waves are finished: `audit/wave1`, `audit/wave2`, `audit/wave3`.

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
- This session has no code work open. Sign-up, business setup and `agents/first` are being redesigned by the other session, at the founder's request (23 Dec): leave those to it.

## Server work the web app is waiting for
- `POST /v1/compliance/rights-requests` ignores `Idempotency-Key`. A new campaign draft, a new line and Duplicate have no request key, so a lost answer can make two.
- `complete_signup` answers `code_expired` or `invalid_code`, which tells a stranger whether an address has an account.
- A payment window that was closed shows "Still settling" until the server says otherwise. Drift shows counts, not agents. The script's version list carries no words.
- A partner's code is lost when a Google sign-up is cancelled (`QUESTIONS.md`, W3-6).
- Old words that come from the server: "ask your WHYB Voice team", "Asked for a call back", "turn it back on", "Offer a call back".
- The licence panel cannot say who checked: the server sends no name.

## Tests
- On `0fd0b5c6f`: web 8,153 of 8,153, release build, browser accessibility 71 of 71. Server coverage ratchet: green on `8b0736b2b`; on `0fd0b5c6f` it was still running at the release, as the
  founder asked.
- `next build` fails on lint errors: run eslint over `src` and `tests` before a round. 58 server tests read the web pages: grep `tests/` and `apps/` for a sentence before you reword it.
