import { timingCopy } from "@/app/admin/ops/opsLanguage";
import { formatDateShort } from "@/components/arc/ist-dates";
import {
  formatCount,
  formatCallCap,
  formatIST,
  formatINRExact,
  formatPhone,
  type NoticeTone,
} from "@/components/ui";
import { lookup } from "@/lib/lookup";
import type { ConfigControl, ConfigField, ConfigOption, ConfigValue } from "@/lib/api/opsConfig";

/**
 * How one platform setting is SHOWN and EDITED, from the `control` the server derives for it
 * (`apps/api/ops/config_controls.py`). Pure functions: the row, the change form and the
 * tests all read these, so a value never reads one way on the row and another in the form.
 *
 * The control guides input and nothing more. The server validates every write against the
 * `Settings` field itself, so `validateDraft` exists to say "not yet" while the operator
 * types — never to decide what the platform accepts.
 */

/** Every control this console can draw; anything else the server sends is `unknown`. */
export type ControlKind =
  | "switch"
  | "segmented"
  | "select"
  | "multi_select"
  | "entity_picker"
  | "number"
  | "money_inr"
  | "duration"
  | "percent"
  | "phone_in"
  | "phone"
  | "url"
  | "email"
  | "text"
  | "date"
  | "hour";

const KINDS: ReadonlySet<string> = new Set<ControlKind>([
  "switch",
  "segmented",
  "select",
  "multi_select",
  "entity_picker",
  "number",
  "money_inr",
  "duration",
  "percent",
  "phone_in",
  "phone",
  "url",
  "email",
  "text",
  "date",
  "hour",
]);

/**
 * The kind to draw. A kind a newer server sends that this build does not know is drawn as
 * a text box, and the form says so — the server still validates whatever is typed.
 */
export function controlKind(field: ConfigField): ControlKind | "unknown" {
  return KINDS.has(field.control.kind) ? (field.control.kind as ControlKind) : "unknown";
}

/** A setting stored as a float (a chance of 0.05). Every other counted setting is whole. */
export function takesDecimals(field: ConfigField): boolean {
  return field.kind === "number" && controlKind(field) === "number";
}

/** A figure the server serves with its rupee settings that is a share, not rupees (a tax of 18%). */
export function isPercentFigure(field: ConfigField): boolean {
  return controlKind(field) === "money_inr" && field.control.unit === "percent";
}

const NUMERIC: ReadonlySet<string> = new Set(["number", "duration", "money_inr", "percent", "hour"]);
const INDIA = "+91";

/** The draft the form holds, from a value the server sent. `""` is "not set". */
export function draftOf(field: ConfigField, value: ConfigValue): string {
  if (isTypedList(field) && typeof value === "string") return listOf(value).join("\n");
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  const kind = controlKind(field);
  if (kind === "percent" && typeof value === "number") return trimNumber(value * 100);
  if ((kind === "phone_in" || kind === "phone") && typeof value === "string" && value.startsWith(INDIA)) {
    return value.slice(INDIA.length);
  }
  return String(value);
}

/** `30.000000000000004` → `"30"`: a percentage is shown to two places at most. */
function trimNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * A text setting that holds a comma separated list (addresses, application ids), so it is typed
 * one to a line. Told from the served help, or from a pattern that lets a comma through.
 */
export function isTypedList(field: ConfigField): boolean {
  const { help, pattern, multiple } = field.control;
  if (multiple || controlKind(field) !== "text") return false;
  return /comma[ -]separated/i.test(help ?? "") || (pattern ?? "").replace(/\{[^}]*\}/g, "").includes(",");
}

/** The values a list draft holds, in order, without blanks or repeats. */
export function listOf(draft: string): string[] {
  const seen: string[] = [];
  for (const part of draft.split(/[,\n]/)) {
    const value = part.trim();
    if (value && !seen.includes(value)) seen.push(value);
  }
  return seen;
}

/** A real YYYY-MM-DD day: the shape, and a day the month has (no 31 November). */
export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * The value to send, from the draft.
 *
 * Money goes as the STRING typed, never through a JS number (hard rule 7). A blank is
 * `null` for a setting that accepts "not set", and the empty string for one whose "nothing"
 * is an empty list (`healer_paused_playbooks`), which the server stores as such.
 */
