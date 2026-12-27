"use client";

import { TEXT_ACTION } from "@/components/console/section";
import { ModalDialog } from "@/components/modalDialog";
import { PRIMARY_BUTTON } from "@/components/ui";
import type { LeadColumn } from "@/lib/api/leads";
import { say } from "@/lib/words/say";

import { columnName } from "./leadsTable";

/**
 * Which columns this client is looking at — and, because the export takes the same
 * selection, which columns leave the building (SURFACES §2, "column chooser mirrored in
 * CSV export"). Opened from the page's ⋯ menu.
 *
 * Choosing any turns the one-line list into a table with those columns; "Back to one line each" takes the
 * choice away. The table behind follows each tick, so there is nothing to save.
 *
 * **Every control carries a persistent visible label.** Each checkbox is wrapped in a
 * `<label>` whose text is the column's own name, and the group carries a `<legend>` —
 * axe cannot see a placeholder or a title attribute, and neither can a person who has
 * turned the tooltip off.
 *
 * Clearing the last checkbox, or "Back to one line each", returns to `undefined` — no choice — rather than
 * an empty list.
 */
export function ColumnChooser({
  available,
  chosen,
  onChange,
  onClose,
  exportNote,
}: {
  available: LeadColumn[];
  /** The columns the list was read with: the client's choice, or the usual five. */
  chosen: string[] | undefined;
  onChange: (next: string[] | undefined) => void;
  onClose: () => void;
  /** What the CSV holds, in a sentence. */
  exportNote: string;
}) {
  const selected = chosen ?? available.map((c) => c.key);
  const toggle = (key: string) => {
    const next = selected.includes(key)
      ? selected.filter((k) => k !== key)
      : // Re-inserted in the REGISTRY's order rather than appended, so ticking a column
        // back on puts it where it was instead of at the end of the table.
        available.filter((c) => selected.includes(c.key) || c.key === key).map((c) => c.key);
    onChange(next.length ? next : undefined);
  };

  return (
    <ModalDialog
      title={say("Columns")}
      description={say("Shown here and in the CSV. The CSV holds {exportNote}", { exportNote })}
      onClose={onClose}
      actions={
        <button type="button" onClick={onClose} className={PRIMARY_BUTTON}>
          {say("Done")}
        </button>
      }
    >
      <fieldset className="mt-3">
        <legend className="sr-only">{say("Columns shown here and in the CSV")}</legend>
        {/* The names fade out at the foot while more of them wait below it. */}
        <div className="max-h-72 space-y-1 overflow-y-auto pb-4 [mask-image:linear-gradient(to_bottom,#000_calc(100%-1.5rem),transparent)]">
          {available.map((column) => (
            <label
              key={column.key}
              className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm text-ink hover:bg-ink/[0.04] touch:min-h-11"
            >
              <input type="checkbox" checked={selected.includes(column.key)} onChange={() => toggle(column.key)} />
              <span>{columnName(column)}</span>
            </label>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
          <button type="button" onClick={() => onChange(available.map((c) => c.key))} className={TEXT_ACTION}>
            {say("Show every column")}
          </button>
          <button type="button" onClick={() => onChange(undefined)} className={TEXT_ACTION}>
            {say("Back to one line each")}
          </button>
        </div>
      </fieldset>
    </ModalDialog>
  );
}
