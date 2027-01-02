"use client";

/**
 * TIMES KEPT IN THE OWNER'S OWN SHEET (D-1427): which column says what, and what the agent can
 * offer from it now. One row is one time; a row with no name in it is free. Whose the others are
 * never reaches this screen: the server says only that a time is taken.
 */

import { useState } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_HINT, FIELD_LABEL, NoticeBox, ProblemNotice, Skeleton } from "@/components/ui";
import type { SheetTimes as Times } from "@/lib/api/actions";
import { clockAsTyped } from "@/lib/clock";
import { formatDayShort } from "@/lib/istTime";

import { SHEET_PARTS, type SheetColumns, type SheetPart } from "./jobs";

export const SHEET_PART_LABELS: Record<SheetPart, string> = {
  day: "Day",
  time: "Time",
  name: "Caller's name",
  phone: "Caller's number",
};
/** Days shown before the rest is asked for. */
const FIRST_DAYS = 3;
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" });

/** "2027-01-03" → "Sun 3 Jan". */
function dayLabel(day: string): string {
  return `${WEEKDAY.format(new Date(`${day}T12:00:00+05:30`))} ${formatDayShort(day)}`;
}

const timesWords = (n: number) => (n === 1 ? "1 time" : `${n} times`);

/** What the tab holds: its columns, then its times. */
export function SheetTimes({
  times,
  error,
  reading,
  columns,
  onColumns,
  onReadAgain,
}: {
  times: Times | undefined;
  error: unknown;
  reading: boolean;
  columns: SheetColumns;
  onColumns: (next: SheetColumns) => void;
  onReadAgain: () => void;
}) {
  if (!times) {
    return error ? <ProblemNotice error={error} onRetry={onReadAgain} /> : <Skeleton rows={4} label="Reading your sheet…" />;
  }
  if (times.headings.length === 0) {
    return (
      <NoticeBox tone="warn" title="The first row has no headings">
        <p>Write Day, Time, Name and Phone in row 1 of the tab.</p>
        <ReadAgain reading={reading} onClick={onReadAgain} />
      </NoticeBox>
    );
  }
  return (
    <>
      <SheetColumnRows headings={times.headings} value={columns} onChange={onColumns} />
      {error ? <ProblemNotice error={error} onRetry={onReadAgain} /> : null}
      {SHEET_PARTS.every((part) => columns[part]) ? <FreeTimes times={times} reading={reading} onReadAgain={onReadAgain} /> : null}
    </>
  );
}

function ReadAgain({ reading, onClick }: { reading: boolean; onClick: () => void }) {
  return (
    <button type="button" className={TEXT_ACTION} disabled={reading} onClick={onClick}>
      {reading ? "Reading…" : "Read again"}
    </button>
  );
}

function SheetColumnRows({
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
          <label key={part} className="block min-w-0">
            <span className={FIELD_LABEL}>{SHEET_PART_LABELS[part]}</span>
            <select
              className={FIELD}
              value={value[part]}
              onChange={(e) => onChange({ ...value, [part]: e.target.value })}
            >
              <option value="" disabled>
                Choose a column
              </option>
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

function FreeTimes({ times, reading, onReadAgain }: { times: Times; reading: boolean; onReadAgain: () => void }) {
  const [all, setAll] = useState(false);
  const { days, unread, unread_rows: unreadRows } = times;
  const shown = all ? days : days.slice(0, FIRST_DAYS);
  const more = days.length - FIRST_DAYS;
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-body font-semibold text-ink">{`Free now: ${timesWords(times.free)}`}</h3>
        <ReadAgain reading={reading} onClick={onReadAgain} />
      </div>
      {days.length === 0 ? (
        <p className="text-body text-ink-muted">No times to come in this tab.</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {shown.map((d) => (
            <li key={d.day} className="@container px-4 py-3">
              <div className="flex flex-col gap-2 @sm:flex-row @sm:items-start @sm:gap-4">
                <span className="w-24 shrink-0 text-body font-emphasis text-ink @sm:py-1">{dayLabel(d.day)}</span>
                <span className="flex flex-wrap gap-1.5">
                  {d.times.map((t, i) => (
                    <span
                      // Two rows at one time are two places.
                      key={`${t.at}-${i}`}
                      className={`rounded-full border px-2.5 py-1 text-meta tabular-nums ${
                        t.free
                          ? "border-brand/40 bg-brand/10 font-emphasis text-brand-strong dark:text-brand-bright"
                          : "border-line text-ink-muted line-through"
                      }`}
                    >
                      {clockAsTyped(t.at)}
                      {t.free ? null : <span className="sr-only"> taken</span>}
                    </span>
                  ))}
                </span>
              </div>
            </li>
          ))}
          {more > 0 ? (
            <li className="px-4 py-2.5">
              <button type="button" className={TEXT_ACTION} aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? "Show fewer days" : more === 1 ? "Show 1 more day" : `Show ${more} more days`}
              </button>
            </li>
          ) : null}
        </ul>
      )}
      {unreadRows > 0 ? (
        <NoticeBox tone="warn" title={unreadRows === 1 ? "1 row could not be read" : `${unreadRows} rows could not be read`}>
          <ul>
            {unread.map((u, i) => (
              <li key={u.row} className="[overflow-wrap:anywhere]">
                {u.holds ? `Row ${u.row}: \u201c${u.holds}\u201d.` : `Row ${u.row}.`}
                {/* Once is enough: every row wants the same. */}
                {i === 0 ? " Write a day and a time, like 5 Jan and 4:30 PM." : null}
              </li>
            ))}
          </ul>
        </NoticeBox>
      ) : null}
    </section>
  );
}
