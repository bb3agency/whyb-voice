import { stageLabel } from "@/lib/goalStage";
import { capturedValue, leadNextStep, sourceLabel } from "@/lib/leadLabels";
import { lookup } from "@/lib/lookup";
import { type Lead, type LeadColumn, type LeadLens } from "@/lib/api/leads";
import { say, sayCount } from "@/lib/words/say";

import { narrowedBeyondStatus } from "./leadFilters";
import { STATUSES } from "./StatusSelect";

/**
 * THE TABLE'S ARITHMETIC AND ITS METRICS — the React-free half of the leads screen.
 *
 * UX-DOCTRINE §6: "Pull the arithmetic out of the JSX … it is the half a test can drive
 * without a render." One subject: how a cell is measured, styled and read. Extracted from
 * `page.tsx` unchanged.
 */

/**
 * The two controls a client touches most — move a lead's stage, reassign its owner — at
 * a size a thumb can hit.
 *
 * They were `px-1 py-0.5 text-xs`: 12px text in a 16px line box plus 2px each side, so
 * about a 20px-tall target, inside a table that scrolls sideways on a phone. That is
 * under WCAG 2.2 SC 2.5.8 Target Size (Minimum), which is 24×24 at Level AA. Both are
 * WRITES — a mis-tap on the status select changes a lead's stage, and `RowFailure` only
 * speaks after a FAILED write, never after a wrong one — so the cost of a near-miss here
 * is a lead in the wrong column that nobody knows moved.
 *
 * `touch:min-h-11` (44px on a coarse pointer) rather than the 24px the AA minimum would
 * accept, and rather than a flat `min-h-11`. Both halves of that are the repo's own
 * answer rather than a new one: 44px is the size every other tap target here uses, and
 * the `touch:` variant is `globals.css`'s `@media (pointer: coarse)` — a tap target is a
 * fact about the FINGER, not the viewport, so a mouse-driven console keeps its density
 * and a tablet gets the target. A second, flat spelling would have quietly restyled the
 * densest table in the product for every operator on a desktop.
 *
 * The visual compactness the small padding was buying is preserved by the transparent
 * border and background the class already carries — the control still reads as text until
 * it is hovered. `tests/responsive.test.ts` pins it.
 */
export const INLINE_EDIT =
  "touch:min-h-11 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm text-ink";

/**
 * Below 1024px the leads are a swipeable list, not a table (different markup, so a query):
 * beside the menu, five columns and the row's actions do not fit a tablet.
 */
export const LEADS_AS_LIST = "(max-width: 1023px)";

/**
 * Rows per request, named because the bulk bar has to talk about it.
 *
 * "All 100 leads on this page are selected" and "select all 1,240 matching these filters"
 * are two different actions, and the sentence that offers the second one has to say how
 * big the first is. A literal in two places is how those two numbers come to disagree.
 */
export const PAGE_SIZE = 100;

/** How many columns stand beside each other on a laptop without a sideways scroll. */
export const USUAL_COLUMNS = 5;

/**
 * What the header count is a count OF — read off the LENS, so it names every filter that
 * narrowed it.
 *
 * It used to take `status` and `search` and say "matching your search" for the second one
 * only, which meant a count narrowed by the owner chip or by a facet value was printed as
 * a bare "12 leads" beside a screen full of them: a statement about the account made from
 * a filtered subset (UX-DOCTRINE §52). The stage stays NAMED because the chip is the one
 * filter whose value is a word a client would recognise in this sentence; everything else
 * is "your filters", because listing five of them here would out-shout the number.
 *
 * `narrowedBeyondStatus` rather than a second boolean chain — one derivation, exhaustive
 * over `LeadLens` by type, shared with the empty state and the stage tally.
 */
export function scopeLabel(lens: LeadLens, total: number, nameOf: (stage: string) => string = stageLabel): string {
  // People, not leads: every row is a person called or calling, and a lead is only one who
  // showed interest (`crm/lead_definition`, L3-01). The stage by the business's own name.
  const stage = lens.status ? nameOf(lens.status) : null;
  const narrowed = narrowedBeyondStatus(lens);
  if (stage === null) {
    return narrowed ? sayCount(total, "person matching your filters", "people matching your filters") : sayCount(total, "person", "people");
  }
  return narrowed
    ? sayCount(total, "person at {stage} matching your filters", "people at {stage} matching your filters", { stage })
    : sayCount(total, "person at {stage}", "people at {stage}", { stage });
}

/**
 * WHY THE CSV EXPORT IS REFUSED, in one sentence, or `null` when it is not.
 *
 * One derivation for two renderings, which is what UX-DOCTRINE §4 asks for: the reason
 * goes on the control (`title`) *and* on the screen (`RestrictionNote`). It used to exist
 * only as a `title` on a DISABLED button — and a disabled `<button>` is not focusable and
 * fires no hover on touch, so the commonest refusal of the three (a question is in force)
 * reached a client as a button that did nothing, with no sentence anywhere on the screen.
 *
 * Order matters and is the order the button was already disabled in: a question refuses
 * the export even for an owner who holds the permission, so it is named first. `null` for
 * a permission answer that has NOT ARRIVED — "we do not know yet" is not a refusal, and a
 * note that flashed and retracted itself would be worse than the wait (§52).
 */
