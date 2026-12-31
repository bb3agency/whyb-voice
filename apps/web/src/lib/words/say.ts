import { Fragment, createElement, type ReactNode } from "react";

/**
 * WHAT A SCREEN SAYS, in the language the account chose for its app (English, or Telugu).
 *
 * The English sentence stands in the code and is the key: `say("{n} calls today", { n })`. An
 * account that reads English, the admin console and the public site carry nothing more than that
 * sentence; the Telugu words are a file of their own (`te.json`), fetched only for an account whose
 * owner chose them (`AccountWords`). A sentence that has no Telugu is shown in English, never blank.
 *
 * Plain functions and not a hook, because half of what these screens say is worded outside a
 * component (a column's header, a call's result, a refusal). `AccountWords` holds the screens back
 * until the words are here and mounts them anew when the language changes, so nothing is left in the
 * old one. For the same reason a sentence is never worded while a module loads: a table of words is
 * written with getters, `{ get missed() { return say("Missed"); } }`.
 *
 * `tests/words.test.ts` reads every call below out of the source and holds it against `te.json`,
 * both ways; so the first argument is always written out, never a variable.
 */

type List = Readonly<Record<string, string>>;
/** `said`: what the screens' own code says. `given`: the menu, and what the server writes. Apart,
 *  because a word can be the name of a page in one and the state of a call in the other. */
export type Words = { readonly said: List; readonly given: List };
type Value = string | number | null | undefined | false;

let inForce: Words | null = null;

const watching = new Set<() => void>();

/** Only `AccountWords` calls this, and a test. */
export function putWords(words: Words | null): void {
  if (inForce === words) return;
  inForce = words;
  patterns = null;
}

/** For the few parts that stand outside `AccountWords` (the skip link): told when the words change. */
export function tellWordsChanged(): void {
  watching.forEach((tell) => tell());
}

export function watchWords(tell: () => void): () => void {
  watching.add(tell);
  return () => watching.delete(tell);
}

export const wordsInForce = (): Words | null => inForce;

/**
 * On the root of a part of the frame (menu, bar, page name), which is drawn in the account's language
 * over every screen: a page still in English is marked English for the browser, so that it offers to
 * translate that page, and must leave these words alone. Nothing for an account that reads English.
 */
export function wordsMark(): { lang?: "te"; translate?: "no" } {
  return inForce ? { lang: "te", translate: "no" } : {};
}

const worded = (english: string): string =>
  inForce && Object.hasOwn(inForce.said, english) ? inForce.said[english]! : english;

const filled = (sentence: string, values: Readonly<Record<string, Value>> | undefined): string =>
  values
    ? sentence.replace(/\{(\w+)\}/g, (whole, name: string) => {
        if (!Object.hasOwn(values, name)) return whole;
        const value = values[name];
        return value === null || value === undefined || value === false ? "" : String(value);
      })
    : sentence;

/** The business's own word where the Telugu begins with it and the English did not: "Choose {people}"
 *  is "{people} choose చెయ్యండి". Handed over in lower case, as it stands inside an English sentence. */
const OWN_WORD_FIRST = /^\{(person|people|booking|bookings|a_person|a_booking)\}/;

/** One sentence, its `{names}` filled in. Figures, names, dates and rupees go in as they are. */
export function say(english: string, values?: Readonly<Record<string, Value>>): string {
  const sentence = worded(english);
  const first = english.startsWith("{") ? undefined : OWN_WORD_FIRST.exec(sentence)?.[1];
  const word = first && values?.[first];
  if (first && typeof word === "string") {
    return filled(sentence, { ...values, [first]: word.charAt(0).toUpperCase() + word.slice(1) });
  }
  return filled(sentence, values);
}

/** A sentence that changes with a count. English and Telugu have the same two forms, one and
 *  many (Unicode CLDR plural rules), so each is a sentence of its own in the list. */
export function sayCount(n: number, one: string, many: string, values?: Readonly<Record<string, Value>>): string {
  return say(n === 1 ? one : many, values);
}

/** A sentence with something drawn inside it, a link or a figure in bold, which Telugu may want in
 *  another place than English does. */
export function sayWith(english: string, nodes: Readonly<Record<string, ReactNode>>): ReactNode {
  const parts = worded(english).split(/\{(\w+)\}/);
  return createElement(
    Fragment,
    null,
    ...parts.map((part, at) => (at % 2 === 0 ? part : Object.hasOwn(nodes, part) ? nodes[part] : `{${part}}`)),
  );
}

let patterns: { looks: RegExp; names: string[]; key: string }[] | null = null;

function patternsOf(words: List): NonNullable<typeof patterns> {
  return Object.keys(words)
    .filter((key) => /\{\w+\}/.test(key))
    .map((key) => {
      const names: string[] = [];
      const looks = key
        .split(/(\{\w+\})/)
        .map((part) => {
          const name = /^\{(\w+)\}$/.exec(part)?.[1];
          if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          names.push(name);
          // A clock time holds no full stop, so "Booked for {time}." is not taken for a line that goes
          // on after it ("Booked for Fri 2 Jan, 5:30 PM. They asked for ...").
          return name === "time" ? "([^.]+?)" : "(.+?)";
        })
        .join("");
      // Something must be said besides the figures, or `{a} {b}` would answer to any two words.
      return { looks: new RegExp(`^${looks}$`, "s"), names, key };
    })
    .filter(({ key }) => /[A-Za-z]{3}/.test(key.replace(/\{\w+\}/g, "")))
    // The one with the most words of its own first, so "{who} was not called" never wins over a longer one.
    .sort((a, b) => b.key.replace(/\{\w+\}/g, "").length - a.key.replace(/\{\w+\}/g, "").length);
}

/**
 * A sentence written somewhere else: by the server from its own fixed text (a refusal, a row of Needs
 * attention), or in a list this console shares with Pip (the menu). Known word for word, or as one of
 * the list's sentences with its figures filled in; anything else, a caller's own words or an
 * announcement, is shown as it came.
 */
export function sayGiven(text: string): string;
export function sayGiven(text: string | null): string | null;
export function sayGiven(text: string | undefined): string | undefined;
export function sayGiven(text: string | null | undefined): string | null | undefined;
export function sayGiven(text: string | null | undefined): string | null | undefined {
  if (!text || !inForce) return text;
  const { given, said } = inForce;
  if (Object.hasOwn(given, text)) return given[text];
  if (Object.hasOwn(said, text)) return said[text];
  patterns ??= patternsOf(given);
  for (const { looks, names, key } of patterns) {
    const found = looks.exec(text);
    if (found) return filled(given[key]!, Object.fromEntries(names.map((name, at) => [name, found[at + 1]])));
  }
  return text;
}
