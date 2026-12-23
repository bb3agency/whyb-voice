"use client";

import { useId } from "react";

import { FIELD, FIELD_LABEL } from "@/components/ui";
import { clockRange } from "@/lib/clock";
import { DAYS, type Day, type DraftAnswer, type HoursAnswer } from "@/lib/firstRunQuestions";

import { FIRST } from "../../_ui/copy";
import { HeardAs } from "./HeardAs";

/** "Mon to Sat, 9am to 6pm", from the open days and the two times. */
export function hoursSummary(hours: HoursAnswer): string {
  const open = DAYS.filter((day) => !hours.closed.includes(day.id));
  if (open.length === 0) return "Closed every day";
  const runs: (typeof DAYS)[number][][] = [];
  for (const day of open) {
    const last = runs.at(-1);
    const previous = last?.at(-1);
    if (last && previous && DAYS.indexOf(previous) === DAYS.indexOf(day) - 1) last.push(day);
    else runs.push([day]);
  }
  const days =
    open.length === DAYS.length
      ? "Every day"
      : runs
          .map((run) =>
            run.length > 2 ? `${run[0]!.label} to ${run.at(-1)!.label}` : run.map((day) => day.label).join(", "),
          )
          .join(", ");
  const timed = hours.opens !== "" && hours.closes !== "";
  return timed ? `${days}, ${clockRange(hours.opens, hours.closes)}` : days;
}

const MINUTES_IN_DAY = 24 * 60;
/** Few businesses open before six, so the columns start there and the open hours fill them. */
const USUAL_START = 6 * 60;

function minutesOf(clock: string): number | null {
  const [hours, minutes] = clock.split(":").map(Number);
  return clock === "" || !Number.isFinite(hours) || !Number.isFinite(minutes) ? null : hours! * 60 + minutes!;
}

/** Where a day's open hours stand in its column, as percentages; a night that runs past midnight
 *  is two pieces, and hours still being typed are none. */
export function openBlocks(opens: string, closes: string): { top: number; height: number }[] {
  const from = minutesOf(opens);
  const to = minutesOf(closes);
  if (from === null || to === null) return [];
  const pieces = to > from ? [[from, to]] : [[0, to], [from, MINUTES_IN_DAY]];
  const start = to > from && from >= USUAL_START ? USUAL_START : 0;
  const span = MINUTES_IN_DAY - start;
  return pieces
    .filter(([a, b]) => b! > a!)
    .map(([a, b]) => ({ top: ((a! - start) / span) * 100, height: ((b! - a!) / span) * 100 }));
}

/**
 * OPENING HOURS as the week itself: a column a day, its open hours filled in, a press to close or
 * open it. The two times are the same for every open day, so they are asked once under it.
 */
export function HoursWeek({ answer, onChange }: { answer: DraftAnswer; onChange: (answer: DraftAnswer) => void }) {
  const opens = useId();
  const closes = useId();
  const hours = answer.hours;
  const setHours = (next: HoursAnswer) => onChange({ ...answer, hours: next });
  const toggleDay = (day: Day, open: boolean) =>
    setHours({
      ...hours,
      closed: open ? hours.closed.filter((closed) => closed !== day) : [...hours.closed, day],
    });
  const blocks = openBlocks(hours.opens, hours.closes);
  const shut = hours.closed.length === DAYS.length;
  return (
    <div className="max-w-xl space-y-5">
      <fieldset className="@container min-w-0">
        <legend className="text-meta text-ink-muted">
          <span className="sr-only">Open on. </span>Tap a day to close or open it.
        </legend>
        <div className="mt-2.5 grid grid-cols-7 gap-1 @md:gap-2">
          {DAYS.map((day) => {
            const open = !hours.closed.includes(day.id);
            return (
              <label
                key={day.id}
                className="press group flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2"
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={open}
                  onChange={(event) => toggleDay(day.id, event.target.checked)}
                />
                <span aria-hidden className={`text-meta ${open ? "font-semibold text-ink" : "text-ink-muted"}`}>
                  {day.label}
                </span>
                <span className="sr-only">{day.name}</span>
                <span
                  aria-hidden
                  className={`relative block h-24 w-full overflow-hidden rounded-md transition-colors duration-(--duration-fast) ${
                    open ? "bg-brand-soft group-hover:bg-brand/20" : "bg-surface-muted group-hover:bg-line"
                  }`}
                >
                  {open ? (
                    blocks.map((block) => (
                      <span
                        key={block.top}
                        className="absolute inset-x-0 rounded-[3px] bg-brand"
                        style={{ top: `${block.top}%`, height: `${block.height}%` }}
                      />
                    ))
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-meta text-ink-muted">
                      <span className="@md:hidden">Off</span>
                      <span className="hidden @md:inline">Closed</span>
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[9.5rem_9.5rem_minmax(0,1fr)]">
        <TimeField id={opens} label="Opens" value={hours.opens} onChange={(value) => setHours({ ...hours, opens: value })} />
        <TimeField id={closes} label="Closes" value={hours.closes} onChange={(value) => setHours({ ...hours, closes: value })} />
        <p className="text-meta text-ink-muted max-sm:col-span-2 sm:pb-1.5 sm:pl-1">{FIRST.hoursLater}</p>
      </div>
      <HeardAs label="Callers may hear" live>
        {shut ? null : "We are open "}
        <span className={shut ? undefined : "font-semibold"}>{hoursSummary(hours)}</span>
      </HeardAs>
    </div>
  );
}

function TimeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="time"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${FIELD} min-h-12 text-[16px]! font-semibold tabular-nums max-sm:px-2.5 sm:text-heading!`}
      />
    </div>
  );
}
