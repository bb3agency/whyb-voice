# Backend audit, 25 and 26 December 2026

Five waves over the whole backend: `apps/api`, `apps/workers`, `apps/voice-runtime`, `apps/voice-worker`,
`packages/shared`, the migrations, and the scripts that run on the server. About 430 faults were found and fixed, 41 of
them serious (money, calls to real people, lost data, one client reaching another, or a feature that stopped for good).

| Wave | The question it asked |
|---|---|
| 1 | Is each part right by itself? |
| 2 | One client never reaches another; personal data and the law; secrets and sign-in; hostile input |
| 3 | Two things at once; dates and times; an outside service failing; money end to end |
| 4 | Whole journeys: signing up, calling, paying, leaving |
| 5 | The fixes of waves 1 to 4 read again by somebody else, and every file no wave had read |

Each fix says in its own message what is now right; the lists below are those messages, by the part they came from. A
fault was counted only when it was shown to happen, and fixed with a test that fails without the fix where one can.
Decisions made on the way are rows D-1204 to D-1236 and D-1238 of `docs/ROADMAP.md`.

## Wave 1

### Accounts and access

- Bad input, a signed-in operator and a repeated call each get the answer they are owed (`3f34d3a2a`)
- A change to the team looks again at who is making it, and a doubled Google sign-in works (`4330b3e05`)

### Agents, first half

- A change one line or campaign did not take is tried again, and is not called done (`3837cdf59`)
- Saving a hand-over list keeps the name of who took each past call (`df1416aa0`)
- A deleted agent no longer stands among the working ones on settings screens (`4f3728c10`)
- A voice is auditioned in the language of the opening it says (`9b58590aa`)
- Going back to an old script keeps today's business facts and pinned facts (`0d81e4e72`)

### Calling rules and campaigns

- A re-called campaign keeps the owner's switched-off people out, and a moved start is never cleared (`138768be4`)
- A filing that never left us keeps the date of the last one that did (`5c20892a5`)
- Contact sheets are read safely and whole, and a rename keeps edits saved meanwhile (`88c179045`)
- The email about a deleted campaign says whether it was a draft or had made calls (`293d1264c`)

### Live calls and engines

- A call keeps its minutes when the phone company's account cannot be read, and an erased person's late report keeps no tool answers (`d705f6021`)
- Waking several copies of the call loop ends though one of them goes silent (`06501d70a`)
- The last line is said by the next voice when one answers without sound (`24320c04e`)
- A provider that is down for a moment is asked again, and is not taken for a refusal (`1182b162e`)
- Whoever picked up hears why a failing call ends, though the mailbox check was still on (`87be5ebb1`)
- An Idempotency-Key too long to keep is refused with what to send instead (`143f90190`)

### Background jobs, first half

- What a model writes is always storable, and a page with an open head is read (`07fc71f38`)
- A line break in a table cell and text in a content control are read as written (`9380b30c0`)
- A long quote is cut after a whole word, so a true one is found in its source (`3e0719e06`)
- Every complaint the carrier lists is recorded and its owner told, and deadlines read in IST (`3ebb74dba`)
- Worker sweeps reach every account: they resume where they stopped and one failure ends no walk (`e0ccb356d`)

### Billing and money

- A payment is priced at the card in force when the client paid, whenever we hear of it (`44350c680`)
- Credit set aside for a refund or a dispute is given back by its own outcome alone (`c49459f5b`)
- Only a later challenge reopens a decided payment dispute; set-aside credit is not correctable by hand (`c4baff3f0`)
- A withdrawn rate card is announced to nobody (`74860ad11`)
- An automatic top-up stopped before its order was opened frees the slot and blames nobody (`a6bed3ac1`)
- Credit that lapsed is taken once, however often its purchase is held (`b4c2a2625`)
- Every super admin is told of a free grant, whichever address refuses (`c87bfa0d4`)

### Admin, operations and healer

- fix(ops): a console save or revert cannot take away what calls run on (`e6feaf83e`)
- fix(healer): one broken call counts once, and the same way before and after a repair (`45a56c675`)
- fix(healer): an outage does not hold again a line a person turned back on (`34eea64da`)
- fix(maintenance): a window's end reopens the platform in the commit that ends it (`e03a466c6`)
- fix(maintenance): a scheduled window shortened by its end keeps the five minute minimum (`495697197`)
- fix(healer): a voice somebody picks while the healer probes is kept (`967f42452`)
- fix(ops): a pasted key loses its stray space, and a key rewrap goes on where it stopped (`fcddfed74`)
- fix(healer): the screen says when a line could not be held, and a second close writes no audit row (`1de07115e`)
- fix(ops): the rewrap's place is kept under the active key's number (`56bb2f5bb`)
- fix(ops): the longest call setting states the ceiling calls are held to (`ecb085d88`)

### Background jobs, second half

- A maintenance window ends whole after a stopped worker, and an agent that refused the restore is tried again (`495aead3e`)
- A long quote behind a step's outcome is cut after a whole word, so a true one is found (`ea29855cd`)
- A held number is owed back to its agent until the platform took it (`2ed51d07b`)
- A catch-up listing is remembered as heard once its calls were gone through (`3744c84f2`)
- A call's key moments are erased with its reading, also when it gave no details (`e0b5ba5fb`)
- The hourly repair of call mistakes gives every due agent its turn (`46a2da9ea`)
- A pinned fact an agent could not take for now is tried again (`5da4c2c1c`)
- A long quote behind a line of the company training is cut after a whole word (`ef7ff04a8`)
- Say how long an agent that missed the pinned facts would go without them (`d820d6b68`)
- The pinned facts job names itself where the wiring check reads it (`13c01f10b`)

### Leads, integrations and analytics

