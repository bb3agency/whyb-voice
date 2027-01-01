# How a call works, in plain words

The founder's walk-through (Umesh asked for it on 19 Dec 2026). Give it in these words when he asks
again. The technical account is `docs/VOICE-WORKER.md` and `docs/FLOWS.md`; where they disagree with this page, they win and this page
is corrected. Numbers marked "setting" can be changed in the admin console.

## Who does what

| In the story | In reality |
|---|---|
| The office with all the files | Our server: scripts, knowledge, contacts, recordings |
| The phone exchange | Plivo, which owns the phone line |
| A worker who comes in only when there is a call | A Pipecat copy |
| The worker's ears, brain and voice | Sarvam hears (or Plivo's Mayna, once switched on, with Sarvam behind it), Gemini thinks, Cartesia (Studio) or Sarvam (Clear) speaks |

One copy handles one call. It keeps nothing: everything is stored on our server.

## When you click Go live

Nothing starts and nothing is charged by the minute. The agent is made ready:

1. The script is checked.
2. Her full instructions are written: script, business details, known facts and rules.
3. The phone number is connected to her.
4. Her first line is recorded ahead, so she starts quickly. Skipped when it holds a caller's name.

## When someone calls your number

1. Plivo gets the call and asks our server who should answer.
2. Our server names the agent and tells Plivo to connect the call to Pipecat.
3. Pipecat wakes a copy. From rest this took 8.6 seconds in the one test made on production
   (19 Dec 2026); if one is awake there is almost no wait. The caller's phone keeps ringing meanwhile, for up to 13
   seconds (setting), and is picked up as soon as the copy is awake.
4. The copy asks our server for the agent's instructions, her voice and what we know of the caller.
5. She says her first line.

## Each time the caller speaks

Sarvam turns speech into text, Gemini decides the reply, the voice says it. About 1.5 seconds is
expected (estimate; no real call had been made when this was written). What is not in her instructions she searches for in our knowledge base, and
says a waiting line if that takes long.

## When a caller is put through to a person

1. **They ask for a person**, in opening hours. The people who take calls are rung one after another, in
   the owner's order, 30 seconds each (setting). The caller hears it ring and does not go back to the
   agent between them.
2. **It is urgent** (D-1380). Everybody chosen for urgent callers is rung at once, for 25 seconds
   (setting), day and night unless the owner chose opening hours. The agent has said the emergency number
   first if anybody may be in danger.
3. Whoever picks up is talking to the caller at once. No key to press, nothing read out first. The other
   phones stop ringing.
4. **Nobody picks up:** the caller is back with the agent. After an ordinary try it offers a message or a
   call back. After an urgent one it gives the emergency number again and the team is told to ring them now;
   the agent does not ring them back itself.
5. A person who picked up for less than 20 seconds (setting) on an urgent call may have been a voicemail, so
   the team is told then too.

## When the call ends

The copy sends the recording and what was said, then stays awake about 5 minutes for another call.
Our server writes the summary, saves the lead's details and charges the minutes.
The results go where that campaign or line sends them: its own spreadsheet, a shared one, a CRM or
the client's own system.

## Bookings, messages and spreadsheets (D-1178)

1. The client connects an account and sets each thing up **once**, on Integrations.
2. On the agent's page they only say whether that agent **may use it**.
3. In a campaign or an inbound line it is on or off, and any setting can differ: another calendar,
   another spreadsheet, another message. "Put back to shared" undoes that. A new campaign or line
   starts with the shared settings and works at once.
4. Switching one on for an agent leaves it off in the campaigns and lines that agent already has.
   Switching it off names the ones that use it, then stops it in all of them and keeps the settings.

## When a campaign starts

Start does not ring everybody. It marks the campaign running; a dialler looks at it every 30 seconds,
and again within about a second each time a call ends.

1. **At Start**, the whole campaign is checked once (script, agent, credit, number, people who may be
   called) and everything to fix is shown in one list.
2. **Each look** works out how many calls it can make. Calls at once are limited (10 on our call service,
   50 on Plivo, both settings) and about a third are kept free for people calling in, so about 7 at a time
   across all clients. Every client calling gets 2 first, calls in and out together, and the rest is
   shared evenly up to 10 each. Nobody's call is cut. It marks the next people, so nobody is rung twice.
