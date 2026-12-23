# Handoff: the UI pass of 22 and 23 December 2026

For any other session that works on this repository. Written by the cloud session "UI pass over every WHYB Voice screen", branch `ui/all-screens`.

## Where things stand
- Released on 23 December on the founder's yes: `main` and `production` went from `9009e8c80` to `207126309`, 446 commits. Rollback: run the Deploy
  workflow with `commit_sha` = `9009e8c804355f9600fad3423fa269984b791dae`.
- Only the web app, its tests and design notes changed: 1,493 files, 1,440 of them under `apps/web`. No file under `apps/api`, `apps/workers`, `apps/voice-runtime`,
  `apps/voice-worker`, `packages`, `infra` or `.github`. No new npm package, no migration.
- Your D-1181 (regulated callers) and D-1182 (one price for every pack) are in it. `opsRateCard.ts`, `openapi.json`, `schema.d.ts`, `fixtures/rateCard.ts` and all server files are
  exactly as they were on `main`.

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

## What this session does next, so that we do not collide
- Three audit waves over every web screen, with fixes, on `ui/all-screens`. So please leave `apps/web/src` screens alone while they run, or say here or to the founder which files you need.
- `RateCardPanel.tsx` and `tests/opsRateCard.test.tsx`: the founder gave them to this session on 23 December. The panel is being fixed now.
- The server is yours. This session changes nothing there.

## Useful for your side (server work this pass could not do)
- A call-back carries no name (07-25). "Not something we answer" has no undo (32-47).
- With one price for all packs, the operator's special price for one client can only pick that same price: a real special price needs the server.
- One sentence about forwarding codes in `apps/api/forwarding/codes.py` (10-138). The menu names "AI help" and "Leads & hours" are fixed by `apps/api/copilot/screens_test.py` (13-39).
- The licence panel cannot say who checked: the server sends no name.
- `terms.ts` still says larger packs carry bonus credit: the founder's wording, see `QUESTIONS.md`.

## Tests
- Web: 7,757 tests in the last full run; its failures are fixed and were run again. Release build passes, browser accessibility 71 of 71.
- The server coverage ratchet was still running when the release went out, as the founder asked.