- An address that cannot be read is refused with a sentence, not an error (`00ba664ac`)
- Leads that arrive while something is broken come back, and none is dropped from a batch (`22da52988`)
- A lead's history says what became of its first call, and small people fixes (`41240b1c0`)
- A destination an owner resumes is not paused again before it is tried (`61646fe43`)
- A caller's own words and a vendor's odd answer end an action with a sentence (`62c462bda`)
- Testing a connection keeps it, and a caller's yes covers only their own number (`b7c87f05a`)
- Search by a lead's details covers all of them and only the current ones (`c60d786c4`)
- WhatsApp: each number lists its own messages, and only an account Meta opened to us is kept (`9cd5a1b9e`)

### Pip

- Pip deletes only the draft its card showed, and the audit row says what it was (`e76e15553`)
- An answer that opened a screen is not answered again by the backup model (`79b30edc2`)
- A line or campaign that refused Pip's change is owed it, and the card says so (`dfc19f17c`)
- Pip's cards show the person, the number and the words being confirmed (`bbce86618`)
- Pip's live figures leave archived campaigns out, as the Campaigns screen does (`7891f55f8`)
- Calls Pip places in bulk are refused when the campaign could never be put on the phone (`2a85af907`)
- The campaign list cards show every number Pip read and every person it takes off (`9732509ad`)
- Pip's profile card shows the new words, and its saves keep what somebody else just saved (`0d95038c6`)

### Follow-ups, inbound, messages and first run

- Follow-ups ring a missed caller once, and a message due at night goes in the morning (`ec77aa85b`)
- A forwarded number that a test proved working is not called quiet again an hour later (`20e56cbd1`)
- One bad device, a refused recording or a long fact list no longer costs the owner the rest (`be2c5eb99`)
- A wait for a visit follows the visit, and team addresses, links and quick facts are held to the same checks (`e9f303e7c`)
- The knowledge store's imports are in order (`dea745a3f`)

### Database changes, scripts and set-up

- A deploy migrates a restored database even when no migration changed since the last release (`e43962fc3`)
- The cost-unit repair leaves calls priced at our own minute rate alone, and its dry run ends at nothing (`8e4a7b828`)
- The nested-session gate refuses a tree it found no session in (`e1f508a5f`)
- A failed offsite dump leaves nothing on the database's disk (`8080b7da5`)
- The no-Docker dev set-up refuses to run in a deployed checkout (`25e554df5`)
- A web build that does not answer is replaced by the one that did (`beb70afd7`)
- The regression gate refuses a suite with no cases (`7ba0e4e04`)
- The regression gate holds the silent-call cases that now pass (`0d1856672`)

### Agents, second half

- A fact, script or opening change a line refused is tried again, and an opening is never dropped (`26f8b6bed`)
- A line that refused to come back from a credit stop or a hold is tried again, and a draft line's number keeps its voice agent (`02afd15c1`)
- A voice only a deleted agent held can be archived, and a restored agent always comes back with a voice (`97c3c1f64`)
- A pinned fact with bracketed lines reaches calls whole, and practice tests know who is on duty (`31e730503`)
- A script saved while its agent's facts are being rewritten is kept whole (`ce343bd2e`)
- A draft line's number is routed as it was (`127e1ae95`)
- A detail whose name holds a colon is still asked by its step (`fcfbbecf3`)

### Shared call language

- A number detail stores the amount that was said, or nothing (`974e8fa6d`)
- Taking a feeling out of a summary keeps its figures, and only a name is respelt (`985b718f3`)
- A choice with a figure in it is only that figure (`464eb25b7`)
- A short name is found only where it stands as a name (`e0683abb8`)
- What an owner writes stays inside its own section of the script (`5cb0636bf`)
- Call checks: "I want" is no refusal, "double nine" is two digits (`169d5633e`)
- No lead detail may take a key the after-call reading uses itself, and a sheet's row stays one line (`16214a9b9`)
- A broken key moment or a character the database cannot hold costs only itself (`6f11a02ee`)
- The English refusals the call checks read are a list on the console, like the rest (`77e82dc7c`)

### What the lanes left between them

- Whoever leaves an account stops hearing about its callers (`df2b72678`)
- What an agent, a number, a sub-account or a task really did is what is recorded and said (`4f281714d`)
- A Follow-up locked after somebody's publish is read with the steps it has now (`09ff99c7e`)
- A message an action could not send at night goes in the morning (`c85e01a7d`)
- A Follow-up wakes for a date moved nearer, and catches up what a stopped worker missed (`ae978f3f0`)
- A withdrawn price change is taken back by email, and an empty translation is not bought again (`47049919b`)
- An engine agent nobody recorded is deleted, and small edges of pins, paging and hearings hold (`2f84af7a1`)
- A try of a script draft that is cut off is told as failed, and one a deploy stopped is run again (`4e680aedd`)
- Words heard from a spoken brief are kept when its audio cannot be deleted (`594176363`)
- A prompt written by hand carries the business's facts to its lines (`85a9349b7`)
- A call read a second time leaves none of its first words in the search (`137ca023f`)
- Trouble of ours defers a Meta lead, and Pip's closing reason is one still standing (`8a3c8342f`)
- A Pip test holds one database connection at a time (`b032cafb1`)
- The follow-up audit tests run at any hour of the day (`92c914ead`)

### Leftovers on both the server and the screen

- A hand-over list, business name, overview or detail name changed meanwhile is not saved over (`fe874264e`)
- Screens tell the truth about a save: somebody else's change, a refused line, a trimmed key (`3de1d80e6`)
- A publish, an opening line and a restore say what really happened, and an opening changed meanwhile is not saved over (`22e830310`)
- A trial's cost names what nobody priced, credit usage shows refunds, the calls file takes every filter, and API descriptions match what the server does (`e0f184cc5`)
- Switching an agent on says when a line or campaign has not taken it yet (`cdda3288b`)
- Signing out stops phone alerts on that browser (`cb5eea41a`)
- An agent edit, a removal and a person's own data file say everything they did (`56501059e`)

## Wave 2

### One client never sees another