export function valueOf(field: ConfigField, draft: string): ConfigValue {
  const kind = controlKind(field);
  const trimmed = draft.trim();
  if (kind === "switch") return trimmed === "true";
  if (field.control.multiple) {
    const joined = listOf(trimmed).join(",");
    return joined === "" && field.nullable ? null : joined;
  }
  if (isTypedList(field)) {
    const values = listOf(draft);
    // The same entries spaced another way are not a change to save.
    if (typeof field.value === "string" && listOf(field.value).join() === values.join()) return field.value;
    return values.length === 0 && field.nullable ? null : values.join(",");
  }
  if (trimmed === "") return field.nullable ? null : NUMERIC.has(kind) ? null : "";
  if (kind === "number" || kind === "duration" || kind === "hour") {
    const parsed = Number(trimmed);
    const usable = takesDecimals(field) ? Number.isFinite(parsed) : Number.isInteger(parsed);
    return usable ? parsed : trimmed;
  }
  if (kind === "percent") {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.round(parsed * 100) / 10000 : trimmed;
  }
  if (kind === "phone_in") return `${INDIA}${trimmed.replace(/\D/g, "")}`;
  if (kind === "phone") {
    const full = trimmed.replace(/[\s-]/g, "");
    return full.startsWith("+") ? full : `${INDIA}${full}`;
  }
  return trimmed;
}

/** The option the server sent for `value`, if any. */
export function optionFor(field: ConfigField, value: string): ConfigOption | undefined {
  return field.options.find((option) => option.value === value);
}

/**
 * One option as the list names it. Its provider and whether clients can have it are said beside
 * the box, because the closed box is as wide as a phone and would cut them.
 */
export function optionText(field: ConfigField, option: ConfigOption): string {
  return field.has_default && option.value === field.default ? `${option.label} (default)` : option.label;
}

function withUnit(text: string, unit: string | null): string {
  return unit ? `${text} ${unit}` : text;
}

function plural(amount: number, word: string): string {
  return `${formatCount(amount)} ${word}${amount === 1 ? "" : "s"}`;
}

/** "calls at once" beside a 1 is "call at once"; a unit with no plural in it stays as it is. */
function singular(unit: string): string {
  const [first, ...rest] = unit.split(" ");
  const one =
    first === "people"
      ? "person"
      : first.replace(/ies$/, "y").replace(/xes$/, "x").replace(/([^s])s$/, "$1");
  return [one, ...rest].join(" ");
}

/** An hour of the day as a clock says it: "9 am", "12 noon", "4 pm". */
export function hourText(hour: number): string {
  if (hour === 0 || hour === 24) return "12 midnight";
  if (hour === 12) return "12 noon";
  return hour < 12 ? `${hour} am` : `${hour - 12} pm`;
}

/** Every hour a setting may hold, first to last. */
export function hoursOf(field: ConfigField): number[] {
  const first = Number(field.control.minimum ?? 0);
  const last = Number(field.control.maximum ?? 23);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, at) => first + at);
}

