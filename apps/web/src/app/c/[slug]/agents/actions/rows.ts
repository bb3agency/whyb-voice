/**
 * AN INTEGRATION AS ONE ROW, wherever it is listed (D-1178): the business's shared set-ups, what
 * an agent may use, and what one campaign or line uses. Booking is two calendar halves behind
 * one name, so every list pairs them here.
 *
 * Plain `.ts`: the words and the pairing, none of the drawing.
 */

import type { ActionSetup, ActionTool, AgentRef } from "@/lib/api/actions";
import type { VerticalExamples } from "@/lib/verticalExamples";

import {
  BOOKING_JOB,
  JOBS,
  daysLabel,
  hoursLabel,
  jobFor,
  jobLine,
  jobTitle,
  keptHours,
  keptInSheet,
  lengthLabel,
  readBooking,
  readSheetBooking,
  toolLogo,
  toolProblem,
  toolSummary,
  toolTitle,
  type Job,
} from "./jobs";

/** What every one of them carries: the settings of one action. */
export type StoredAction = Pick<
  ActionTool,
  "kind" | "provider" | "name" | "description" | "trigger" | "pre_call_message" | "credential_id" | "params" | "config"
>;

type Account = { id: string; label: string; kind: string };

/** The job a set-up belongs to; a kind this build does not know reads as the client's own API. */
export function jobOf(tool: { kind: string }): Job {
  return jobFor(tool.kind) ?? JOBS.find((j) => j.id === "custom_api")!;
}

/** The booking half that finds free times, and the one that books. */
export function bookingHalves<T extends StoredAction>(items: readonly T[]): { check?: T; book?: T } {
  return {
    check: items.find((t) => t.config.operation === "check"),
    book: items.find((t) => t.config.operation === "book"),
  };
}

/** What makes two calendar halves the same booking job: the same calendar, length and hours. */
function bookingKey(half: StoredAction): string {
  const c = half.config;
  const sheet = [c.spreadsheet_id, c.worksheet, c.day_header, c.time_header, c.name_header, c.phone_header].map((v) => v ?? null);
  return JSON.stringify([half.credential_id, c.calendar_id, c.duration_min, c.hours, c.opens, c.closes, c.open_days, sheet]);
}

/**
 * One entry per integration, in the order they came: booking's two halves together, everything
 * else alone. Halves that no longer match (one was changed by hand) still pair when they are the
 * only two left, because that is what the agent does with them.
 */
export function asIntegrations<T extends StoredAction>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  const waiting: T[][] = [];
  for (const item of items) {
    if (item.kind !== "calendar") {
      out.push([item]);
      continue;
    }
    const partner = waiting.find(
      (pair) => pair[0]!.config.operation !== item.config.operation && bookingKey(pair[0]!) === bookingKey(item),
    );
    if (partner) {
      partner.push(item);
      waiting.splice(waiting.indexOf(partner), 1);
    } else {
      const pair = [item];
      out.push(pair);
      waiting.push(pair);
    }
  }
  const [first, second] = waiting;
  if (first && second && waiting.length === 2 && first[0]!.config.operation !== second[0]!.config.operation) {
    first.push(...second);
    out.splice(out.indexOf(second), 1);
  }
  return out;
}

const SHEET_BOOKING_LINE = "Your agent offers your free times and books callers in.";

const isBooking = (parts: readonly StoredAction[]) => parts[0]?.kind === "calendar";

export function integrationTitle(parts: readonly StoredAction[], eg: Pick<VerticalExamples, "bookingJobTitle">): string {
  return isBooking(parts) ? jobTitle(BOOKING_JOB, eg) : toolTitle(parts[0]!);
}

export function integrationLine(parts: readonly StoredAction[], eg: Pick<VerticalExamples, "bookingJobLine">): string {
  // An older one that still runs once the call is over, whose own line says "while on the call".
  if (parts[0]!.trigger === "after_call" && parts[0]!.kind === "crm") return "Saves the caller there after each call.";
  // A business's own line for the job may name its calendar.
  if (isBooking(parts) && keptInSheet(parts[0]!)) return SHEET_BOOKING_LINE;
  return jobLine(jobOf(parts[0]!), eg);
}

export function integrationLogo(parts: readonly StoredAction[]): string | null {
  return toolLogo(parts[0]!);
}

/** One plain line of how it is set up. Booking names its calendar, length and hours, or its sheet
 *  and tab. */