export function exportRefusal(
  askTerm: string,
  mayExport: boolean,
  exportReason: string | null,
): string | null {
  if (askTerm) {
    // A question ranks the best matches rather than selecting a complete set.
    return say("A question cannot be exported. Clear it first.");
  }
  if (!mayExport) return exportReason;
  return null;
}

/** A captured detail in the same words as the person's own page (`capturedValue`); "—" for none. */
export function cellValue(lead: Lead, { key, type }: { key: string; type?: LeadColumn["type"] }): string {
  // `lookup`, not `data[key]`: `data` arrives from JSON.parse and therefore inherits
  // Object.prototype, so an extraction field keyed `constructor` — a client's own field
  // name, which nothing on our side constrains — would print
  // `function Object() { [native code] }` into the cell (src/lib/lookup.ts).
  const data: Record<string, unknown> = lead.data ?? {};
  return capturedValue({ value: lookup(data, key), type }) ?? "—";
}

/** A column's name on screen. The server's label heads the CSV; here a stage is a "Stage", as it is
 *  on every other part of the console. */
export function columnName(column: Pick<LeadColumn, "key" | "kind" | "label">): string {
  return column.kind === "fixed" && column.key === "status" ? say("Stage") : column.label;
}

/** Per-column cell styling. A column's LOOK follows its kind, so a client who moves
 *  Phone to the end still gets tabular numerals and no wrapping there. */
export function cellClass(column: LeadColumn): string {
  switch (column.key) {
    case "name":
      // Wraps rather than nowrap: it is pinned on a phone, and a long name must not take
      // the whole screen.
      return "font-semibold text-ink";
    case "phone":
      return "whitespace-nowrap tabular-nums text-ink-muted";
    case "calls":
      return "tabular-nums text-ink-muted";
    default:
      return `text-ink-muted ${cellWidth(column) ? "" : "whitespace-nowrap"}`;
  }
}

/**
 * The least and the most a column of words may take. Between the two the browser gives each what
 * its longest words need: a width of its own on every column cut the last call's sentence on a
 * laptop while the name beside it had room to spare. Null for a column whose size is its content's
 * own (a number, a date, a control, a choice of a word or two), which never breaks.
 *
 * `usual` is five columns or fewer: from `xl` those fit beside each other, so their least is small.
 * More of them, or less room, scroll sideways whatever they take, so each takes what reads well.
 */
export function cellWidth(column: LeadColumn, usual = true): string | null {
  if (column.kind !== "fixed") {
    return column.type === "date" || column.type === "number" || column.type === "bool" ? null : "min-w-28 max-w-64";
  }
  switch (column.key) {
    case "name":
      return "min-w-36 max-w-56";
    case "next_step":
      return `min-w-40 max-w-56 ${usual ? "xl:min-w-28" : ""}`;
    case "last_call":
      return `min-w-60 max-w-120 ${usual ? "xl:min-w-32" : ""}`;
    default:
      return null;
  }
}

/**
 * What a column sorts by, and how. Stages sort in pipeline order rather than
 * alphabetically; counts as numbers; instants as instants; anything else as text.
 */
export function sortFor(
  column: LeadColumn,
): { value: (lead: Lead) => string | number | null | undefined; kind: "text" | "number" | "time"; first?: "asc" | "desc" } {
  switch (column.kind === "fixed" ? column.key : "") {
    case "name":
      return { value: (lead) => lead.name, kind: "text" };
    case "phone":
      return { value: (lead) => lead.phone_e164, kind: "text" };
    case "status":
      return { value: (lead) => STATUSES.indexOf(lead.status), kind: "number" };
    case "owner":
      return { value: (lead) => lead.assigned_to_name, kind: "text" };
    case "source":
      return { value: (lead) => sourceLabel(lead.source), kind: "text" };
    case "next_step":
      return { value: (lead) => leadNextStep(lead), kind: "text" };
    case "last_call":
      return { value: (lead) => lead.last_call_headline, kind: "text" };
    case "calls":
      return { value: (lead) => lead.call_count, kind: "number", first: "desc" };
    case "created_at":
      return { value: (lead) => lead.created_at, kind: "time", first: "desc" };
    case "updated_at":
      return { value: (lead) => lead.updated_at, kind: "time", first: "desc" };
    default:
      return {
        value: (lead) => {
          // A day sorts by its stored form, which is in date order; its words are not.
          const raw = lookup((lead.data ?? {}) as Record<string, unknown>, column.key);
          if (typeof raw === "number" || (column.type === "date" && typeof raw === "string")) return raw;
          const shown = cellValue(lead, column);
          return shown === "—" ? null : shown;
        },
        kind: "text",
      };
  }
}