- Every id a client can send is tried with another client's, in the body and the query too (`1b74b4351`)
- An operator's request that names one client cannot reach another client's row (`e636e58bb`)
- A number is checked for its agent and its holder before it is paid for (`34bb9ebbc`)
- A complaint about a call goes to who held the number that day (`a1e8ff356`)

### Personal data and the law

- A person's erasure waits for a call still being written up (`56c6ca57b`)
- Every copy made from a call ends with what it was made from (`a4e3a62b2`)
- A file made while a person is being erased does not outlive the erasure (`eecfc1bd0`)
- A late form or enquiry keeps the date the person sent it (`ed50a34ca`)
- A client's staff leave with the account wherever they were written down (`ae545bee7`)
- A delivery tried again does not send what was erased since (`5545a581c`)
- A STOP reply on WhatsApp ends the permission to message that person (`4ff9d6652`)

### Hostile input from outside

- A fetched answer is unpacked in small pieces (`4526d7332`)
- Text and numbers the database cannot hold are refused at the boundary (`5f7e1ac4c`)
- A document is read in a process of its own, with a time and a memory limit (`883e79aea`)
- Long text is masked and defused in the time its length takes (`1d4ef9d24`)
- What a machine sends us loses its unstorable characters, not itself (`2401ae076`)
- A report names a directive and an invitation names a business (`a443cd090`)
- An uploaded file's name is cleaned before it is kept (`2ec60d8ce`)
- A long file is told from Markdown at once (`4ae3d35d2`)
- An owner's request is cut at its headings in one reading (`4536281eb`)
- One business's updates go to at most fifty places at once (`c86416bfb`)
- No picture is read past the platform's own ceiling on AI (`d95284442`)
- A phone company's request is read as it was signed (`0321609d0`)
- A document the store cannot give now asks to be tried again (`e38f14107`)
- One business mails at most fifty invitations in an hour (`ac2a88a93`)
- A name on a dial is said while it reads as a name (`411c7ee5a`)
- The webhook guide names the fifty-place limit (`2815a9546`)
- The names a signed address may hold once come from the route (`7f088bac1`)

### Secrets, sign-in and supply chain

- fix(ops): the key panel counts and moves everything the outgoing platform key still opens (`b8b2c2072`)
- fix(integrations): the secret a client's webhook is signed with is sealed in the database (`2c218acca`)
- fix(deploy): an outgoing key that cannot be read stops the deploy before the swap (`41fd8c66a`)
- fix(email): the mail server's certificate is checked before we sign in to it (`6d4a2e2e6`)
- fix(integrations): a provider refusing our own app is told to us, not blamed on the client (`90b99a680`)
- fix(alerts): a push service refusing our key raises an alarm (`82fecd5d1`)
- fix(ops): a payment webhook secret must have at least 16 characters when it is saved (`61e7fe3a9`)
- chore(web): Next 15.5.31, the patch release past three advisories (`886dc73ba`)
- test(ingest): the lead source list answers when a secret cannot be opened (`37966e32f`)
- refactor(core): sealed text has one re-wrap, found by its context (`54fa77ec6`)
- test(ops): the payment secrets in the tests are as long as a real one must be (`1cdc173ca`)

## Wave 3

### Dates and times

- Low credit is said again in the morning, not as the date changes (`ede3c7e21`)
- Somebody who asks to be called later today is called the same day (`c2721272f`)
- Alerts past the daily limit are not called today's the day after (`9989e51fe`)
- A weekly email or summary missed on Monday goes out on the days after, and says last week (`9294542e7`)
- A day of phone company records no run finished is read the next morning (`e46a4a851`)
- Pip and the dashboard count today's calls the same way (`3a892957c`)
- A lead with an empty enquiry date is taken as having none (`d111adfc4`)
- Three months of consent are counted on India's calendar (`b8060449b`)
- A caller who says only today is offered a time in every minute (`105853310`)
- Days and moments told to people are India's (`f9a301a0b`)
- Tests for the right day and the right moment across modules (`6dff22d4d`)

### Two things at once

- A save is committed before its answer is sent (`e1c359629`)
- The nightly clean-up leaves what somebody is using at that moment (`70fb5e698`)
- A save of a whole list says when somebody else changed it first (`f728d5468`)
- Nobody is charged after switching auto-recharge off (`6f72b50d8`)
- A line given back twice at once gives each person one try back (`92bfcd214`)
- One press makes one agent and one follow-up (`92688d30e`)
- The guard on emptied extractions reads an f-string's braces (`e27821f4e`)

### Money end to end

- Every wallet entry is dated past the last one, so the balance holds them all (`ef9b7cfc6`)
- What was refunded or is set aside of a payment is not offered to be taken back (`4f08ba72a`)
- A payment the bank disputes is shown as returned money, not as spend or new credit (`5447b9521`)
- The statement, the dashboard and the wallet show one total for a month of calls (`a949a3e64`)
- A call's cost on the call list is rounded like the wallet's (`0b8081199`)
- Pip estimates a call in the 30-second steps it is billed in (`68ac1b7ff`)
- A voicemail whose charge was never written is found and charged (`c499221c5`)
- A month's statement waits up to three days for a call of it still being settled (`ee2786293`)
- Pip takes rupee amounts to the paisa, as the screens do (`7b74241f1`)
- A dispute email names only what the credit really lost or got back (`929b52939`)
- A plan's spending limit is said in rupees (`f12618f04`)
- Dispute money keeps counting as an adjustment, as D-699 has it, until it is decided (`60ac046aa`)

### The website side of safe saves

- Stage names somebody else changed meanwhile are kept, with what was typed on top (`a159cbe6c`)
- Calling hours somebody else changed meanwhile are kept, with the change put on top (`a8de04334`)
- Business details somebody else changed meanwhile are kept, with what was typed on top (`5b8efe6dc`)
- A change to a Follow-up names the version it began from, and is kept when somebody saved first (`b07aa6def`)
- A repeated press on New agent or a ready-made Follow-up makes one, not two (`bd588efb1`)
- The console says whose password goes with the previous master key (`f01b68a7e`)

### Outside services failing

