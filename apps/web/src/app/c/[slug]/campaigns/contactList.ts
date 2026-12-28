/**
 * A campaign's contact list, as the browser holds it before upload: parsing, checking and
 * the request it becomes. React-free so the rules are tested without a render.
 *
 * Every limit here is the server's, mirrored so a list is cut into uploads (`firstBatch`) or a
 * row marked before the click rather than by a 422 that rejects the whole upload:
 * - `AddContactsIn.contacts` is 1–5,000 rows (`apps/api/campaigns/routes.py:129`);
 * - `ContactIn.phone` is 8–32 characters and `name` at most 120 (`routes.py:118-119`);
 * - `custom` holds at most 10 variables, names up to 128 and values up to 200 characters
 *   (`routes.py:112-114`); `phone` and `name` cannot be variable names, because the route
 *   writes the row's own phone and name over any variable of that name
 *   (`campaigns/routes.py::add_contacts`);
 * - a request body is at most 2 MiB (`apps/api/core/middleware.py:71`).
 *
 * The phone rules mirror `apps/api/ingest/service.py::normalize_phone`, which the upload
 * runs (`campaigns/service.py::add_contacts`), plus the India-only drop that function's
 * caller applies (`INDIA_E164_PREFIX`). The server stays the authority: it re-normalises,
 * dedupes across uploads, and reports what it added.
 */

import type { ColumnRole, SavedColumns } from "@/lib/api/importColumns";
import { normalizePhone } from "@/lib/phoneNumber";

import HEADERS from "./contactHeaders.json";

export { normalizePhone };
export type { ColumnRole, SavedColumns };

export const MAX_CONTACTS_PER_UPLOAD = 5000;
export const MAX_VARIABLES = 10;
export const MAX_VARIABLE_NAME = 128;
export const MAX_VARIABLE_VALUE = 200;
export const MAX_NAME = 120;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** Larger than any file whose rows could fit the body cap; refused before it is read. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_FILE_MB = MAX_FILE_BYTES / (1024 * 1024);

const RESERVED = new Set(["phone", "name"]);

/** One contact as the editor holds it. `id` is local, for React keys and removal. */
export interface ContactEntry {
  id: string;
  phone: string;
  name: string;
  vars: Record<string, string>;
}

/** The shape `POST /v1/campaigns/{id}/contacts` takes for one row. */
export interface ContactPayload {
  phone: string;
  name?: string;
  custom?: Record<string, string>;
}

export type RowStatus =
  | { kind: "ready"; e164: string }
  | { kind: "duplicate"; e164: string }
  | { kind: "invalid"; reason: string };

export interface CheckedRow {
  entry: ContactEntry;
  status: RowStatus;
}

export interface CheckedList {
  rows: CheckedRow[];
  ready: ContactPayload[];
  counts: { ready: number; invalid: number; duplicate: number };
  /** The variable columns, in first-seen order. */
  variables: string[];
  /** What the next upload sends: the first ready rows, as many as one request takes. */
  batch: UploadBatch;
}

export interface UploadBatch {
  contacts: ContactPayload[];
  /** The rows these answer for, a later duplicate of one included: done with once it is sent. */
  settles: ContactEntry[];
}

/**
 * A picked file's bytes as text, by its byte-order mark. Excel's "Unicode Text (*.txt)",
 * the save that keeps Telugu on older Windows Excel, writes tab-separated UTF-16LE behind
 * `FF FE`; `File.text()` always decodes UTF-8 and turned every such file into noise. No
 * mark means UTF-8, the server's rule for uploaded text (`workers/document_text.py`).
 */
export function decodeTextFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** What a file is by its first bytes, whatever its name says: a workbook saved as ".csv" is common. */
export type FileContent = "workbook" | "text" | "other";

export function fileContent(bytes: Uint8Array): FileContent {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "workbook";
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return "text";
  const start = bytes.subarray(0, 1024);
  const pdf = start[0] === 0x25 && start[1] === 0x50 && start[2] === 0x44 && start[3] === 0x46;
  // No text file holds a zero byte; the old Excel format, pictures and the rest all do.
  return pdf || start.includes(0) ? "other" : "text";
}

const LIST_FILE = /\.(xlsx|csv|tsv|txt)$/i;
export const WRONG_FILE = "Save it as Excel (.xlsx) or CSV, then choose it again.";

/** Why a file is not read, before it is opened, or null. */
export function fileProblem(file: File): string | null {
  if (!LIST_FILE.test(file.name) && file.type !== "text/csv") return WRONG_FILE;
  if (file.size === 0) return `${file.name} is empty.`;
  return file.size > MAX_FILE_BYTES ? `${file.name} is over ${MAX_FILE_MB} MB. Split it into smaller files.` : null;
}

