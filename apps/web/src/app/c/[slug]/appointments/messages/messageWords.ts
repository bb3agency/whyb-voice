import { TEMPLATE_REVIEW_HOURS } from "@/lib/api/whatsapp";
import type { BookingMessageKind, ReachBy } from "@/lib/api/appointments";
import { say } from "@/lib/words/say";

import { minutesWords } from "../appointmentWords";
import type { WhatsAppState } from "./settingsDraft";

/** What this page says. Getters, because a sentence is never worded while a module loads (`say`). */

export const pageName = (Booking: string) => say("{Booking} messages", { Booking });

export const WORDS = {
  get whatIsHere() { return say("Who gets a WhatsApp or a call when they book, before their time, if they do not come and after the visit"); },
  get save() { return say("Save changes"); },
  get saved() { return say("Changes saved"); },

  get charge() { return say("Meta charges your card per message."); },
  get whoGetsOne() { return say("Only people who agreed to WhatsApp get one. Your agent asks them on the call."); },
  get aboutWhatsApp() { return say("who gets a WhatsApp"); },

  get booked() { return say("When they book"); },
  get bookedLine() { return say("WhatsApp, straight away"); },
  get include() { return say("Include in the message"); },
  get address() { return say("Your address"); },
  get noAddress() { return say("You have not added an address."); },
  get addAddress() { return say("Add it"); },
  get changesOnceSaved() { return say("The message changes once you save."); },

  get before() { return say("Before the time"); },
  get beforeLine() { return say("Asks if they are coming"); },
  get remindBy() { return say("Remind them by"); },
  get bothLine() { return say("Both: WhatsApp first, then a call if they do not reply."); },
  get sendBefore() { return say("Send it before"); },
  get callBefore() { return say("Call them before"); },
  get thenCallAfter() { return say("Then call after"); },
  get tooEarly() { return say("If that is too early in the day"); },
  eveningBefore: (time: string) => say("Evening before, {time}", { time }),
  get noAnswer() { return say("No answer? Call again"); },
  callAgain: (tries: number) => (tries === 0 ? say("Never") : tries === 1 ? say("Once") : tries === 2 ? say("Twice") : say("{n} times", { n: tries })),
  get callAgainAfter() { return say("Each time after"); },
  get justBooked() { return say("Just booked?"); },
  justBookedLine: (minutes: number) => say("No reminder within {time} of the call they booked on.", { time: minutesWords(minutes) }),

  get late() { return say("If they do not come"); },
  get lateLine() { return say("When your desk marks who came"); },
  get reachBy() { return say("Reach them by"); },
  get sendAfter() { return say("Send it after the time"); },
  get callAfter() { return say("Call them after the time"); },
  get anotherTime() { return say("If they want another time, your agent calls and books it."); },
  get anotherTimeAsked() { return say("If they want another time, your agent calls and asks which one. You give it to them."); },

  get after() { return say("After the visit"); },
  get afterLine() { return say("For people marked as arrived"); },
  get sendIt() { return say("Send it"); },
  get callThem() { return say("Call them"); },
  get at() { return say("At"); },
  daysLater: (days: number) => (days === 0 ? say("The same day") : days === 1 ? say("The next day") : say("{n} days later", { n: days })),
  get sameDay() { return say("If that time has passed when they are marked as arrived, nothing goes out."); },
  get callMe() { return say("If they tap “Call me”, your agent calls them."); },
  get asksHowItWent() { return say("Your agent asks how it went, answers their questions and notes what they want next."); },

  get thenSays() { return say("Then the agent says:"); },
  get changeLate() { return say("Change what the agent says when it calls people who have not come: "); },

  get rest() { return say("Calls and calendar"); },
  get restLine() { return say("The same for all of these"); },
} as const;

export const REACH: Record<ReachBy, string> = {
  get call() { return say("Call"); },
  whatsapp: "WhatsApp",
  get both() { return say("Both"); },
};

export const MESSAGE_LABEL: Record<BookingMessageKind, string> = {
  get booked() { return say("The WhatsApp they get when they book"); },
  get reminder() { return say("The WhatsApp they get before the time"); },
  get late() { return say("The WhatsApp they get if they do not come"); },
  get after() { return say("The WhatsApp they get after the visit"); },
};