- File storage and name look-ups run on threads of their own (`bb9260c57`)
- An answer from the phone company or a voice provider is bounded as a whole (`cb14a106f`)
- The total time limit's test runs on the code before it too (`7cab385c0`)
- A photo nobody answered for is read later, and half a page is never kept as the whole (`3e2025582`)
- Google's refusal of our key is read as the key's, not as the text's (`4d6666ac4`)
- A call is read again after an outage, however long the provider was away (`6d876444e`)
- A WhatsApp message Meta was too busy for is sent again (`d87cffa6d`)
- LeadSquared gets a lead for as long as any other destination does (`bfb6058ca`)
- Trouble at the payment provider is not told, or counted, as a refusal (`369e56e1a`)
- The photo's own job is queued by its name (`6924dfe40`)
- An email a job sends again after a lost answer arrives once (`d2b70bc83`)
- A sheet's first row is only given headings when it was read as empty (`303565e36`)
- A weekly paragraph cut off before its end is written again (`c6e94a0c5`)
- The daily payment check is made again when the provider did not answer (`e01fb651f`)
- A file storage that keeps failing raises one alarm of its own (`bdd22fa1a`)
- A list the phone company did not give is never read as an empty one (`2201c7928`)
- A client sub-account Plivo will not let us check or close raises an alarm (`fe016a20f`)
- A list the backup engine did not give is never read as an empty one (`71f9df666`)
- A job begun while the database was away is tried again (`ee66c4cc2`)
- Business papers nobody can read for two days raise an alarm (`970e7c741`)
- A knowledge search store that answers with a web page falls back to our own (`4a3d4973f`)
- Whether an agent is on a call is not read off an answer without its list (`169ae6ea6`)

## Wave 4

### People and accounts leaving

- A held number's email says the way to keep it that works now, after the account closes or reopens (`533e0d789`)
- The email that an account is open again says what the closing ended for good (`ede746901`)
- What was typed to the assistant goes when the account closes, as published (`ffde64c5c`)
- A top-up paid after the account closed asks a person to refund it or reopen (`a76207240`)
- A removed owner hears no more about the account's calls: the weekly digest, held lines, planned work (`911ec3575`)
- An account's ending walked end to end, and a closed account is not asked for credit (`b70a8e0d1`)
- The closing and reopening emails say the day in words, what starts by itself, and what cannot be undone (`fbad8526d`)
- A warning that calls will stop reaches an owner who is still on the account (`2539f98ce`)
- Disconnecting an account says that the team's alerts, Follow-ups and sheets stop with it, and connecting it again brings the alerts back (`e7601b893`)
- The email that an account is open again also names the people a Follow-up will reach now (`9f0be9b0a`)

### From sign-up to the first call

- A changed forward reads untested until a test of it arrives (`7372e7e11`)
- Asking a client for DigiLocker tells them, and is something they can finish (`e4880a696`)
- The first run's answers fit the profile's own limits, and a name of spaces is no name (`e6f731049`)
- A new account's mail always has an address, and a test-call panel names the agreements (`acef48f74`)
- A forwarding test needs somebody to answer first (`99bb0fd1b`)
- A decision recorded by hand tells the client and deletes the owner's ID, as a review does (`c151c2f55`)
- A sign-up sent again answers with the business it already made (`e0fc0722e`)
- The DigiLocker notice is promised where the other verification mails are (`082f1f1ac`)
- Spaces are not an answer in the business details (`3efab4638`)

## Wave 5

### The fixes of waves 3 and 4 read again, 5 faults

- A dispute the client's bank decided for us does not start the days below zero again (`0fceadd80`)
- A client is not asked for credit it does not use, nor told its calls are back while they are not (`82e87afc6`)
- A payment found after the account closed is told as that, not as credit to use (`888a6fc93`)
- The list of emails says what the changed ones now say (`30d5b2e10`)
- A trial is given whole only to the first owner an account ever has (`f6a950b06`)

### The rest of the call code read, 9 faults

- Silent sockets never keep a caller out of the call service, and the not-heard alarm counts what our hearing wrote (`8d5704d64`)
- A person who asks again is called again, and a call our fault broke ends alike on both engines (`2730b1587`)
- What our API missed of a running call is said again until it is kept, seen by a steady test (`ad352fdac`)

### Stored data, money records and the operator's side read, 10 faults

- The file behind an expired knowledge version is deleted with it, and so is a voice note nobody will hear (`c413fc88a`)
- A booked call and an uploaded list are found on an account with nothing live yet; the rollback guide names the sealed webhook secrets (`0d0ca72b3`)
- Clients without a billing address are told of a price change; an address somebody only typed cannot be unblocked; wallet rows say what they are (`0b8eeff43`)
- Every console route is asked with input nobody would type, and two answers it broke are mended; the docs say what the retention code does (`a23f068e7`)
- The erasure register names the sweep that really clears replay records (`e6ee10c8d`)

### The fixes of waves 1 and 2 read again, 6 faults

- A refund that failed, or a dispute we won, no longer reads as money returned (`95ff36f53`)
- A follow-up waiting for a visit does not speak of it once the date is taken off the lead (`2712286bc`)
- A dial whose lead has no usable name does not open by asking for one (`11a5eb998`)
- A halt with more waiting calls than one run stops goes on until none is left (`f495295c9`)
- The two places that queue the deletion of stored files name the job where the wiring check reads it (`578c494c6`)
- No entry of a refund or a dispute can be corrected by hand (`7328d3e1f`)
- The deployment guide says what the call loop's secret is used for (`dfa064e77`)

### Engines, the healer, alarms and the server's scripts read, 17 faults