export function integrationSummary(parts: readonly StoredAction[], accounts: readonly Account[] | undefined): string {
  if (!isBooking(parts)) return toolSummary(parts[0]!);
  const { check, book } = bookingHalves(parts);
  const sheet = readSheetBooking(book ?? check);
  if (sheet) return [sheet.spreadsheetName || "Google Sheet", sheet.worksheet].filter(Boolean).join(" · ");
  const settings = readBooking(check, book);
  const kept = keptHours(check, book);
  const account = accounts?.find((c) => c.id === settings.credentialId);
  return [
    account ? `Google · ${account.label}` : null,
    lengthLabel(settings.durationMin),
    hoursLabel(kept),
    kept?.perDay ? null : daysLabel(settings.days),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What is wrong with it, in two or three words, or null. */
export function integrationProblem(
  parts: readonly (StoredAction & { stopped?: string | null })[],
  accounts: readonly Account[] | undefined,
): string | null {
  if (isBooking(parts) && parts.length < 2) return "Not finished";
  for (const part of parts) {
    const wrong = toolProblem(part, accounts) ?? part.stopped;
    if (wrong) return wrong;
  }
  return null;
}

/** Everybody named on any half, once each. */
export function everyone<T extends AgentRef>(lists: readonly (readonly T[])[]): T[] {
  return [...new Map(lists.flat().map((a) => [a.id, a])).values()];
}

/** One line of an agent's list: what it holds, or what the business has and it does not hold. */
export interface AgentIntegration {
  key: string;
  parts: StoredAction[];
  tools: ActionTool[];
  /** Halves the agent has yet to take, by set-up. */
  untaken: ActionSetup[];
}

/**
 * Everything the business has set up, as this agent sees it. A set-up that is exactly the same
 * as one the agent already holds is left out: two rows with the same words are one question
 * asked twice, and Integrations offers to keep one of them.
 */
export function agentIntegrations(tools: readonly ActionTool[], ready: readonly ActionSetup[]): AgentIntegration[] {
  const held = new Set(tools.map((t) => t.setup_id));
  const offered = ready.filter((s) => !s.twins.some((t) => held.has(t.id)));
  const toolIds = new Set(tools.map((t) => t.id));
  return asIntegrations<ActionTool | ActionSetup>([...tools, ...offered]).map((parts) => {
    const mine = parts.filter((p): p is ActionTool => toolIds.has(p.id));
    return {
      key: parts[0]!.id,
      parts,
      tools: mine,
      untaken: parts.filter((p): p is ActionSetup => !toolIds.has(p.id)),
    };
  });
}

/** The words for a setting a campaign or line changed, by the setting's name on the wire. */
const CHANGED: readonly [RegExp, string][] = [
  [/^credential_id$|^config\.message$|^provider$/, "account"],
  [/^config\.(calendar_id)$/, "calendar"],
  [/^config\.(hours|opens|closes|open_days)$/, "hours"],
  [/^config\.duration_min$/, "length"],
  [/^config\.(spreadsheet_id|spreadsheet_name|worksheet)$/, "sheet"],
  [/^config\.\w+_header$/, "columns"],
  [/^config\.(template|language|phone_number_id|body_params|recipient_param)$/, "message"],
  [/^config\.(fixed_amount_inr|amount_param|min_amount_inr|max_amount_inr)$/, "amount"],
  [/^config\.(url|method)$/, "address"],
  [/^params$|^config\.(body|query|columns|fields)$/, "what it sends"],
  [/^description$/, "when it is used"],
  [/^pre_call_message$/, "what your agent says"],
];

/** "hours and length": what differs here, in the owner's words. */
export function changedWords(keys: readonly string[], kind: string): string {
  // From a calendar to a sheet or back: all the rest follows from it.
  if (kind === "calendar" && keys.includes("provider")) return "where the free times are kept";
  const words = new Set<string>();
  for (const key of keys) {
    // Booking's instructions and what it asks the caller for are written from its hours and
    // length, so they are no change of their own.
    if (kind === "calendar" && /^(description|params|pre_call_message|config\.\w+_param)$/.test(key)) continue;
    words.add(CHANGED.find(([pattern]) => pattern.test(key))?.[1] ?? "settings");
  }
  const all = [...words];
  if (all.length <= 1) return all[0] ?? "settings";
  return `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}
