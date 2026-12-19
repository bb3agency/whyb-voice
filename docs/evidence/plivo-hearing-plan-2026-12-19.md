# Moving the loop's hearing to Plivo's Mayna: what it would need

A plan. Nothing here is built, and nothing should be until the hearing test
(`runbooks/voice-worker.md`, "Compare two recognisers") has been run on our own test calls.

Sources, read 19 Dec 2026, all under `https://plivo.com/docs/`: `models/speech-to-text/api/overview`,
`.../api/realtime`, `.../concepts/realtime`, `.../guides/code-switching`, `.../troubleshooting/errors`,
`account/concepts/subaccounts`, `account/concepts/ip-whitelisting`; and
`https://www.plivo.com/blog/introducing-mayna-speech-to-text`. Mayna came out on 17 Dec 2026, so read
them again before building.

## What it would save

| | Published | With 18% GST |
|---|---|---|
| Mayna, ₹9 an hour | ₹0.150 a minute | ₹0.177 |
| Sarvam saaras:v4 | ₹0.490 a minute | ₹0.578 |
| Difference | ₹0.340 | ₹0.401 |

That GST applies to all Plivo usage on an India account, Mayna included, is from Plivo support, relayed by
the founder on 19 Dec 2026. Mayna charges for every second the socket is open, with or without sound,
rounded up to a second.

## What is not known

- How well it hears Telugu on a live stream. Plivo publishes a batch figure only (12.87% of words wrong,
  Sarvam 14.45%, its own test). The hearing test answers this.
- Whether Plivo keeps the sound or the words, for how long, and whether it trains on them. None of the
  pages above says.
- In which country a given call is heard. The blog says the customer chooses the region. The API page says
  the request goes to the nearest one and "You don't choose a region". The API page is the one to
  plan on; ask Plivo.
- How it behaves in a noisy place. Plivo's own streaming test over 7 languages (the page does not say
  Telugu is one) has 10.07% of words wrong in clean sound and 23.50% with people talking behind.

## 1. When a turn ends

- `vad_events=true` gives `SpeechStarted` and `SpeechStopped`, and a final with `speech_final: true` ends a
  phrase. They take the place of Sarvam's `vad.speech_start`, `vad.speech_end` and `transcript.final`,
  so the loop's own judgement (`turn_taking.FinishedTurn`) stays as it is.
- **The quiet it waits for is 96, 128, 160 or 192 ms and no more.** A larger number counts as 192. Our
  setting runs from 200 to 3000 ms (250 unless changed) and clients may set it, so the loop would have to
  wait out the rest itself before passing on that the caller stopped, and join the phrases that came
  meanwhile. Without that, an agent told to be patient would cut callers off.
- `interim_results=true` is needed: early answers, the noise wait and interrupting by words all read the
  words so far.
- `mayna_punct_hold=0`, or a lone full stop arrives up to a second later as a final of its own and can
  look like a new turn.
- Sarvam's two controls against noise (`own_loop_speech_threshold_percent`, `own_loop_min_speech_ms`) have
  no counterpart. The console must say they do nothing on Mayna.
- A phrase of 25 s is cut by force, with `speech_final: false`. That is not the end of a turn.
- After about 10 s with no sound sent the socket is closed. Callers' sound normally never stops, but a
  `KeepAlive` is needed for when the carrier sends none.

## 2. Languages

- Mayna never finds the language itself: it takes one, or `multi` with up to four named. An agent with more
  than four would be told its first four, or stay on Sarvam.
- For an agent of two or more this is better than Sarvam's one-or-`auto`: the list can be exactly the
  agent's, so the second hearing of a turn (`Hearing._hear_again`) is not needed.
- The list is fixed when the socket opens, so a change of it mid-call means a new socket. With the list
  given at the start there is no reason to change it.
- Each word carries its language under `multi`. The turn's language, which the loop uses to pick the one
  it answers in, would be the one most of the words are in, English never outvoting the agent's own.
- It writes English in Latin letters and numbers as digits. The word lists the loop listens for and the
  lead fields must be checked against that. The results file of the hearing test shows it.