/**
 * CSV text → rows of cells. Handles a byte-order mark, CRLF / LF / CR line ends, quoted
 * fields with embedded commas, quotes (`""`) and line breaks, and the delimiter an Excel
 * export uses in locales where the comma is the decimal mark (`;`) or a pasted
 * spreadsheet range (tab). Blank lines are dropped.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  // A title line over the columns has no delimiter, so the first line that has one decides.
  const top = text.slice(0, 20_000).split(/\r\n|\n|\r/, TOP_LINES);
  const delimiter = pickDelimiter(top.find((line) => /[,;\t]/.test(line)) ?? "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((cells) => cells.some((value) => value !== ""));
}

function pickDelimiter(line: string): string {
  const counts = [",", ";", "\t"].map((d) => [d, line.split(d).length - 1] as const);
  const [best, count] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return count > 0 ? best : ",";
}

/** The Telugu and Hindi words stand beside the English ones: a sheet headed "పేరు, ఫోన్ నంబర్, ఊరు" was
 *  read as having no header, which lost every other column without a word. */
const headed = (english: string, ...more: string[]) => new RegExp([english, ...more].join("|"), "i");
const PHONE_HEADER = headed("phone|mobile|number|contact|whatsapp|msisdn", ...HEADERS.phone, ...HEADERS.phoneMaybe);
/** Words that name a phone column on their own; "number" and "contact" also head
 *  "Registration number", "Number of acres" and "Contact name". */
const STRONG_PHONE_HEADER = headed("phone|mobile|whatsapp|msisdn", ...HEADERS.phone);
const NAME_HEADER = headed("name", ...HEADERS.name);
/** Headers that name the person on the row. "Contact name" heads a phone-header word, so it
 *  is listed here rather than left to the phone rules. */
const PERSON_HEADERS = new Set([
  "contact name",
  "contact person",
  "customer name",
  "customer",
  "client name",
  "full name",
  "person",
  "person name",
  ...HEADERS.person,
]);
/** Words that make a "… name" header name something other than the person called: a place,
 *  a business or a thing, or a relative ("Father name"). Such a column is kept as a variable
 *  unless no other header could be the name. */
const NOT_THE_PERSON = headed(
  String.raw`\b(village|town|city|area|place|location|locality|district|mandal|taluk|state|street|road|colony|business|shop|store|company|firm|brand|branch|office|school|college|hospital|clinic|product|item|crop|project|plan|scheme|course|father|mother|husband|wife|spouse|guardian|son|daughter|nominee|reference|referred)\b`,
  ...HEADERS.notThePerson,
);

/** Lower case, separators as single spaces, so "Customer_Name " reads "customer name". The
 *  server folds a saved column's header the same way (`crm/import_columns.fold`). */
