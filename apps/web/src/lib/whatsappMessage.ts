/**
 * A WhatsApp message as its owner writes it, and as Meta holds it (D-1162).
 *
 * Meta's blanks are numbers, `{{1}}`. The editor never shows one: a detail stands in the words
 * under its own name, `[Booking date and time]`, put there by a button, in a plain text box, so
 * the phone's keyboard, undo and every script work as they do anywhere else. What is sent turns
 * each name back into its number.
 *
 * A detail keeps its number for life (`apps/api/whatsapp/template_users.py`): one taken out of the
 * words stays listed, so what fills the others never moves, and it can be tapped back in.
 */

import type { WhatsAppTemplate } from "@/lib/api/whatsapp";

export type Detail = { label: string; example: string };
type OneButton = { kind: "call" | "link"; text: string; value: string };
/** Answers the customer taps. What each does goes by its place, so only its words change. */
type ReplyButtons = { kind: "replies"; texts: string[] };
export type MessageButton = OneButton | ReplyButtons;

export type MessageDraft = {
  title: string;
  /** The words, each detail as its name in square brackets. */
  message: string;
  footer: string;
  button: MessageButton | null;
};

export const TITLE_MAX = 60;
export const BUTTON_TEXT_MAX = 40;
export const REPLY_TEXT_MAX = 25;
/** The two a new message can have, in this order: a tap is known by its place
 *  (`whatsapp/template_edit.FOLLOW_UP_REPLIES`). The words are the owner's to change. */
export const FOLLOW_UP_REPLIES: MessageButton = { kind: "replies", texts: ["Call me", "Not now"] };
export const BODY_MAX = 1024;

export const mark = (label: string) => `[${label}]`;

/** One name per detail: two called the same would be one in the text. */
export function ownNames(details: readonly Detail[]): Detail[] {
  const seen = new Map<string, number>();
  return details.map(({ label, example }, i) => {
    const plain = label.replace(/[[\]\n]/g, " ").trim() || `Detail ${i + 1}`;
    const count = (seen.get(plain) ?? 0) + 1;
    seen.set(plain, count);
    return { label: count === 1 ? plain : `${plain} ${count}`, example };
  });
}

/** Every detail a message has had, under one name each. */
export function detailsOf(t: Pick<WhatsAppTemplate, "variables">): Detail[] {
  return ownNames(t.variables.map((v) => ({ label: v.label ?? "", example: v.example ?? "" })));
}

/** The places, from 0, of the details standing in a message's words. */
export function placesInUse(body: string, count: number): number[] {
  const found = new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]) - 1));
  return [...found].filter((place) => place < count).sort((a, b) => a - b);
}

type Words = Pick<WhatsAppTemplate, "header" | "body" | "footer" | "button">;

export function draftOf(words: Words, details: readonly Detail[]): MessageDraft {
  return {
    title: words.header ?? "",
    message: words.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => {
      const detail = details[Number(n) - 1];
      return detail ? mark(detail.label) : whole;
    }),
    footer: words.footer ?? "",
    button: words.button ?? null,
  };
}

const MARKS = /\[([^[\]\n]{1,60})\]/g;
const labelsIn = (message: string) => [...message.matchAll(MARKS)].map((m) => m[1].trim());

/** The known details standing in the words, in the order they stand. */
export function detailsIn(message: string, known: readonly Detail[]): Detail[] {
  return labelsIn(message).flatMap((label) => known.find((d) => d.label === label) ?? []);
}

/** The words with each detail as its number: its place in `order`. */
export function numbered(message: string, order: readonly Detail[]): string {
  return order.reduce((text, detail, i) => text.replaceAll(mark(detail.label), `{{${i + 1}}}`), message);
}