## 3. When it fails

- Sarvam stands behind it, through the same Pipecat `ServiceSwitcher` a Cartesia voice has
  (`providers.stand_in_behind`). Today the hearing has no stand-in, so this adds safety as well.
- At once on `unauthorized`, `forbidden`, `insufficient_balance`, `usage_limit_exceeded` and
  `concurrency_limit`. On `backend_error`, `at_capacity`, 1012 and 1013: one quick reopening, then Sarvam.
  Plivo's suggested waits of 1, 2 and 4 seconds are a dead line to a caller.
- What was said since the last final has to be kept and given to Sarvam, which Pipecat's switcher does
  not do by itself. Each final's `start` + `duration` says how much may be dropped.
- **The carrier and the hearing would fail together.** An empty Plivo balance or a Plivo outage then stops
  both, and the stand-in saves only a fault of Mayna alone.
- 50 streams at once for the whole organisation, sub-accounts included: the same number as our calls at
  once. Raise both together.

## 4. Which credential reaches the loop

Mayna takes only an Auth ID and Auth Token. **The main account's token must not be given to the loop**: it
reaches every client's numbers and sub-account, and it is what our API checks Plivo's signatures with.

| Option | Judgement |
|---|---|
| **A sub-account of its own, used for hearing alone** | **Recommended.** Plivo documents that a sub-account uses its own Auth ID and token on this API, that the main account pays, and that it cannot reach the main account's or another's resources. It would hold no numbers. If it leaked, what is left to lose is our balance; replace its token and set Plivo's monthly limit. |
| The client's own sub-account | Refused: that token reaches the client's numbers and papers, and a trial has none. |
| A scoped API token | Our console showed these on 11 Dec 2026. The speech pages name only the Auth ID and token, so whether one works here is unknown. Better than a sub-account if it does: ask Plivo. |
| Our server in the middle, holding the token | The loop never sees a key, but every call's sound takes a longer way through one more thing that can fail. |
| Only our addresses allowed in (IP whitelisting) | Not by itself: it covers the whole account and every sub-account at once, so one address forgotten stops our calls, and the loop runs on Pipecat Cloud, whose addresses we do not hold. |

Not documented: whether a sub-account with no numbers can still place calls. Try it on the test sub-account.

It travels as Sarvam's key does: an encrypted console setting, then `SessionKeys.plivo_hearing` in the
call's session. Never in the loop's environment.

## 5. Settings and price

- `HearingConfig.provider` gains `plivo`. A loop is deployed apart from the API and an older one refuses a
  provider it does not know, so the loop has to say which it can hear with, as it does for voices
  (`OpenSession.voices`), and gets Sarvam otherwise.
- A console switch, off by default, with test accounts first: the shape Gnani's voices have
  (`gnani_voices_enabled`, `gnani_test_tenant_ids`).
- `billing/own_stack_costs.py` gets a Mayna part beside `SARVAM_HEARING_INR_PER_MIN`, without GST as the
  others are, with its page and date. It shows an operator the parts. The attested minute stays what a
  call is costed at (hard rule 7).
- The loop counts seconds of sound sent (`heard_seconds`). Mayna charges seconds connected, so both would
  be counted, and per provider, because a call that fell back used two.

## 6. Legal

Plivo is listed as our phone carrier. Turning callers' speech into text is a new purpose for it, so the
sub-processor page, the DPA and the privacy page change, and `docs/legal/SUBPROCESSOR-REGISTER.md` with
them. Sarvam stays on each, as the stand-in and for the first reading after a call. The founder decides
the wording, after Plivo has answered in writing on keeping, training and country. No client's caller
should be heard by Mayna before that.

## The order

1. Run the hearing test. Stop here if Mayna misses more short answers, names or numbers than Sarvam.
2. Get Plivo's written answers: keeping, training, country, scoped tokens.
3. The legal pages, worded by the founder.
4. Build the hearing with its stand-in, off; test on our own numbers.
5. One test account, then everybody, watching the share of calls that fell back.

Whichever way it goes, the switch back is the console setting: Sarvam stays built, keyed and in use.