/** A count of MINUTES as a person reads it: "45 minutes", "2 hours 30 min", "7 days". */
export function minutesText(amount: number): string {
  if (amount >= 1440 && amount % 1440 === 0) return plural(amount / 1440, "day");
  if (amount < 60) return plural(amount, "minute");
  const hours = Math.floor(amount / 60);
  const rest = amount % 60;
  return rest === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${rest} min`;
}

/** "24 hours", "3 days", "2 days 6 hours". */
function hoursText(amount: number): string {
  if (amount <= 24) return plural(amount, "hour");
  const days = plural(Math.floor(amount / 24), "day");
  const rest = amount % 24;
  return rest === 0 ? days : `${days} ${plural(rest, "hour")}`;
}

/** Under a second it stays in thousandths, which is how such a wait is set and compared. */
function millisecondsText(amount: number): string {
  if (amount > 0 && amount < 1000) return plural(amount, "millisecond");
  return amount % 1000 === 0 ? formatCallCap(amount / 1000) : `${formatCount(amount / 1000)} seconds`;
}

/**
 * A length of time, by the unit the setting counts in. `formatCallCap` counts SECONDS, so every
 * other unit is named here: 72 hours handed to it reads "1 min 12 s". A unit this build does not
 * know is printed beside its figure, never guessed at.
 */
export function durationText(control: ConfigControl, amount: number): string {
  switch (control.unit) {
    case "milliseconds":
      return millisecondsText(amount);
    case "minutes":
      return minutesText(amount);
    case "hours":
      return hoursText(amount);
    case "seconds":
    case null:
      return formatCallCap(amount);
    default:
      return withUnit(formatCount(amount), control.unit);
  }
}

/** A counted setting with its unit: "80%", "6 hours", "₹2,000", "1 call at once". */
function countText(value: number, unit: string | null): string {
  if (unit === "percent") return `${formatCount(value)}%`;
  if (unit === "minutes") return minutesText(value);
  if (unit === "rupees") return `₹${formatCount(value)}`;
  if (unit === "dollars") return `$${formatCount(value)}`;
  return withUnit(formatCount(value), unit && value === 1 ? singular(unit) : unit);
}

/** The words after a rupee figure: the ₹ already says "rupees". */
export function moneyUnit(field: ConfigField): string | null {
  return (field.control.unit ?? "").replace(/^rupees\s*/, "") || null;
}

/**
 * Rupees as the setting holds them. `formatINRExact` cuts past the paisa because the money
 * it is given was already rounded by the server; a setting is stored as it was set (an FX
 * rate from the environment, say, to four places), so cutting would show a figure that is
 * not the one in force.
 */
function moneyText(value: string): string {
  const fraction = value.split(".")[1] ?? "";
  if (fraction.length <= 2) return formatINRExact(value);
  return `${formatINRExact(value).split(".")[0]}.${fraction}`;
}

/**
 * A value as a person reads it: On/Off, the option's label, ₹ with its unit, minutes, a
 * percentage, a grouped phone number. `null` is "Not set", never a blank.
 *
 * `labelOf` names a picked entity (a voice's label for its id) from the list its picker reads;
 * without it, or for an id the list does not hold, the stored value is shown as it is.
 */
export function displayValue(
  field: ConfigField,
  value: ConfigValue,
  labelOf?: (id: string) => string | null,
): string {
  if (value === null) return "Not set";
  const kind = controlKind(field);
  const control = field.control;
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (field.control.multiple && typeof value === "string") {
    const values = listOf(value);
    if (values.length === 0) return "Not set";
    const group = field.options.find((option) => values.includes(option.value));
    if (kind === "entity_picker" && group) return group.label;
    if (kind === "entity_picker") {
      return values.length === 1 ? "1 selected" : `${values.length} selected`;
    }
    return values.map((v) => optionFor(field, v)?.label ?? v).join(", ");
  }
  if (typeof value === "string" && (kind === "select" || kind === "segmented")) {
    return optionFor(field, value)?.label ?? value;
  }
  if (isPercentFigure(field)) return `${String(value).replace(/\.0+$/, "")}%`;
  if (kind === "money_inr") return withUnit(moneyText(String(value)), moneyUnit(field));
  if (kind === "percent" && typeof value === "number") return `${trimNumber(value * 100)}%`;
  if (kind === "duration" && typeof value === "number") return durationText(control, value);
  if (kind === "hour" && typeof value === "number") return hourText(value);
  if (kind === "number" && typeof value === "number") {
    return countText(value, control.unit);
  }
  if (kind === "entity_picker" && typeof value === "string" && value !== "") {
    const named = labelOf?.(value);
    if (named) return named;
  }
  if ((kind === "phone_in" || kind === "phone" || kind === "entity_picker") && typeof value === "string") {
    return value.startsWith("+") ? formatPhone(value) : value;
  }
  if (kind === "date" && typeof value === "string" && isCalendarDay(value)) {
    return formatDateShort(value);
  }
  if (value === "") return "Not set";
  return String(value);
}

// --- checking a draft as it is typed -------------------------------------------------

/** `a` < `b` → negative; exact, for decimal strings that must never become floats. */
export function compareDecimal(a: string, b: string): number {
  const split = (value: string) => {
    const negative = value.startsWith("-");
    const [whole = "0", fraction = ""] = value.replace(/^[-+]/, "").split(".");
    return { negative, whole: whole.replace(/^0+(?=\d)/, ""), fraction };
  };
  const x = split(a);
  const y = split(b);
  const width = Math.max(x.fraction.length, y.fraction.length);
  const scaled = (part: ReturnType<typeof split>) =>
    BigInt(`${part.negative ? "-" : ""}${part.whole}${part.fraction.padEnd(width, "0")}` || "0");
  const diff = scaled(x) - scaled(y);
  return diff === BigInt(0) ? 0 : diff < BigInt(0) ? -1 : 1;
}

/** One end of a setting's range, with its unit: "60 seconds", "80%", "₹2,000". */
export function boundText(field: ConfigField, bound: string): string {
  const { unit } = field.control;
  if (isPercentFigure(field)) return `${bound}%`;
  if (controlKind(field) === "money_inr") return formatINRExact(bound);
  const amount = Number(bound);
  if (unit === "percent" || unit === "rupees" || unit === "dollars") return countText(amount, unit);
  return withUnit(formatCount(amount), unit && amount === 1 ? singular(unit) : unit);
}

function boundsError(field: ConfigField, typed: string, shown: (bound: string) => string): string | null {
  const { minimum, maximum, minimum_exclusive: exclusive } = field.control;
  if (minimum !== null) {
    const order = compareDecimal(typed, minimum);
    if (order < 0 || (exclusive && order === 0)) {
      return exclusive ? `Must be more than ${shown(minimum)}.` : `Must be at least ${shown(minimum)}.`;
    }
  }
  if (maximum !== null && compareDecimal(typed, maximum) > 0) {
    return `Must be at most ${shown(maximum)}.`;
  }
  return null;
}

function patternMatches(pattern: string | null, value: string): boolean {
  if (pattern === null) return true;
  try {
    return new RegExp(pattern).test(value);
  } catch {
    // A Python-only construct this browser cannot compile: the server still checks it.
    return true;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Why this draft would be refused, in a sentence, or `null` when it looks right. A guide
 * while typing: the server's answer on Save is the one that counts.
 */
export function validateDraft(field: ConfigField, draft: string): string | null {
  const kind = controlKind(field);
  const control = field.control;
  const trimmed = draft.trim();
  if (kind === "switch" || field.control.multiple) return null;
  if (trimmed === "") {
    if (field.nullable) return null;
    return NUMERIC.has(kind) || kind === "select" || kind === "segmented"
      ? "Choose a value; this setting cannot be left empty."
      : null;
  }
  if (kind === "hour") return hoursOf(field).includes(Number(trimmed)) ? null : "Choose one of the hours.";
  if (kind === "number" || kind === "duration") {
    if (takesDecimals(field)) {
      if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return "Use a number, like 0.05.";
    } else if (!/^-?\d+$/.test(trimmed)) {
      return "Use a whole number.";
    }
    return boundsError(field, trimmed, (bound) => boundText(field, bound));
  }
  if (isPercentFigure(field)) {
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return "Use a percentage, like 18.";
    return boundsError(field, trimmed, (bound) => boundText(field, bound));
  }
  if (kind === "money_inr") {
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return "Use an amount in rupees, like 4.50.";
    return boundsError(field, trimmed, (bound) => boundText(field, bound));
  }
  if (kind === "percent") {
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return "Use a percentage, like 30.";
    return compareDecimal(trimmed, "100") > 0 ? "Must be at most 100%." : null;
  }
  if (kind === "phone_in") {
    return /^\d{10}$/.test(trimmed.replace(/\D/g, ""))
      ? null
      : "Use the ten-digit Indian mobile number, without +91.";
  }
  if (kind === "phone") {
    const full = trimmed.replace(/[\s-]/g, "");
    if (!full.startsWith("+")) {
      return /^\d{10}$/.test(full)
        ? null
        : "Use the ten-digit Indian mobile number. For another country, start with + and its code.";
    }
    return /^\+[1-9]\d{7,14}$/.test(full)
      ? null
      : "Use the full number with its country code, like +91 98765 43210.";
  }
  if (kind === "date") return isCalendarDay(trimmed) ? null : "Use a date, like 2026-11-17.";
  if (control.max_length !== null && trimmed.length > control.max_length) {
    return `Keep it to ${control.max_length} characters or fewer.`;
  }
  if (control.min_length !== null && trimmed.length < control.min_length) {
    return `Use at least ${control.min_length} characters.`;
  }
  if (kind === "email" && !EMAIL.test(trimmed)) return "Use an email address, like ops@whybvoice.com.";
  if (kind === "url" && !/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(trimmed)) {
    return `Use a full address, starting ${control.placeholder ?? "https://"}`;
  }
  if (!patternMatches(control.pattern, isTypedList(field) ? listOf(draft).join(",") : trimmed)) {
    return wrongFormat(field);
  }
  return null;
}

/** A refused format says what a right one looks like, whenever the server told us. */
function wrongFormat(field: ConfigField): string {
  const { help, placeholder } = field.control;
  if (help) return `Not in the right format: ${help}`;
  if (placeholder) return `Not in the right format. It looks like ${placeholder}`;
  return "Not in the right format.";
}

/**
 * The server's refusal of this setting's value, made readable: the model's own message
 * names a validator rule ("String should match pattern …"), which is the server's
 * vocabulary, so the common rules are said in words and the rest are passed through.
 */
export function serverFieldMessage(
  field: ConfigField,
  error: { fields?: { field: string; rule: string; message: string }[] } | null,
): string | null {
  const mine = error?.fields?.find((entry) => entry.field === field.key);
  if (!mine) return null;
  if (mine.rule === "string_pattern_mismatch") {
    return wrongFormat(field);
  }
  if (mine.rule === "literal_error") return "That is not one of the choices.";
  return mine.message.replace(/^Value error,\s*/i, "").replace(/^Input should be/i, "Should be");
}

// --- confirming --------------------------------------------------------------------------

/**
 * What a `high`-risk change asks the operator to type: the value being put in force, as
 * they read it ("Off", "Bolna", "7.25"). It changes with every change, so it cannot
 * become muscle memory, and typing it is a second look at exactly what is about to apply.
 * A long value (an address) asks for the setting's name instead.
 */
export function confirmPhrase(field: ConfigField, value: ConfigValue): string {
  const kind = controlKind(field);
  if (value === null) return "Not set";
  if (kind === "money_inr" || kind === "number" || kind === "duration") return String(value);
  if (kind === "percent" && typeof value === "number") return trimNumber(value * 100);
  const shown = displayValue(field, value);
  return shown.length <= 24 ? shown : field.label;
}

const FIRST_SET_UP = "First set-up";

/** A setting given its first value has an obvious reason; a change to one has not. */
export function firstReason(field: ConfigField): string {
  return field.value === null && field.source !== "db" ? FIRST_SET_UP : "";
}

/** The reasons offered with one tap for this setting; "Other" opens a box beside them. */
export function reasonsFor(field: ConfigField): readonly string[] {
  return firstReason(field) ? [FIRST_SET_UP, ...REASON_PRESETS] : REASON_PRESETS;
}

// --- what state a setting is in --------------------------------------------------------

export type StateTone = "neutral" | "changed" | "locked";

export interface SettingState {
  tone: StateTone;
  label: string;
}

/** Default, changed by whom and when, or locked by the server — one chip on the row. */
export function settingState(field: ConfigField): SettingState {
  if (field.source === "env") return { tone: "locked", label: "Locked by the server" };
  if (field.source === "db") {
    const who = field.updated_by ?? "an operator";
    const when = field.updated_at ? ` on ${formatIST(field.updated_at)}` : "";
    return { tone: "changed", label: `Changed by ${who}${when}` };
  }
  if (!field.editable) return { tone: "locked", label: "Locked by the server" };
  return { tone: "neutral", label: field.has_default ? "Default" : "Set on the server" };
}

export interface AppliesCopy {
  /** The server's word for when a change takes effect. */
  applies: string;
  /** The short line on the row, from the ops console's one timing vocabulary. */
  label: string;
  tone: NoticeTone;
  /** What the operator still has to do, in full; the server's own caveat follows. */
  sentence: string;
  /** The generic half of `sentence`, and the setting's own half ("" when it has none). */
  help: string;
  caveat: string;
}

function sentenceCase(text: string): string {
  const trimmed = text.trim().replace(/\.$/, "");
  return trimmed ? `${trimmed[0].toUpperCase()}${trimmed.slice(1)}.` : "";
}

/**
 * When a change applies, in the operator's words: the label and tone are `timingCopy`'s
 * (one vocabulary across the ops console), and the sentence adds this setting's own caveat,
 * which is the part an operator acts on ("re-install the key in the engine's own store").
 * An `applies` word this build does not know reads "Timing not known", never "immediately".
 */
export function appliesCopy(field: ConfigField): AppliesCopy {
  const timing = timingCopy(field.applies);
  const caveat = field.caveat ? sentenceCase(field.caveat) : "";
  const covered = caveat !== "" && lookup(COVERS, field.applies)?.test(caveat) === true;
  return {
    applies: field.applies,
    label: timing.label,
    tone: timing.tone,
    sentence: covered ? caveat : caveat ? `${timing.help} ${caveat}` : timing.help,
    help: timing.help,
    caveat,
  };
}

/**
 * The consequence each generic timing sentence states. A caveat that states it too is the
 * more specific of the two (it names what is cached and where), so the generic sentence is
 * dropped rather than printed beside its own paraphrase: most `on_restart` caveats the API
 * serves end "…until every server process is restarted", which is the generic sentence
 * again in other words.
 */
const COVERS: Record<string, RegExp> = {
  on_restart: /restart/i,
  live_agents: /in progress finishes/i,
  operator_step: /operator|re-?install|migration|bound again/i,
  env_only: /server's own settings file/i,
};


/** Why this setting cannot be changed here, in one sentence. */
export function lockedReason(field: ConfigField): string {
  if (field.source === "env") {
    return "Set in the server's environment, which overrides the console. Change it there.";
  }
  return appliesCopy(field).sentence;
}

const REASON_PRESETS: readonly string[] = [
  "Correcting a mistake",
  "New details from the vendor",
  "Planned change",
  "Responding to an incident",
];
