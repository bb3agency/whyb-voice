import { Plus } from "lucide-react";

import { Chip, Panel } from "./kit";

/**
 * The agent's capture list, as the console's editor draws it ("What it notes", the
 * type names from `agents/panels/extractionDraft.ts`, "Add a detail"), filled
 * with the education template from `whyb_shared/verticals.json`, for the hero's coaching centre.
 */
export function FieldListMock() {
  const fields = [
    { label: "Course", type: "Text", required: true },
    { label: "Class / year", type: "Text", required: false },
    { label: "Fee concern", type: "Yes / no", required: false },
    { label: "Demo booked", type: "Yes / no", required: false },
  ] as const;
  return (
    <Panel className="p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-ink">What it notes</span>
        <Chip>Coaching</Chip>
      </span>
      <span className="mt-3 flex flex-col gap-1.5">
        {fields.map(({ label, type, required }, i) => (
          <span
            key={label}
            className={`mk-rise mk-s${i + 1} flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2`}
          >
            <span className="min-w-0 flex-1 break-words text-[12px] font-emphasis text-ink">
              {label}
              {required && <span className="ml-1 text-brand-strong dark:text-brand-bright">*</span>}
            </span>
            <span className="shrink-0 text-[12px] text-ink-muted">{type}</span>
          </span>
        ))}
        <span className="flex items-center gap-2 rounded-lg border border-dashed border-ink/15 px-2.5 py-2 text-[12px] font-emphasis text-brand-strong dark:text-brand-bright">
          <Plus className="h-3.5 w-3.5" />
          Add a detail
        </span>
      </span>
    </Panel>
  );
}

