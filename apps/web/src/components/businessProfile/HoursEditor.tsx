"use client";

import { useEffect, useRef, useState } from "react";

import { FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_LABEL, SECONDARY_BUTTON_SM } from "@/components/ui";
import {
  DAYS,
  DAY_LABELS,
  profileFieldId,
  type DayDraft,
  type ProfileDraft,
  type Weekday,
} from "@/lib/api/businessProfile";

import { ALL_DAY } from "@/lib/clock";

import { Field } from "./fields";

/** The two times are headed once above the week. On a phone a day is two lines: its name with
 *  Closed at the end, then the two times. */
const WEEK_COLUMNS = "sm:grid-cols-[9rem_1fr_1fr_5rem]";
/** The browser's clock button cuts the time short on a narrow phone, where a tap opens it anyway. */
const TIME = `${FIELD} max-sm:[&::-webkit-calendar-picker-indicator]:hidden`;
const WEEKDAYS: readonly Weekday[] = ["tue", "wed", "thu", "fri"];

/**
 * The week as a fixed grid. A day left blank is NOT ANSWERED; ticking Closed is an answer.
 * The agent says "we are closed on Sunday" for the second and nothing for the first.
 */
export function HoursEditor({
  draft,
  onChange,
  disabled,
  error,
}: {
  draft: ProfileDraft;
  onChange: (next: ProfileDraft) => void;
  disabled: boolean;
  /** The server's word on the whole week. */
  error?: string;
}) {
  // A day with one time is unfinished, not wrong, until the person has gone on from it.
  const [left, setLeft] = useState<ReadonlySet<Weekday>>(new Set());
  const problems = hoursProblems(draft);
  const list = useRef<HTMLUListElement>(null);

  // A save asked for with a day unfinished marks it and goes to its empty box.
  useEffect(() => {
    const form = list.current?.closest("form");
    if (!form) return;
    const mark = () => {
      setLeft(new Set(DAYS));
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    };
    form.addEventListener("submit", mark);
    return () => form.removeEventListener("submit", mark);
  }, []);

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

  // A hotel or a hospital has no opening time to type, and hours are needed before calls.
  const neverCloses = () =>
    onChange({
      ...draft,
      business_hours: draft.business_hours.map((row) => ({ ...row, ...ALL_DAY, closed: false })),
    });

  return (
    <div className="space-y-2">
      <div aria-hidden className={`grid grid-cols-2 gap-2 ${WEEK_COLUMNS} ${FIELD_LABEL}`}>
        <span className="sm:col-start-2">Opens</span>
        <span>Closes</span>
      </div>
      <ul ref={list} className="divide-y divide-line">
        {draft.business_hours.map((row) => {
          const answered = row.closed || (row.opens !== "" && row.closes !== "");
          const problem = left.has(row.day) ? problems[row.day] : undefined;
          const problemId = profileFieldId(`business_hours.${row.day}.error`);
          /** Only the box still empty is the wrong one. */
          const wrong = (value: string) =>
            problem && value === "" ? { "aria-invalid": true as const, "aria-describedby": problemId } : {};
          return (
            <li
              key={row.day}
              onBlur={(event) => {
                // Only on the way to another day: gone to a button, the message would push that
                // button from under the press. A save marks every day itself.
                const to = event.relatedTarget;
                if (event.currentTarget.contains(to) || !list.current?.contains(to)) return;
                setLeft((days) => new Set(days).add(row.day));
              }}
              className={`grid grid-cols-2 items-start gap-x-2 gap-y-1 py-2.5 sm:gap-y-2 ${WEEK_COLUMNS}`}
            >
              <p className="flex min-h-8 items-center gap-2 text-body font-semibold text-ink sm:mt-1 sm:min-h-9 touch:min-h-11">
                {DAY_LABELS[row.day]}
                {!answered && <span className="whitespace-nowrap text-meta font-normal text-ink-faint">Not set</span>}
              </p>
              <Field id={profileFieldId(`business_hours.${row.day}.opens`)} label={`${DAY_LABELS[row.day]}, opens`} labelClassName="sr-only">
                {(props) => (
                  <input
                    {...props}
                    {...wrong(row.opens)}
                    type="time"
                    value={row.opens}
                    disabled={row.closed || disabled}
                    onChange={(e) => setDay(row.day, { opens: e.target.value })}
                    className={TIME}
                  />
                )}
              </Field>
              <Field id={profileFieldId(`business_hours.${row.day}.closes`)} label={`${DAY_LABELS[row.day]}, closes`} labelClassName="sr-only">
                {(props) => (
                  <input
                    {...props}
                    {...wrong(row.closes)}
                    type="time"
                    value={row.closes}
                    disabled={row.closed || disabled}
                    onChange={(e) => setDay(row.day, { closes: e.target.value })}
                    className={TIME}
                  />
                )}
              </Field>
              <label className="flex min-h-8 items-center gap-2 text-body text-ink-muted max-sm:col-start-2 max-sm:row-start-1 max-sm:justify-self-end sm:mt-1 sm:min-h-9 touch:min-h-11">
                <input
                  id={profileFieldId(`business_hours.${row.day}.closed`)}
                  type="checkbox"
                  checked={row.closed}
                  disabled={disabled}
                  onChange={(e) => setDay(row.day, { closed: e.target.checked })}
                />
                <span>
                  Closed<span className="sr-only"> on {DAY_LABELS[row.day]}</span>
                </span>
              </label>
              {problem ? (
                <div className="col-span-full sm:col-start-2">
                  <FieldMessage id={problemId}>{problem}</FieldMessage>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? <FieldMessage id={profileFieldId("business_hours.error")}>{error}</FieldMessage> : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" onClick={() => copyMonday(WEEKDAYS)} disabled={disabled} className={SECONDARY_BUTTON_SM}>
          Copy Monday to Tuesday–Friday
        </button>
        <button type="button" onClick={() => copyMonday(DAYS)} disabled={disabled} className={SECONDARY_BUTTON_SM}>
          Copy Monday to every day
        </button>
        <button type="button" onClick={neverCloses} disabled={disabled} className={SECONDARY_BUTTON_SM}>
          Open 24 hours, every day
        </button>
      </div>
    </div>
  );
}

/** A day that has one of its two times, by day: a save would be refused for it. */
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
