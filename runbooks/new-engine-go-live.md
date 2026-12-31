# Go live on our own call loop

Everything between an account and the first client's calls, in order, and who it waits for. Each step
is done when its last line is true. `founder-go-live.md` is the list to tick; this page says what each
step proves.

Calls run on our own call loop (`ENGINE=pipecat`, `apps/voice-worker`) with **Plivo** as the
carrier (D-1125, D-1408). The loop, the carriers and every provider have been proved only against doubles
(`voice-worker.md`); what only a real account shows is written in OPERATIONS §2, the E-series.

| | Step | Waits for |
|---|---|---|
| 1 | Accounts, papers and where the loop runs | Plivo, the numbers' approval, you |
| 2 | Agreements | Sarvam, your lawyer |
| 3 | Keys and prices | You, about an hour |
| 4 | First real calls | You, half a day |
| 5 | Open it to clients | You, and each client's number |

## 1. Accounts, papers and where the loop runs

- **Plivo**: `carriers.md`, Plivo, steps 1 to 5. The account must be made in the **India data region**:
  Indian numbers are rented only there, and the region cannot be changed later. Add money and finish
  the account's own checks (its KYC).
- **Our own business first.** Plivo reads an account's first application for our billing address, and it
  must be signed and carry the company seal. File it from **New numbers** with such a copy of the
  certificate, and rent our own number under it for the tests (gate E-7).
- **The clients' numbers.** An Indian number is rented in the name of the business that uses it, with its
  documents, so **every client needs its own**: **New numbers** in the ops console, from top to bottom
  (`carriers.md`, Numbers in each client's name). Each paying client's papers are filed for its own Plivo sub-account
  and its numbers bought into it (D-1126); the sub-account is made when the client first pays, or
  before its first filing.
- **Audio streaming.** Our loop takes each call as a Plivo audio stream. We make the application it
  needs in the main account and in each client's sub-account, and attach every number to its own; nothing is set by hand (`carriers.md`, Plivo,
  step 5). Plivo's guide asks only for a voice-enabled number
  (`own-loop-findings/2026-12-02/plivo/voice-agents_audio-streaming_concepts_audio-streaming-guide.md`).
  Whether the account needs anything else switched on is not established: the first call in step 4
  shows it.
- **Where the loop runs.** On **Pipecat Cloud** in Mumbai (`ap-south`, D-1133): `voice-worker.md`, "Start it on
  Pipecat Cloud". Our own server is the alternative; today's takes 10 calls at once beside everything else.

  Either way the audio must end in India: Plivo refuses a call whose sound ends elsewhere (hang-up cause
  2070 on the Voice API, `carriers.md`). This says what is still missing on our own server, at any point:

  ```
  cd /var/www/whyb
  sudo -u whyb env ROOT_DOMAIN=whybvoice.com scripts/voice-loop-check.sh
  ```
- **Sarvam, Google and Cartesia** accounts with money and enough calls at once (gate E-10). How many
  calls at once is the smallest of what Plivo, Sarvam, Cartesia and the loop allow.

Done when our own number is rented on Plivo, the loop answers on `/healthz` where it will run, and
New numbers shows no client waiting for us.

## 2. Agreements

- Sarvam will hear every caller, and its terms let it train on what it hears unless an order form says
  otherwise. Get the form signed, or decide in writing to go on without it (gate E-5).
- A data processing agreement with each company the loop uses (Plivo, Sarvam, Google, Cartesia, and
  Daily.co if it runs on Pipecat Cloud), and the public pages' new revisions read by your lawyer:
  privacy 29, DPA 19, sub-processors 26, terms 20, whose sign-off record is
  `docs/legal/DRAFT-engine-switch.md` (gate E-6).

Done when the founder has signed them off.

## 3. Keys and prices

In the ops console: **Call loop**, from top to bottom (`voice-worker.md`, "Keys, voices and prices"):

- **Plivo account ID** and `plivo_auth_token` (`carriers.md`, Plivo, step 3); **Phone company for new numbers** stays Plivo.
- `sarvam_voice_api_key`, `gemini_api_key` and `cartesia_api_key`.
- The loop's shared secret: **Make one**, then the same value in the loop's settings (`voice-worker.md`,
  step 2, or the Pipecat Cloud secret).
- **Address of our call service**: `wss://voice.whybvoice.com` on our own server,
  `wss://ap-south.api.pipecat.daily.co` and its **Pipecat Cloud name** on Pipecat Cloud.
- The prices, from what your own invoices or quotes say: `Clear minute`, `Studio minute` and
  **`Phone line only`**. The last is what a call that ends before the agent speaks costs, and what the
  line costs after a person takes a call over; the step is not ready without it. The number rent is on
  Platform configuration, What a minute costs us. No price for our loop is established yet: each is attested
  from the first invoices (gate E-9).

- **Agents find answers by meaning** (optional, never holds the calls back): the price of Gemini
  embeddings and the dashboard data use. Without it agents search a client's knowledge by words alone.

Test each key before saving it.

Done when every step on that page has its tick and **Check now** answers for Plivo, the loop, Sarvam,
Google and Cartesia.

## 4. First real calls

Publish one agent of our own account on the number from step 1.

0. First ask the real model whether it takes every request a call can make:
   the measure with `--shapes --yes` (`voice-worker.md`, "Measure the delay"). One it
   refuses ends every call that makes it, so none may be refused. Then give that account one file or a few taught facts, and turn Pip
   on there: its agents then also find answers said in other words or another language.
1. Call it, and have it call you, in Telugu (gate E-2).
2. Ask never to be called again. Book a time. Ask something only the business's knowledge answers. Ask for
   a person. Ask whether it is an AI and whether the call is recorded: it must say yes to both (gate E-3).
3. Listen for what no test of ours can prove:
   - Say "haan ji", "avunu", "hmm" while it talks. It goes on. Say "wait" or "aagandi". It stops.
   - Say your mobile number in two halves. It waits for the rest.
   - Answer with one short "haan" or "no". It hears you.
   - Call from beside a fan, a road and a television, and once with somebody else talking in the room.
     Two voices on one phone cannot be told apart; note what it does.
   - Put the phone on speaker. It does not answer itself.
   - Have it read you a phone number, a price, a date and a time, in Telugu, Hindi and English, on a
     Clear voice and on a Studio one.
   - Change language in the middle. The voice changes with you and nothing is cut off.
   - Listen to the first and the last word of each reply. Neither is clipped.
   - Leave a question unanswered for five seconds. It asks once more, in other words.
   - Ask for a person and let it ring out. You come back to the agent on the same call.
   - Switch the office sound on for one call. If it does not sound like an office, leave it off.
4. Read what the console made of each call: the words, the recording, the minutes, the cost.

Write the results in OPERATIONS §2 beside each gate, with the rest of what only a real account can show
(`docs/VOICE-WORKER.md`, the last section). Fix what is wrong before step 5. Nothing so far touches a
client.

Done when E-1 to E-3 have passed.

## 5. Open it to clients

1. **New numbers**: every client has its number and has confirmed it.
2. The client publishes its agent. A first real call in and one out for each, heard from start to end.
3. In the first hour:
   - Calls arrive and finish: the Calls list, and `calls-stopped.md` if they do not.
   - Call results land within a few minutes. `GET /healthz/ready` is green on api and voice-runtime.
   - No `engine_minute_rate_unattested` alarm. One means a rate from step 3 is missing: record it, and
     know that the calls already metered keep no cost.

If the loop goes down, nothing moves the calls to another company: `calls-stopped.md` §9 says what
the healer does by itself and what mends each part.

Done when every client's number answers and two recordings have been heard from start to end.
