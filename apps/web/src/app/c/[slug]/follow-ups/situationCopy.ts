/**
 * The six situations as their cards say them: names in the business's own words, and every line
 * written from the steps the server says are in force. React-free, so a test can drive it.
 */
import { CalendarCheck, Hourglass, MapPin, MessageCircle, PhoneMissed, UserPlus, type LucideIcon } from "lucide-react";

import type { AppointmentSettings } from "@/lib/api/appointments";
import type { Situation, SituationKey, SituationNeed, SituationStep } from "@/lib/api/followUpPeople";
import type { FollowUpStarterOut } from "@/lib/api/followUps";
import { WHATSAPP_ANCHOR } from "@/lib/api/whatsapp";
import { lengthWords, listWords } from "@/lib/dayWords";
import { capitalised, type OwnWords } from "@/lib/ownWords";
import type { Place } from "@/lib/places";

export const SITUATION_LOOK: Record<SituationKey, { icon: LucideIcon; place: Place }> = {
  new: { icon: UserPlus, place: "sunrise" },
  asked: { icon: MessageCircle, place: "evening" },
  missed: { icon: PhoneMissed, place: "sea" },
  booked: { icon: CalendarCheck, place: "garden" },
  after: { icon: MapPin, place: "festival" },
  deciding: { icon: Hourglass, place: "rose" },
};

export function situationName(key: SituationKey, own: OwnWords): string {
  switch (key) {
    case "new":
      return "Somebody new";
    case "asked":
      return "They asked for something";
    case "missed":
      return "You missed their call";
    case "booked":
      return `${capitalised(own.aBooking)} is booked`;
    case "after":
      return `After the ${own.booking}`;
    case "deciding":
      return "Still deciding";
  }
}

/** Under the name of one of the three that have a page here: whom it is for. */
export const FOR_WHOM: Partial<Record<SituationKey, string>> = {
  new: "For new people no campaign calls",
  missed: "For people who rang and nobody took the call",
  deciding: "For people who talked to you and need time",
};

const TIMES = ["", "once", "twice", "three times", "four times", "five times"];
/** "once more", "twice more", "6 more times". */
export const timesMore = (n: number): string => (TIMES[n] ? `${TIMES[n]} more` : `${n} more times`);

/** "at once", "after 5 minutes". */
const from = (minutes: number): string => (minutes === 0 ? "at once" : `after ${lengthWords(minutes)}`);

/** "the day before", "2 hours before". */
const before = (minutes: number): string => (minutes === 1440 ? "the day before" : `${lengthWords(minutes)} before`);

/** "the same day", "the next day", "3 days later". */
export const daysLater = (days: number): string => (days === 0 ? "the same day" : days === 1 ? "the next day" : `${days} days later`);

const at = (step: SituationStep): number => (step.days ?? 0) * 1440 || (step.minutes ?? 0);

function bookedLine(steps: readonly SituationStep[]): string {
  const parts: string[] = [];
  if (steps.some((step) => step.when === "now")) parts.push("Confirmed on WhatsApp at once.");
  const reminder = steps.find((step) => step.when === "before_visit" && !step.if_no_answer);
  if (reminder) parts.push(`Reminded ${before(reminder.minutes ?? 0)}, by ${reminder.by === "call" ? "a call" : "WhatsApp"}.`);
  if (steps.some((step) => step.when === "before_visit" && step.if_no_answer)) parts.push("Called if they do not reply.");
  return parts.join(" ");
}

