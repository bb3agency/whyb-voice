/**
 * One person's plan in sentences: what is next, what has happened and what comes after. Each is written
 * from one row of the server's answer, in the state that row is in. React-free.
 */
import type { FollowUpNext, FollowUpPlan, PlanAfter, PlanEvent } from "@/lib/api/followUpPeople";
import { lengthWords, listWords, whenSentence } from "@/lib/dayWords";
import { sourceLabel } from "@/lib/leadLabels";
import { lookup } from "@/lib/lookup";
import type { OwnWords } from "@/lib/ownWords";
import { plainWords } from "@/lib/plainWords";

import { endWords, resultWords } from "../../followUpCopy";
import { anyMoment, messageName } from "../../peopleCopy";

/** "Varsha calls Suresh tomorrow at 5pm". */
export function nextHeadline(next: FollowUpNext, name: string, now: number): string {
  const soon = anyMoment(next.at, now);
  const when = soon ? "any moment now" : whenSentence(next.at, now);
  const unless = next.purpose === "late" ? " if they do not come" : "";
  if (next.by === "call") return `${next.agent_name ?? "Your agent"} calls ${name} ${when}${unless}`;
  return `${name} gets ${next.message ? `“${messageName(next)}”` : next.purpose === "reminder" ? "a reminder" : "a message"} on WhatsApp ${when}${unless}`;
}

const MOVED = {
  their_time: "It waits for the time they named.",
  quiet: "It waits a while, because they have just heard from you.",
  hours: "It waits until you may call.",
} as const;

/** Why it is then and not sooner; null where nothing moved it. */
export function movedWords(next: FollowUpNext): string | null {
  if (next.moved === null) return null;
  return next.moved === "hours" && next.by === "whatsapp" ? "It waits until the morning." : MOVED[next.moved];
}

const talkWords = (seconds: number | null): string | null =>
  seconds === null || seconds <= 0 ? null : seconds < 60 ? "Under a minute" : lengthWords(Math.round(seconds / 60)).replace(/^./, (letter) => letter.toUpperCase());

const sentence = (...parts: (string | null)[]): string | null => parts.filter(Boolean).join(". ") || null;

export interface Told {
  title: string;
  line: string | null;
}

const BOOKING_MESSAGE: Record<string, (own: OwnWords) => string> = {
  booking_booked: (own) => `Their ${own.booking} was confirmed on WhatsApp`,
  booking_reminder: (own) => `Reminded of their ${own.booking} on WhatsApp`,
  booking_late: (own) => `A WhatsApp after the time of their ${own.booking}`,
  booking_after: (own) => `A WhatsApp after their ${own.booking}`,
};

export function happenedWords(event: PlanEvent, own: OwnWords, now: number): Told {
  const by = event.by_name ?? "Your agent";
  switch (event.kind) {
    case "arrived":
      return { title: `New ${own.person}`, line: event.words ? sourceLabel(event.words) : null };
    case "called":
      return event.reached
        ? { title: `${by} called and they talked`, line: sentence(talkWords(event.seconds), event.words) }
        : { title: `${by} called and did not reach them`, line: null };
    case "rang":
      return event.reached
        ? { title: `They rang and talked to ${by}`, line: sentence(talkWords(event.seconds), event.words) }
        : { title: "They rang and talked to nobody", line: null };
    case "message": {
      const ofBooking = event.what ? lookup(BOOKING_MESSAGE, event.what) : undefined;
      if (ofBooking) return { title: ofBooking(own), line: "Sent" };
      const name = event.message ? `“${plainWords(event.message)}”` : "A message";
      return event.reached
        ? { title: `${name} went on WhatsApp`, line: "Sent" }
        : { title: `${name} did not go`, line: event.what ? resultWords(`not_sent:${event.what}`) : null };
    }
    case "asked":
      return { title: event.for_at ? `Asked for a call ${whenSentence(event.for_at, now)}` : "Asked for a call", line: event.words };
    case "booking": {
      const when = event.for_at ? ` ${whenSentence(event.for_at, now)}` : "";
      const titles: Record<string, string> = {
        booked: `Booked ${own.aBooking}${event.for_at ? `, ${whenSentence(event.for_at, now)}` : ""}`,
        moved: `Their ${own.booking} was moved${event.for_at ? `, now${when}` : ""}`,
        cancelled: `Their ${own.booking} was cancelled`,
        arrived: `Came for their ${own.booking}`,
        coming: `Said yes to their ${own.booking}`,
      };
      return { title: lookup(titles, event.what ?? "") ?? own.Booking, line: null };
    }
    case "ended":
      return { title: event.follow_up ? `“${event.follow_up}” ended` : "A Follow-up ended", line: event.what ? endWords(event.what, own) : null };
  }
}

/** A line under the last thing they asked for, while it still stands: everything else of ours is later. */
export const holdsTheRest = (plan: FollowUpPlan): boolean => plan.next?.purpose === "asked";

export interface AfterTold {
  title: string;
  line: string;
}

export function afterWords(after: PlanAfter, own: OwnWords, agent: string | null, now: number): AfterTold {
  const lines = after.does;
  const has = (does: PlanAfter["does"][number]["does"]) => lines.filter((line) => line.does === does);
  switch (after.when) {
    case "books": {
      const [message] = has("message");
      const [remind] = has("remind");
      const parts = [
        message ? `Confirmed on WhatsApp at once${message.address ? ", with the address" : ""}.` : null,
        remind
          ? `Reminded ${remind.minutes === 1440 ? "the day before" : `${lengthWords(remind.minutes ?? 0)} before`}, by ${remind.by === "call" ? "a call" : "WhatsApp"}.`
          : null,
        "Nothing else goes out until then.",
      ];
      return { title: `Books ${own.aBooking}`, line: parts.filter(Boolean).join(" ") };
    }
    case "undecided": {
      const days = has("message").map((line) => lengthWords((line.days ?? 0) * 1440));
      return {
        title: "Needs time",
        line: days.length
          ? `A WhatsApp after ${listWords(days)}.${has("tell_you").length ? " Then it ends, and you are told." : ""}`
          : "Nothing by itself. “Still deciding” is off.",
      };
    }
    case "no_answer": {
      const tries = has("try_again").flatMap((line) => (line.at ? [whenSentence(line.at, now)] : []));
      return { title: "Does not pick up", line: tries.length ? `Tried again ${listWords(tries)}.` : "Not called again by itself." };
    }
    case "wants_person":
      return { title: "Asks for you", line: `You are told at once, and ${agent ?? "your agent"} stops calling.` };
    case "says_no":
      return { title: "Says no", line: "Everything stops." };
  }
}
