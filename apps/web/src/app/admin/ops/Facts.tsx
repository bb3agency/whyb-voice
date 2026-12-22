import type { ReactNode } from "react";

/**
 * What is on record, name first: one label width for every panel, so the values of lists that
 * follow each other start on one line. On a phone each value stands under its name. A row whose
 * value is null, undefined or empty is left out.
 */
export function Facts({
  rows,
  className = "",
}: {
  rows: readonly (readonly [name: string, value: ReactNode])[];
  className?: string;
}) {
  return (
    <dl
      className={`grid grid-cols-1 gap-x-4 gap-y-1.5 text-meta max-sm:[&>dt:not(:first-child)]:mt-1 max-sm:[&>dt]:-mb-1.5 sm:grid-cols-[11rem_minmax(0,1fr)] ${className}`}
    >
      {rows.map(([name, value]) =>
        value === null || value === undefined || value === "" ? null : (
          <FactRow key={name} name={name} value={value} />
        ),
      )}
    </dl>
  );
}

function FactRow({ name, value }: { name: string; value: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{name}</dt>
      <dd className="min-w-0 break-words text-ink">{value}</dd>
    </>
  );
}