/** The first thing that would stop Meta taking these words, or null. */
export function problemOf(
  draft: MessageDraft,
  { known, keep }: { known: readonly Detail[]; keep: readonly Detail[] },
): string | null {
  const message = draft.message.trim();
  if (!message) return null;
  const labels = labelsIn(message);
  const stranger = labels.find((label) => !known.some((d) => d.label === label));
  if (stranger) return `“${stranger}” is not a detail. Add one with the buttons.`;
  if (/[{}]/.test(message)) return "Remove the curly brackets. Add details with the buttons.";
  const lost = keep.find((d) => !labels.includes(d.label));
  if (lost) return `Put back “${lost.label}”. Customers need it.`;
  const twice = labels.find((label, i) => labels.indexOf(label) !== i);
  if (twice) return `“${twice}” is there twice. Keep one.`;
  if (/^\[[^\]]+\]/.test(message) || /\[[^\]]+\][\s.!?।]*$/.test(message)) {
    return "Start and end with your own words, not a detail.";
  }
  if (numbered(message, detailsIn(message, known)).length > BODY_MAX) return "Make the message shorter.";
  if (/[*_~`]/.test(draft.title)) return "Remove the * or _ marks from the title.";
  if (/[[\]{}]/.test(draft.title + draft.footer)) return "Put details in the message, not around it.";
  return null;
}

/** What is wrong with the button, or null. Said under its own box. */
export function buttonProblem(button: MessageButton | null): string | null {
  if (button?.kind === "replies") {
    if (button.texts.some((text) => /[[\]{}]/.test(text))) return "A button cannot hold a detail.";
    const words = button.texts.map((text) => text.trim().toLowerCase());
    return words.every(Boolean) && new Set(words).size === words.length
      ? null
      : "Give each button its own words.";
  }
  if (!button || !button.value.trim()) return null;
  if (button.kind === "call") {
    return /^\+?[1-9]\d{7,14}$/.test(button.value.replace(/[\s().-]/g, ""))
      ? null
      : "Add the country code, like +91 98765 43210.";
  }
  return /^https?:\/\/[^\s/{}]+\.[^\s{}]+$/.test(button.value.trim())
    ? null
    : "Start with https://, like https://yourbusiness.in.";
}

export type Run = { text: string; bold?: boolean; italic?: boolean; strike?: boolean };

const STYLES = [
  ["*", "bold"],
  ["_", "italic"],
  ["~", "strike"],
] as const;

/** WhatsApp's own marks as it draws them: `*bold*`, `_italic_`, `~struck~`, whole words only. */
export function runsOf(line: string): Run[] {
  for (const [sign, style] of STYLES) {
    const s = sign === "*" ? "\\*" : sign;
    const found = new RegExp(
      `(^|[^\\p{L}\\p{N}${s}])${s}(\\S|\\S[^${s}\\n]*\\S)${s}(?![\\p{L}\\p{N}${s}])`,
      "u",
    ).exec(line);
    if (!found) continue;
    const start = found.index + found[1].length;
    return [
      ...runsOf(line.slice(0, start)),
      ...runsOf(found[2]).map((run) => ({ ...run, [style]: true })),
      ...runsOf(line.slice(start + found[2].length + 2)),
    ];
  }
  return line ? [{ text: line }] : [];
}

/** The words with `sign` put around the chosen part, or taken off it; and what stays chosen. */
export function toggled(
  text: string,
  from: number,
  to: number,
  sign: string,
): { text: string; from: number; to: number } {
  // WhatsApp draws no style around a space, so the marks hug the words.
  const chosen = text.slice(from, to);
  const start = from + (chosen.length - chosen.trimStart().length);
  const end = Math.max(start, to - (chosen.length - chosen.trimEnd().length));
  const words = text.slice(start, end);
  if (words.length > 1 && words.startsWith(sign) && words.endsWith(sign)) {
    const bare = words.slice(1, -1);
    return { text: text.slice(0, start) + bare + text.slice(end), from: start, to: start + bare.length };
  }
  return {
    text: text.slice(0, start) + sign + words + sign + text.slice(end),
    from: start + 1,
    to: start + 1 + words.length,
  };
}

/** `insert` at the cursor, with a space on each side that needs one. */
export function inserted(text: string, from: number, to: number, insert: string): { text: string; at: number } {
  const before = text.slice(0, from);
  const after = text.slice(to);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const tail = after && !/^[\s.,!?;:।)]/.test(after) ? " " : "";
  return {
    text: `${before}${lead}${insert}${tail}${after}`,
    at: before.length + lead.length + insert.length + tail.length,
  };
}