function afterLine(steps: readonly SituationStep[]): string {
  const late = steps.find((step) => step.when === "after_visit" && step.if_no_answer);
  const came = steps.find((step) => step.when === "after_visit" && !step.if_no_answer);
  const how = (step: SituationStep) => (step.by === "call" ? "called" : "a WhatsApp");
  return [
    came ? `Came: ${how(came)} ${daysLater(came.days ?? 0)}.` : null,
    late ? `Did not come: ${how(late)} after ${lengthWords(late.minutes ?? 0)}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a Follow-up does, down the way most people go. */
function journeyLine(steps: readonly SituationStep[], key: "new" | "missed" | "deciding"): string {
  const calls = steps.filter((step) => step.by === "call");
  const [first, ...tries] = calls;
  const parts: string[] = [];
  if (first) parts.push(`${key === "missed" ? "Called back" : "Called"} ${from(at(first))}.`);
  if (tries.length > 0) {
    const gaps = tries.map((step, n) => at(step) - at(calls[n]!));
    const even = gaps.every((gap) => gap === gaps[0]);
    parts.push(
      `If nobody picks up, ${timesMore(tries.length)}${even ? (tries.length === 1 ? `, after ${lengthWords(gaps[0]!)}` : `, ${lengthWords(gaps[0]!)} apart`) : ""}.`,
    );
  }
  const messages = steps.filter((step) => step.by === "whatsapp");
  const unanswered = messages.filter((step) => step.if_no_answer);
  const others = messages.filter((step) => !step.if_no_answer);
  if (others.length > 0) {
    const when = others.map((step) => (at(step) === 0 ? "at once" : lengthWords(at(step))));
    parts.push(at(others[0]!) === 0 ? `A WhatsApp ${listWords(when)}.` : `A WhatsApp after ${listWords(when)}.`);
  }
  if (unanswered.length > 0) parts.push(unanswered.length === 1 ? "Then a WhatsApp if nobody did." : `Then ${unanswered.length} WhatsApp messages if nobody did.`);
  if (steps.some((step) => step.when === "told")) parts.push("Then you are told.");
  return parts.join(" ");
}

/** What a card does, in a line or two; what it is for where nothing is set yet. */
export function situationLine(key: SituationKey, steps: readonly SituationStep[], own: OwnWords): string {
  switch (key) {
    case "asked": {
      const tries = steps.filter((step) => step.when === "their_time" && step.if_no_answer).length;
      return [
        "Called at the time they named.",
        steps.some((step) => step.by === "whatsapp") ? "What they ask to be sent goes at once." : null,
        tries > 0 ? `If nobody picks up, ${timesMore(tries)}.` : null,
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "booked":
      return bookedLine(steps) || `Each ${own.person} is reminded of their ${own.booking}.`;
    case "after":
      return afterLine(steps) || "A word with those who came, and with those who did not.";
    default:
      // A source can be linked to a campaign, and whoever it brings is then the campaign's to call.
      if (key === "new") return `${journeyLine(steps, key) || `New ${own.people} are called by themselves.`} Not those a campaign calls.`;
      return journeyLine(steps, key) || "Nothing is set up yet.";
  }
}

/** The words under one mark of a card's line, where there is room for two short ones. */
export function stepWord(step: SituationStep): string {
  return wordUnder(step).replace(/ minutes?/, " min");
}

function wordUnder(step: SituationStep): string {
  const minutes = at(step);
  switch (step.when) {
    case "now":
      return "now";
    case "after":
      return lengthWords(minutes);
    case "their_time":
      return minutes === 0 ? "their time" : `${lengthWords(minutes)} on`;
    case "before_visit":
      return minutes === 1440 ? "day before" : `${lengthWords(minutes)} before`;
    case "after_visit":
      return step.days !== null ? (step.days === 0 ? "same day" : step.days === 1 ? "next day" : `${step.days} days on`) : `${lengthWords(minutes)} on`;
    case "told":
      return "you";
  }
}

/** The same mark for somebody who cannot see it. */
export function stepSpoken(step: SituationStep): string {
  if (step.when === "told") return "Then you are told";
  const what = step.by === "call" ? "A call" : "A WhatsApp";
  const only = step.if_no_answer ? (step.when === "after_visit" ? ", if they did not come" : ", if nobody picked up") : "";
  return `${what}: ${stepWord(step)}${only}`;
}

// --- what a card needs first ------------------------------------------------------------------------

export interface Fix {
  /** Why it cannot run, in one line. */
  why: string;
  label: string;
  /** After `/c/{slug}/`. */
  path: string;
}

/** What is missing, and the button that goes and puts it right. */
export function fixOf(need: SituationNeed, situation: Pick<Situation, "key" | "managed_in" | "follow_up">, onTrial: boolean): Fix | null {
  const bookings = situation.managed_in === "appointments";
  switch (need) {
    case "outbound_agent":
      return bookings
        ? { why: "No agent is chosen to call.", label: "Choose who calls", path: "appointments/messages" }
        : { why: "No agent of yours can make this call.", label: "Set up an agent that calls", path: "agents/new" };
    case "whatsapp":
      return { why: "It needs your WhatsApp number.", label: "Connect WhatsApp", path: `integrations#${WHATSAPP_ANCHOR}` };
    case "whatsapp_message":
      // Written and chosen on the card's own page.
      return { why: "It needs an approved WhatsApp message.", label: "Add a message", path: `follow-ups/${situation.follow_up?.id ?? situation.key}` };
    case "fix":
      return situation.follow_up
        ? { why: "One of its steps cannot run.", label: "See what to fix", path: `follow-ups/${situation.follow_up.id}` }
        : null;
    case "account":
      return onTrial
        ? { why: "Nobody is called back on the free trial.", label: "Go live", path: "go-live" }
        : { why: "Your account cannot call out yet.", label: "See what is missing", path: "attention" };
  }
}

