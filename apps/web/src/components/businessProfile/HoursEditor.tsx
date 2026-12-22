"use client";

import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL } from "@/components/ui";
import {
  DAYS,
  DAY_LABELS,
  profileFieldId,
  type DayDraft,
  type ProfileDraft,
  type Weekday,
} from "@/lib/api/businessProfile";

import { Field, TICK_BOX } from "./fields";

/** From `sm` the two times are headed once above the week; on a phone each day names its own. */
const WEEK_COLUMNS = "sm:grid-cols-[9rem_1fr_1fr_5rem]";
const DAY_LABEL = `${FIELD_LABEL} sm:sr-only`;
const WEEKDAYS: readonly Weekday[] = ["tue", "wed", "thu", "fri"];

/**
 * The week as a fixed grid. A day left blank is NOT ANSWERED; ticking Closed is an answer.
 * The agent says "we are closed on Sunday" for the second and nothing for the first.
 */
export function HoursEditor({
  draft,
  onChange,
  disabled,
  errorAt,
}: {
  draft: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  disabled: boolean;
  errorAt: (path: string) => string | undefined;
}) {
  const setDay = (day: Weekday, change: Partial<DayDraft>) =>
    onChange({
      ...draft,
      business_hours: draft.business_hours.map((row) => (row.day === day ? { ...row, ...change } : row)),
    });

  const copyMonday = (to: readonly Weekday[]) => {
    const monday = draft.business_hours.find((row) => row.day === "mon");
    if (!monday) return;
    onChange({
      ...draft,
      business_hours: draft.business_hours.map((row) =>
        to.includes(row.day)
          ? { ...row, opens: monday.opens, closes: monday.closes, closed: monday.closed }
          : row,
      ),
    });
  };

  return (
    <div className="space-y-2">
      <div aria-hidden className={`hidden gap-2 sm:grid ${WEEK_COLUMNS} ${FIELD_LABEL}`}>
        <span className="col-start-2">Opens</span>
        <span>Closes</span>
      </div>
      <ul className="divide-y divide-line">
        {draft.business_hours.map((row) => {
          const answered = row.closed || (row.opens !== "" && row.closes !== "");
          return (
            <li key={row.day} className={`grid grid-cols-2 items-end gap-2 py-2.5 sm:items-center ${WEEK_COLUMNS}`}>
              <p className="col-span-2 flex items-center gap-2 text-body font-semibold text-ink sm:col-span-1">
                {DAY_LABELS[row.day]}
                {!answered && <span className="whitespace-nowrap text-meta font-normal text-ink-faint">Not set</span>}
              </p>
              <Field id={profileFieldId(`business_hours.${row.day}.opens`)} label="Opens" labelClassName={DAY_LABEL} error={errorAt(row.day)}>
                {(props) => (
                  <input
                    {...props}
                    type="time"
                    value={row.opens}
                    disabled={row.closed || disabled}
                    onChange={(e) => setDay(row.day, { opens: e.target.value })}
                    className={FIELD}
                  />
                )}
              </Field>
              <Field id={profileFieldId(`business_hours.${row.day}.closes`)} label="Closes" labelClassName={DAY_LABEL}>
                {(props) => (
                  <input
                    {...props}
                    type="time"
                    value={row.closes}
                    disabled={row.closed || disabled}
                    onChange={(e) => setDay(row.day, { closes: e.target.value })}
                    className={FIELD}
                  />
                )}
              </Field>
              <label className="col-span-2 flex items-center gap-2 text-body text-ink-muted sm:col-span-1 touch:min-h-11">
                <input
                  id={profileFieldId(`business_hours.${row.day}.closed`)}
                  type="checkbox"
                  className={TICK_BOX}
                  checked={row.closed}
                  disabled={disabled}
                  onChange={(e) => setDay(row.day, { closed: e.target.checked })}
                />
                Closed
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-x-5">
        <button type="button" onClick={() => copyMonday(WEEKDAYS)} disabled={disabled} className={TEXT_ACTION}>
          Copy Monday to Tuesday–Friday
        </button>
        <button type="button" onClick={() => copyMonday(DAYS)} disabled={disabled} className={TEXT_ACTION}>
          Copy Monday to every day
        </button>
      </div>
    </div>
  );
}

/** A day that is neither closed nor has both times, by day — the reason a save would be
 *  refused, said before it is sent. */
export function hoursProblems(draft: ProfileDraft): Partial<Record<Weekday, string>> {
  const out: Partial<Record<Weekday, string>> = {};
  for (const row of draft.business_hours) {
    if (row.closed) continue;
    if ((row.opens === "") !== (row.closes === "")) {
      out[row.day] = "Give both times, or tick Closed.";
    }
  }
  return out;
}
