"use client";

import { formatCount } from "@/components/ui";

/**
 * A row of counted figures: the number large, its noun small under it. A `<dl>` because
 * each is one key and one value; `flex-col-reverse` puts the number on top while the DOM
 * keeps `dt` before `dd`, as a description list requires. Used where a sentence of counts
 * ("3 calls, 12 transcript turns and 1 CRM record") used to be, so the figures scan. The
 * numbers share one line however many lines a noun takes.
 */
export function CountChips({ counts }: { counts: [label: string, value: number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      {counts.map(([label, value]) => (
        <div key={label} className="flex flex-col-reverse justify-end">
          <dt className="text-meta text-ink-muted">{label}</dt>
          <dd className="text-[1.125rem] font-semibold tabular-nums text-ink">{formatCount(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
