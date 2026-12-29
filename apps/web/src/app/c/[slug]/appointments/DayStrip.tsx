"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { Calendar } from "@/components/arc/calendar";
import { addDays, type ISODate } from "@/components/arc/ist-dates";
import { Popover } from "@/components/arc/popover";
import { formatCount } from "@/components/ui";
import type { AppointmentDays } from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { say } from "@/lib/words/say";

import { dayFirst } from "./appointmentWords";

/** Today and the days a desk is asked about, with room for More on the narrowest phone. */
export const STRIP_DAYS = 5;

const CELL =
  "press relative flex min-w-0 flex-col items-center rounded-card border py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:py-2";
const FACE = {
  on: "border-transparent bg-action text-on-action",
  off: "border-line bg-surface text-ink hover:border-(--button-line-hover)",
} as const;

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" });
const weekday = (day: ISODate) => WEEKDAY.format(new Date(`${day}T12:00:00+05:30`));

/** The next few days side by side, and any other behind More. */
export function DayStrip({
  today,
  day,
  counts,
  words,
  onPick,
}: {
  today: ISODate;
  day: ISODate;
  /** What stands on each day; undefined until it is read. */
  counts: AppointmentDays["days"] | undefined;
  words: OwnWords;
  onPick: (day: ISODate) => void;
}) {
  const [open, setOpen] = useState(false);
  const days = Array.from({ length: STRIP_DAYS }, (_, at) => addDays(today, at));
  const other = days.includes(day) ? null : day;
  return (
    <div role="group" aria-label={say("Which day")} className="grid grid-cols-6 gap-1.5 sm:gap-2">
      {days.map((each) => {
        const on = each === day;
        const held = counts?.find((one) => one.day === each);
        const waiting = !on && (held?.needs_you ?? 0) > 0;
        return (
          <button key={each} type="button" aria-pressed={on} onClick={() => onPick(each)} className={`${CELL} ${on ? FACE.on : FACE.off}`}>
            <span className={`text-meta ${on ? "" : "text-ink-muted"}`}>{each === today ? say("Today") : weekday(each)}</span>
            <span className="text-heading leading-snug tabular-nums">{Number(each.slice(8))}</span>
            {held ? (
              <span className="sr-only">
                {say("{n} {bookings}", { n: formatCount(held.total), bookings: held.total === 1 ? words.booking : words.bookings })}
                {waiting ? `, ${say("{n} need you", { n: formatCount(held.needs_you) })}` : ""}
              </span>
            ) : null}
            {waiting ? <span aria-hidden className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-chart-warn ring-2 ring-app" /> : null}
          </button>
        );
      })}
      <Popover
        label={say("Choose a day")}
        open={open}
        onOpenChange={setOpen}
        align="end"
        className="w-[min(20rem,calc(100vw-1rem))]"
        trigger={
          <button type="button" className={`${CELL} ${other ? FACE.on : FACE.off}`}>
            <span className={`text-meta ${other ? "" : "text-ink-muted"}`}>{other ? weekday(other) : say("More")}</span>
            {other ? (
              <span className="max-w-full truncate px-0.5 text-heading leading-snug tabular-nums">
                {Number(other.slice(8))}
                <span className="sr-only">{` ${dayFirst(other, today)}`}</span>
              </span>
            ) : (
              <ChevronRight aria-hidden strokeWidth={2.5} className="my-1 size-4" />
            )}
          </button>
        }
      >
        <Calendar
          label={words.Bookings}
          selected={day}
          focusOnMount
          onSelect={(picked) => {
            onPick(picked);
            setOpen(false);
          }}
        />
      </Popover>
    </div>
  );
}
