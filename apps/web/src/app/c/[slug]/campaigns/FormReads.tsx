"use client";

import type { FormFields } from "@/lib/api/linkedForms";

/** The most details of one person the agent is told (`campaigns/routes.MAX_CONTACT_CUSTOM_FIELDS`). */
const DETAILS = 10;
const NAMED = 4;

const listed = new Intl.ListFormat("en-IN", { type: "conjunction" });

/**
 * WHICH COLUMN IS WHICH: the phone, the name and "May we call?", as we read them, each changed by
 * choosing another. Everything else the form asks is a detail the agent knows.
 */
export function FormReads({
  columns,
  fields,
  onChange,
}: {
  columns: string[];
  fields: FormFields;
  onChange: (next: FormFields) => void;
}) {
  const split = Boolean(fields.first_name || fields.last_name) && !fields.name;
  const set = (key: keyof FormFields, column: string) => onChange({ ...fields, [key]: column || undefined });
  const others = columns.filter((column) => !Object.values(fields).includes(column)).slice(0, DETAILS);
  const told = others.length > NAMED ? [...others.slice(0, NAMED - 1), `${others.length - NAMED + 1} more`] : others;
  return (
    <>
      <div className="divide-y divide-line rounded-xl bg-app">
        <Read what="Phone" columns={columns} value={fields.phone} onChange={(column) => set("phone", column)} none="Choose one" />
        {split ? (
          <>
            <Read what="First name" columns={columns} value={fields.first_name} onChange={(column) => set("first_name", column)} />
            <Read what="Last name" columns={columns} value={fields.last_name} onChange={(column) => set("last_name", column)} />
          </>
        ) : (
          <Read what="Name" columns={columns} value={fields.name} onChange={(column) => set("name", column)} />
        )}
        <Read what="May we call?" columns={columns} value={fields.consent_field} onChange={(column) => set("consent_field", column)} />
      </div>
      {told.length > 0 ? (
        <p className="mt-2 text-meta text-ink-muted [overflow-wrap:anywhere]">The agent also knows their {listed.format(told)}.</p>
      ) : null}
    </>
  );
}

function Read({
  what,
  columns,
  value,
  onChange,
  none = "Not asked",
}: {
  what: string;
  columns: string[];
  value: string | undefined;
  onChange: (column: string) => void;
  none?: string;
}) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3 px-3.5">
      <span className="shrink-0 text-meta text-ink-muted">{what}</span>
      <select
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 max-w-[70%] rounded-md bg-transparent py-1 text-right text-body font-semibold text-ink [text-align-last:right] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <option value="">{none}</option>
        {/* One the form no longer has is still shown, or it would read as never chosen. */}
        {(value && !columns.includes(value) ? [value, ...columns] : columns).map((column) => (
          <option key={column} value={column}>
            {column}
          </option>
        ))}
      </select>
    </label>
  );
}
