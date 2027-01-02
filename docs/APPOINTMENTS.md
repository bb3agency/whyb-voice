# Appointments and the calls they place (D-1332), kept in step with Google Calendar (D-1333)

A business that takes bookings keeps them here: who is coming, when, and whether they said they
will. The appointment places its own calls: a reminder before the time and, where the business
turns it on, a late call after it for somebody not marked as arrived. A call back is asked for by a
person; these are not, so what they may say is different (§4).

Not a clinic feature. The word for a booking and for a person is the business's own (D-1334):
Appointments, Site visits, Demo classes, Table bookings. In code and in the API it is always
`appointment`; nothing a person reads or hears says that word unless it is theirs.

## 1. Nothing fixed in code

| What | Where it lives |
| - | - |
| When the calls go, how many tries, whether each is on, who calls, how long a booking lasts | the client's row in `appointment_settings`; a column left NULL follows the platform's value |
| The platform's values | console settings `appointment_*`: a client's starting values on the Client features page (`ops/client_features`), our own limits in Configuration (`ops/config_catalog`) |
| Whether any client has it | the console's master switches (§9) |
| The word for a booking and a person | the client's own words (`tenancy/own_words`, D-1334) |
| What the agent says | `spoken_style` lines per language, founder-approved; the settings screen shows them |
| Who sees the page | `takes_bookings` as judged for the business, or the client's own switch |

## 2. Data

`appointments` (tenant, FORCEd RLS): `id, tenant_id, lead_id, name, phone_e164 (NULL: a calendar
event with no number, never called), starts_at, ends_at, with_whom, state, wanted_at, wanted_words,
asked_at, answered_at, arrived_at, cancelled_at, source, agent_id, source_call_id, created_by,
version, call_kind, call_attempt, next_call_at, call_key, calls_made, credential_id, calendar_id, event_id,
event_etag, event_synced_version, calendar_problem, created_at, updated_at`.

* `state`: `booked` (nobody has answered yet), `coming`, `wants_time`, `no_answer`, `arrived`,
  `cancelled`. Whether somebody is late, or was asked and gave no clear answer, is read from the
  times, never stored.
* `version` goes up on every change of time, number or state. A call booked for an older version is
  stood down before it is dialled. A change of the name, whom it is with or how long it takes keeps
  the version, so nobody is rung again for it; `event_synced_version` is emptied to send it.
* `source`: `call`, `typed`, `list`, `calendar`.
* `call_key`: the call that speaks of this booking, its own or that of another of its number (§3).
* One number may hold two bookings at one minute (D-1371), a mother's two children: two names of
  which neither is part of the other are two people, on the page, on a list, from Pip and in the
  calendar. The same name again, or none, is the same booking.
* Somebody the desk puts down (typed, on a list, in its calendar) moves to the booked stage, and is
  counted neither as interested nor as having reached the goal, also not when they arrive (D-1370,
  `crm/lead_definition`). A booking made on a call counts.

`appointment_steps` (INSERT-only): `appointment_id, kind, at, by_kind (person, agent, caller,
calendar, system), by_user, call_id, from_at, to_at`. Ids, codes and times; no names or words.

`appointment_settings` (one row a client): `shown, agent_id, reminder_on, reminder_minutes,
evening_at, tries, retry_minutes, late_on, late_minutes, duration_minutes, credential_id,
calendar_id, take_new_events`, all NULL until the client chooses.

`calendar_channels`: the notification channel Google holds for one calendar: `credential_id,
calendar_id, channel_id, token_hash, resource_id, expires_at, last_pulled_at, last_problem`.

## 3. The calls

`next_call_at` is worked out whenever the appointment or the settings change
(`appointments/calls.plan`):

