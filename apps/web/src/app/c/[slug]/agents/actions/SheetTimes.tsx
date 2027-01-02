"use client";

/**
 * TIMES KEPT IN THE OWNER'S OWN SHEET: which column says what, and what the agent can offer from
 * it now. One row is one time; a row with no name in it is free.
 */

import { useState } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox } from "@/components/ui";

/** What each column is for, in the order an owner reads their sheet. */
export const SHEET_PARTS = [
  { key: "day", label: "Day" },
  { key: "time", label: "Time" },
  { key: "name", label: "Caller's name" },
  { key: "phone", label: "Caller's number" },
] as const;

export type SheetPart = (typeof SHEET_PARTS)[number]["key"];
export type SheetColumns = Record<SheetPart, string>;

export interface SheetDay {
  /** "Sun 3 Jan" */
  day: string;
  times: { time: string; free: boolean }[];
}

export function SheetColumnRows({
  headings,
  value,
  onChange,
}: {
  headings: readonly string[];
  value: SheetColumns;
  onChange: (next: SheetColumns) => void;
}) {
  return (
    <section>
      <h3 className="text-body font-semibold text-ink">Your columns</h3>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-4">
        {SHEET_PARTS.map((part) => (
          <label key={part.key} className="block min-w-0">
            <span className={FIELD_LABEL}>{part.label}</span>
            <select
              className={FIELD}
              value={value[part.key]}
              onChange={(e) => onChange({ ...value, [part.key]: e.target.value })}
            >
              <option value="">Choose a column</option>
              {headings.map((heading) => (
                <option key={heading} value={heading}>
                  {heading}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className={FIELD_HINT}>A time with no name beside it is free.</p>
    </section>
  );
}

export function FreeTimes({
  days,
  unread = [],
  onReadAgain,
}: {
  days: readonly SheetDay[];
  /** Rows whose day or time we could not read, as the sheet has them. */
  unread?: readonly { row: number; holds: string }[];
  onReadAgain: () => void;
}) {
  const [all, setAll] = useState(false);
  const free = days.reduce((n, d) => n + d.times.filter((t) => t.free).length, 0);
  const shown = all ? days : days.slice(0, 3);
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-body font-semibold text-ink">{`Free now: ${free} times`}</h3>
        <button type="button" className={TEXT_ACTION} onClick={onReadAgain}>
          Read again
        </button>
      </div>
      <ul className="divide-y divide-line rounded-card border border-line bg-surface">
        {shown.map((d) => (
          <li key={d.day} className="@container px-4 py-3">
            <div className="flex flex-col gap-2 @sm:flex-row @sm:items-start @sm:gap-4">
              <span className="w-24 shrink-0 text-body font-emphasis text-ink @sm:py-1">{d.day}</span>
              <span className="flex flex-wrap gap-1.5">
                {d.times.map((t) => (
                  <span
                    key={t.time}
                    className={`rounded-full border px-2.5 py-1 text-meta tabular-nums ${
                      t.free
                        ? "border-brand/40 bg-brand/10 font-emphasis text-brand-strong dark:text-brand-bright"
                        : "border-line text-ink-muted line-through"
                    }`}
                  >
                    {t.time}
                    {t.free ? null : <span className="sr-only"> taken</span>}
                  </span>
                ))}
              </span>
            </div>
          </li>
        ))}
        {days.length > 3 ? (
          <li className="px-4 py-2.5">
            <button type="button" className={TEXT_ACTION} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer days" : `Show ${days.length - 3} more days`}
            </button>
          </li>
        ) : null}
      </ul>
      {unread.length > 0 ? (
        <NoticeBox tone="warn" title={unread.length === 1 ? "1 row could not be read" : `${unread.length} rows could not be read`}>
          <ul>
            {unread.map((u) => (
              <li key={u.row}>{`Row ${u.row}: “${u.holds}”. Write a day and a time, like 5 Jan and 4:30 PM.`}</li>
            ))}
          </ul>
        </NoticeBox>
      ) : null}
    </section>
  );
}
