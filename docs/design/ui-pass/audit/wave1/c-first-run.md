# Wave 1: first run, set-up, Business profile, Go live, rules and records, Help and the tours

Looked at 1440 and 375 as owner, staff, trial and new account, and used from start to end with a sample API that keeps what is saved. `C/` is `apps/web/src/app/c/[slug]/`.

| # | A/B/C | place, width, state | what is wrong, with numbers | cause file:line | fixed in commit, or why not |
|---|---|---|---|---|---|
| 1 | A | Messaging consent, Record their answer, every width | Check number A, open the drawer, close it, check number B, press "Record their answer": the form opened with A, so B's yes or no was saved for A. "Discard changes" kept the typed number, call and proof too | C/messaging-consent/page.tsx:52, consentForm.ts:171 | dbec03914 |
| 2 | B | Business profile, All answers, a second tab, Pip or a colleague saves | The page kept its first copy: the untouched topic turned into "Not saved yet." and its Save put the old answer back over the new one | C/settings/business/BusinessProfileScreen.tsx:219 | d3f7c0513 |
| 3 | B | Business profile, What you offer, both ways | "1,500", "₹1500" and "1500/-" were refused; only bare digits were taken | lib/api/businessProfile.ts toPatch | d3f7c0513 |
| 4 | B | Business profile, a list with an empty row above a wrong one | The refusal stood under the empty row: empty rows are not sent, so the numbers of the rows differ | ProfileSection.tsx:61, SetupWizard.tsx:206 | d3f7c0513 |
| 5 | B | Branches, a business with one place | An address without a name was refused; one place has nothing to be told apart from | lib/api/businessProfile.ts toPatch | d3f7c0513 (sent as "Main") |
| 6 | C | Business profile, Add a branch / service / question / person | The new row stood empty and the focus stayed on Add under it: a tap more for each row, eight steps long | components/businessProfile/fields.tsx RowList | d3f7c0513 |
| 7 | C | Business profile, One at a time, a refused answer | The same message twice: under its box and again in the notice | SetupWizard.tsx:419 | d3f7c0513 |
| 8 | C | Business profile, Rules for callers with nothing in it | A green "Done" over an empty box | BusinessProfileScreen.tsx isEmpty | d3f7c0513 |
| 9 | B | Verify your business, everything sent, pledge accepted | "Finish these steps to make outgoing calls." over "Nothing to do. We will tell you when it is reviewed." | C/verify-business/page.tsx:134 | 52a608755 |
| 10 | B | Verify your business, details half typed, a menu link pressed | Legal name, GSTIN and owner were lost without a question | C/verify-business/Steps.tsx DetailsForm | 52a608755 |
| 11 | B | Verify your business and Agreements, opened from Go live, last thing done | No way on but the small "Back to going live" over the title; Agreements led elsewhere and out of the guide | verify-business/page.tsx, agreements/Readiness.tsx | 52a608755 ("Continue going live") |
| 12 | C | Verify your business, no number yet, 1440 and 375 | Two cards under each other with a button each to the same page ("Get a number", "Go to phone numbers") | CallingNumbers.tsx NoNumberYet | 52a608755 |
| 13 | C | Do not call, a check that finds the number on the list | "Reason" and "Add 1 number" were still offered beside "On the list" | C/do-not-call/NumberField.tsx:133 | 0b9840a7d |
| 14 | C | Do not call, all numbers already listed | "0 numbers added." first and in bold | C/do-not-call/copy.ts addedLines | 0b9840a7d |
| 15 | C | Do not call, Check with an empty box | The message came, but the box was not marked and did not take the focus (Messaging consent does both) | C/do-not-call/NumberField.tsx:76 | 0b9840a7d |
| 16 | B | Show me around (account), a new free trial, 1024 and up | Step 3 of 4 pointed at "Leads", which stands folded away in a trial's menu: a ring round a strip of nothing | lib/accountTour.ts marked | f5e7e880c |
| 17 | B | Show me around (account), step 1, 1440, an announcement over the page | The ring stood 37px too high, round "AI agents" and an empty strip: it was placed before the announcement arrived and never again | C/agents/[agentId]/tour/AgentTour.tsx measure | 8fc6e33f2 |
| 18 | C | Verify your business, staff | "Go to step 4" led to a step they may not do | C/verify-business/page.tsx:149 | 13ef4f11a |
| 19 | C | First agent, last step, Go live card, 1440 and 375 (04-31) | The band of drawn symbols | C/agents/first/ResultStep.tsx | bca74b906 (founder, 23 Dec) |
| 20 | C | First agent, last step, once the agent takes calls | "Ready for test calls." and "Go live" over three ticked steps | C/agents/first/ResultStep.tsx | 89533de0d |
| 21 | B | Business profile, the end of the questions, an answer that stops calls was skipped | "Still needed for calls: Add someone who can take a call." with "Go to dashboard" as the filled button, and no button for the thing itself | C/settings/business/SetupDone.tsx:90 | bb65a7bdc |
| 22 | B | Business profile, All answers, "Your setup" | "Next" was Common questions, which only helps, while People who take calls, which stops calls, stood last | C/SetupChecklist.tsx:44 | bb65a7bdc |
| 23 | C | Business profile, a refused save, 375 | The focus stayed on Save, with the marked box off the screen above | ProfileSection.tsx, SetupWizard.tsx | bb65a7bdc |
| 24 | C | Data rights, Export their data for a logged request | After the file nothing said that the request stays open and its 90 days run on | C/data-rights/SubjectExport.tsx | ee1fcca6b |
| 25 | C | Verify your business, the record or the pledge not loaded | "Finish these steps to make outgoing calls." over a failed read, also to a business that is verified | C/verify-business/page.tsx | 7543d2376 |

Tried and right: New agent (short and long form, voice, finish), the first agent from the first words to the test call and its result, Go live in each of its states, a refused and an accepted set of agreements,
call notices, the three data rights tasks, the certificate, Forget, the short and full notice, If data leaks, the help pages, both tours on a phone, each page with a failed read and as staff.
