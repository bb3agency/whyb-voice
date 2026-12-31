# A campaign can play a message (D-1335)

Founder, 29 Dec 2026. On a campaign the owner picks what the call does: **Agent talks** (as today)
or **Plays a message**: typed words our voice says, or the owner's own recording. Everything else of
a campaign is the same: the list, hours, tries, pace, do-not-call, checks before start, test call.
A played call has no transcript, no summary, no outcome, no lead, no follow-up and no recording.
One nobody picked up is told to the client's systems as `call.not_connected`, like any other.

## Rules

- The choice is the campaign's, changeable in draft, running and paused. Switching hides the goal,
  files, script and notes; it deletes nothing, and switching back shows them as they were.
- Each call keeps which message it played and how long that message was, so a switch or a new
  message never changes a call already placed.
- A new message takes over only once it is ready. One that fails leaves the old one in place.
- Offers and selling are refused, as in a script (`compliance/promo_checks`): the typed words, or
  what was heard in the recording. A recording that could not be listened to, or
  with a voice nobody could make out in part of it, is not used.
- With the account's AI notice switched on, a typed message begins with the agent's own AI sentence
  (hard rule 5). Nothing is recorded, so the recording notice is never said. A message made before
  the switch was turned on must be made again.
- Our own call loop on Plivo only. On another engine or carrier the campaign does not start and says
  so.
- Price, seconds in a step, longest message and most characters are console settings.

## Calling them again

Founder, 29 Dec 2026: "they should hear the message again thats it". A call we place to somebody
because of a call that played a message plays the campaign's message too. `played_message.again`
decides, by the campaign as it is then:

- It still plays a message: its message of now, not the one that call played.
- Its agent talks since: the agent talks, as on any other call back.
- There is none to play (none made, still being made, an offer in it, a notice missing; the campaign
  archived, stopped or deleted): refused, with what to do. Never an agent in its place.

It is the same dial as the campaign's (`dispatch_call(plays=...)`), through the campaign's own number
and the same gate, price and settling. Somebody the campaign was still to try has that try used, so
they are not rung beside it; refused before it rang, the try is given back. At most two calls back
follow one call. Two presses, or a job that runs twice, ring them once, as on every call back.

The doors: Call back on the call's page and in the call lists, now or at a time (`crm/lead_dial`,
`crm/one_call`; a booked one is a `scheduled_callbacks` row on that call, `workers/callbacks`), Pip's
`call_back`, and the public API's `follow_up_of`. `GET /v1/calls/{id}/callback` and a listed
call-back say `plays_message`, so that no screen names an agent who will not talk.

