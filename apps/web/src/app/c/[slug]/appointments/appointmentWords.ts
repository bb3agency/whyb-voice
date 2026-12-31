import { addDays, type ISODate } from "@/components/arc/ist-dates";
import { formatPhone, istDateStamp, type NoticeTone } from "@/components/ui";
import type { Appointment, AppointmentCallKind, AppointmentStep, ListRead, NoCall } from "@/lib/api/appointments";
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

const callName = (kind: AppointmentCallKind) => (kind === "late" ? say("Late call") : say("Reminder"));

/** "Reminder at 4:30 pm", with its day only where that is not the day being looked at. */
function callLine(kind: AppointmentCallKind, at: string, listed: ISODate, today: ISODate): string {
  const day = dayOf(at);
  const time = timeOf(at);
  return day === listed
    ? say("{call} at {time}", { call: callName(kind), time })
    : say("{call} {day} at {time}", { call: callName(kind), day: dayInside(day, today), time });
}

/** On a day the business is closed (D-1370). English until its Telugu is approved. */
export const CLOSED_THAT_DAY = "You are closed that day";

/** Why nobody will be called, where that is news. Answered or over, it says nothing. */
export function noCallWords(reason: NoCall | null): string | null {
  return (reason && lookup(NO_CALL, reason)) || null;
}

const NO_CALL: Readonly<Record<string, string>> = {
  get off() { return say("Reminders are off"); },
  get too_late() { return say("Too close to the time to remind them"); },
  just_told: "They had only just booked, so no reminder",
  get no_number() { return say("No phone number, so it cannot be called"); },
  get no_agent() { return say("No agent makes calls yet"); },
  get refused() { return say("We may not call this number"); },
  closed_day: CLOSED_THAT_DAY,
  get account() { return say("Calls are stopped on your account"); },
};

/** Where one stands, as the chip of its row and the few words after it. */
export function standingOf(item: Appointment, listed: ISODate, today: ISODate): { tone: NoticeTone; chip: string; note: string | null } {
  const next = item.next_call ? callLine(item.next_call.kind, item.next_call.at, listed, today) : null;
  const uncalled = noCallWords(item.no_call_reason);
  if (item.no_call_reason === "closed_day" && item.state !== "arrived" && item.state !== "cancelled")
    return { tone: "warn", chip: item.state === "coming" ? say("Coming") : say("Needs you"), note: CLOSED_THAT_DAY };
  switch (item.state) {
    case "arrived":
      return { tone: "ok", chip: say("Arrived"), note: item.arrived_at && dayOf(item.arrived_at) === listed ? timeOf(item.arrived_at) : null };
    case "cancelled":
      return { tone: "neutral", chip: say("Cancelled"), note: null };
    case "wants_time":
      return { tone: "warn", chip: wantedChip(item, today), note: null };
    case "no_answer":
      return {
        tone: "stop",
        chip: sayCount(item.calls_made, "No answer, called once", "No answer, called {n} times", { n: item.calls_made }),
        note: next,
      };
    default:
  }
  if (item.late) return { tone: "warn", chip: say("Not here yet"), note: next };
  if (item.state === "coming") {
    const said = item.answered_at;
    return { tone: "info", chip: say("Coming"), note: said && dayOf(said) === listed ? say("Said yes at {time}", { time: timeOf(said) }) : null };
  }
  if (item.phone_e164 === null) return { tone: "neutral", chip: say("Cannot be called"), note: say("No phone number") };
  if (item.last_call?.reached) return { tone: "warn", chip: say("No clear answer"), note: next };
  if (item.last_call) return { tone: "neutral", chip: say("No answer yet"), note: next ?? uncalled };
  return { tone: "neutral", chip: say("Not asked yet"), note: next ?? uncalled };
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

/** What happened to one, newest first as the server gives it. */
export function stepLines(steps: readonly AppointmentStep[], today: ISODate): StepLine[] {
  const answered = new Set(steps.filter((step) => step.kind.endsWith("_answered") && step.call_id).map((step) => step.call_id));
  return steps
    .filter((step) => !(SAID_ON_A_CALL.has(step.kind) && step.call_id !== null && answered.has(step.call_id)))
    .map((step, at) => ({
      key: `${step.at}:${step.kind}:${at}`,
      ...stepWords(step, steps.filter((other) => other !== step && other.call_id !== null && other.call_id === step.call_id), today),
    }));
}

function stepWords(step: AppointmentStep, sameCall: readonly AppointmentStep[], today: ISODate): Omit<StepLine, "key"> {
  const day = dayOf(step.at);
  const titled = (what: string) => say("{what}, {when}", { what, when: day === today ? timeOf(step.at) : dayFirst(day, today) });
  const by = stepBy(step);
  const to = step.to_at ? say("To {day} at {time}", { day: dayInside(dayOf(step.to_at), today), time: timeOf(step.to_at) }) : null;
  switch (step.kind) {
    case "booked":
      return { title: titled(say("Booked")), line: by, tone: "ok" };
    case "moved":
      return { title: titled(say("Moved")), line: [to, by].filter(Boolean).join(". ") || null, tone: "neutral" };
    case "coming":
      return { title: titled(say("Said they are coming")), line: by, tone: "ok" };
    case "asked_time":
      return { title: titled(say("Asked for another time")), line: to, tone: "warn" };
    case "arrived":
      return { title: titled(say("Arrived")), line: by, tone: "ok" };
    case "not_arrived":
      return { title: titled(say("Arrival taken back")), line: by, tone: "neutral" };
    case "cancelled":
      return { title: titled(say("Cancelled")), line: by, tone: "stop" };
    case "closed_day":
      return { title: titled("Held"), line: CLOSED_THAT_DAY, tone: "warn" };
    case "kept":
      return { title: titled("Kept on that day"), line: by, tone: "ok" };
    case "reminder_answered":
    case "late_answered": {
      const said = answerWords(sameCall, today);
      return { title: titled(callTitle(step.kind)), line: said.line, tone: said.tone };
    }
    case "reminder_missed":
    case "reminder_tried":
    case "late_missed":
      return { title: titled(callTitle(step.kind)), line: say("Nobody answered"), tone: "stop" };
    case "reminder_refused":
    case "late_refused":
      return { title: titled(callTitle(step.kind)), line: say("The call could not be made"), tone: "stop" };
    default:
      return { title: titled(say("Changed")), line: by, tone: "neutral" };
  }
}

const callTitle = (kind: string) => (kind.startsWith("late") ? say("Late call") : say("Reminder call"));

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

export function timesWords(n: number): string {
  if (n === 1) return say("once");
  return n === 2 ? say("twice") : say("{n} times", { n });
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
