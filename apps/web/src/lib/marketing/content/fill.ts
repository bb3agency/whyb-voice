import { packRate, tierLabel, voiceNotOffered, type PublicRateCard, type VoiceTier } from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";

/**
 * The live rate card's figures inside a content page's prose. A token is a whole phrase
 * ("₹4.50 a minute"), so the words that stand in for it when the card cannot be read are a
 * whole phrase too, and the sentence around it stays a sentence.
 */
const FALLBACK = {
  "price.clear": "the per-minute rate on our pricing page",
  "price.studio": "the per-minute rate on our pricing page",
  "price.number": "the monthly fee shown before you buy it",
  "voice.clear": "our everyday voice",
  "voice.studio": "our most natural voice",
} as const;

export type ContentToken = keyof typeof FALLBACK;

const TOKEN = /\{\{([a-z.]+)\}\}/g;

/** In a sentence a whole-rupee figure reads better without its paise. */
const rupees = (value: string) => formatINRExact(value).replace(/\.00$/, "");

function rate(card: PublicRateCard, voice: VoiceTier): string | null {
  const first = card.packs[0];
  if (first === undefined || voiceNotOffered(card) === voice) return null;
  return `${rupees(packRate(first, voice))} a minute`;
}

function figure(token: ContentToken, card: PublicRateCard): string | null {
  switch (token) {
    case "price.clear":
      return rate(card, "clear");
    case "price.studio":
      return rate(card, "studio");
    case "price.number":
      return card.number_inr_per_month ? `${rupees(card.number_inr_per_month)} a month` : null;
    case "voice.clear":
      return `${tierLabel(card, "clear")}, our everyday voice,`;
    case "voice.studio":
      return `${tierLabel(card, "studio")}, our most natural voice,`;
  }
}

/** A token nobody defined is a build error, not a stray `{{…}}` on a public page. */
export function fillTokens(text: string, card: PublicRateCard | null): string {
  return text.replace(TOKEN, (_, name: string) => {
    if (!Object.hasOwn(FALLBACK, name)) throw new Error(`content page uses an unknown token {{${name}}}`);
    const token = name as ContentToken;
    return (card === null ? null : figure(token, card)) ?? FALLBACK[token];
  });
}

export type InlinePart = { readonly text: string; readonly href?: string };

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** `[words](href)` split into parts. Only our own paths and https addresses are links. */
export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let from = 0;
  for (const match of text.matchAll(LINK)) {
    const [whole, words, href] = match;
    if (!/^(\/(?!\/)|#|https:\/\/)/.test(href)) throw new Error(`content page links to ${href}`);
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push({ text: words, href });
    from = match.index + whole.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** The prose with its markup taken out, for a description or a word count. */
export function plainText(text: string): string {
  return inlineParts(text).map((part) => part.text).join("");
}
