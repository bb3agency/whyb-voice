import type { ReviewItem } from "@/lib/api/speaking";
import type { VoiceLineGroup } from "@/lib/api/voiceLines";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";
import { formatINRExact } from "@/lib/numberDisplay";

/** The fixed lines callers hear, by what happens on the call. */
const LINE_NAMES: Record<VoiceLineGroup["line"], string> = {
  handover: "Putting the caller through",
  on_the_line: "Are you still on the line?",
  still_there: "Can you see it?",
  still_on_call: "Are you still there?",
  say_again: "The answer did not come",
  trouble: "The call cannot go on",
  time_up: "The call ran out of time",
  cannot_share: "Asked for its instructions",
};

/** A line the API has and this page does not name yet is shown by its own word. */
export function lineName(line: string): string {
  return wordsFor(LINE_NAMES, line);
}

/** The kinds written as English instructions to the agents; the rest are in the language itself. */
export const INSTRUCTIONS: ReadonlySet<ReviewItem["kind"]> = new Set(["register", "number_rule", "punctuation"]);

/** Which call an opening starts (`whyb_shared.spoken_style.OPENING_KEYS`). */
export const OPENING_LABELS: Readonly<Record<string, string>> = {
  inbound: "Answering a call",
  outbound: "Calling someone",
  test_call: "A receptionist ringing its owner on a free-trial test call",
  inbound_introduced: "Answering a call, after the agent has introduced itself",
  outbound_introduced: "Calling someone, after the agent has introduced itself",
  test_call_introduced: "The free-trial test call, after the agent has introduced itself",
  outbound_reason: "Why we are calling, said right after the agent introduces itself",
  outbound_name_check: "Checking the name of a lead we know, with {name}",
  why_asked: "Why we are calling: they asked us to call back",
  why_missed: "Why we are calling: they rang and we missed it",
  why_cut_short: "Why we are calling: our last call broke off",
  why_follow_up: "Why we are calling: about the last call we had",
  why_new_lead: "Why we are calling: they sent an enquiry",
  booking_reminder: "The call before a booking, with {booking}, {business} and {when}",
  booking_late: "The call to someone who has not come, with {booking}, {business}, {when} and {time}",
};

export interface Described {
  /** What the item is, in a few words. */
  title: string;
  /** When a caller hears it, or what it does. */
  when: string;
}

/** What the reviewer is looking at, in plain English: the words themselves may be in any script. */
export function describeItem(item: ReviewItem): Described {
  switch (item.kind) {
    case "line":
      return { title: lineName(item.key), when: item.said_when ?? "" };
    case "opening":
      return { title: "Opening line", when: `${lookup(OPENING_LABELS, item.key) ?? item.key}.` };
    case "filler":
      return { title: "Short word", when: item.said_when ?? "Between sentences." };
    case "swap":
      return { title: "Everyday word for a formal one", when: "" };
    case "register":
      return { title: "How the language is spoken", when: "Every agent in this language follows this." };
    case "number_rule":
      return { title: "Saying numbers", when: "Agents follow this for prices, times and phone numbers." };
    case "punctuation":
      return { title: "Writing for the voice", when: "Lines are written this way so the voice reads them well." };
    case "example":
      return {
        title: item.key === "_default" ? "Sample call, any business" : `Sample call, ${item.key.replace(/_/g, " ")}`,
        when: "Shows agents the tone. Nothing in it is used as a fact.",
      };
  }
}

const calls = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "call" : "calls"}`;

/** "Heard on 14 calls in the last 30 days", or null when no call used it or nobody could count. */
export function heardOn(item: ReviewItem, days: number): string | null {
  const heard = item.heard;
  if (!heard || heard.calls + heard.instead === 0) return null;
  if (item.kind !== "swap") return `Heard on ${calls(heard.calls)} in the last ${days} days.`;
  const parts = [
    heard.calls > 0 ? `the old word on ${calls(heard.calls)}` : null,
    heard.instead > 0 ? `the new one on ${calls(heard.instead)}` : null,
  ].filter(Boolean);
  return `Agents said ${parts.join(" and ")} in the last ${days} days.`;
}

/** An instruction in brackets ("leave it out") rather than a word to say. */
export const isInstruction = (words: string | null | undefined) => (words ?? "").trim().startsWith("(");

/** The longest line the voice plays at once (`engine/own_stack.PREVIEW_TEXT_MAX`). */
export const HEAR_MAX = 200;

/** What "Hear it" says for an item: its own words, a swap inside a sentence, or the agent's side
 *  of a sample call. Null when there is nothing an agent would say. */
export function wordsToHear(item: ReviewItem): string | null {
  const value = item.value;
  if (!value) return null;
  if (item.kind === "swap") return item.example ?? (isInstruction(value.spoken) ? null : (value.spoken ?? null));
  if (item.kind === "example") {
    let said = "";
    for (const turn of value.turns ?? []) {
      const longer = said ? `${said} ${turn.text}` : turn.text;
      if (turn.speaker === "agent" && longer.length <= HEAR_MAX) said = longer;
    }
    return said || null;
  }
  return item.kind === "line" || item.kind === "opening" || item.kind === "filler" ? (value.text ?? null) : null;
}

/** A small price in words: "6 paise", "under 1 paisa", and rupees from a hundred paise up. */
export function smallPrice(inr: number): string {
  const paise = Math.ceil(inr * 100);
  if (paise >= 100) return formatINRExact((paise / 100).toFixed(2));
  if (inr * 100 < 1) return "under 1 paisa";
  return paise === 1 ? "1 paisa" : `${paise} paise`;
}

/** "42 kept, 11 changed, 3 removed", naming only what there is. */
export function waitingSummary(progress: { kept: number; changed: number; removed: number }): string {
  return [
    progress.kept > 0 ? `${progress.kept} kept` : null,
    progress.changed > 0 ? `${progress.changed} changed` : null,
    progress.removed > 0 ? `${progress.removed} removed` : null,
  ]
    .filter(Boolean)
    .join(", ");
}
