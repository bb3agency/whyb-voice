import {
  minuteRate,
  rateToTenThousandths,
  tierLabel,
  voiceNotOffered,
  type PublicRateCard,
  type VoiceTier,
} from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";

import { typeset } from "./typeset";

/**
 * The live rate card's figures inside a content page's prose. A token is a whole phrase
 * ("₹6 a minute"), so the words that stand in for it when the
 * card cannot be read are a whole phrase too, and the sentence around it stays a sentence.
 *
 * No token names a voice of the page's choosing: `voice` and `price` are the everyday voice
 * while an agent can be put on it, and the other one while it cannot, so a page never sends a
 * reader to a voice `/pricing` calls not open yet.
 */
const FALLBACK = {
  voice: "our everyday voice",
  price: "the per-minute rate on our pricing page",
  prices: "the per-minute rates on our pricing page",
  "price.number": "the monthly fee shown before you buy it",
  plan: "a monthly platform fee only if our pricing page shows one",
  "month.talk": "that many times the per-minute rate on our pricing page",
  "month.total": "the talk time and the number's monthly fee, added up",
} as const;

export type ContentToken = keyof typeof FALLBACK;

const TOKEN = /\{\{([a-z.]+)\}\}/g;

/** The minutes of the month `/guides/ai-calling-agent-price-in-india` counts out in its table. */
export const GUIDE_MONTH_MINUTES = 935;

/** In a sentence a whole-rupee figure reads better without its paise. */
const rupees = (value: string) => formatINRExact(value).replace(/\.00$/, "");

const NATURE: Record<VoiceTier, string> = {
  clear: "our everyday voice",
  studio: "our most natural voice",
};

function offeredVoice(card: PublicRateCard): VoiceTier {
  return voiceNotOffered(card) === "clear" ? "studio" : "clear";
}

const rate = (card: PublicRateCard, voice: VoiceTier) => `${rupees(minuteRate(card, voice))} a minute`;

function rates(card: PublicRateCard): string {
  const shut = voiceNotOffered(card);
  if (shut !== null) {
    const open = offeredVoice(card);
    return `${rate(card, open)} with ${tierLabel(card, open)} (${tierLabel(card, shut)} is not open yet)`;
  }
  return `${rate(card, "clear")} with ${tierLabel(card, "clear")} and ${rate(card, "studio")} with ${tierLabel(card, "studio")}`;
}

/** The guide's month of talk, in ten-thousandths of a rupee. */
const guideTalk = (card: PublicRateCard) =>
  rateToTenThousandths(minuteRate(card, offeredVoice(card))) * GUIDE_MONTH_MINUTES;

const fromTenThousandths = (value: number) => rupees((value / 10_000).toFixed(2));

function figure(token: ContentToken, card: PublicRateCard): string | null {
  const fee = card.platform_fee_inr_per_month ?? null;
  switch (token) {
    case "voice": {
      const voice = offeredVoice(card);
      return `${tierLabel(card, voice)}, ${NATURE[voice]},`;
    }
    case "price":
      return rate(card, offeredVoice(card));
    case "prices":
      return rates(card);
    case "price.number":
      return card.number_inr_per_month ? `${rupees(card.number_inr_per_month)} a month` : null;
    case "plan":
      return fee === null ? "no monthly plan fee" : `a monthly platform fee of ${rupees(fee)}`;
    case "month.talk":
      return `${fromTenThousandths(guideTalk(card))}, at ${rate(card, offeredVoice(card))}`;
    case "month.total": {
      if (!card.number_inr_per_month) return null;
      const added = rateToTenThousandths(card.number_inr_per_month) + (fee === null ? 0 : rateToTenThousandths(fee));
      return fromTenThousandths(guideTalk(card) + added);
    }
  }
}

/** A token nobody defined is a build error, not a stray `{{…}}` on a public page. */
export function fillTokens(text: string, card: PublicRateCard | null): string {
  return text.replace(TOKEN, (_, name: string) => {
    if (!Object.hasOwn(FALLBACK, name)) throw new Error(`content page uses an unknown token {{${name}}}`);
    const token = name as ContentToken;
    return typeset((card === null ? null : figure(token, card)) ?? FALLBACK[token]);
  });
}

export type InlinePart = { readonly text: string; readonly href?: string; readonly code?: true };

const MARKUP = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g;

/** `[words](href)` and `` `code` `` split into parts. Only our own paths and https addresses are links. */
export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let from = 0;
  for (const match of text.matchAll(MARKUP)) {
    const [whole, words, href, code] = match;
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    if (code !== undefined) parts.push({ text: code, code: true });
    else {
      if (!/^(\/(?!\/)|#|https:\/\/)/.test(href!)) throw new Error(`content page links to ${href}`);
      parts.push({ text: words!, href: href! });
    }
    from = match.index + whole.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** Words a line may not break inside: "do-/not-call" and "5-/minute" are read twice. */
const ONE_WORD = /(\bdo-not-call\b|\b(?:\d+|per|half)-(?:minute|second)s?\b)/;

/** The text cut so that every odd piece is one of those words. */
export function keptTogether(text: string): string[] {
  return text.split(ONE_WORD);
}

/** The prose with its markup taken out, for a description or a word count. */
export function plainText(text: string): string {
  return inlineParts(text).map((part) => part.text).join("");
}