Not these: somebody who rings us, and a call started from elsewhere (Make a call by number or from a
person's page, another campaign, a Follow-up). "Call again the ones who did not answer" has an agent
talk, so it is not offered on the calls of a campaign that plays a message.

## The path of one call

1. `workers/campaign_dispatch` claims a person and passes every gate, unchanged. It reads the
   campaign's message for that dial (`campaigns/played_message.to_play`) and hands it to
   `agents/service.dispatch_call(plays=...)`, the one outbound door.
2. `engine/pipecat._dial` writes the call with the message in its sealed facts, puts the sound's
   address in Redis under the call's handle, and dials with `/plivo/play` as the answer address.
   Our loop is not asked: nothing of it is used.
3. `voice-runtime` answers `/plivo/play` with `<Play>`, and nothing after it, so the phone company
   ends the call when the sound ends. The dial's fallback address is the same one.
4. The hang-up callback settles it (`workers/voice_calls._close_unopened`): completed, with the
   phone company's seconds. A call that ended by itself long before the message could have been heard,
   or for which the phone company got no answer from us, is ours: failed, not charged, alarmed.
5. The pipeline files the call row as for any call, then `workers/pipeline._played_call_stages` alone
   runs: our cost, the client's charge, the person on the campaign's list.

## A voicemail picks up

A voicemail that picks up counts as an answered call and is charged like one, as long as **Stop a
message played to a voicemail** (`played_message_detect_voicemail`) is off. It is off until real calls
prove it on Indian numbers (OPERATIONS §2, E-16). With it on:

- Plivo listens while the message already plays (`machine_detection=true`, for
  `played_message_detect_ms`), so nobody waits in silence. If it hears a machine it tells
  `/plivo/machine`, signed and with our secret like every callback.
- `workers/voice_calls._apply_machine` ends the call. It is filed as `voicemail`: the client pays
  nothing, we pay the line, and the person is tried again like anybody who was not reached. It is not
  among `answered` in the results.
- The word is acted on only while it can stop the message. One that comes after the call is settled, or
  more than `played_message_detect_until_seconds` into the message, changes nothing: the call stays
  answered and charged. So a charge is made once, from how the call was settled, and none is ever
  given back.
- Plivo can take a person for a machine. They are then cut off and rung again, which is why it stays
  off until its mistakes have been counted.

## Money

A call is charged per started step (`played_message_step_seconds`) at `played_message_step_inr`,
both fixed on the call when it is dialled, and never for more steps than the message itself needs.
It is one debit under the call's id, a line of its own on the statement. A call that ends as a
voicemail (above) has no debit. An account that pays by
invoice cannot start one (`message_needs_credit`): its bill is minutes, and this has none. Free on
a trial.

## HTTP

All under `/v1/campaigns/{campaign_id}`; the client realm; writes need `leads:dispatch`.

`GET /message` →
```
{ plays_message: bool,
  message: Message | null,          // what calls play now
  making: Message | null,           // the newest one while it is being made, or if it failed
  can_change: bool,                 // false once archived
  max_chars: int, max_seconds: int, max_upload_bytes: int,
  step_seconds: int, step_inr: "0.75",
  begins_with: string | null }      // the AI sentence a typed message starts with
Message = { id, source: "typed"|"recording", words: string|null, voice_id: string|null (catalogue id),
  voice_name: string|null, file_name: string|null, status: "making"|"ready"|"failed",
  problem: string|null, seconds: number|null, bars: number[] , audio_url: string|null,
  created_at }
```
`bars`: 0..100 loudness, for drawing the waveform. `audio_url` is short-lived.
`PUT /plays` `{plays_message: bool}` → the same view.
`POST /message` `{words, voice_id}` → 202, the same view with `making`.
`POST /message/recording` multipart `file` → 202, the same view. The browser turns whatever the
owner picked into a 16-bit one-channel WAV at 16000 samples a second before sending it
(`decodeAudioData` + `OfflineAudioContext`), with the original name in the form field `file_name`.

Problems a client can meet (the end of problem+json's `type`): `message_too_long`, `message_empty`,
`message_not_sound`, `message_voice_not_offered`, `campaign_message_closed`.
Start's blockers: `message_missing`, `message_making`, `message_promotional`,
`message_needs_notice`, `message_cannot_play`, `message_needs_credit`.

While the console's `client_played_message_on` is off (D-1403) the view says `offered: false` and the
choice is not shown; choosing or making a message is refused, and a campaign that plays one is held
with `message_cannot_play`, never dialled with its agent talking instead. Its owner may give it back to
the agent.

Live topic: `campaigns`, as every change of a campaign.

`GET /{campaign_id}` (progress) gains `plays_message: bool`.
`GET /results` gains `played: null | {answered, heard_all, hung_up_early, average_s}`.
`GET /cost-estimate` in this mode: one figure, `low_inr = high_inr`, the most it can come to.
Calls list rows and a call's detail gain `played: null | {seconds, heard_all, audio_url (detail)}`;
a listed test call gains `played_seconds`.

## What reads a played call as different

The healer, the averages of how long agents talk, "nobody has talked to them since" (call-backs and
calls we cut short) and the finish estimate, which knows how long the calls will be. The emails of a
finished campaign and of its first round say who heard the whole message. A copied campaign keeps the
message.