1. **Reminder**: `starts_at - reminder_minutes`. Outside the hours calls may be placed, the
   evening before at `evening_at`; if that has passed, the next minute allowed before the start.
   Added too close to the time for either, there is no reminder and the page says so.
   **Nobody is reminded of a time they have just taken** (D-1382). Where they took it themselves on
   a call, the reminder keeps `appointment_after_talk_minutes` (a console setting, 180) from that
   call: later the same day, or as calls open on the day they come, while that still leaves half the
   usual notice; else there is none (`just_told`). One the desk typed, a list or a calendar brought
   says nothing of when they last spoke to anybody, and is reminded as ever. One the gate holds until after the time, because they
   were rung as often as one person may be in a day, is stood down at once and the page says so.
2. **Not reached**: `tries` more, `retry_minutes` apart, while the time has not come. Then
   `no_answer`, which needs the owner. A try that rang nobody (no credit, a refusal) is not one
   they did not answer: the page says calls are stopped.
3. **Late call**: `starts_at + late_minutes`, only with `late_on`, only while nobody marked them
   arrived or cancelled, and only on a day somebody has marked at least one arrival: a desk
   that marks nobody would have everyone in its waiting room rung.

**One call for bookings close together** (D-1370). When a call goes out for a booking, it speaks of
every other booking of that number no further than `appointment_one_call_minutes` from it (a console
setting, 60) that nobody has answered yet; a late call only of those whose time has come. All of
them carry the call's key, are tried again together, and are settled by it. The page shows the minute
of the first for all. One moved, cancelled or renumbered before the dial is not spoken of, and one
left alone is called by its own time again.

**A day the business is closed** (D-1370): one of its holidays, where callers are told that it is shut
on them. A booking on it that is not over is held (`no_call_reason = closed_day`, step `closed_day`):
no reminder and no late call goes out, and Needs attention has one line for the day. Each is held
until somebody keeps it (step `kept`), moves it or cancels it, or the day is opened again; Call now
rings all the same. A holiday saved is followed at once, one changed among the business's details
within ten minutes, and the tick and the dial ask once more.

**Cancelled on a call** (D-1370): the business is told the ways it is told of a booking made on one
(`appointments/cancelled`, `crm/attention.bookings_cancelled`).

A booking made while no agent could call, or while calls were off, is planned within ten minutes of
that changing (`bookings_catch_up`). So is one nobody was rung about because the account's calls were
stopped, such as for want of credit.

The minute tick books a due call as a `scheduled_callbacks` row keyed
`appointment:<id>:<version>:<kind>:<attempt>`, and the call-back tick dials it. There is no second
dial path: calling hours, Do not call, credit, the halt, KYC, the line budget and the notices are the
gate's, exactly as for a call back. `calls.still_wanted` stands a call down when the version moved,
the state no longer asks for it, the time has passed for a reminder, or calls of its kind or the
whole page were switched off. While the page is off nobody is called.

**What a booking ends** (D-1418). Somebody with a time to come is in no Follow-up any more, whichever
one they were in, and a call back they asked for on an earlier call is called off: from here only the
booking speaks to them (`service._ends_what_was_asked`). "Stop everything" on their plan writes the
step `stopped`: the booking stands, a call about it that was waiting is called off, and nothing goes
out about the time it holds until it is moved.

## 4. What the agent may say

It asks for the person by name first. Until they say it is them it says only that it is calling
from the business. It never says what the visit is for, to anybody. It says the day and time, asks
if they are coming, and answers with the in-call tool `answer_appointment`
(`coming`, `new_time` with a day and time, `cancel`).

