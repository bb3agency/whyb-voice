import { addDays, type ISODate } from "@/components/arc/ist-dates";
import { formatPhone, istDateStamp, type NoticeTone } from "@/components/ui";
import type { Appointment, AppointmentCallKind, AppointmentStep, BookingMessageKind, ListRead, NoCall } from "@/lib/api/appointments";
import { notSentWords } from "@/lib/api/callerMessages";
import { formatDayShort, formatISTInput } from "@/lib/istTime";
import { clockAsInstant } from "@/lib/clock";
import { lookup } from "@/lib/lookup";
import { say, sayCount } from "@/lib/words/say";

/** The day in India an instant falls on. */
export const dayOf = (at: string): ISODate => istDateStamp(new Date(at));

/** "4:30 pm", India time. */
export const timeOf = (at: string): string => clockAsInstant(formatISTInput(at).slice(11));

/** "4:30" and "pm", for the column of times down the list. */
export function timeParts(at: string): [string, string] {
  const [clock = "", half = ""] = timeOf(at).split("\u00a0");
  return [clock, half];
}

/** A day inside a sentence: "today", "tomorrow", "30 Dec", "1 Jan 2027" of another year. */
export function dayInside(day: ISODate, today: ISODate): string {
  if (day === today) return say("today");
  return day === addDays(today, 1) ? say("tomorrow") : formatDayShort(day);
}

/** The same where a line begins. */
export function dayFirst(day: ISODate, today: ISODate): string {
  if (day === today) return say("Today");
  return day === addDays(today, 1) ? say("Tomorrow") : formatDayShort(day);
}

/** Who it is: the name, or the number with its middle hidden, which a front desk's screen shows to
 *  whoever stands before it. */
export function whoOf(item: Pick<Appointment, "name" | "phone_e164">): string {
  return item.name?.trim() || (item.phone_e164 ? hiddenPhone(item.phone_e164) : say("No name"));
}

export function hiddenPhone(phone: string): string {
  const shown = formatPhone(phone);
  const last = shown.length - 3;
  // The country and two digits of the number, then its last three.
  const first = shown.startsWith("+91 ") ? 6 : 4;
  return [...shown].map((char, at) => (at >= first && at < last && char !== " " ? "•" : char)).join("");
}

type Next = NonNullable<Appointment["next_call"]>;
type Message = NonNullable<Appointment["last_message"]>;

export const noReminder = () => say("No reminder");

function callName(kind: AppointmentCallKind): string {
  switch (kind) {
    case "late":
      return say("Late call");
    case "after":
      return say("Call after the visit");
    case "new_time":
      return say("Call to choose a new time");
    default:
      return say("Reminder");
  }
}

/** "Reminder at 4:30 pm" or "WhatsApp at 4:30 pm", with its day only where that is not the day being
 *  looked at. */
function nextLine({ kind, at, by }: Next, listed: ISODate, today: ISODate): string {
  const day = dayOf(at);
  const time = timeOf(at);
  const call = by === "whatsapp" ? "WhatsApp" : callName(kind);
  return day === listed ? say("{call} at {time}", { call, time }) : say("{call} {day} at {time}", { call, day: dayInside(day, today), time });
}

const NEXT_WHATSAPP: Record<AppointmentCallKind, string> = {
  get reminder() { return say("WhatsApp reminder"); },
  get late() { return say("WhatsApp if they do not come"); },
  get after() { return say("WhatsApp after the visit"); },
  new_time: "WhatsApp",
};

/** The same as the head of a line of its own. */
export function nextTitle({ kind, by }: Next): string {
  if (by === "whatsapp") return NEXT_WHATSAPP[kind];
  return callTitle(kind);
}

/** Why a booking's WhatsApp did not go. Two of the server's codes mean something else here than for a
 *  message after a call. */
function notGone(reason: string): string {
  if (reason === "booking_changed") return say("The booking changed before it went.");
  if (reason === "switched_off") return say("You had turned it off.");
  return reason === "too_late" ? say("It was too late to send it.") : notSentWords(reason);
}

/** Answers that change nothing on the booking itself, so no step of it says them. */
const ANSWERED: Readonly<Record<string, string>> = {
  get wrote() { return say("They replied on WhatsApp"); },
  get no() { return say("They said no, thank you"); },
};

