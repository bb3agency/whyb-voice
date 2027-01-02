"use client";

import { compareDates, formatDateLong, monthGrid, weekdayNames, type ISODate } from "@/components/arc/ist-dates";
import type { Appointment, AppointmentSpan } from "@/lib/api/appointments";
import { say } from "@/lib/words/say";

import { dayOf, timeParts, whoOf } from "../appointmentWords";
import { LOOKS, lookOf, type Look } from "./blocks";

/** How many of a day's bookings its box names. */
const NAMED = 3;

/** The weeks that hold a day of this month: four to six. */
export const weeksOf = (month: ISODate): ISODate[][] => monthGrid(month).filter((week) => week.some((day) => sameMonth(day, month)));
const sameMonth = (a: ISODate, b: ISODate) => a.slice(0, 7) === b.slice(0, 7);

/** A month at a glance. On a phone a day shows its colours alone, and the one pressed is listed under it. */
export function MonthGrid({
  span,
  month,
  today,
  onDay,
}: {
  span: AppointmentSpan;
  /** The day looked at, whose month this is. */
  month: ISODate;
  today: ISODate;
  onDay: (day: ISODate) => void;
}) {
  const byDay = new Map<ISODate, Appointment[]>();
  for (const item of span.items) byDay.set(dayOf(item.starts_at), [...(byDay.get(dayOf(item.starts_at)) ?? []), item]);
  return (
    <div data-place="sea" className="overflow-hidden rounded-card border border-line bg-surface">
      <div aria-hidden className="grid grid-cols-7 border-b border-line">
        {weekdayNames().map((name) => (
          <span key={name} className="py-2 text-center text-meta text-ink-muted">
            <span className="sm:hidden">{name.slice(0, 1)}</span>
            <span className="max-sm:hidden">{name}</span>
          </span>
        ))}
      </div>
      {weeksOf(month).map((week) => (
        <div key={week[0]} className="grid grid-cols-7 border-b border-line last:border-b-0">
          {week.map((day) => {
            const items = byDay.get(day) ?? [];
            const about = span.days.find((one) => one.day === day);
            const held = about ? about.total + about.cancelled : 0;
            const looks = [...new Set(items.map(lookOf))].filter((look): look is Exclude<Look, "cancelled"> => look !== "cancelled");
            const on = compareDates(day, month) === 0;
            const inside = sameMonth(day, month);
            return (
              <button
                key={day}
                type="button"
                aria-label={say("{day}, {n} booked", { day: formatDateLong(day), n: about?.total ?? 0 })}
                aria-pressed={on}
                onClick={() => onDay(day)}
                className={`press flex min-w-0 flex-col justify-start border-l border-line px-1 py-1.5 text-left first:border-l-0 hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-inset max-sm:min-h-14 max-sm:items-center sm:min-h-[7.25rem] sm:px-1.5 ${
                  about?.closed ? "bg-ink/[0.035]" : ""
                }`}
              >
                <span
                  className={`grid size-7 place-items-center rounded-full text-body tabular-nums ${
                    day === today
                      ? "bg-action font-semibold text-on-action"
                      : `${inside ? "text-ink" : "text-ink-faint"} ${on ? "font-semibold ring-2 ring-brand sm:ring-0" : ""}`
                  }`}
                >
                  {Number(day.slice(8))}
                </span>
                <span className={`mt-1 flex gap-1 sm:hidden ${inside ? "" : "opacity-50"}`}>
                  {looks.map((look) => (
                    <span key={look} className={`size-1.5 rounded-full ${LOOKS[look].bar}`} />
                  ))}
                </span>
                <span className={`mt-1 w-full space-y-0.5 max-sm:hidden ${inside ? "" : "opacity-50"}`}>
                  {items.slice(0, NAMED).map((item) => (
                    <span key={item.id} className={`flex items-center gap-1 overflow-hidden rounded px-1 py-px text-meta leading-snug ${LOOKS[lookOf(item)].block}`}>
                      <span className="shrink-0 tabular-nums">{timeParts(item.starts_at)[0]}</span>
                      <span className="truncate font-emphasis">{whoOf(item)}</span>
                    </span>
                  ))}
                  {held > NAMED ? <span className="block px-1 text-meta font-semibold text-ink-muted">{say("+{rest} more", { rest: held - Math.min(NAMED, items.length) })}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