export function headerWords(cell: string): string {
  return cell
    .toLowerCase()
    .replace(/[_\-./:'’]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The name column of a list with a header row, best first: a column headed exactly "name";
 * one that names the person (`PERSON_HEADERS`, or the business's own word for its callers,
 * "Farmer name" for a business whose callers are farmers); one containing "name" that does
 * not qualify a place, business, thing or relative; and only then any header containing
 * "name". The first header containing the word used to win, which took "Village name" or
 * "Business name" as every contact's name.
 */
function nameColumn(header: string[], phoneIdx: number, callerNoun: string | null): number {
  const noun = callerNoun ? headerWords(callerNoun) : "";
  const person = (words: string) => PERSON_HEADERS.has(words) || (noun !== "" && (words === noun || words === `${noun} name`));
  const ranks: ((words: string, raw: string) => boolean)[] = [
    (words) => words === "name" || HEADERS.name.includes(words),
    person,
    (words, raw) => NAME_HEADER.test(raw) && !NOT_THE_PERSON.test(words),
    (_words, raw) => NAME_HEADER.test(raw),
  ];
  for (const matches of ranks) {
    const index = header.findIndex((cell, i) => i !== phoneIdx && matches(headerWords(cell), cell));
    if (index >= 0) return index;
  }
  return -1;
}

/**
 * The phone column of a list with a header row: of the columns whose header could name
 * one, the one whose cells read as phone numbers most often, a strong header word breaking
 * a tie. The first matching header alone took "Registration number" over a later "Phone"
 * and read every row as a bad number, or an ID as one.
 */
function phoneColumn(header: string[], body: string[][]): number {
  let best = -1;
  let bestScore = -1;
  header.forEach((cell, index) => {
    if (!PHONE_HEADER.test(cell)) return;
    const readable = body.filter((cells) => normalizePhone(cells[index] ?? "") !== null).length;
    const score = readable * 2 + (STRONG_PHONE_HEADER.test(cell) ? 1 : 0);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

/** How far down a sheet its column names may start, under a title or an empty line. */
const TOP_LINES = 10;

/**
 * The table from its column names on. Exports put a title, a date or a note over them, and
 * read as rows those hid the column names, so every person in the file came out unreadable.
 */
export function fromHeader(table: string[][]): string[][] {
  const filled = (cells: string[]) => cells.filter((cell) => cell !== "").length;
  let start = 0;
  for (let i = 0; i < Math.min(TOP_LINES, table.length); i += 1) {
    if (table[i].some((cell) => normalizePhone(cell))) break;
    if (hasHeaderRow(table.slice(i, i + 1)) && (i === 0 || !hasHeaderRow([table[start]]) || filled(table[i]) > filled(table[start]))) start = i;
  }
  return table.slice(start);
}

/** Which column of a list without column names holds the phone, and which the name. */
function columnsByContent(table: string[][]): { phone: number; name: number } {
  const width = table.reduce((most, cells) => Math.max(most, cells.length), 0);
  const count = (index: number, is: (cell: string) => boolean) =>
    table.reduce((total, cells) => total + (is(cells[index] ?? "") ? 1 : 0), 0);
  let phone = 0;
  let most = 0;
  for (let i = 0; i < width; i += 1) {
    const readable = count(i, (cell) => normalizePhone(cell) !== null);
    if (readable > most) [phone, most] = [i, readable];
  }
  for (let i = 0; i < width; i += 1) {
    if (i !== phone && count(i, (cell) => /\p{L}/u.test(cell)) > 0) return { phone, name: i };
  }
  return { phone, name: -1 };
}

let nextId = 0;
const newId = () => `c${(nextId += 1)}`;

/** Whether the first row names its columns: it names a phone column and holds no number. */
export function hasHeaderRow(table: string[][]): boolean {
  const header = table[0] ?? [];
  return header.some((cell) => PHONE_HEADER.test(cell)) && !header.some((cell) => normalizePhone(cell));
}

/**
 * Each header column's role. A column the business mapped before keeps its saved role; the
 * rest are guessed: the phone and name columns by name (`phoneColumn`, `nameColumn`), every
 * other named column a detail up to `MAX_VARIABLES`, then left out. A saved phone or name
 * column takes that role from a guess, so one file never has two.
 */
export function guessColumns(
  table: string[][],
  callerNoun: string | null = null,
  saved: SavedColumns = {},
): ColumnRole[] {
  const header = table[0] ?? [];
  const savedRole = (cell: string): ColumnRole | undefined => {
    const key = headerWords(cell);
    return Object.hasOwn(saved, key) ? saved[key] : undefined;
  };
  const phoneIdx = phoneColumn(header, table.slice(1));
  const nameIdx = nameColumn(header, phoneIdx, callerNoun);
  const roles: ColumnRole[] = header.map((cell, index) => {
    const own = savedRole(cell);
    if (own) return own;
    if (cell === "") return "skip";
    if (index === phoneIdx) return "phone";
    if (index === nameIdx) return "name";
    return RESERVED.has(cell.toLowerCase()) || cell.length > MAX_VARIABLE_NAME ? "skip" : "detail";
  });
  for (const role of ["phone", "name"] as const) {
    const ownIdx = header.findIndex((cell) => savedRole(cell) === role);
    if (ownIdx < 0) continue;
    roles.forEach((r, i) => {
      if (r === role && i !== ownIdx) roles[i] = header[i] === "" ? "skip" : "detail";
    });
  }
  let details = 0;
  return roles.map((role) => (role === "detail" && ++details > MAX_VARIABLES ? "skip" : role));
}

/** Why these roles cannot build a list, in the owner's words, or null when they can. */
export function columnsProblem(header: string[], roles: ColumnRole[]): string | null {
  const count = (role: ColumnRole) => roles.filter((r) => r === role).length;
  if (count("phone") === 0) return "Pick the column with phone numbers.";
  if (count("phone") > 1) return "Pick one phone column.";
  if (count("name") > 1) return "Pick one name column.";
  if (count("detail") > MAX_VARIABLES) return `Keep at most ${MAX_VARIABLES} details.`;
  const reserved = header.find((cell, i) => roles[i] === "detail" && RESERVED.has(cell.trim().toLowerCase()));
  if (reserved) return `A column called “${reserved}” can only be the phone or the name.`;
  return null;
}

/** Cells under a header row → entries, each column used as `roles` says. */
export function rowsWithColumns(table: string[][], roles: ColumnRole[]): ContactEntry[] {
  const header = table[0] ?? [];
  const phoneIdx = roles.indexOf("phone");
  const nameIdx = roles.indexOf("name");
  const varCols = header.flatMap((key, index) =>
    roles[index] === "detail" && key !== "" && key.length <= MAX_VARIABLE_NAME ? [{ index, key }] : [],
  );
  return table.slice(1).map((cells) => {
    const vars: Record<string, string> = {};
    for (const { index, key } of varCols) {
      const value = cells[index] ?? "";
      if (value !== "") vars[key] = value;
    }
    return { id: newId(), phone: cells[phoneIdx] ?? "", name: nameIdx >= 0 ? (cells[nameIdx] ?? "") : "", vars };
  });
}

/**
 * Cells → entries with the guessed columns (`guessColumns`). Without a header the phone and the
 * name are found by what the cells hold, and nothing else is kept, because a variable needs a
 * name. `dropped` names the header columns left out. `callerNoun` is what the
 * business calls its callers (`BusinessCapabilities.callerNoun`), when known.
 */
export function rowsToEntries(
  table: string[][],
  callerNoun: string | null = null,
  saved: SavedColumns = {},
): { entries: ContactEntry[]; dropped: string[] } {
  if (table.length === 0) return { entries: [], dropped: [] };
  if (!hasHeaderRow(table)) {
    const at = columnsByContent(table);
    return {
      entries: table.map((cells) => ({ id: newId(), phone: cells[at.phone] ?? "", name: cells[at.name] ?? "", vars: {} })),
      dropped: [],
    };
  }
  const roles = guessColumns(table, callerNoun, saved);
  const dropped = table[0].filter((cell, i) => cell !== "" && roles[i] === "skip");
  return { entries: rowsWithColumns(table, roles), dropped };
}

export function newEntry(phone: string, name: string): ContactEntry {
  return { id: newId(), phone: phone.trim(), name: name.trim(), vars: {} };
}

/** Each row's verdict, the request the ready ones become, and the counts the screen shows. */
export function checkContacts(entries: ContactEntry[]): CheckedList {
  const seen = new Set<string>();
  const variables: string[] = [];
  const rows: CheckedRow[] = entries.map((entry) => {
    for (const key of Object.keys(entry.vars)) if (!variables.includes(key)) variables.push(key);
    return { entry, status: verdict(entry, seen) };
  });
  const ready: ContactPayload[] = [];
  const counts = { ready: 0, invalid: 0, duplicate: 0 };
  for (const { entry, status } of rows) {
    counts[status.kind] += 1;
    if (status.kind === "ready") {
      ready.push({
        phone: status.e164,
        ...(entry.name ? { name: entry.name } : {}),
        ...(Object.keys(entry.vars).length ? { custom: entry.vars } : {}),
      });
    }
  }
  return { rows, ready, counts, variables, batch: firstBatch(rows, ready) };
}

/** The first ready rows one request takes, by its count and by its size. */
function firstBatch(rows: CheckedRow[], ready: ContactPayload[]): UploadBatch {
  const encoder = new TextEncoder();
  let bytes = '{"contacts":[]}'.length;
  let taken = 0;
  while (taken < Math.min(ready.length, MAX_CONTACTS_PER_UPLOAD)) {
    bytes += encoder.encode(JSON.stringify(ready[taken])).length + 1;
    if (bytes > MAX_BODY_BYTES) break;
    taken += 1;
  }
  const contacts = ready.slice(0, taken);
  const sent = new Set(contacts.map((contact) => contact.phone));
  return {
    contacts,
    settles: rows.flatMap(({ entry, status }) => (status.kind !== "invalid" && sent.has(status.e164) ? [entry] : [])),
  };
}

function verdict(entry: ContactEntry, seen: Set<string>): RowStatus {
  const e164 = normalizePhone(entry.phone);
  if (!e164) return { kind: "invalid", reason: "We cannot read this number" };
  if (!e164.startsWith("+91")) return { kind: "invalid", reason: "Only Indian (+91) numbers are called" };
  if (entry.name.length > MAX_NAME) return { kind: "invalid", reason: `Name is over ${MAX_NAME} characters` };
  if (Object.values(entry.vars).some((value) => value.length > MAX_VARIABLE_VALUE)) {
    return { kind: "invalid", reason: `A value is over ${MAX_VARIABLE_VALUE} characters` };
  }
  if (seen.has(e164)) return { kind: "duplicate", e164 };
  seen.add(e164);
  return { kind: "ready", e164 };
}

/**
 * The sample file: a header, two contacts in the non-dialable demo range, one variable. The
 * variable is the core lead detail "preferred time" (`whyb_shared.lead_fields`), which
 * every business has; a booking column assumed bookings (L3-22).
 */
export const SAMPLE_CSV = [
  "phone,name,preferred_time",
  "+919900000001,Priya,Tuesday 4pm",
  "+919900000002,Ravi,Wednesday 11am",
].join("\r\n");