/** "WhatsApp sent at 2:30 pm", what they answered to it, or why it did not go. */
export function messageLine({ at, sent, reason, answer }: Message, listed: ISODate, today: ISODate): string {
  const answered = answer && lookup(ANSWERED, answer);
  if (answered) return answered;
  if (!sent) {
    if (reason === null) return say("WhatsApp is on its way");
    // We had it off for everybody: neither this business's doing nor a fault it could look for.
    if (reason === "feature_switched_off") return say("WhatsApp did not go");
    return `${say("WhatsApp did not go")}. ${notGone(reason)}`;
  }
  const day = dayOf(at);
  const time = timeOf(at);
  return day === listed ? say("WhatsApp sent at {time}", { time }) : say("WhatsApp sent {day} at {time}", { day: dayInside(day, today), time });
}

/** On a day the business is closed (D-1370). */
export const closedThatDay = () => say("You are closed that day");

/** Why nobody will be called, where that is news. Answered or over, it says nothing. */
export function noCallWords(reason: NoCall | null): string | null {
  return (reason && lookup(NO_CALL, reason)) || null;
}

const NO_CALL: Readonly<Record<string, string>> = {
  // Off for every booking, or stopped for this one person: the code is the same.
  get off() { return say("No reminder goes out"); },
  get too_late() { return say("Too close to the time to remind them"); },
  get just_told() { return say("They had only just booked, so no reminder"); },
  get no_number() { return say("No phone number, so it cannot be called"); },
  get no_agent() { return say("No agent makes calls yet"); },
  get refused() { return say("We may not call this number"); },
  get closed_day() { return closedThatDay(); },
  get no_whatsapp() { return say("WhatsApp could not go"); },
  get not_agreed() { return say("They have not agreed to WhatsApp"); },
  get not_reached() { return say("They asked for a call and did not pick up"); },
  get account() { return say("Calls are stopped on your account"); },
};

/** Where one stands, as the chip of its row and the few words after it. */
export function standingOf(item: Appointment, listed: ISODate, today: ISODate): { tone: NoticeTone; chip: string; note: string | null } {
  const next = item.next_call ? nextLine(item.next_call, listed, today) : null;
  const message = item.last_message;
  const wrote = message ? messageLine(message, listed, today) : null;
  // What a WhatsApp asked them stands before what comes next; the one that only gave them their time
  // is said where nothing else is.
  const asked = message && message.kind !== "booked" ? wrote : null;
  const noCall = noCallWords(item.no_call_reason);
  // The message says itself why it could not go.
  const uncalled = item.no_call_reason === "no_whatsapp" && message && !message.sent ? wrote : noCall;
  const ahead = [asked, next].filter(Boolean).join(". ") || null;
  if (item.no_call_reason === "closed_day" && item.state !== "arrived" && item.state !== "cancelled")
    return { tone: "warn", chip: item.state === "coming" ? say("Coming") : say("Needs you"), note: closedThatDay() };
  switch (item.state) {
    case "arrived":
      if (item.no_call_reason === "not_reached") return { tone: "warn", chip: say("Needs you"), note: noCall };
      return { tone: "ok", chip: say("Arrived"), note: item.arrived_at && dayOf(item.arrived_at) === listed ? timeOf(item.arrived_at) : null };
    case "cancelled":
      return { tone: "neutral", chip: say("Cancelled"), note: null };
    case "wants_time":
      return { tone: "warn", chip: wantedChip(item, today), note: next };
    case "no_answer":
      return {
        tone: "stop",
        chip: sayCount(item.calls_made, "No answer, called once", "No answer, called {n} times", { n: item.calls_made }),
        note: ahead,
      };
    default:
  }
  if (item.late) return { tone: "warn", chip: say("Not here yet"), note: ahead };
  if (item.state === "coming") {
    const said = item.answered_at;
    return { tone: "info", chip: say("Coming"), note: said && dayOf(said) === listed ? say("Said yes at {time}", { time: timeOf(said) }) : null };
  }
  if (item.phone_e164 === null) return { tone: "neutral", chip: say("Cannot be called"), note: say("No phone number") };
  if (item.last_call?.reached) return { tone: "warn", chip: say("No clear answer"), note: next };
  // We do not read what they wrote, so somebody of the business does.
  if (asked && message?.answer === "wrote") return { tone: "neutral", chip: say("Replied on WhatsApp"), note: next };
  if (item.last_call || (asked && message?.sent)) return { tone: "neutral", chip: say("No answer yet"), note: ahead ?? uncalled };
  return { tone: "neutral", chip: say("Not asked yet"), note: ahead ?? uncalled ?? wrote };
}

