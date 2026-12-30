# What works on each voice engine

Our own call loop, with Plivo as the carrier, is the production engine and Bolna the backup an
operator can switch to (D-1125); the engine before them is out of the code (D-1124). On Plivo each
paying client's numbers and papers sit in its own sub-account (D-1126). This is the list, read from
the code (D-1098).
`tests/engine_parity_test.py` fails when the two tables marked **checked** stop matching it, or
when a file named here is gone.

Words: **yes** works · **absent** cannot be done there, and the screen hides it or says what
happens instead · **carrier** depends on the phone company in use · **best effort** works only
while the agent can still follow an instruction, and the screen says so. Nothing below has been heard on
a real Bolna call or a real call of our own loop: it is proved against the vendors' documented
shapes and our own stub servers.

## Product features

| Feature | Bolna | Own loop | Where |
|---|---|---|---|
| Test calls, free trial and paid, to the owner's phone | yes | yes | `apps/api/agents/trial_calls.py` (there are no browser test calls on any engine) |
| End a test call from the screen | carrier | yes | `can_end` on the test call, `apps/api/campaigns/workspace_routes.py`. On Bolna a waiting call is stopped by Bolna, and a ringing or connected one is ended by Plivo when it runs on a number of our own Plivo account, the shared trial number included (`apps/api/engine/bolna_line.py`). On a number Bolna rents, or on Exotel, which documents no way to end a call from outside, the button is not shown |
| Test chat with an agent | yes | yes | `apps/api/agents/own_stack_chat.py` on our own keys |
| Saying names as they were taught | in the opening, and the model is told | yes | `apps/voice-worker/voice_worker/wording.py`; on Bolna nothing stands between the model and the voice |
| Prices, percent and units said in words | the model is told | yes | `packages/shared/src/whyb_shared/spoken_numbers.py` |
| Voices, previews, speed, pronunciation | yes | yes | `apps/api/engine/own_stack.py`, `apps/api/engine/sarvam_voices.py`, `apps/api/engine/cartesia_voices.py` |
| Gnani's Clear voices | absent | yes, while switched on | an agent on one speaks in a Sarvam voice of the same gender while Bolna runs, and gets its own back afterwards; the switch screen shows it first (`apps/api/engine/clear_companies.py`, `apps/api/agents/engine_voices.py`) |
| Koyal's Clear voices | absent | yes, while switched on | as for Gnani's (`apps/api/engine/koyal_voices.py`, `apps/api/engine/clear_companies.py`); the client's names are also taught to Plivo as a pronunciation dictionary (`apps/api/engine/koyal_dictionaries.py`) |
| A recorded call heard again by another speech service, for an operator | absent | yes, while an account is on the test list | `apps/api/crm/call_hearing.py` (D-1175). It needs our recording, which keeps the two people on two channels |
| Mayna hearing in Sarvam's place | absent | yes, while switched on | Bolna hears with Sarvam; an agent changes nothing when the engine is switched (`apps/api/engine/mayna_calls.py`, `apps/voice-worker/voice_worker/mayna.py`) |
| Cloning a voice | absent | absent | made in the voice provider's own console, then listed here; clients never clone |
| Languages, and changing language mid-call | yes | yes | the agent's main language and the ones added to it; an agent of one language, or of one and English, listens in that one |
| Opening line and its A/B test | yes | yes | `apps/api/agents/experiments.py` |
| AI and recording notices | yes | yes | in the opening line on every engine; `packages/shared/src/whyb_shared/opening_notices.py` |
| In-call actions, look-ups, the caller's details on an incoming call | yes | yes | `apps/api/reliability/engine_actions.py`, `apps/api/reliability/engine_lookups.py` |
| Opt-out, call-back and hand-over said on a call | yes | yes | `apps/api/worker/engine_actions.py` |
| Hand-over to a person | one person, chosen when the agent is published | yes | on our own loop on Plivo everybody who takes calls and is on duty is rung one after another, and a caller nobody picks up for comes back to the agent on the same call (D-1380). Whoever picks up has the caller at once: no words first, no key. Plivo moves a live call by request; on Exotel one person is rung, and the call moves when our loop leaves it, which needs two more steps in the flow made by hand (`runbooks/carriers.md`). Until an operator turns on **The Exotel flow can put a caller through**, agents there offer a call-back instead (`apps/api/engine/carriers.py`) |
| Urgent callers connected day and night | absent | yes, for the businesses in `urgent_hand_over_for` | everybody chosen for urgent callers is rung at once and the first to pick up has the caller; on Exotel the first of them alone. Nobody picks up: the caller is told the help number again and the team is told to ring them (`apps/api/agents/handoff_attempts.py`, `apps/api/engine/hand_over_try.py`, D-1380). Unproven on a real call: OPERATIONS gate E-17 |
| A caller who withheld their number is asked for one when it is needed | absent | yes | `apps/api/engine/voice_sessions.py`, `call_prompt` (D-1359). A forwarded call that shows the business's own number is told to the agent on both |
| Remembering callers | yes | yes | the agent is told the last calls' summaries from our records (`apps/api/crm/caller_lookup.py`, setting `caller_memory_calls_recalled`), so an erasure clears it. It brings an earlier call up only when the person does; nothing recaps the last talk after hello |
| Knowledge and company training | yes | yes | what fits is in the instructions (`apps/api/agents/hot_facts.py`); the rest the agent asks our store for (`search_knowledge`, `apps/api/worker/in_call_knowledge.py`) |
| Checking the weather and the web for a caller | absent | yes, while switched on | `apps/api/public_lookup/lookup.py` (D-1164). A web page can be written to give an agent orders, so an agent that has just read one may not book, send, hang up or hand over until the caller speaks again (`apps/voice-worker/voice_worker/tools.py`). Bolna runs an agent's next tool by itself, so its agents are never given it; one that moves there loses it and gets it back on our own loop |
| Campaigns, lines at once, retries, voicemail | yes | yes | `apps/workers/campaign_dispatch.py` |
| The client buying a number on its own screen | yes | yes | one flow, `apps/api/campaigns/engine_number_routes.py` and `apps/api/campaigns/own_numbers.py`, under the client's own application. On our own loop with Plivo the papers are sent by themselves and the number goes into the client's own sub-account; on Bolna our team sends them and it goes into our account. Only once our written permission to supply numbers and a client price are recorded, and not on a SIP trunk (Bolna) or Exotel (our own loop): there the client asks and an operator adds one |
| A paying, verified client's papers sent with nobody pressing | absent | yes, on Plivo | `apps/api/campaigns/papers_by_itself.py`, setting `number_papers_auto_send`. Bolna asks for a GST number and two PDFs, which our team checks first |
| Numbers: buy, record, attach, hold, release, and move one on our own Plivo account to the other engine | yes | yes | `apps/api/campaigns/engine_numbers.py`, `apps/api/campaigns/number_accounts.py`, `apps/api/admin/number_routes.py` |
| Someone ringing the shared test number back hears that it only places test calls | yes, while switched on | absent | while the console's **Answer callers who ring our test numbers back** is on (off by default, because every call answered is billed by Bolna per minute and runs on our keys), an agent of ours is mapped to each test number our Bolna account holds, says the fixed line and ends the call; its calls are no client's (`apps/api/campaigns/platform_line_answer.py`). Off, nothing answers, and Bolna's documentation does not say what a caller then hears. Our own loop hangs up, without an alarm (`apps/api/worker/voice_service.py`) |
| Numbers in the client's own name | yes | yes | Plivo and Bolna by request, Exotel recorded by hand (`apps/api/campaigns/new_number_papers.py`, `apps/api/engine/number_papers.py`) |
| Do-not-call | yes | yes | our gate stops the dial on every engine |
| Stop answering one caller's number | absent | yes | `apps/api/inbound/blocked.py`, `apps/api/reliability/blocked_callers.py` (D-1288). On Plivo the call is refused while it rings; on Exotel our loop refuses it. Bolna answers it as any other |
| Checking a forwarded number by ringing it | yes | yes | `apps/api/forwarding/testing.py`, once a shared trial number is chosen; on Bolna a connected leg cannot be hung up, so it ends at its one-minute limit |
| Live calls | yes | yes | `apps/api/live/topics.py` |
| Call review, after-call details, WhatsApp follow-ups, Pip's answers about calls | yes | yes | one pipeline over our own records, `apps/workers/pipeline.py`. Bolna's transcript has no times, so on it a key moment is shown on its line and cannot be played from |
| The healer: speech habits and script | yes | yes | `runs_our_call_rules`, `apps/api/engine/hosted_platform.py` |
| The healer: moving off a failed voice | yes | yes | from the finished call (`apps/workers/engine_signals.py`); every Clear voice of one company fails together, so the backup is the other company's Clear voice, else Studio |
| The healer: ringing callers through to the owner's phone | carrier, else best effort | carrier | `can_forward_line`, `apps/api/agents/service.py`. On Bolna a number of our own Plivo account is pointed at the owner's phone by Plivo and given back as it was (`apps/api/engine/carrier_hold.py`); every other number reaches the agent, told to hand each caller over with Bolna's transfer tool, which a broken agent may not do (`apps/api/engine/bolna_line.py`). Bolna documents no setting that sends every call to a phone |
| Drift: the live script against ours | yes | yes | `apps/workers/engine_reconciliation.py` |
| Drift: each call setting | yes | yes | `settings_drift`, `apps/api/engine/bolna.py`: every setting a publish sends, in the version that answers and the one that places calls, put back within half an hour; fields Bolna fills in itself are not compared. Our own loop: `apps/api/engine/pipecat.py`, the agent's record against what a publish now would write (a release that sets one differently), never its words, recording or who takes a hand-over |
| A call a fault of ours broke: no charge when the agent never spoke, and the person listed under "Call again" | yes | yes | `apps/api/crm/cut_short.py`. On Bolna from the reason it gives for the end (`fault_ending`, `apps/api/engine/bolna.py`): the model, the hearing, the voice or the line failed. One it files as an ordinary hang-up is taken as one |
| An operator sees why a call ended | when a fault of ours ended it | yes | `apps/api/crm/call_ending.py` |
| A caller whose line breaks is put back to the agent | Bolna's to handle | yes | `apps/api/reliability/held_callers.py` |
| A call mistake stopped before the caller hears it, and an agent that may stay silent | absent | yes | `packages/shared/src/whyb_shared/speech_stops.py`. On Bolna nothing stands between the model and the voice, so the instructions alone ask for it, and the mistake is counted after the call |
| The caller's line measured, and hearing that writes nothing alarmed | absent | yes | `packages/shared/src/whyb_shared/line_quality.py`, `apps/api/worker/unheard.py` |
| Alarms when money or a key runs out | yes | yes | raised by the refusal that meets it; Bolna's wallet is also read every hour (`apps/workers/bolna_keys.py`) |
| What each call cost us | yes | yes | attested prices. On our own loop hosting is added only to a call that ran on Pipecat Cloud (`apps/api/billing/engine_minutes.py`) |
| Where the calls run is down or full | Bolna's to handle | yes | while our own server takes no calls, Pipecat Cloud takes the new ones and gives them back (`apps/api/engine/loop_health.py`); with neither, the business's phone or a busy line |
| Moving the calls to another home, in one action | absent | yes | `apps/api/ops/loop_place_routes.py` |
| Erasing a person | by request | yes | Bolna has no per-call deletion we may call, so the erasure job emails Bolna's support the call ids, once (`apps/workers/engine_erasure_requests.py`), and an operator records Bolna's written answer (`apps/api/compliance/processor_erasure.py`) |
| Retention and data export | yes | yes | our own records |

