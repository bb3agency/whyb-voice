/**
 * One person of Follow-ups in a line and a pill: why they are here and what comes next for them. Every
 * word is made from a fact the server gave; a fact that is missing is left out. React-free.
 */
import { formatPhone } from "@/components/ui";
import type { FollowUpNext, FollowUpPerson, HowEnded } from "@/lib/api/followUpPeople";
import { dayWord, onDay, timeWord, whenWord } from "@/lib/dayWords";
import type { OwnWords } from "@/lib/ownWords";
import { plainWords } from "@/lib/plainWords";

/** Below this it is "any moment": the minute tick makes the call. */
const ANY_MOMENT_MS = 60_000;

export const nameOf = (person: Pick<FollowUpPerson, "name" | "phone_e164">): string => person.name ?? formatPhone(person.phone_e164);

export const anyMoment = (at: string, now: number): boolean => Date.parse(at) - now <= ANY_MOMENT_MS;

export type ChipKind = "call" | "whatsapp" | "you" | "quiet";
export interface Chip {
  kind: ChipKind;
  words: string;
}

/** What a message is called: its own name, or what a booking sends it for. */
export function messageName(next: Pick<FollowUpNext, "message" | "purpose">): string {
  if (next.message) return plainWords(next.message);
  return next.purpose === "reminder" ? "Reminder" : "WhatsApp";
}

export function nextChip(next: FollowUpNext, now: number): Chip {
  // Goes out only while nobody has marked them as come.
  if (next.purpose === "late") return { kind: next.by, words: `If they do not come, ${anyMoment(next.at, now) ? "any moment" : whenWord(next.at, now)}` };
  const what = next.by === "call" ? (next.purpose === "reminder" ? "Reminder call" : "Call") : messageName(next);
  const words = anyMoment(next.at, now) ? `${what}, any moment` : `${what} ${onDay(next.at, now)}, ${timeWord(next.at)}`;
  return { kind: next.by, words };
}

const HOW_WORDS: Record<Exclude<HowEnded, "booked">, string> = {
  said_no: "Said no",
  asked_for_person: "Asked for you",
  goal: "Reached the goal",
  no_answer: "Ended with no answer",
  stopped: "Stopped by you",
  with_colleague: "With a colleague",
  other: "Finished",
};
export const howWords = (how: HowEnded, own: OwnWords): string => (how === "booked" ? `Booked ${own.aBooking}` : HOW_WORDS[how]);

export function chipOf(person: FollowUpPerson, own: OwnWords, now: number): Chip | null {
  if (person.needs) {
    const words = { call: "Ring them yourself", not_reached: "Ring them yourself", undecided: "Ring them yourself", booking: `Settle the ${own.booking}`, wrote: "Answer on WhatsApp" };
    return { kind: "you", words: words[person.needs.kind] };
  }
  if (person.view === "next" && person.next) return nextChip(person.next, now);
  if (person.waits) {
    const { kind, at, by_name } = person.waits;
    if (kind === "colleague") return { kind: "quiet", words: by_name ? `With ${by_name}` : "With a colleague" };
    if (kind === "visit") return { kind: "quiet", words: at ? `${own.Booking} ${onDay(at, now)}, ${timeWord(at)}` : own.Booking };
    if (kind === "date") return { kind: "quiet", words: at ? `Waits until ${dayWord(at, now)}` : "Waits for a date" };
    return { kind: "quiet", words: kind === "paused" ? "Paused" : "Held for you to release" };
  }
  return person.ended ? { kind: "quiet", words: `${howWords(person.ended.how, own)} ${onDay(person.ended.at, now)}` } : null;
}

const NEED_WHY = {
  call: "Needs a word from you",
  not_reached: "Asked for a call, and nobody picked up",
  undecided: "Still deciding after every message",
  wrote: "Wrote to you on WhatsApp",
} as const;

/** Why they are on the list: what was noted of them first, then what their place in it says. */
export function whyLine(person: FollowUpPerson, own: OwnWords, now: number): string {
  const booking = person.booking_at ? `${own.Booking} ${onDay(person.booking_at, now)}, ${timeWord(person.booking_at)}` : null;
  const { needs, next, waits, ended } = person;
  if (needs) {
    if (needs.words) return needs.words;
    if (needs.kind === "booking") return booking ?? `Their ${own.booking} waits for you`;
    return NEED_WHY[needs.kind];
  }
  if (next?.source === "booking" && booking) return booking;
  // A first call has no time but its turn on the campaign's list, so it may come before what has one.
  if (next && person.first_call_from) return `“${person.first_call_from.name}” may call them before this`;
  if (person.words) return person.words;
  const talked = person.talked_at ? `Last talked ${onDay(person.talked_at, now)}` : null;
  if (next) {
    switch (next.purpose) {
      case "first_call":
        return next.situation === "missed" ? "You missed their call" : (talked ?? `New ${own.person}`);
      case "try_again":
        return "Did not pick up";
      case "asked":
        return "Asked for a call then";
      case "arranged":
        return "A call your team set up";
      case "late":
        return `Expected for their ${own.booking}`;
      case "new_time":
        return `Wants another time for their ${own.booking}`;
      case "after":
        return `After their ${own.booking}`;
      case "campaign":
        return "Your campaign calls them";
      default:
        return talked ?? next.follow_up?.name ?? "";
    }
  }
  if (waits?.kind === "paused") return waits.follow_up ? `${waits.follow_up.name} is paused` : "Their campaign is paused";
  return talked ?? waits?.follow_up?.name ?? ended?.follow_up?.name ?? "";
}
