"use client";

/** One of a few, as tiles side by side: a mark over a name. What the chosen one means is said once,
 *  under them. */

import type { ReactNode } from "react";

export interface PickTile<T extends string> {
  value: T;
  label: string;
  mark: ReactNode;
  hint?: string;
}

export function PickTiles<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: PickTile<T>[];
  onChange: (next: T) => void;
}) {
  const hint = options.find((each) => each.value === value)?.hint;
  return (
    <fieldset className="min-w-0">
      <legend className="text-body font-semibold text-ink">{legend}</legend>
      <div className="mt-2.5 grid auto-cols-fr grid-flow-col gap-2">
        {options.map((each) => (
          <label
            key={each.value}
            className="press flex cursor-pointer flex-col items-center gap-2 rounded-2xl bg-app px-2 py-3.5 text-center text-meta font-semibold text-ink-muted [overflow-wrap:anywhere] has-checked:bg-brand-soft has-checked:text-brand-strong has-checked:ring-2 has-checked:ring-brand-strong has-focus-visible:ring-2 has-focus-visible:ring-brand"
          >
            <input
              type="radio"
              name={name}
              value={each.value}
              checked={value === each.value}
              onChange={() => onChange(each.value)}
              className="sr-only"
            />
            {each.mark}
            {each.label}
          </label>
        ))}
      </div>
      {hint ? <p className="mt-2 text-meta text-ink-muted">{hint}</p> : null}
    </fieldset>
  );
}