## Agent settings a call ignores (checked)

Hidden from the screens by `settings_not_followed` (`apps/api/engine/hosted_platform.py`).

| Setting | Bolna | Own loop |
|---|---|---|
| `background_sound` | only on Plivo | followed |
| `emotion` | ignored | followed |
| `filler_lines` | ignored | followed |
| `keeps_asking` | ignored | followed |
| `loudness` | ignored | followed |
| `reask` | ignored | followed |
| `turn_detection` | ignored | followed |
| `waits_for_hello` | ignored | followed |

How our own loop follows the three it took up last (D-1118):

- **Background sound** is made from noise when the loop starts, not read from a recording, so it
  holds nobody's voice and needs no licence. It sits under the agent for the whole call and is in
  the recording. A real office recorded by us would sound better; it is one function
  (`apps/voice-worker/voice_worker/ambience.py`).
- **Asking again**: a question nobody answers is followed, once, by whether they are still there.
  The question itself is not put again, because the caller leads the call (D-1166).
- **Turn detection** has three ways there: Silence (the pause alone), Ear (it also waits when the
  words are not a whole turn) and Silence + check (and the model is asked when the words cannot
  say). An agent saved on Smart, an older name for the last, is treated as that.
  Every agent without one of its own follows `own_loop_turn_detection`, which is Ear.

## What each adapter can do beyond the common contract (checked)

Every `runtime_checkable` protocol that either adapter answers.

| Ability | Bolna | Own loop | Without it |
|---|---|---|---|
| `AnswersPlatformLines` | yes | no | our own loop refuses the call |
| `EndsSomeCalls` | yes | no | every call it can hang up, it can hang up whatever the line |
| `FindsPlacedCalls` | yes | yes | Bolna has no search by our id: the agent's calls created around the dial are read, and each gives our id back |
| `ForwardsLine` | yes | yes | |
| `HangsUpCalls` | yes | yes | no End call button |
| `HostsVoices` | yes | yes | |
| `NamesPlacedCalls` | yes | yes | |
| `PlacesForwardingTests` | yes | yes | |
| `PlaysMessages` | no | yes | a campaign that plays a message does not start, and says so (D-1335) |
| `ReadsDeliveries` | no | yes | the call is read by its id instead |
| `ReconcilesAgentSettings` | yes | yes | |
