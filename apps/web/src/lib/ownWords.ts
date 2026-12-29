/**
 * What this business calls its people and its bookings, in the forms a sentence needs (D-1334):
 * "Patients", "a patient", "12 patients". The words are the server's (`GET /v1/own-words`, read
 * through `useOwnWords`); the only ones known here are the neutral ones a business reads until its
 * own are known. The server's twin is `tenancy/own_words.py`.
 */

import { sayGiven, wordsInForce } from "@/lib/words/say";

export type OwnWordKey = "person" | "people" | "booking" | "bookings";
export const OWN_WORD_KEYS: readonly OwnWordKey[] = ["person", "people", "booking", "bookings"];
/** `own_words.OWN_WORD_MAX_CHARS`. */
export const OWN_WORD_MAX = 24;

export const NEUTRAL_WORDS: Readonly<Record<OwnWordKey, string>> = {
  person: "person",
  people: "people",
  booking: "booking",
  bookings: "bookings",
};

export interface OwnWords {
  /** Inside a sentence: "patient", "people", "OPD visit". */
  readonly person: string;
  readonly people: string;
  readonly booking: string;
  readonly bookings: string;
  /** Beginning a heading, a button or a sentence: "Patients". */
  readonly Person: string;
  readonly People: string;
  readonly Booking: string;
  readonly Bookings: string;
  /** With its article: "a patient", "an appointment". In Telugu, the word alone. */
  readonly aPerson: string;
  readonly aBooking: string;
  /** Whether the words are this business's as last read, rather than the neutral ones standing in. */
  readonly ready: boolean;
  /** Whether its callers book a time; null until judged or read. */
  readonly takesBookings: boolean | null;
}

/** The word as a heading, a button or a sentence begins with it. */
export function capitalised(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** A vowel letter said as a consonant ("a user"), and the reverse ("an hour"). */
const SAID_YOU = /^(?:uni(?!n|m)|us[aeiu]|ut[ei]|eu|one\b|once)/i;
const SILENT_H = /^(?:hour|heir|honou?r|honest)/i;

/** "a patient", "an appointment", "a user"; the word alone in Telugu, which has no article. */
export function withArticle(word: string): string {
  if (wordsInForce()) return word;
  const vowel = /^[aeiou]/i.test(word) && !SAID_YOU.test(word);
  return `${vowel || SILENT_H.test(word) ? "an" : "a"} ${word}`;
}

/** One or many: `counted(1, words.person, words.people)` is "1 patient". */
export function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What the owner typed, as it reads inside a sentence: "Site Visit" is "site visit", and a word
 *  with a capital of its own ("OPD visit") keeps it. As the server does on saving it. */
export function inSentence(typed: string): string {
  return typed
    .trim()
    .split(/\s+/)
    .map((part) => (part.slice(1) === part.slice(1).toLowerCase() ? part.toLowerCase() : part))
    .join(" ");
}

export function ownWordsOf(
  words: Partial<Record<OwnWordKey, string>> & {
    readonly owner_set?: readonly string[];
    readonly takes_bookings?: boolean | null;
  } = {},
  ready = true,
): OwnWords {
  // The owner's own word shows as they wrote it; the others have a Telugu word where the list has one.
  const word = (key: OwnWordKey): string => {
    const given = words[key] || NEUTRAL_WORDS[key];
    return words.owner_set?.includes(key) ? given : sayGiven(given);
  };
  const [person, people, booking, bookings] = [word("person"), word("people"), word("booking"), word("bookings")];
  return {
    person,
    people,
    booking,
    bookings,
    Person: capitalised(person),
    People: capitalised(people),
    Booking: capitalised(booking),
    Bookings: capitalised(bookings),
    aPerson: withArticle(person),
    aBooking: withArticle(booking),
    ready,
    takesBookings: words.takes_bookings ?? null,
  };
}
