import { TEMPLATE_REVIEW_HOURS } from "@/lib/api/whatsapp";
import type { BookingMessageKind, ReachBy } from "@/lib/api/appointments";

import { minutesWords } from "../appointmentWords";
import type { WhatsAppState } from "./settingsDraft";

/** What this page says that has no approved Telugu yet. Anything that has it is
 *  said through `say` where it stands. */

export const pageName = (Booking: string) => `${Booking} messages`;

export const WORDS = {
  whatIsHere: "Who gets a WhatsApp or a call when they book, before their time, if they do not come and after the visit",
  save: "Save changes",
  saved: "Changes saved",

  charge: "Meta charges your card per message.",
  whoGetsOne: "Only people who agreed to WhatsApp get one. Your agent asks them on the call.",
  aboutWhatsApp: "who gets a WhatsApp",

  booked: "When they book",
  bookedLine: "WhatsApp, straight away",
  include: "Include in the message",
  address: "Your address",
  noAddress: "You have not added an address.",
  addAddress: "Add it",
  changesOnceSaved: "The message changes once you save.",

  before: "Before the time",
  beforeLine: "Asks if they are coming",
  remindBy: "Remind them by",
  bothLine: "Both: WhatsApp first, then a call if they do not reply.",
  sendBefore: "Send it before",
  callBefore: "Call them before",
  thenCallAfter: "Then call after",
  tooEarly: "If that is too early in the day",
  eveningBefore: (time: string) => `Evening before, ${time}`,
  noAnswer: "No answer? Call again",
  callAgain: (tries: number) => (tries === 0 ? "Never" : tries === 1 ? "Once" : tries === 2 ? "Twice" : `${tries} times`),
  callAgainAfter: "Each time after",
  justBooked: "Just booked?",
  justBookedLine: (minutes: number) => `No reminder within ${minutesWords(minutes)} of the call they booked on.`,

  late: "If they do not come",
  lateLine: "When your desk marks who came",
  reachBy: "Reach them by",
  sendAfter: "Send it after the time",
  callAfter: "Call them after the time",
  anotherTime: "If they want another time, your agent calls and books it.",
  anotherTimeAsked: "If they want another time, your agent calls and asks which one. You give it to them.",

  after: "After the visit",
  afterLine: "For people marked as arrived",
  sendIt: "Send it",
  callThem: "Call them",
  at: "At",
  daysLater: (days: number) => (days === 0 ? "The same day" : days === 1 ? "The next day" : `${days} days later`),
  sameDay: "If that time has passed when they are marked as arrived, nothing goes out.",
  callMe: "If they tap “Call me”, your agent calls them.",
  asksHowItWent: "Your agent asks how it went, answers their questions and notes what they want next.",

  thenSays: "Then the agent says:",
  changeLate: "Change what the agent says when it calls people who have not come: ",

  rest: "Calls and calendar",
  restLine: "The same for all of these",
} as const;

export const REACH: Record<ReachBy, string> = { call: "Call", whatsapp: "WhatsApp", both: "Both" };

export const MESSAGE_LABEL: Record<BookingMessageKind, string> = {
  booked: "The WhatsApp they get when they book",
  reminder: "The WhatsApp they get before the time",
  late: "The WhatsApp they get if they do not come",
  after: "The WhatsApp they get after the visit",
};

export type Fix = "connect" | "reconnect" | "look" | "meta" | "pay";
export const FIX: Record<Fix, string> = {
  connect: "Connect WhatsApp",
  reconnect: "Reconnect WhatsApp",
  look: "See what's wrong",
  meta: "Fix it in Meta",
  pay: "Fix payment in Meta",
};

/** How the business's WhatsApp stands, for the strip over the cards. */
export const STANDING: Record<Exclude<WhatsAppState, "ready">, { title: string; line: string; tone: "warn" | "neutral"; fix: Fix | null }> = {
  not_connected: { title: "WhatsApp is not connected", line: "Connect it to send these messages.", tone: "neutral", fix: "connect" },
  provider_setup: { title: "Your WhatsApp number is not connected here", line: "These messages go only from a number connected to WHYB Voice.", tone: "neutral", fix: "connect" },
  reconnect: { title: "WhatsApp has to be connected again", line: "Nothing is sent until then.", tone: "warn", fix: "reconnect" },
  account_problem: { title: "Your WhatsApp number cannot send yet", line: "Nothing is sent until this is fixed.", tone: "warn", fix: "look" },
  payment: { title: "Meta could not take payment", line: "Messages may not go out until you pay.", tone: "warn", fix: "pay" },
  waiting: { title: "WhatsApp is connected", line: `Meta is checking your messages. Up to ${TEMPLATE_REVIEW_HOURS} hours.`, tone: "neutral", fix: null },
  paused: { title: "WhatsApp is connected", line: "Meta paused a message for a few hours. It starts by itself.", tone: "warn", fix: null },
  unsent: { title: "WhatsApp is connected", line: "A message did not reach Meta.", tone: "warn", fix: "look" },
  removed: { title: "WhatsApp is connected", line: "A message was removed at Meta.", tone: "warn", fix: "look" },
  refused: { title: "WhatsApp is connected", line: "Meta did not approve a message.", tone: "warn", fix: "meta" },
};
export const CONNECTED = "WhatsApp is connected";

/** What stops one message, under its own preview. The states of the whole WhatsApp stand in the strip. */
export const MESSAGE_STANDING: Partial<Record<WhatsAppState, { line: string; tone: "warn" | "neutral"; fix: Fix | null }>> = {
  waiting: { line: `Meta is checking this message. Up to ${TEMPLATE_REVIEW_HOURS} hours. It starts by itself.`, tone: "neutral", fix: null },
  paused: { line: "Meta paused this message for a few hours. It starts by itself.", tone: "warn", fix: null },
  unsent: { line: "This message did not reach Meta, so nobody gets it.", tone: "warn", fix: "look" },
  removed: { line: "This message was removed at Meta, so nobody gets it.", tone: "warn", fix: "look" },
  refused: { line: "Meta did not approve this message, so nobody gets it.", tone: "warn", fix: "meta" },
};

/** What a choice of WhatsApp does while the business's WhatsApp carries nothing. */
export const NOT_REACHED: Record<BookingMessageKind | "both", string> = {
  booked: "WhatsApp cannot send now, so nobody gets this message.",
  reminder: "WhatsApp cannot send now, so nobody is reminded.",
  both: "WhatsApp cannot send now, so they are only called.",
  late: "WhatsApp cannot send now, so nobody is asked.",
  after: "WhatsApp cannot send now, so nobody is asked.",
};
/** On the choice itself. */
export const NOT_CONNECTED_SHORT = "Not connected";
export const CANNOT_SEND_SHORT = "Cannot send yet";