export type Fix = "connect" | "reconnect" | "look" | "meta" | "pay";
export const FIX: Record<Fix, string> = {
  get connect() { return say("Connect WhatsApp"); },
  get reconnect() { return say("Reconnect WhatsApp"); },
  get look() { return say("See what's wrong"); },
  get meta() { return say("Fix it in Meta"); },
  get pay() { return say("Fix payment in Meta"); },
};

/** How the business's WhatsApp stands, for the strip over the cards. */
export const STANDING: Record<Exclude<WhatsAppState, "ready">, { title: string; line: string; tone: "warn" | "neutral"; fix: Fix | null }> = {
  not_connected: { get title() { return say("WhatsApp is not connected"); }, get line() { return say("Connect it to send these messages."); }, tone: "neutral", fix: "connect" },
  provider_setup: { get title() { return say("Your WhatsApp number is not connected here"); }, get line() { return say("These messages go only from a number connected to WHYB Voice."); }, tone: "neutral", fix: "connect" },
  reconnect: { get title() { return say("WhatsApp has to be connected again"); }, get line() { return say("Nothing is sent until then."); }, tone: "warn", fix: "reconnect" },
  account_problem: { get title() { return say("Your WhatsApp number cannot send yet"); }, get line() { return say("Nothing is sent until this is fixed."); }, tone: "warn", fix: "look" },
  payment: { get title() { return say("Meta could not take payment"); }, get line() { return say("Messages may not go out until you pay."); }, tone: "warn", fix: "pay" },
  waiting: { get title() { return say("WhatsApp is connected"); }, get line() { return say("Meta is checking your messages. Up to {n} hours.", { n: TEMPLATE_REVIEW_HOURS }); }, tone: "neutral", fix: null },
  paused: { get title() { return say("WhatsApp is connected"); }, get line() { return say("Meta paused a message for a few hours. It starts by itself."); }, tone: "warn", fix: null },
  unsent: { get title() { return say("WhatsApp is connected"); }, get line() { return say("A message did not reach Meta."); }, tone: "warn", fix: "look" },
  removed: { get title() { return say("WhatsApp is connected"); }, get line() { return say("A message was removed at Meta."); }, tone: "warn", fix: "look" },
  refused: { get title() { return say("WhatsApp is connected"); }, get line() { return say("Meta did not approve a message."); }, tone: "warn", fix: "meta" },
};
export const connectedWords = () => say("WhatsApp is connected");

/** What stops one message, under its own preview. The states of the whole WhatsApp stand in the strip. */
export const MESSAGE_STANDING: Partial<Record<WhatsAppState, { line: string; tone: "warn" | "neutral"; fix: Fix | null }>> = {
  waiting: { get line() { return say("Meta is checking this message. Up to {n} hours. It starts by itself.", { n: TEMPLATE_REVIEW_HOURS }); }, tone: "neutral", fix: null },
  paused: { get line() { return say("Meta paused this message for a few hours. It starts by itself."); }, tone: "warn", fix: null },
  unsent: { get line() { return say("This message did not reach Meta, so nobody gets it."); }, tone: "warn", fix: "look" },
  removed: { get line() { return say("This message was removed at Meta, so nobody gets it."); }, tone: "warn", fix: "look" },
  refused: { get line() { return say("Meta did not approve this message, so nobody gets it."); }, tone: "warn", fix: "meta" },
};

/** What a choice of WhatsApp does while the business's WhatsApp carries nothing. */
export const NOT_REACHED: Record<BookingMessageKind | "both", string> = {
  get booked() { return say("WhatsApp cannot send now, so nobody gets this message."); },
  get reminder() { return say("WhatsApp cannot send now, so nobody is reminded."); },
  get both() { return say("WhatsApp cannot send now, so they are only called."); },
  get late() { return say("WhatsApp cannot send now, so nobody is asked."); },
  get after() { return say("WhatsApp cannot send now, so nobody is asked."); },
};
/** On the choice itself. */
export const notConnectedShort = () => say("Not connected");
export const cannotSendShort = () => say("Cannot send yet");