function wantedChip(item: Appointment, today: ISODate): string {
  if (!item.wanted_at) return say("Wants another time");
  return say("Wants {day}, {time}", { day: dayInside(dayOf(item.wanted_at), today), time: timeOf(item.wanted_at) });
}

/** Who booked it, or how it came to be here. */
export function bookedLine(item: Appointment, steps: readonly AppointmentStep[] | undefined): string {
  const who = steps?.find((step) => step.kind === "booked")?.by_name ?? null;
  switch (item.source) {
    case "call":
      return who ? say("Booked by {who} on a call", { who }) : say("Booked on a call");
    case "list":
      return who ? say("From a list {who} added", { who }) : say("From a list");
    case "calendar":
      return say("From Google Calendar");
    default:
      return who ? say("Added by {who}", { who }) : say("Added by your team");
  }
}

export interface StepLine {
  key: string;
  title: string;
  line: string | null;
  tone: "ok" | "warn" | "stop" | "neutral";
}

/** What they answered on a call is a step of its own on the server; here it is part of the call. */
const SAID_ON_A_CALL = new Set(["coming", "asked_time", "cancelled", "moved"]);

const WHY_WRITTEN: Record<BookingMessageKind, string> = {
  get booked() { return say("With the time they booked"); },
  get reminder() { return say("Asked if they are coming"); },
  get late() { return say("Asked if they want another time"); },
  get after() { return say("Asked if they have questions"); },
};

/** "Booked, 4:30 pm", or its day where that is not today. */
function titled(what: string, at: string, today: ISODate): string {
  const day = dayOf(at);
  return say("{what}, {when}", { what, when: day === today ? timeOf(at) : dayFirst(day, today) });
}

function messageStep(message: Message, today: ISODate): Omit<StepLine, "key"> {
  if (message.sent) {
    const answered = message.answer && lookup(ANSWERED, message.answer);
    return { title: titled(say("WhatsApp sent"), message.at, today), line: answered || WHY_WRITTEN[message.kind], tone: "ok" };
  }
  if (message.reason === null) return { title: say("WhatsApp is on its way"), line: WHY_WRITTEN[message.kind], tone: "neutral" };
  return { title: titled(say("WhatsApp did not go"), message.at, today), line: notGone(message.reason), tone: "warn" };
}

/** What happened to one, newest first as the server gives it, with the last WhatsApp at its time. */
export function stepLines(steps: readonly AppointmentStep[], today: ISODate, message: Message | null = null): StepLine[] {
  const answered = new Set(steps.filter((step) => step.kind.endsWith("_answered") && step.call_id).map((step) => step.call_id));
  const shown = steps.filter((step) => !(SAID_ON_A_CALL.has(step.kind) && step.call_id !== null && answered.has(step.call_id)));
  const lines = shown.map((step, at) => ({
    key: `${step.at}:${step.kind}:${at}`,
    ...stepWords(step, steps.filter((other) => other !== step && other.call_id !== null && other.call_id === step.call_id), today),
  }));
  if (message) {
    const older = shown.findIndex((step) => Date.parse(step.at) <= Date.parse(message.at));
    lines.splice(older < 0 ? lines.length : older, 0, { key: `whatsapp:${message.kind}:${message.at}`, ...messageStep(message, today) });
  }
  return lines;
}