3. **Before each call** that person is checked again: do-not-call list, 9 am to 9 pm and the business's own hours, credit.
4. **The call:** a copy is woken first if none is free, Plivo rings, a mailbox is told from a person (a
   mailbox is hung up on), then her first line with the name filled in. A call back also says
   why it rings (they asked, we missed them, our last call broke off) and she is told what was said on
   that call. A call we place never opens with "how can I help you".
5. **Everyone once first:** nobody is tried a second time while somebody has not been called. When
   everyone has been, the owner gets a summary by email, WhatsApp and on the bell: calls made, who
   answered, who is interested, call-backs booked, how many are called again. The campaign goes on.
6. **Afterwards:** busy or no answer is tried again after 30 minutes, then 2 hours, at another time of day, 3
   tries in all unless changed. "Don't call me again" puts them on the do-not-call list at once.
   Somebody who rings back and talks with an agent, or is reached by a call back about it, is not tried
   again, unless the campaign plays a message they have not heard.

7. **When everybody was called**, the list is sorted by what each person answered: interested,
   undecided (with the campaign's own reasons), not interested, not reached. Calls we could not make
   out are put aside and not guessed. The owner can have the agent call some again, once each: it is
   told what that person said, when, where it stopped and what to do this time. Or the people are
   shared among the team, and then no agent rings them.

The campaign's page says how many calls at once it can have now and why, and when it should end, as a
time and a range worked out from how its own calls and others like them have gone.

Started at 10 pm, nothing rings until morning. Paused, no new call starts and talks already on finish.

## When something fails during a call

| What breaks | What the caller hears |
|---|---|
| Gemini is slow | Usually nothing: it is asked again after 1.2 seconds (setting) |
| Gemini gives no answer | "Could you say that again?" Twice in a row: an apology and the end |
| Cartesia's voice fails | The agent goes on in a Sarvam voice, and an alarm is raised |
| Sarvam's hearing drops for a moment | Nothing: it reconnects and catches up |
| Sarvam cannot hear at all | An apology and the end |
| A booking or a search fails | The agent says it did not work; she is told never to claim it did |
| The line or the copy dies | About 5 seconds of quiet (longer while a copy starts), then the same call goes on with a "sorry". Up to 2 times (setting), then the business's backup phone, else one sentence and the end |
| Our server is down | The call goes on without searches and bookings; its report is tried for about 5 minutes |
| The caller hangs up | A normal end |

Afterwards: if our side failed before the agent spoke, the client is not charged; once she has spoken,
the minutes are charged. The operator's call page says why under "How it ended". A copy that died without
reporting has its call closed after about 15 minutes with what we had.

**The time, and call backs.** The agent always knows the time in India and tells it when asked. "Call me in
ten minutes" is worked out by our own clock. If the caller changes the time, the same call back moves; if the
agent agreed and forgot to move it, the reading after the call moves it to the time they last asked for.

**A call back we did not make.** If one that was booked runs out of time, does not connect, or the account
may not place it, the call it was booked on turns to "Needs you", unless somebody has spoken with them since.
A business that may not call out (insurance, bank, finance) has agents that offer no call back at all.

**Campaign calls we cut short.** When a fault of ours ends the talk before it had come to an outcome, that
person does not count as reached. They are listed on the campaign's page and in Needs attention, with two
buttons: **Call again** and **No need**. Nothing rings them by itself, because being rung twice annoys people.
A call back the campaign had promised counts the same when we cut it short. Somebody marked No need is also
left out when you call everyone not reached again.

**Everybody else we cut short.** Somebody who rang you, a new lead or a person rung with one call is
listed in Needs attention the same way (D-1216). They leave the list when somebody has spoken with
them, when you mark the call done, or when you call them again. Somebody a call is already booked
to is not listed, and calling again keeps every rule of an ordinary call.

**A new lead who picked up to silence because of us** counts as not answered (D-1215): the journey's
next try is made after its usual wait, and when none is left it gets one more. Only one, so a fault
that lasts does not ring the same person again and again.
