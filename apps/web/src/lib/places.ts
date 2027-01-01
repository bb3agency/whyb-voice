/**
 * ONE COLOUR FOR EACH PART OF THE CONSOLES (founder, 25 Dec 2026): its mark in the menu, its row
 * when it is open and the tile beside its title, so a person knows where they are before reading.
 *
 * A place is a name in `LIGHTS`, and its ink and tint are in `app/places.css`. It never says how
 * something went: green, amber and red on a result keep their own meaning.
 */
import type { LightName } from "./light/palettes";
import { lookup } from "./lookup";

export const PLACES = ["sunrise", "garden", "sea", "festival", "evening", "rose", "green"] as const satisfies readonly LightName[];
export type Place = (typeof PLACES)[number];

/** Cards of the same kind, coloured in turn: neighbours differ, and a colour says nothing about a card. */
export const CARD_TURNS: readonly Place[] = ["evening", "sunrise", "sea", "rose", "festival", "garden"];
export const cardPlace = (at: number): Place => CARD_TURNS[at % CARD_TURNS.length]!;

/** By the first word after `/c/<slug>/`, and by the second under `settings`. */
const CLIENT: Readonly<Record<string, Place>> = {
  "": "sunrise",
  attention: "sunrise",
  agents: "garden",
  knowledge: "garden",
  "go-live": "garden",
  campaigns: "rose",
  inbound: "sea",
  "make-a-call": "sea",
  "phone-number": "sea",
  appointments: "sea",
  calls: "sea",
  callbacks: "sea",
  "do-not-call": "sea",
  leads: "festival",
  "follow-ups": "festival",
  "lead-sources": "festival",
  "lead-details": "festival",
  improve: "evening",
  performance: "evening",
  quality: "evening",
  assistant: "evening",
  "ai-assist": "evening",
  models: "evening",
  help: "evening",
  // Under `settings`: tabs of Knowledge and of Inbound.
  business: "garden",
  "line-protection": "sea",
};

/** By the first word after `/admin/`. */
const ADMIN: Readonly<Record<string, Place>> = {
  health: "garden",
  ops: "garden",
  holds: "rose",
  "kyc-reviews": "rose",
  announcements: "rose",
  "call-complaints": "sea",
  "new-numbers": "sea",
  "calling-numbers": "sea",
  payments: "festival",
  spend: "festival",
  balances: "festival",
  "qa-sampling": "evening",
  assistant: "evening",
};

/** The place an address belongs to. Our own green stands for the rest: money, the account, its papers. */
export function placeOf(path: string): Place {
  const words = (path.split(/[?#]/)[0] ?? "").split("/").filter(Boolean);
  if (words[0] === "admin") return lookup(ADMIN, words[1] ?? "") ?? "green";
  const [, , first = "", second = ""] = words;
  return lookup(CLIENT, first === "settings" && second ? second : first) ?? "green";
}
