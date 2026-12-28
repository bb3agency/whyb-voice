/**
 * Where this browser last was: setting a business up, or in a dashboard. And the answers typed on
 * the set-up form, so a closed tab or an ended session does not lose them.
 *
 * WHY THE BROWSER REMEMBERS. The way in draws the shape of the page a person is about to get, and
 * the server only says which one that is after the wait it has to fill: a new person coming back
 * from Google was shown a dashboard they did not have (founder, 24 Dec 2026). This is a guess for
 * that wait only. Where the person goes is always the server's answer (`wayOnward`).
 *
 * Kept apart by person, because two people can share a browser. The two ticks are never kept:
 * accepting is done on the words then on the screen. `lib/legal/cookies.ts` names this item.
 */

export type LastPlace = "setup" | "dashboard";

export interface SetupAnswers {
  businessName: string;
  slug: string;
  vertical: string;
  billingEmail: string;
  partnerCode: string;
  mobile: string;
}

interface Kept {
  place?: LastPlace;
  answers?: { who: string; at: number; typed: SetupAnswers };
}

const KEY = "whyb.last-place";
/** A set-up left longer than this is started afresh. */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

function read(): Kept {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return value !== null && typeof value === "object" ? (value as Kept) : {};
  } catch {
    return {};
  }
}

function write(kept: Kept): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* A browser that refuses storage starts the form empty, and guesses nothing. */
  }
}

/** Null on the server, and in a browser that has been in neither. */
export function lastPlace(): LastPlace | null {
  if (typeof window === "undefined") return null;
  const { place } = read();
  return place === "setup" || place === "dashboard" ? place : null;
}

export function rememberPlace(place: LastPlace): void {
  if (typeof window === "undefined" || lastPlace() === place) return;
  write({ ...read(), place });
}

const text = (value: unknown, most: number): string =>
  typeof value === "string" ? value.slice(0, most) : "";

/** What this person had typed, or null. Every value is checked: anything can write storage. */
export function keptAnswers(who: string): SetupAnswers | null {
  if (typeof window === "undefined") return null;
  const kept = read().answers;
  if (!kept || kept.who !== who || !(Date.now() - kept.at < KEPT_MS) || !kept.typed) return null;
  return {
    businessName: text(kept.typed.businessName, 120),
    slug: text(kept.typed.slug, 40),
    vertical: text(kept.typed.vertical, 80),
    billingEmail: text(kept.typed.billingEmail, 254),
    partnerCode: text(kept.typed.partnerCode, 24),
    mobile: text(kept.typed.mobile, 32),
  };
}

export function keepAnswers(who: string, typed: SetupAnswers): void {
  if (typeof window === "undefined") return;
  write({ ...read(), answers: { who, at: Date.now(), typed } });
}

/** The business is made: the form's answers are the server's now. */
export function dropAnswers(): void {
  if (typeof window === "undefined") return;
  write({ place: "dashboard" });
}