function stepWords(step: AppointmentStep, sameCall: readonly AppointmentStep[], today: ISODate): Omit<StepLine, "key"> {
  const named = (what: string) => titled(what, step.at, today);
  const by = stepBy(step);
  const to = step.to_at ? say("To {day} at {time}", { day: dayInside(dayOf(step.to_at), today), time: timeOf(step.to_at) }) : null;
  const call = /^(reminder|late|after|new_time)_(answered|missed|tried|refused)$/.exec(step.kind);
  if (call) {
    const title = named(callTitle(call[1] as AppointmentCallKind));
    if (call[2] === "refused") return { title, line: say("The call could not be made"), tone: "stop" };
    if (call[2] !== "answered") return { title, line: say("Nobody answered"), tone: "stop" };
    // After the visit there is no question about the booking to answer.
    return call[1] === "after" ? { title, line: say("Answered"), tone: "ok" } : { title, ...answerWords(sameCall, today) };
  }
  switch (step.kind) {
    case "booked":
      return { title: named(say("Booked")), line: by, tone: "ok" };
    case "moved":
      return { title: named(say("Moved")), line: [to, by].filter(Boolean).join(". ") || null, tone: "neutral" };
    case "coming":
      return { title: named(say("Said they are coming")), line: by, tone: "ok" };
    case "asked_time":
      return { title: named(say("Asked for another time")), line: to ?? (wroteBack(step) ? by : null), tone: "warn" };
    case "arrived":
      return { title: named(say("Arrived")), line: by, tone: "ok" };
    case "not_arrived":
      return { title: named(say("Arrival taken back")), line: by, tone: "neutral" };
    case "cancelled":
      return { title: named(say("Cancelled")), line: by, tone: "stop" };
    case "closed_day":
      return { title: named(say("Held")), line: closedThatDay(), tone: "warn" };
    case "kept":
      return { title: named(say("Kept on that day")), line: by, tone: "ok" };
    case "stopped":
      return { title: named(say("Calls and messages stopped")), line: by, tone: "neutral" };
    case "new_number":
      return { title: named(say("New phone number")), line: by, tone: "neutral" };
    case "edited":
    default:
      return { title: named(say("Changed")), line: by, tone: "neutral" };
  }
}

const callTitle = (kind: AppointmentCallKind) => (kind === "reminder" ? say("Reminder call") : callName(kind));

/** An answer of theirs that no call brought is a tap on a WhatsApp. */
const wroteBack = (step: AppointmentStep) => step.by === "caller" && step.call_id === null;

function answerWords(sameCall: readonly AppointmentStep[], today: ISODate): Pick<StepLine, "line" | "tone"> {
  const said = sameCall.find((step) => SAID_ON_A_CALL.has(step.kind));
  switch (said?.kind) {
    case "coming":
      return { line: say("Answered. They are coming."), tone: "ok" };
    case "cancelled":
      return { line: say("Answered. They cancelled."), tone: "stop" };
    case "asked_time":
    case "moved":
      return {
        line: said.to_at
          ? say("Answered. Asked for {day}.", { day: dayInside(dayOf(said.to_at), today) })
          : say("Answered. Asked for another time."),
        tone: said.kind === "moved" ? "ok" : "warn",
      };
    default:
      return { line: say("Answered, but gave no clear answer"), tone: "warn" };
  }
}

function stepBy(step: AppointmentStep): string | null {
  switch (step.by) {
    case "agent":
      return step.by_name ? say("By {who}, on a call", { who: step.by_name }) : say("On a call");
    case "caller":
      if (wroteBack(step)) return say("On WhatsApp");
      return step.by_name ? say("On a call with {who}", { who: step.by_name }) : say("On a call");
    case "calendar":
      return say("In Google Calendar");
    case "person":
      return step.by_name ? say("By {who}", { who: step.by_name }) : say("By your team");
    default:
      return null;
  }
}

/** "20 minutes", "2 hours"; an hour and a half is "90 minutes". */
export function minutesWords(minutes: number): string {
  const hours = minutes / 60;
  if (Number.isInteger(hours) && hours > 0) return sayCount(hours, "1 hour", "{n} hours", { n: hours });
  return sayCount(minutes, "1 minute", "{n} minutes", { n: minutes });
}

/** Why a row of a list was left out. */
export function whyWords(why: ListRead["left_out"][number]["why"]): string {
  switch (why) {
    case "no_phone":
      return say("It has no phone number.");
    case "no_time":
      return say("It has no time.");
    case "no_day":
      return say("It has no day.");
    case "past":
      return say("Its time has passed.");
    case "twice":
      return say("It is in the list twice.");
  }
}

/** What is wrong with the calendar, from the server's code. */
export function calendarProblem(code: string): string {
  switch (code) {
    case "reconnect":
      return say("Google asks you to sign in again.");
    case "disconnected":
      return say("The Google account was disconnected.");
    case "read_only":
      return say("We may read this calendar but not write in it.");
    case "not_found":
      return say("This calendar is no longer there.");
    default:
      return say("Google did not let us in.");
  }
}
