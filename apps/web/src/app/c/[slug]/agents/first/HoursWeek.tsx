"use client";

import { useId } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { PART, STAGE_FIELD } from "@/components/onboarding/stage";
import { FIELD } from "@/components/ui";
import { openTimes, openWords, type TypedOpenings } from "@/lib/clock";
import { DAYS, type Day, type DraftAnswer, type HoursAnswer } from "@/lib/firstRunQuestions";

import { FIRST } from "../../_ui/copy";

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
  // A second opening still being typed is not said yet.
  const again = hours.again?.opens && hours.again.closes ? hours.again : null;
  return timed ? `${days}, ${openWords(openTimes({ ...hours, again }))}` : days;
}

/** The open hours as the agent will say them. */
export function hoursSaid(summary: string): string {
  return summary.startsWith("Closed") ? `We are ${summary.toLowerCase()}.` : `We are open ${summary.replace(/^Every/, "every")}.`;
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
export function openBlocks({ opens, closes, again }: TypedOpenings): { top: number; height: number }[] {
  const pieces = [{ opens, closes }, ...(again ? [again] : [])].flatMap((opening) => {
    const from = minutesOf(opening.opens);
    const to = minutesOf(opening.closes);
    if (from === null || to === null) return [];
    return to > from ? [[from, to]] : [[0, to], [from, MINUTES_IN_DAY]];
  });
  const start = pieces.every(([from]) => from! >= USUAL_START) ? USUAL_START : 0;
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
  const opensAgain = useId();
  const closesAgain = useId();
  const hours = answer.hours;
  const setHours = (next: HoursAnswer) => onChange({ ...answer, hours: next });
  const toggleDay = (day: Day, open: boolean) =>
    setHours({
      ...hours,
      closed: open ? hours.closed.filter((closed) => closed !== day) : [...hours.closed, day],
    });
  const again = hours.again;
  const blocks = openBlocks(hours);
  return (
    <div className="space-y-7">
      <fieldset className="@container min-w-0">
        <legend className="text-base leading-6 text-ink-muted">
          <span className="sr-only">Open on. </span>Tap a day to close or open it.
        </legend>
        <div className="mt-4 grid grid-cols-7 gap-1.5 @md:gap-2">
          {DAYS.map((day) => {
            const open = !hours.closed.includes(day.id);
            return (
              <label
                key={day.id}
                className="press group flex min-w-0 cursor-pointer flex-col-reverse items-center gap-2 rounded-xl has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2"
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={open}
                  onChange={(event) => toggleDay(day.id, event.target.checked)}
                />
                <span aria-hidden className={`text-sm leading-5 ${open ? "font-emphasis text-ink" : "text-ink-muted"}`}>
                  {day.label}
                </span>
                <span className="sr-only">{day.name}</span>
                <span
                  aria-hidden
                  className={`relative block h-32 w-full overflow-hidden rounded-xl transition-colors duration-(--duration-fast) ${
                    open ? "bg-brand-soft group-hover:bg-brand/20" : "bg-surface-muted group-hover:bg-line"
                  }`}
                >
                  {open ? (
                    blocks.map((block) => (
                      <span
                        key={block.top}
                        className="absolute inset-x-1 rounded-lg bg-brand transition-[top,height] duration-(--duration-base) ease-out motion-reduce:transition-none"
                        style={{ top: `${block.top}%`, height: `${block.height}%` }}
                      />
                    ))
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-sm text-ink-muted">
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
      <div className="grid max-w-sm grid-cols-2 gap-3 max-[22rem]:grid-cols-1">
        <TimeField id={opens} label="Opens" value={hours.opens} onChange={(value) => setHours({ ...hours, opens: value })} />
        <TimeField id={closes} label="Closes" value={hours.closes} onChange={(value) => setHours({ ...hours, closes: value })} />
        {again ? (
          <>
            <TimeField
              id={opensAgain}
              label="Opens again"
              value={again.opens}
              onChange={(value) => setHours({ ...hours, again: { ...again, opens: value } })}
            />
            <TimeField
              id={closesAgain}
              label="Closes"
              value={again.closes}
              onChange={(value) => setHours({ ...hours, again: { ...again, closes: value } })}
            />
          </>
        ) : null}
        <p className="col-span-full">
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => setHours({ ...hours, again: again ? null : { opens: "", closes: "" } })}
          >
            {again ? "Remove the second opening" : "Add a second opening"}
          </button>
        </p>
        <p className="col-span-full text-sm leading-5 text-ink-muted">{FIRST.hoursLater}</p>
      </div>
      {/* Seen on the agent's card beside the step; read out here, where the hours are changed. */}
      <p aria-live="polite" className="sr-only">
        Callers may hear: {hoursSaid(hoursSummary(hours))}
      </p>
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
      <label htmlFor={id} className={`block ${PART}`}>
        {label}
      </label>
      <input
        id={id}
        type="time"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${FIELD} mt-2 ${STAGE_FIELD} tabular-nums max-sm:px-4!`}
      />
    </div>
  );
}