- A business's own phone rung through Exotel is counted until Exotel says it is over (`f1251026b`)
- A maintenance window that ends puts back what the one before it had not reached (`2c949c028`)
- Clients told of a maintenance window are told when it is called off, and one ended early sends one notice (`2f86f6638`)
- Exotel's own record of a call says what became of the person it was put through to (`5a7832f82`)
- The healer gives back the campaigns of an agent that only calls out, and tells an owner once of a problem already over (`27a747669`)
- A suggested return to the previous script leaves a script put live since alone (`a59d379b2`)
- Alarms name the screen, the button and the place that exist (`e990bd88d`)
- A portal lead we could not save no longer keeps out the leads behind it (`fee6f548a`)
- The delay measure keeps its turns when the last line is cut, and names the voice it times (`decc6156c`)
- A release keeps a web build that works, and a fault in the backups is asked about on every run (`ceda70555`)
- A live page that opens as the last one closes is not told it is connected, and a set-up that could not read an archive reads it again (`ff2368fc3`)
- Formatting only (`4a66e97cf`)

### Script writing, Pip's actions and the admin side read, 9 faults

- A draft Pip rewrote after trying it is shown before it is kept (`617e948b4`)
- Script checks read the owner's figures and names as written, and a new step is reached (`6107dc575`)
- A script that saves can always be opened again (`772bdfdae`)
- Pip's card says when adding people starts calls to them (`927dcdf75`)
- Pip keeps every correction to a file, and never puts back an action's old settings (`fe9139221`)
- Test again is allowed after an action, the business details or the model changed (`37e547d3c`)

## Between the waves, and corrections to the fixes themselves

- A do-not-call request stops every waiting dial, however many there are (`899c9be93`)
- The outage test knows of lines a person turned back on (`e0a9188c9`)
- A flow the owner puts back is left alone until they change it (D-1195) (`0eafb479a`)
- Record D-1195 (`0c41f28f8`)
- No "nothing changes" email on a day another price change is set for (`1562acf6b`)
- A caller who spoke before the hearing had connected is answered (`6cb55c248`)
- A call test compares what was said, not the minute it was said in (`ade4056c7`)
- A client sees a platform-wide do-not-call number only of people it has (D-1197) (`0edbad742`)
- The do-not-call decision is D-1198 (`af9ba45b5`)
- The two new refusals of wave 2 have an alarm level and a runbook row (`eac740f1b`)
- A caller who spoke before the hearing had connected is answered (`711d2ebd7`)
- The changelog tells what this release puts right (`57260a2ce`)
- A voice switch is written down before the voice moves (`fb8411a95`)
- A daily summary starts at the minute the last one stopped (`f500df4dc`)
- Every client webhook's signing secret is sealed, the older ones included (`359d1d5e3`)
- Removing a knowledge source or a forwarded line reads only its own rows (`6d4ea67aa`)
- Two decision rows have their fourth column (`6bb18a655`)
- The public do-not-call list names its rule where the SQL check can read it (`0aaf5b0a0`)
- The number words have a name on How agents speak (`f1f634f3c`)
- Pins ask the session whose they are, and two checks read what was changed under them (`9c82da681`)
- After a morning summary the evening one starts with the calls that began since (`571fbee92`)
- The guard on emptied extractions stays as it was; the statement is written plainly (`2f0bd50c0`)
- Disputed credit has its own figure, and a late call goes on the next statement (D-1200, D-1201) (`f090ec0e0`)
- The decision log and the changelog tell wave 3 (`af8159bf9`)
- A client hears why its outgoing calls stopped, and money given back is not charged again (`b3c7b8edd`)
- Every account made paid without a payment is told, and money on a closed account is reported (`1dfcf8786`)
- A paid-up client's phone keeps being put back, and an approved client hears when numbers go on sale (`043936bcf`)
- A client hears when its bank transfer or a late payment is credited, and one test walks the whole way (`e38524536`)
- The payment email says so when the money only cleared what was owed (`853f8f473`)
- The owner is told when a planned start is refused, given up, or a repeat is skipped, and why (`e7b44bce5`)
- The campaign list, the campaign's page and its webhook count the same people (`b98fbf5e1`)
- Pip's campaign cards count whom the campaign calls, and it knows why one is waiting (`5d6ed3944`)
- Restored campaigns wait for their owner, and only people to be rung again are promised a try (`5a3272f38`)
- A campaign is walked from its first name to its last call (`9770d81d8`)
- Short forms that end no sentence are read from the shared words file (`20ba83549`)
- An account with no billing address warns its first owner (`76b6d968c`)
- A finished call is charged before it is read, and is run to its last step (`8e8dbaacc`)
- An alarm when callers speak and our hearing writes down nothing (`af9013dd4`)
- A call back they picked up to silence goes back to the owner (`192ffd885`)
- No call back is promised to a number we may never ring (`a0d175b77`)
- Walk one caller from the first ring to what the owner reads (`591bcb9fd`)
- A reopened account calls and messages nobody until its owner says go (`8b629e158`)
- Terms revision 25 and DPA revision 22: we send a closed account its data on request (`e0ade1afc`)
- An account we make gets its whole trial from the day its owner joins (D-1206) (`68499d657`)
- A campaign that has started finishes when the agreements change (D-1207) (`e5bd3efef`)
- Agreements that changed are offered to the owner as they open their account (D-1207) (`4fca8659d`)
- What we send to a departed person's programs stops, and a removal says whose phone still takes calls (`89beda7c1`)
- The settled check asks an unanswered call only what it can owe (`ccb3b6156`)
- An account's first planned campaign is found when its time comes (`ee47c3ac9`)
- A client we suspend is emailed why and how to reply, and again when it is lifted (`052b2399d`)
- Say what else a connected account does, when a number cannot be tested yet, and why each wave 4 rule is so (`0a629d466`)
- Fixture carries every kind of use of an account (`61f155f03`)
- An owner can close their account from the dashboard, as the Terms say (`ef56dc5ac`)
- The endings migration follows the one the base now holds (`904fc9b49`)
- Only a free trial waits for its owner; a gift keeps the dates we chose (`63604f5d0`)
- The time a file takes to read is measured in work done, not on the clock (`f8dc84cff`)
- The owners of an account closed for abuse cannot open another until we say so (`612926eab`)
- A clean-up, an alarm and a resend take at most the number of rows they say (`e15754ea2`)
- The new sentences keep to each page's line length, and the census names the sign-up block (`a1e320169`)
- The accessibility sweep renders the page that closes an account (`a13a09b0f`)
- Somebody a Follow-up rang who picked up to our silence is rung again (D-1215) (`2f6547b77`)
- Call again lists everybody a fault of ours cut off (D-1216) (`4ddd0b056`)
- Somebody blocked for abuse is not made an owner either, and the decisions on how accounts end (`6d8b854d7`)
- The privacy notice says what is kept of an owner whose account was closed for breaking our rules (`4700d491d`)
- The count of our own broken tries is a number to the type checker (`861f8dc9a`)
- The test reads the waiting call-back's sentence as 2f84af7a1 wrote it (`261a44991`)
- The timeline names a call our fault cut off, and the two decisions on calling again (`240436e54`)
- Email the owner when a planned campaign start is refused, or given up (`2e683d025`)
- Two sign-up words short enough, and the guard knows where a spent invitation is refused (`ab29452d4`)
- Keep a client's number while its bank decides a dispute, and count small payments together (`4d5d78cf8`)
- The partner page and the guide say payments count together (`9f8132125`)
- The disputes list says how many numbers we keep for a client meanwhile (`ce17290a2`)
- A record number that is not ours does not end a delivery (`b8abc63b1`)
- A wait in the tests ends when an earlier test left something behind, and one test finds a moved name (`96819892f`)
- Archiving a campaign calls off its call-backs; consent can be confirmed again (`34cbcf80d`)
- A changed agreement is emailed, and binds an account that accepted the one before after 30 days (D-1230) (`9ba37c7f3`)
- Tests of ended campaigns' call-backs and of the launch facts say what holds now (`1a91a1a2d`)
- The morning notice has a minute of its own, and three decisions on campaigns (`53b437162`)
- The team's list names who takes calls (`cf41951b7`)
- Call tests started side by side do not take each other's port (`7cb17d310`)
- The PDF reader is 7.4.2, which limits what a harmful file can use up (`001fc28ef`)
- The reading-time tests count this process's own time (`b4f7b874e`)
- A row for a Google Sheet is tried for a day, and withdrawn access is told at once (`83ebc5c3b`)
- First calls, planned accounts and billing addresses left empty are filled, and six constraints checked (`5b263b1ef`)
- An erased account's knowledge and scripts are deleted with it (D-1231) (`f66952cfa`)
- An owner changes their account's billing address, once the new one is proved (D-1232) (`4d1c0583b`)
- The dispute alarms name the page that is there (`8c504e7e2`)
- The legal pages say that an erased account's knowledge is deleted (`d36f722fb`)
- Pip names the billing address once its screen is there (`3cadaeb15`)
- The alarm index names the payments page (`7203e6ce9`)
- What an agent says word for word of a lead is a short detail (`ded71ea43`)
- The stale-flag test starts from the version it wrote (`a21c5f226`)
- A call an API key books for later counts toward the day's limit (`3e757e465`)
- A Word, Excel or CSV file is read as its owner sees it (`4655245ff`)
- A date in an owner's request stays a date for the WhatsApp writer (`2413bb50d`)
- A web page's price list keeps each price under its name (`8091cbe5d`)
- An owner changes the account's billing address in Settings (D-1232) (`ffbdd3097`)
- A contact list carries the amounts and dates its owner sees (`557e803ba`)
- Pip refuses a backup phone with a digit too many (`b5bee7c67`)
- Improve says when the best campaign's script is shorter (`000c34fd0`)
- A spreadsheet damaged inside is refused with a sentence its owner can use (`09442ca65`)
- The mistakes board test empties every mistake it counts (`b55d7da08`)
- The knowledge sweep's tests see their own files only (`f5ae6a538`)
- Two tracing tests count this process's own time (`70f3e74d8`)

