/**
 * HOW A LEAD IS NAMED ON SCREEN — the words for its source, its stage's provenance and its
 * call count, and which name to show. React-free, so the leads table, the phone list and
 * the lead's own page read a lead the same way and a test drives it without a render.
 */

import { formatDateShort, isISODate } from "@/components/arc/ist-dates";
import { formatIST, formatPhone, istInputToInstant } from "@/components/ui";
import type { Lead } from "@/lib/api/leads";
import { plainWords, wordsFor } from "@/lib/plainWords";
import { say } from "@/lib/words/say";

/** Where a lead came from, in the owner's words (first-call review, F-7). */
const SOURCE_LABELS: Record<Lead["source"], string> = {
  get inbound_call() { return say("Incoming call"); },
  get outbound_call() { return say("Outgoing call"); },
  get test_call() { return say("Test call"); },
  get campaign() { return say("Campaign"); },
  get webhook() { return say("Website form"); },
  get manual() { return say("Added by your team"); },
  get customer_list() { return say("Your customer list"); },
};

/** An unknown source is shown as it came rather than dropped (`lookup`). */
export function sourceLabel(source: string): string {
  return wordsFor(SOURCE_LABELS, source);
}

/** The name a lead goes by: its name, or its number when nobody has given one. */
export function leadTitle(lead: Pick<Lead, "name" | "phone_e164">): string {
  return lead.name?.trim() || formatPhone(lead.phone_e164);
}

/** "Called 3 times" for a lead that has called more than once; nothing otherwise. */
export function calledTimes(callCount: number): string | null {
  return callCount > 1 ? say("Called {n} times", { n: callCount.toLocaleString("en-IN") }) : null;
}

/**
 * Who put the lead in its stage. The rules after a call never move a stage backwards and
 * never over a person's choice, so an owner needs to see which of the two they are
 * looking at before they trust it. Nothing for a lead still where it started: one from a form or a
 * list has had no call to set it.
 */
export function stageSetBy(setBy: Lead["status_set_by"], stage?: Lead["status"]): string | null {
  if (setBy === "person") return say("Set by your team");
  return stage === "new" ? null : say("Set after a call");
}

/**
 * What happens next for a lead: the soonest live call back when there is one, otherwise
 * the next step its last call suggested.
 */
export function leadNextStep(lead: Pick<Lead, "next_callback_at" | "next_step">): string | null {
  if (lead.next_callback_at) return say("Call back {nextCallbackAt}", { nextCallbackAt: formatIST(lead.next_callback_at) });
  return lead.next_step?.trim() || null;
}

/**
 * The columns a lead list shows before anyone chooses: who, what they want, what is next,
 * what the last call came to, and the stage. Business fields and the rest wait in the
 * column chooser. `need` is the core field `whyb_shared.lead_fields.NEED_KEY` names
 * (served as `LeadFieldsOut.need_key`).
 */
export const DEFAULT_LEAD_COLUMNS: readonly string[] = ["name", "need", "next_step", "last_call", "status"];

/** A captured value as words, or `null` when the caller did not say it ("Not said"). */
export function capturedValue(field: { value?: unknown; type?: string }): string | null {
  const { value } = field;
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? say("Yes") : say("No");
  // A choice stored in its key form ("site_visit") is read as words (L3-11); a choice
  // written as words is shown as written.
  if (field.type === "enum" && typeof value === "string" && /^[a-z0-9]+(_[a-z0-9]+)+$/.test(value)) {
    return plainWords(value);
  }
  if (Array.isArray(value)) {
    return value.map((part) => capturedValue({ value: part, type: field.type })).filter(Boolean).join(", ") || null;
  }
  if (typeof value === "string") return dateWords(value) ?? value;
  if (typeof value === "object") return objectWords(value as Record<string, unknown>);
  return String(value);
}

const WALL_CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * A day or an instant in the form it is stored ("2026-12-19") as a person reads it ("19 Dec
 * 2026"); `null` for anything else. A time with no zone is what the caller said, so it is India time.
 */
function dateWords(value: string): string | null {
  if (isISODate(value)) return formatDateShort(value);
  const at = WALL_CLOCK.test(value) ? istInputToInstant(value) : INSTANT.test(value) ? value : null;
  return at === null || Number.isNaN(Date.parse(at)) ? null : formatIST(at, { year: true });
}

/** A detail captured as several parts ("Date: 4 Dec · Time: 5 pm"), never as JSON. */
function objectWords(value: Record<string, unknown>): string | null {
  const parts = Object.entries(value)
    .filter(([, part]) => part !== null && part !== undefined && part !== "")
    .map(([key, part]) => `${plainWords(key)}: ${capturedValue({ value: part }) ?? ""}`);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * What the caller asked for in a choice detail when none of its choices fitted (D-889), or a
 * number detail told a range, in quotes because they are the caller's words; `null` when there
 * is none.
 */
export function unlistedWords(field: { value?: unknown; unlisted?: string | null }): string | null {
  if (capturedValue(field) !== null || !field.unlisted) return null;
  return `“${field.unlisted}”`;
}

/**
 * Whether a detail with no value belongs under "Not mentioned": one the call's job asks
 * for (its "What it notes", D-1028) that nobody gave. The core details (name, what they
 * want, a call-back time, another number, notes) are noted when the person happens to say
 * them; no script asks for them, so on a call that never came to them their absence is not
 * a gap (23 Nov 2026 call review).
 */
export function expectedButUnsaid(field: { core: boolean; current: boolean }, said: string | null): boolean {
  return field.current && !field.core && said === null;
}

/** The note beside an unlisted answer to a choice; a range beside a number needs none. */
export function unlistedNote(field: { value?: unknown; type?: string; unlisted?: string | null }): string | null {
  return field.type === "enum" && unlistedWords(field) ? say("Not one of the choices") : null;
}