const noStep = { minutes: null, days: null, if_no_answer: false, template_id: null, message: null, address: false } as const;

/** What Appointments would do once its card is switched on, and what that lacks: the server turns on
 *  the reminder, and the two words after the time (`situations.switch_bookings`). */
export function bookingsWhenOn(key: "booked" | "after", settings: AppointmentSettings): { steps: SituationStep[]; needs: SituationNeed[] } {
  const connected = settings.whatsapp.state !== "not_connected" && settings.whatsapp.state !== "provider_setup";
  const steps: SituationStep[] = [];
  if (key === "booked" && settings.offered.reminder) {
    steps.push({ ...noStep, when: "before_visit", by: settings.reminder_by === "call" ? "call" : "whatsapp", minutes: settings.reminder_minutes });
    if (settings.reminder_by === "both")
      steps.push({ ...noStep, when: "before_visit", by: "call", minutes: settings.reminder_minutes - settings.reply_wait_minutes, if_no_answer: true });
  }
  if (key === "after") {
    if (settings.offered.late) steps.push({ ...noStep, when: "after_visit", by: settings.late_by, minutes: settings.late_minutes, if_no_answer: true });
    // Without a WhatsApp the word after the visit is made a call as it is switched on.
    if (settings.offered.after)
      steps.push({ ...noStep, when: "after_visit", by: connected ? settings.after_by : "call", days: settings.after_days });
  }
  const needs: SituationNeed[] = [];
  if (steps.some((step) => step.by === "call") && settings.agent_id === null) needs.push("outbound_agent");
  if (steps.some((step) => step.by === "whatsapp") && !connected) needs.push("whatsapp");
  return { steps, needs };
}

/** The line of a ready-made one nobody has made yet: its waits and its first call with its tries. */
export function starterSteps(starter: FollowUpStarterOut | undefined): SituationStep[] {
  const steps: SituationStep[] = [];
  let minutes = 0;
  for (const step of starter?.steps ?? []) {
    if (step.kind === "wait") minutes += (step.minutes ?? 0) + (step.hours ?? 0) * 60 + (step.days ?? 0) * 1440;
    if (step.kind !== "call") continue;
    minutes += step.wait_minutes;
    steps.push({ ...noStep, when: minutes === 0 ? "now" : "after", by: "call", minutes });
    for (let n = 1; n <= step.retries; n += 1)
      steps.push({ ...noStep, when: "after", by: "call", minutes: minutes + n * step.retry_minutes, if_no_answer: true });
    break;
  }
  return steps;
}

/** The starter behind each card that has one. */
export const CARD_STARTER: Partial<Record<SituationKey, FollowUpStarterOut["key"]>> = {
  new: "call_new_leads",
  missed: "missed_call_callback",
};
/** Ready-made ones that are a card of their own, so they are not offered twice. */
export const CARD_STARTERS: ReadonlySet<string> = new Set(Object.values(CARD_STARTER));

/** Where a card's choices are changed: its own page here, or the screen that keeps them. */
export function changePath(situation: Pick<Situation, "key" | "managed_in" | "follow_up">): string {
  if (situation.managed_in === "appointments") return "appointments/messages";
  if (situation.managed_in === "calls") return "lead-sources";
  return `follow-ups/${situation.follow_up?.id ?? situation.key}`;
}
