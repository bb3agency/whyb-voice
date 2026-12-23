import { valueToText, type CallWord, type CallWordValue } from "@/lib/api/callWords";
import { LANGUAGE_NAMES } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";

/** "te" → "Telugu", as the tables of words name their languages. */
const SHORT_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LANGUAGE_NAMES).map(([tag, name]) => [tag.split("-")[0], name]),
);
const partName = (part: string) => lookup(SHORT_NAMES, part) ?? part.replace(/^_+/, "").replace(/_/g, " ");

/** A list of patterns rather than of words a person would say. */
const isPattern = (line: string) => /[\\()[\]{}|*+?^$]/.test(line);

/** How many choices a pattern offers: its bars that stand outside every bracket. */
export function choicesIn(pattern: string): number {
  let depth = 0;
  let choices = 1;
  let inSet = false;
  for (let at = 0; at < pattern.length; at += 1) {
    const letter = pattern[at];
    if (letter === "\\") at += 1;
    else if (inSet) inSet = letter !== "]";
    else if (letter === "[") inSet = true;
    else if (letter === "(") depth += 1;
    else if (letter === ")") depth -= 1;
    else if (letter === "|" && depth === 0) choices += 1;
  }
  return choices;
}

const SHOWN_WORDS = 12;

/** What a list holds, said rather than shown: a pattern is code, and only its editor needs it. */
export function whatItHolds(entry: Pick<CallWord, "shape" | "value">): string {
  const text = valueToText(entry.shape, entry.value).trim();
  if (!text || text === "{}") return "Empty, so this check is off.";
  if (entry.shape === "pattern") {
    const choices = choicesIn(text);
    if (choices === 1) return isPattern(text) ? "One pattern" : text;
    return `A pattern with ${choices} choices`;
  }
  if (Array.isArray(entry.value)) {
    const lines = entry.value.filter((line) => line.trim() !== "");
    if (lines.some(isPattern)) return `A list of ${lines.length} patterns`;
    const more = lines.length - SHOWN_WORDS;
    return `${lines.slice(0, SHOWN_WORDS).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
  }
  const parts = Object.keys(entry.value);
  const names = parts.slice(0, 6).map(partName).join(", ");
  return `A table: ${names}${parts.length > 6 ? `, and ${parts.length - 6} more` : ""}`;
}

/** The first sentence of a note, so a list's code name is explained before it is opened. */
export function firstSentence(note: string): string {
  const end = /[.!?](?=\s+[A-Z'"(])/.exec(note);
  return end ? note.slice(0, end.index + 1) : note;
}

type Table = { [key: string]: unknown };
const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isWords = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((line) => typeof line === "string");

export interface TablePart {
  path: string[];
  /** "Telugu, price". */
  name: string;
  value: string | string[];
}

/** A table more parts than this is quicker to edit as one text. */
const MOST_PARTS = 80;

/** Each box of words in a table, or null when it holds something a box cannot. */
export function tableParts(value: unknown): TablePart[] | null {
  const parts: TablePart[] = [];
  const walk = (at: unknown, path: string[]): boolean => {
    if (typeof at === "string" || isWords(at)) {
      if (path.length === 0) return false;
      parts.push({ path, name: path.map(partName).join(", "), value: at });
      return true;
    }
    return isTable(at) && Object.entries(at).every(([key, inner]) => walk(inner, [...path, key]));
  };
  return isTable(value) && walk(value, []) && parts.length > 0 && parts.length <= MOST_PARTS ? parts : null;
}

/** The table with one of its boxes changed. */
export function withPart(value: Table, path: readonly string[], words: string | string[]): Table {
  const [key, ...rest] = path;
  const inner = value[key];
  return { ...value, [key]: rest.length > 0 && isTable(inner) ? withPart(inner, rest, words) : words };
}

/** Its lists without the blank lines a box leaves at the end. */
export function tidyTable(value: CallWordValue): CallWordValue {
  const tidy = (at: unknown): unknown => {
    if (isWords(at)) {
      const lines = at.map((line) => line.trim());
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      return lines;
    }
    return isTable(at) ? Object.fromEntries(Object.entries(at).map(([key, inner]) => [key, tidy(inner)])) : at;
  };
  return isTable(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, tidy(inner)])) : value;
}
