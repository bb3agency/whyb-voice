/**
 * What this business calls its people and its bookings, in the forms a sentence needs (D-1334):
 * "Patients", "a patient", "12 patients". The words are the server's (`GET /v1/own-words`, read
 * through `useOwnWords`); the only ones known here are the neutral ones a business reads until its
 * own are known. The server's twin is `tenancy/own_words.py`.
 */

import { say, sayGiven, wordsInForce } from "@/lib/words/say";

export type OwnWordKey = "person" | "people" | "booking" | "bookings";
export const OWN_WORD_KEYS: readonly OwnWordKey[] = ["person", "people", "booking", "bookings"];
/** `own_words.OWN_WORD_MAX_CHARS`. */
export const OWN_WORD_MAX = 24;

/** What stands until a business's own words are known. */
export const NEUTRAL_WORDS: Readonly<Record<OwnWordKey, string>> = {
  get person() { return say("person"); },
  // Telugu counts people with one word and speaks of them with another; this is the second.
  get people() { return wordsInForce() ? sayGiven("the people") : "people"; },
  get booking() { return say("booking"); },
  get bookings() { return say("bookings"); },
};
/** The server answers the neutral words like any others, so a word is known by not being this one. */
const UNKNOWN_PERSON = "person";

/** The sales word for a person (`business_copy.SALES_NOUN`), kept for a business that sells. */
const SALES_WORD = "lead";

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
  /** Whether it has a word of its own for a person, rather than the neutral one. */
  readonly known: boolean;
  /** Whether it calls its people leads: only then do the sales words ("hot lead") read right. */
  readonly sales: boolean;
  /** Somebody on a call, one and many: its own word, or "caller" while it has none. */
  readonly caller: string;
  readonly callers: string;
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
/** Begun with letters said one by one ("NRI guest", "x-ray", "MBBS student"), and the letters whose
 *  own names begin with a vowel. Longer capitals with a vowel ("NEET") are read as a word, but "UPSC"
 *  is not. */
const BY_LETTER = /^(?:(?:[A-Z]{2,3}|[B-DF-HJ-NP-TV-Z]{4,}|U[A-Z]+)(?![A-Za-z])|[A-Za-z](?=-))/;
const SAID_WITH_A_VOWEL = /^[aefhilmnorsx]/i;

/** "a patient", "an appointment", "a user", "an X-ray"; the word alone in Telugu, which has no article. */
export function withArticle(word: string): string {
  if (wordsInForce()) return word;
  const vowel = BY_LETTER.test(word)
    ? SAID_WITH_A_VOWEL.test(word)
    : (/^[aeiou]/i.test(word) && !SAID_YOU.test(word)) || SILENT_H.test(word);
  return `${vowel ? "an" : "a"} ${word}`;
}

/** The words for a counted lead: a person who showed interest (`crm/lead_definition`), lower case. */
export interface LeadWords {
  readonly lead: string;
  readonly leads: string;
  readonly newLead: string;
  readonly newLeads: string;
  readonly hotLead: string;
  readonly hotLeads: string;
}

/**
 * "lead" and "hot lead" only for a business that calls its people leads; otherwise the person as it
 * names them ("interested patient", "most interested patients"), or "caller" until its word is known.
 * The web twin of `tenancy/caller_words.CallerWords`, word for word.
 */
export function leadWords(own: OwnWords): LeadWords {
  if (own.sales) {
    return {
      lead: own.person,
      leads: own.people,
      newLead: say("new {person}", { person: own.person }),
      newLeads: say("new {person}", { person: own.people }),
      hotLead: say("hot {person}", { person: own.person }),
      hotLeads: say("hot {person}", { person: own.people }),
    };
  }
  const interested = (person: string) => say("interested {person}", { person });
  const most = (person: string) => say("most interested {person}", { person });
  return {
    lead: interested(own.caller),
    leads: interested(own.callers),
    newLead: interested(own.caller),
    newLeads: interested(own.callers),
    hotLead: most(own.caller),
    hotLeads: most(own.callers),
  };
}

/** One or many: `counted("12", 12, own.person, own.people)` is "12 patients". `shown` is the figure
 *  as the screen writes it. */
export function counted(shown: string | number, n: number, one: string, many: string): string {
  return `${shown} ${n === 1 ? one : many}`;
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
    const given = words[key];
    if (!given || given === key) return NEUTRAL_WORDS[key];
    return words.owner_set?.includes(key) ? given : sayGiven(given);
  };
  const [person, people, booking, bookings] = [word("person"), word("people"), word("booking"), word("bookings")];
  const known = Boolean(words.person) && words.person !== UNKNOWN_PERSON;
  return {
    known,
    sales: words.person?.toLowerCase() === SALES_WORD,
    caller: known ? person : say("caller"),
    callers: known ? people : say("callers"),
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
