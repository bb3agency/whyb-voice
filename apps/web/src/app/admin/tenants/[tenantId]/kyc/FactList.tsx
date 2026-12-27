import { Fact } from "@/components/ui";

/**
 * What is on file, as label/value pairs. Rows whose value is empty are left out rather than
 * printed as "—": these records grow field by field, and a column of dashes reads as a
 * form nobody filled in.
 */
export function FactList({ rows }: { rows: { label: string; value: string | null }[] }) {
  const shown = rows.filter((row) => row.value !== null && row.value !== "");
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
      {shown.map((row) => (
        <Fact key={row.label} label={row.label}>
          {row.value}
        </Fact>
      ))}
    </dl>
  );
}
