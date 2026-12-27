# Five audit waves and one speed wave, 26 and 27 December 2026

The founder asked for two waves of ten lanes over the whole product for gaps and bugs and one for
speed, and then for the two gap waves once more. This page says what was looked at, how, and what
was not, so that the next audit begins there. Decisions are in `ROADMAP.md` §6 (D-1249 to D-1292);
each mend is a commit with its test. Holes are not described here: the commits say what is now
right.

## How a fault counted

Made to happen (a red test, a request, a browser), or the lines shown that must do it. Mended with a
test seen red and then green. A fact about the outside world was read that day from its own source,
or marked "not verified". Prices, taxes, notices, legal text and the Telugu and Hindi that people
hear were left to the founder.

## What was driven

| Area | How |
|---|---|
| Access | Every route of the api (1,111) as 18 kinds of caller, 19,992 requests: nobody passed a door that was not theirs |
| Money | Ten invented clients over three months, eight stories, 180,208 figures against a second sum of our own |
| Figures | 53,100 figures on screens, in Pip, mails and files at seven moments against one count from the rows: 542 disagreed before, none after |
| Twice and late | 640 of 659 writing routes and 207 jobs doubled, 94 jobs stopped half way and started again |
| Parts away | Database, Redis, file store, payment and mail service refused, silent or slow in turn |
| Deploys | The swap rehearsed with a request every 25 to 50 ms, 27,313 in all; the live ones measured from two places |
| Refusals | 224 ways to say "never call me" and "call another time" in Telugu, Hindi and English (`tests/another_time_or_never_2026_12_27_test.py`) |
| People | One month as a clinic's owner on a phone and one as the operator, in a browser, with stand-ins |
| Tests | 310 lines broken on purpose in the isolation rules, ledgers, credit, opt-outs and the dial gate |

## What a release does now

The new api, receiver and web answer beside the live ones before they take over (D-1272). A change to
`scripts/vps-deploy.sh` counts from the deploy after the one that brings it.

## Not looked at, or not proven

- No real call, model, payment or message was made. What a model says in the new cases, and what
  the phone company charges for a call refused while it rings, is not verified.
- Many vendors' and regulators' sites do not open from the build machine; those facts rest on their
  public repositories, our dated copies, or search results, and are marked so where they are used.
- The words agents listen for in Telugu and Hindi were written by us, not by a native speaker.
- Not run: a load test, a real phone, Safari, a screen reader; an export file opened from Telugu data.
- Bolna, the backup engine, was left alone by the founder's word.
- Of the breaks nobody noticed in the tests, some twenty in opt-outs, the dial gate, pacing and credit
  still have no test of their own; consent, locks, retention, invoices and webhooks were not reached.
- One-time codes in the shown transcript (`apps/workers/redaction.py`): the agent's next question ends the
  waiting for a code only from five words on, and Telugu and Hindi ask in three, so a bare number of four to
  eight digits answered to one is hidden; and a correction in a later turn with more than two words beside
  it stays readable. The first errs to the hiding side; the original is kept.