## After the waves: two audits of what is hardcoded, three of how it is wired

The founder's order of 26 December. Hardcoded: what must never change is fixed in one place and enforced on the server, and
what does change is read from its one source and typed nowhere else. Wired: every route has a caller, a permission that fits
and a screen that shows its refusals; every job, alarm, email, setting and column is written and read; and whole journeys
hold when somebody clicks through them in a browser. The routes audit gave each of the 1,158 routes a verdict, the jobs
audit each job, cron, alarm, setting and column, and the journeys audit walked both consoles at two widths.

One fault was serious: a planned maintenance window kept our own operators out of the console that ends it. The guards added
on the way are listed with the fixes.

### Hardcoding (33 changes)

- The console's Cartesia model reaches every Studio agent that has none of its own (`fe58069f2`)
- The API's descriptions name no figure the rate card or the console can change (`74ac128c8`)
- Limits, calling hours and prices in messages are read from their one constant (`c7e2c8d5c`)
- The agent's settings no longer guess how long it waits for hello (`58a9dfb4d`)
- Emails and Pip say a link's life from the clock the link follows (`e4f1dffbf`)
- Public pages say what the code and the console hold, with guards on both kinds of figure (`a1dfb72a2`)
- Every limit the web app copies is held to the server's (`18cd9f054`)
- Vendor addresses, API versions, model names and our own domain are each typed once (`6ac4517b7`)
- Call statuses on screens, and what the call loop says of a vendor, are held to one source (`b1dd8d3bb`)
- The docs give a delivery's own schedule, not the one before D-1233 (`5f9f95092`)
- A console setting for hearing that nothing read is gone, and no setting can have calls heard in translation (`9ad05a0f3`)
- A sentence that states a limit is held to the constant that sets it (`9dad20cda`)
- The price form offers the vendor's announced price from the day it starts (`7542baf3d`)
- The same guard reads the data files: calling hours and a WhatsApp button's address (`53efe9eab`)
- The breach notice names the mailbox that is read, and an alarm row the setting it means (`49f3b8727`)
- The site map dates the three pages that changed, and the forwarding seconds are guarded (`5e550c0cf`)
- WhatsApp body, new-lead call and holiday limits are one constant each (`ce7342870`)
- A business name, a person's name and a typed phone number have one length everywhere (`0aa88230a`)
- The console refuses two settings of one pair the wrong way round (`6ec73f2dd`)
- The migrated database and the models are compared on every run (`93076e46a`)
- Runbook labels, dead names and server sentences follow the code (`6cb3ffd15`)
- Five limits that had two owners have one: early hang-up, second opening, preview line, action text, fact name (`842a7ac48`)
- The automatic-payment and limit ceilings are said from their constants (`a5212a195`)
- Four more screen figures pinned to the server; FLOWS names the client home (`c8a20a9fa`)
- The public API keeps its published phone length (`b5d64ecf4`)
- A short call and the default tries each have one owner (`d43ced2c7`)
- The limits a form uses before the server answers are the server's own (`a59f72bd1`)
- Agents given a Studio voice by the code follow the console's model (`337649a91`)
- Recovery target, price source and six stale sentences in the docs; the secrets row is back (`fed95e06a`)
- The documents check takes a minute instead of two and a half (`6021dc388`)
- The Studio model test can be run again on the same database (`246f06528`)
- Two sentences that read their figure from the constant need no row (`9f095bca4`)
- One guard for each figure: sentences read from their constant leave the lists; the mistake notice is a listed sender (`2fbfe19a7`)