A new time is taken on the spot when the client's calendar is connected, the time is inside its
booking hours (else the business's own week), on no holiday callers are told it is shut, and free, counting bookings Google has not been given
yet; otherwise it is kept as `wanted_at` and the owner decides. The same tool
serves a caller who rings in about their booking, found by the number they ring from.

A number may hold several. **A yes is for all of them close together, unless they name one; to cancel
or move, they are asked first which one, or all** (D-1370), and every answer tells the agent which
bookings it changed and which still stand. One is named by its day and time, or by its name where two
share a minute. Several moved together keep the minutes between them. A name is told to the agent
only where a person typed it as one: a calendar's title may say what the visit is for, so then the
caller is asked whose they mean.

Booking hours are copied from the opening hours when bookings are set up. When the owner changes
the opening hours, a copy that was still the same follows them; hours chosen apart stay
(`actions/hours_follow`).

## 5. HTTP (`/v1/appointments`, client realm)

Reads `leads:read`; adding one or a list and `/arrived`, `bookings:desk`, which staff hold (D-1371);
every other write `leads:dispatch`; settings `org:manage`. View-as may do what its operator may.

| | |
| - | - |
| `GET /v1/appointments?day=YYYY-MM-DD` | `{day, today, counts: {total, arrived, coming, needs_you, not_asked, cancelled}, next: {id, name, starts_at} \| null, items: [Appointment]}` |
| `GET /v1/appointments/days?from=&days=` | `{days: [{day, total, needs_you}]}` |
| `GET /v1/appointments/span?from=&days=&with=` | up to 42 days for a calendar: `{today, hours_given, days: [{day, total, needs_you, cancelled, closed, sittings: [{opens, closes}]}], with_whom: [], items: [Appointment]}`. `sittings` are minutes after midnight, India time, cut at midnight. `items` are bounded over the days (`service.SPAN_LIMIT`), so a day may hold more than were sent: its counts say how many |
| `GET /v1/appointments/{id}` | `Appointment` with `steps: [{kind, at, by, by_name, call_id, from_at, to_at}]` |
| `POST /v1/appointments` | `{name?, phone, starts_at, duration_minutes?, with_whom?}` → 201 `Appointment` |
| `GET /v1/appointments/next-call?starts_at=` | `{at \| null, kind, agent_name \| null, reason \| null}`: what the form says before it is saved |
| `PATCH /v1/appointments/{id}` | `{expected_updated_at, name?, phone?, starts_at?, duration_minutes?, with_whom?}` |
| `POST /v1/appointments/{id}/arrived` | `{arrived: bool}` |
| `POST /v1/appointments/{id}/cancel` · `/take-wanted-time` · `/keep` · `/call-now` | → `Appointment` |
| `POST /v1/appointments/list/read` | a file or pasted text → `{rows: [{row, name, phone, starts_at, with_whom}], left_out: [{row, why, said}], columns: {name, phone, day, time, with_whom}, headers: []}`, each column by its place in `headers`; sent again with `columns` when the owner corrects one |
| `POST /v1/appointments/list` | `{rows: [{name?, phone, starts_at, with_whom?}]}` → `{added, already_there, left_out}` |
| `GET` · `PUT /v1/appointments/settings` | the values in force, which of them are the client's own, the choices each may take, the agents that can call, the calendars to choose from, `says: {reminder, late}` and `calendar: {state, problem}` |
| `GET /v1/appointments/people` | `{with_whom: []}`: names already used, for the box |

`Appointment`: `{id, starts_at, ends_at, name, phone_e164, lead_id, with_whom, state, needs_you,
late, wanted_at, wanted_words, next_call: {kind, at} | null, no_call_reason, last_call: {kind, at,
reached} | null, calls_made, answered_at, arrived_at, source, calendar: "in_step" | "waiting" | "problem" | null,
updated_at}`.

### The page (D-1428)

List, Day, Week and Month; a phone has no Week, because seven columns do not fit it. The view is kept in
the browser, and an alert about one day opens the List. A mouse or a pen carries a booking to another
time and is asked before anything changes; "Change time" on its card does the same without carrying
(WCAG 2.5.7), and is the phone's way. Hours nobody is there are greyed only where the business has said
so: a day nobody filled in is not known to be closed.

## 6. Google Calendar, both ways

**From us to Google.** Each change enqueues `push_appointment` (outbox, keyed by version). It
inserts, patches (with `If-Match`) or deletes the event. The event's id is chosen by us
(`ap` + the appointment's hex id), so a repeat is the same event. Our events carry
`extendedProperties.private.whyb = <appointment id>`. The title is the person's name; the
description says it was booked with WHYB Voice and carries the number, as bookings made on calls
always have.

**From Google to us.** Google posts to `POST /hooks/v1/google/calendar` with no body
(`X-Goog-Channel-ID`, `X-Goog-Channel-Token`, `X-Goog-Resource-State`). The token is ours, held as
a hash; a wrong one is 404. The answer is 204 at once and a job reads the calendar. A channel ends
by itself, so a worker renews it before `expires_at`; Google says some notifications are lost, so
the same read also runs on a timer (`appointment_calendar_poll_minutes`).

**What is read.** `events.list` from today to `appointment_calendar_days` ahead, asked only for
events carrying our own mark, so nothing else in the calendar is read. An event of ours that is no longer
listed is asked for by id before it is taken as cancelled, and one day of a repeating event also by
the repeating event it was a day of. One Google never held (404) is not
cancelled: another account was signed in to, and it is written there. Unless the client
turns it off (`take_new_events`) or an operator does for everyone
(`appointment_calendar_new_events`), the whole window is read instead and events with a phone number
in them are brought in as well (founder, 29 Dec 2026); the rest are read past and never stored. A
number in the text of an invitation to a video call dials into the meeting, and is nobody's. An
invitation from somebody else's calendar is never brought in: anybody can send one, and a booking
rings the number in it.

**Which side wins.** The later change. Our own write comes back with the `etag` we stored and is
ignored, and so is a list read before that write. Before a patch the event is read, its `updated`
compared with ours, and the desk's own notes on it kept; a 412 after that is tried again. An event
made to last all day has lost its time (D-1359): the booking keeps its old one on record, waits for the
owner as `wants_time` (step `all_day`) and calls nobody until it is given a time, here or there. A calendar nobody
can reach any more marks the appointments `problem`; the page and the calls go on.

## 7. Leaving

Erasing a person empties their appointments (name, number, words) and deletes the calendar events we
made. Retention follows the lead's clock. Closing an account stops its channels.

## 8. WhatsApp (D-1400)

A booking also speaks on WhatsApp, from the client's own connected number. Meta charges the client
for each message, so all of it starts off. Every business that takes bookings has the same four:

| kind | when | buttons |
| - | - | - |
| `booked` | at once when somebody books on a call or the desk adds or moves them one at a time; not for a list or a calendar brought in | none |
| `reminder` | at the reminder's own minute (§3), so never to somebody who has just booked | coming, another time, cancel |
| `late` | `late_minutes` after the time, once the desk has marked somebody as arrived since that time; until then it looks again every `retry_minutes` that day, because "we missed you" must never reach somebody who came | another time, no |
| `after` | `after_days` later at `after_at`, only for somebody marked arrived | call me, no |

**How each reaches them** is the client's: `reminder_by` is `call`, `whatsapp` or `both`; `late_by`
and `after_by` are `call` or `whatsapp`. With `both`, the call follows the WhatsApp after
`reply_wait_minutes` unless they answered, by a button or in words we do not read, and at once when
no WhatsApp could go. A wait that leaves no time for the call is refused: `least_notice_percent` of
the usual notice must be left, as for every reminder.

**Consent.** Nobody is messaged who has not agreed to it themselves (`compliance/consent`): a yes on
a call, a form, or a message of theirs. While a booking would send one, the booking action asks for
that yes on the call. The desk cannot say it for somebody. Without it a reminder is a call where
`both` is chosen, and none (`no_whatsapp`) where only WhatsApp is. A no on the call they book on
stands for that booking (`appointments.no_whatsapp`) over an older yes. The page promises a WhatsApp
only to somebody who has agreed (`not_agreed` otherwise), and the agent asks only while Meta lets
one go (`appointments/agents.asking_follows`).

**Who is left alone (D-1402).** Asked again at the last moment, by the message and by the call:

- switched off since, on a closed day, or too late to help (a late word goes the same day only);
- nobody is told they were missed who has said since that they are coming, has spoken with the
  business since, came for another booking of that day, or has booked a newer one;
- the desk's marks count only for bookings of that day: ticking yesterday's says nothing of today;
- a reminder keeps `appointment_after_talk_minutes` from the confirmation too;
- several bookings of one number at one minute are one message (`told_by`), and one call after the
  visit; a tap answers for all of them;
- a new person who has been given a booking since is not rung as a new enquiry.

**Once.** `appointment_messages` is unique on the booking, the kind and the step that gave the time;
a moved booking is a new time. The worker (`workers/booking_messages`) claims a row before it sends,
because Meta takes no idempotency key; one that never came back is closed as unanswered and is
taken to be on their phone.

**A tap** names the message by Meta's `context.id` and carries our own payload. Coming and cancel are
the same as on a call. Another time leaves the booking waiting for the owner and has the agent call
them to choose one (`call_kind = new_time`). Call me has the agent call them now.
Either call is placed once however often they tap, tried again by the client's own figures, and then
told to the owner (`not_reached`). A cancel after the time changes nothing.

## 9. The console's master switches (D-1403)

One for the page (`client_bookings_on`) and one for each moment a booking speaks at
(`client_booking_message_on`, `_reminder_on`, `_late_on`, `_after_on`), beside the older
`appointment_calendar_new_events`. All start on.

**Off** is off for every client whatever it chose: `settings.resolve` answers off, `settings.save`
refuses to switch it on, and `GET /v1/appointments/settings` says so in `offered`, by which the
client's pages leave it out. What the client chose stays in its row and holds again when it is on.

**What is planned already.** Every call asks once more before it is dialled and every message before
it is sent, so nothing goes from the minute the switch is off (a message is closed as
`feature_switched_off`). The plans follow within ten minutes, both ways (`service.follow_switches`,
from `bookings_catch_up`, which keeps the switches each account was last planned under). With the page
off, not even a call somebody pressed for goes; with one moment off, that call still does.

**A starting value needs the client's own WhatsApp.** Where the console starts clients with one and
this client's is not connected, its reminder and late word start as a call, and its message when they
book and its WhatsApp after a visit start as off. A choice of its own is never touched.

## 10. Free times kept in a Google Sheet (D-1427)

A business that keeps its visit times in a sheet uses that in place of a calendar: one row is one
time, and a row with no name in it is free. Two rows at one time are two places.

**One booking job, two places to keep it.** The `calendar` action has a second provider, `sheet`
(`CalendarConfig.spreadsheet_id`, `worksheet` and four headings; the Google Sheets connection). It is
not an action kind of its own, because everything that asks "does this agent book?" (the script's
writer, the WhatsApp question on a booking, one booking job per agent, a campaign's own version, what
Needs attention says) asks for `calendar`, and the answer is the same. What speaks to Google Calendar
itself leaves the `sheet` ones out. Columns are found by heading, never by letter.

**Reading days and times** (`actions/sheet_times`, pure). Real date and time cells, and typed text in
any language whose month names we keep. Nothing is guessed: "05/01" is settled by the other rows, then by
the file's own language (`sheet_times.json`); "4:30" with no AM or PM is read only in a sheet that
writes some time past 12:59; a date Google read the other way round from what the rows say is left
out. What stays unclear is a row the set-up screen names with its number. A year left out is the next
such day, and a time that has passed is never offered. The clock in a cell is India's.

**On a call** (`actions/sheet_booking`). The agent offers what is free at that moment, or the nearest
times there are, never on a day callers are told is closed and never past `sheet_times_days_ahead`
(a console setting). To book:

1. One booking of a tab at a time holds a Postgres advisory lock until its own record is kept.
2. The sheet is read, then the caller's row once more: the day and time must stand as they were and
   the name and number must be empty.
3. Name and full number (D-1179) are written `RAW`; what would begin a formula is taken off a name.
4. The row is read back. If it moved meanwhile, what we wrote is taken out and it starts again.

Asked again, a time that holds this caller's number under the same name is the booking already made.
Somebody typing in the sheet in the same fraction of a second as step 3 is the one race Google gives
no way to close; step 4 catches it. A number with no name beside it counts as taken.

**When the sheet cannot be read, is slow or has no time left**, the agent takes the day and time the
caller wants and says the team will confirm it, never that it is booked. The owner sees a lost
file, tab, heading or right to write on Needs attention, as for a calendar.

**Afterwards** it is an appointment like any other: reminders, WhatsApp, the business's own word. It
has no Google event of its own; where the business also chose a calendar for its bookings, it is
written there as one the desk types is.

**Changed here, the sheet follows** (D-1441, `sheet_booking.follow`). A booking made on a call that is
cancelled, moved or brought back in our app, by anybody, queues `follow_booking_in_sheet` in the same
transaction; nobody's page or call waits for Google. Under the same lock a booking takes, the worker:

1. empties the name and number of the row at the old time, those two cells only, and only while the
   row holds this booking's number. A relative under the same number, a name or number the owner
   wrote over ours, and a row that is gone are left. Where the name was corrected here, the number
   alone finds the row; where the number was corrected, so does the one they rang from. If rows
   shifted as it wrote, whoever it emptied by mistake is put back;
2. writes them into a free row at the new time, as a booking does. With none there, the sheet is left.

It goes by how the booking stands now, so a change told twice or late changes nothing more. Which
sheet is asked of the agent that booked, as the campaign or line of the call uses it. Google away is
tried again for about half an hour; a lost connection or a sheet we may not write in is on Needs
attention as for a call. Not followed: a booking whose caller hid their number, as nothing says which
row is theirs, and a time that has passed.

**The set-up screen** reads `GET /v1/integrations/google-sheets/{connection}/spreadsheets/{id}/times`:
headings, the four columns as matched, free and taken times, unreadable rows. No name or number is in
the answer. A first row that holds a number, a day or a time is no heading row and is not shown.

**A sheet we make** (`actions/sheet_filling`). "Make a new one" asks for the length, hours and days a
calendar booking asks for. On Save it makes the file in the client's own Drive, in India's language and
time zone, with our headings and a row for each time of the next `sheet_times_new_days` days, in one
request. Its hours and length stay in the set-up, where the owner may change them.

**The days to come** are added under what is there: a tick looks at each sheet every
`sheet_times_look_minutes` and adds the days that have come within reach. `booking_sheets.filled_to`
only moves forward, so a day whose rows the owner deleted is never written again; only times later than
every time in the sheet are added, so a week they typed is not doubled; rows are appended, so no cell
that holds anything is written; and the tab is held as a booking holds it. Holidays callers are told of
are passed over. Left alone: a sheet the client brought, one whose headings are not all there, one no
switched-on agent books into, and one Google does not let us write in. A day added and a holiday
declared afterwards stays in the sheet and is not offered.

**Few free times left** (`notifications/few_times`). Each look counts what an agent could still offer.
As that comes down to `sheet_times_low` (a console setting, 5) the owner is told once: Needs attention
with a button that opens the sheet, and the bell, the computer, the phone and an email, each where the
owner has it on ("Few free times left to book" in their alert settings). It is over when there are
enough again AND times were added since it was told, so a cancelled visit that frees one place, and the
next caller who takes it, is no second warning. Only for a sheet that a running campaign or a live line
books into. A sheet that cannot be read is not counted: that is the lost integration of §10's
"cannot be read", told from the calls it fails. A sheet that is low is looked at on every tick, and one
just booked into at the next, so the warning comes and goes soon.
