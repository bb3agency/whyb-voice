"use client";

import { useEffect, useRef, useState } from "react";

import { TEXT_ACTION } from "@/components/console/section";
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

import { ALL_DAY, clockWords, secondOpeningProblem } from "@/lib/clock";

import { Field } from "./fields";

/** The two times are headed once above the week. On a phone a day is two lines: its name with
 *  Closed at the end, then the two times. */
const WEEK_COLUMNS = "sm:grid-cols-[9rem_1fr_1fr_5rem]";
/** The browser's clock button cuts the time short on a narrow phone, where a tap opens it anyway. */
const TIME = `${FIELD} max-sm:[&::-webkit-calendar-picker-indicator]:hidden`;
/** A day given one of its two times. */
export const ONE_TIME = "Give both times, or tick Closed.";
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
  // The days worked on here, each offered a second opening once it has its times. The first open
  // day always is; seven offers would stand in the way of a shop that opens once.
  const [touched, setTouched] = useState<ReadonlySet<Weekday>>(new Set());
  const problems = hoursProblems(draft);
  const timed = (row: DayDraft) => !row.closed && row.opens !== "" && row.closes !== "";
  const firstOpen = draft.business_hours.find(timed)?.day;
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
          ? { ...monday, day: row.day }
          : row,
      ),
    });
  };

  // A hotel or a hospital has no opening time to type, and hours are needed before calls.
  const neverCloses = () =>
    onChange({
      ...draft,
      business_hours: draft.business_hours.map((row) => ({ ...row, ...ALL_DAY, closed: false, again: null })),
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
          const marked = { "aria-invalid": true as const, "aria-describedby": problemId };
          const wrong = (value: string) => (problem && value === "" ? marked : {});
          const again = row.closed ? null : row.again;
          const overlaps = problem && again !== null && again.opens !== "" && again.closes !== "" && row.opens !== "" && row.closes !== "";
          const offered = again !== null || (timed(row) && (row.day === firstOpen || touched.has(row.day)));
          const lastCloses = again === null ? row.closes : again.closes;
          // "07:00" chosen for 7pm is kept as an opening that runs into the next morning, and callers
          // are told so. Midnight itself is an ordinary closing time.
          const overnight = !problem && timed(row) && lastCloses !== "" && lastCloses !== "00:00" && lastCloses <= row.opens;
          return (
            <li
              key={row.day}
              onFocus={() => setTouched((days) => (days.has(row.day) ? days : new Set(days).add(row.day)))}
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
              {again !== null ? (
                <>
                  <Field
                    id={profileFieldId(`business_hours.${row.day}.opens_again`)}
                    label={`${DAY_LABELS[row.day]}, opens again`}
                    labelClassName="sr-only"
                    className="sm:col-start-2"
                  >
                    {(props) => (
                      <input
                        {...props}
                        {...(overlaps ? marked : wrong(again.opens))}
                        type="time"
                        value={again.opens}
                        disabled={disabled}
                        onChange={(e) => setDay(row.day, { again: { ...again, opens: e.target.value } })}
                        className={TIME}
                      />
                    )}
                  </Field>
                  <Field
                    id={profileFieldId(`business_hours.${row.day}.closes_again`)}
                    label={`${DAY_LABELS[row.day]}, closes for the day`}
                    labelClassName="sr-only"
                  >
                    {(props) => (
                      <input
                        {...props}
                        {...wrong(again.closes)}
                        type="time"
                        value={again.closes}
                        disabled={disabled}
                        onChange={(e) => setDay(row.day, { again: { ...again, closes: e.target.value } })}
                        className={TIME}
                      />
                    )}
                  </Field>
                </>
              ) : null}
              {offered ? (
                <div className="col-span-full sm:col-start-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => setDay(row.day, { again: again === null ? { opens: "", closes: "" } : null })}
                    className={TEXT_ACTION}
                  >
                    {again === null ? "Add a second opening" : "Remove the second opening"}
                    <span className="sr-only"> on {DAY_LABELS[row.day]}</span>
                  </button>
                </div>
              ) : null}
              {problem ? (
                <div className="col-span-full sm:col-start-2">
                  <FieldMessage id={problemId}>{problem}</FieldMessage>
                </div>
              ) : null}
              {overnight ? (
                <p role="status" className="col-span-full text-meta text-ink sm:col-start-2">
                  Open past midnight, until {clockWords(lastCloses)} the next day.
                </p>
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

/** What is wrong with a day's times, by day: a save would be refused for it. */
export function hoursProblems(draft: ProfileDraft): Partial<Record<Weekday, string>> {
  const out: Partial<Record<Weekday, string>> = {};
  for (const row of draft.business_hours) {
    if (row.closed) continue;
    if ((row.opens === "") !== (row.closes === "")) {
      out[row.day] = ONE_TIME;
      continue;
    }
    const second = secondOpeningProblem(row);
    if (second !== null) out[row.day] = second;
  }
  return out;
}