### Wiring (117 changes)

- The rename's test allows functions made later under the new name (`b03c451ac`)
- The api says so when background work stops (`811408bef`)
- The first agent's steps ask before a reload drops what was typed (`fd614601d`)
- Staff see who may play a test call and undo a script fix, instead of a refusal after the press (`0649cc896`)
- A rule taught before the scripts moved is not listed as waiting (`53f29021a`)
- The operators' notice is tested with its own operator and without other tests' items (`a6f0ea9e7`)
- A call refused for our own missing set-up says so in whole sentences (`340bc3e45`)
- What a call cost, a client's credit and the clients at risk move when the money, agent or webhook behind them does (`067974d30`)
- The voice model update is listed as a data repair with no way back (`de3cc86e7`)
- The wiring guards check what a job is handed, which settings do something, and what a clear closes (`69f2fd306`)
- A used code holds nobody back: the next act within the minute is mailed a new one (`e0ae3d937`)
- Azure and OpenAI settings say what they do: no call runs on them (`f74d02f08`)
- Every sweep is held to a session that can see what it reads (`00c92bb2c`)
- A refused answer in Business details says what to do in the box's own words, once (`d8a9d8fa7`)
- The month's figure beside the credit says it is the calls, since a number's rent is not in it (`8efbfbb84`)
- The workers' missing healthcheck says what watches them now (`429615cca`)
- A test follows every request of the web app to its route, method and body, and names every console route nobody calls (`35f2811c8`)
- An operator viewing an account sees its credit, bills and stage names; buying and changing them stay the client's (`485af2212`)
- Pip never says Done beside a change nobody confirmed, and says when its answer was cut short (`68991a99c`)
- A call's ending is read against one list everywhere, and a Follow-up against its line's (`cf0048081`)
- Staff read on a call's page who may play its recording, instead of a refusal after the press (`4177d6f44`)
- Opening pages one after another is not too many requests: the limit fits what a page sends today (`000ab5aa3`)
- Only a finished tick says that background work is back (`7f2447e9d`)
- In an operator's view of an account, what only the client may do is held with the reason, and stage names can be set (`e5af620dd`)
- The link guard reads the operator console's addresses too (`470e5ce40`)
- Every client with a wallet is told of a price change, however many there are (`c8983ba86`)
- The bell's button on a paused destination and an archived campaign opens its page (`df7f17a4e`)
- Whoever may add to Knowledge may answer a campaign's questions, staff the owner lets in included (`4bb6ffe2a`)
- A lead we refuse from a client's website shows in its delivery log, with the reason (`215126698`)
- Shorter lines in the lead log test (`a5c851d60`)
- Every sentence that sends somebody to a screen uses the name the screen has now (`4290fee65`)
- Opening console pages does not spend the sign-in allowance (`cb655dc6f`)
- AI writing that spends the client's allowance is held in an operator's view, with why, wherever it is offered (`5d4d56a42`)
- Alerts in an operator's view of an account says whose the personal ones are, instead of failing to load them (`22f77588c`)
- An invitation already waiting names the buttons that are on the page (`3e51b3916`)
- The waiting invitation's words fit both consoles (`c91ea5ac9`)
- What staff may see is said as it is: callers' numbers in full, and no billing, campaigns, team or exports (`4b8e2bf0a`)
- Somebody taken off the team, or whose account is closed, gets one page that says so (`1bf335158`)
- An operator without access is told to ask a super admin, not an owner of an account (`12655a685`)
- A campaign held because its agent only answers calls leads to where that is set (`0a9f45bc2`)
- A service window puts every account back, though one of them cannot be read (`af738aaa4`)
- A WhatsApp key's check lost with Redis is queued again within the hour (`4c92a5882`)
- Dials that cannot be called off do not keep the ones behind them ringing (`6595a4e00`)
- Every row a sweep takes in turns gets its turn (`854519062`)
- Jobs nobody had run whole are run whole in the tests (`909a66d41`)
- An emailed link still works when the browser makes React draw the page a second time (`f86b4def5`)
- Asking us: not offered in an operator's view or once it is open for good; the refusals say what to do; a yes that changes something leaves that thing's own audit row (`37482f551`)
- A file the store will not delete no longer keeps the others past their period (`e018faf36`)
- Notes put half way into another language are put right after a change back (`ba3dcd926`)
- A sample alert asked for on an account since closed ends quietly (`9c7e6adcc`)
- An operator viewing an account is not offered to ask for more calls, and marks nothing read for the client (`396e07a13`)
- The Meta lead ads request names where the Page's token is saved (`2ecffb864`)
- A refusal that says what to do no longer also says to reload the page; each request's buttons name the service asked for (`3f42f5015`)
- The live map's test holds how a campaign's calls can end (`590470c61`)
- Sweeps without a clock or a cursor go on past the account that holds them (`643481863`)
- Every queued job has a test that runs it whole with its writer's payload (`10e3ceeac`)
- One test line within the length limit (`771be50b8`)
- Improve says what it counted, not that nobody waits, when calls stand in Needs attention (`eba3cca7c`)
- The button that sends a delivery again is named by the words on it (`215039251`)
- The job that rebuilds an old script is run whole in the tests (`6d42b927a`)
- Two tests follow the digest without a ceiling and the client request's code (`19e1903d3`)
- A key for the do-not-call list says that it can also place calls (`689eb60d4`)
- The Integrations row of a campaign or line names what is on in the words of its rows (`d326353ea`)
- The census of acts that ask for a code counts the yes to a client's request (`077080c43`)
- The closed Integrations row is tested as the page draws it (`f332f2389`)
- A line's script copied to a campaign opens as a call we place, not with thanks for calling (`4f268dc95`)
- Alerts says whether the owner's email about interested callers is on or off, as the list above it has it (`e75a04b25`)
- The operator is told when a client's calls at once are more than the platform takes in all (`07a4d26e5`)
- Tests that looked at how a sweep was cut follow what it does now (`89cb395ef`)
- Three tests follow what this branch and main changed: a shorter line in Alerts, who may write the script, the operator's list of requests (`a66996101`)
- A web page we could not open is no longer said to be in use on calls (`72b327d9c`)
- Two more tests answer who is asking (`85225605c`)
- An automatic payment nobody approved is no longer said to be waiting for the bank (`3a78d1982`)
- Asking to change an address leads to the screen that can, and more AI help is not asked for where nobody can add it (`434c751b2`)
- The steps one lead took in a Follow-up open from its row (`9e528c906`)
- A screen that offers what only the client may do is held by a test to ask whether it is an operator (`c42b61c8e`)
- Sixteen routes nobody called are gone, with what existed only for them; the Leads table bounds its page (`2db6684d7`)
- After a halt every queued dial is asked to stop, however many cannot be (`9b4dd4d56`)
- Every campaign dial whose answer was lost is asked about in its turn (`307978b1c`)
- The wait before another code is typed (`cebea4a1f`)
- The queued jobs that move money, call or write to somebody are run twice as well (`3f8e65f5f`)
- After papers are turned down, only the paper we named is asked for again (`65d86212f`)
- Business papers we did not accept stand in the owner's Needs attention, bell and Pip until new ones are sent (`1864ad11c`)
- A call loop that is down holds dials and is said on both consoles before anybody dials; a call refused then is not promised again (`d7f956725`)
- The name limit is read from the route that is left (`7adf9b3f2`)
- The hold on dials stands until our call loop really answers (`4a3645e26`)
- A recall only stops for a newer one that is queued (`78c3320bf`)
- The hold on dials stands until our call loop really answers: the test's words (`0e563f49c`)
- An operator viewing a client reads the stages by the client's names and no false notice about filters (`550ecb6a8`)
- The page that says a business is made shows its own address, never the next free one (`4e017eb3a`)
- The operator's live stream test counts its own account's notes (`22707be6f`)
- The last test call of a trial is counted, not said to be none (`57db8b070`)
- A trial whose free minutes are used is over on every screen at once (`9aa3bf9e0`)
- The time index test gives its client a history the table's other rows cannot drown (`226ed0bf6`)
- The time index test sizes its client's history from the table's own statistics (`451335249`)
- The worker alarm's test counts its own messages (`f990c1d97`)
- Calls today, the day chart and the missed count leave out a dial that never rang, as the week and Performance do (`473a19532`)
- A client whose owner has no mobile number is said so, not as a read that failed (`16a23cf9c`)
- The export's words are tested through the one export there is (`ca0ce9d35`)
- The call loop's alarms close when it is seen well again (`37fc40799`)
- One line for each operator read (`7517405ce`)
- A suspended account says on every page that outgoing calls are stopped (`cddcfaf63`)
- Clients told of a price change are told when it is called off, whichever way its instant is written (`ada8690ac`)
- A calendar opens on the first month that has a day to pick (`641c8b876`)
- The consoles open and an operator can confirm who they are while the platform is shut for maintenance (`051862469`)
- A window planned, moved or ended is acted on at once, and the wiring guard sees a job that only the schedule knows (`82bb62d0c`)
- A renamed agent's lines say they are live, as they are (`e29bcf6da`)
- An operator puts an earlier version of a client's knowledge back, and never the taught facts or what the client removed (`1f57cecf1`)
- An agent set to make calls only says it still answers its lines (`be500c8ea`)
- A conversation with Pip opened again reads a card as a suggestion, not as done (`162c4c364`)
- The words on a suggestion kept in a conversation: a line shorter (`88537cfef`)
- The closed-account test asks for the first page of clients (`d9ab4549a`)
- A test: an operator viewing an account is not offered to run its AI tests again (`1900e0679`)
- An agent's Actions open the sheet and the follow-ups the account has, instead of offering to set them up (`081e2e2fb`)
- An operator viewing an agent reads why its chat is shut (`98a4e7540`)
- The Opening row's line for an account with both notices off fits one line on a phone (`68c6875d0`)
- The suspension notice's test names what it checks (`d72887c64`)

## What still needs somebody outside this repository

- Bolna, Exotel, Koyal, Gnani, Mayna: behaviour only a real account can show (OPERATIONS section 2, the E-series).
- A restore of a backup has never been tried on a real server.
- Switching to the backup engine and back, and a WhatsApp message reaching a caller, have been walked with faked vendors only.
- `infra/privileged/sbin/whyb-nginx-apply` must be installed again by a person (infra/privileged/README.md, section 2).
- A native reader for the Telugu and Hindi number words.
