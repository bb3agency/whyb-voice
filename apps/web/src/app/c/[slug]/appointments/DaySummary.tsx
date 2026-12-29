"use client";

import type { CSSProperties } from "react";

import type { ISODate } from "@/components/arc/ist-dates";
import { formatCount } from "@/components/ui";
import type { AppointmentDay } from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { LIGHTS, lightGround } from "@/lib/light/palettes";
import { say, sayCount } from "@/lib/words/say";

import { dayInside, timeOf } from "./appointmentWords";

/** The day's own light, thinned: green beside the full place colour read as one bar. */
const COMING = `color-mix(in srgb, ${LIGHTS.sea[2]} 62%, var(--surface))`;

/** How the day stands: how many, who is next, and everyone's answer as one bar. */
export function DaySummary({ list, today, words }: { list: AppointmentDay; today: ISODate; words: OwnWords }) {
  const { counts, next } = list;
  const waiting = counts.total - counts.arrived - counts.coming - counts.needs_you - counts.not_asked;
  const parts = [
    { key: "arrived", n: counts.arrived, says: say("arrived"), colour: "bg-brand" },
    { key: "coming", n: counts.coming, says: say("coming"), colour: "bg-(--coming)" },
    { key: "needs", n: counts.needs_you, says: sayCount(counts.needs_you, "needs you", "need you"), colour: "bg-chart-warn" },
    // Asked, and no answer taken down yet: a call that will be tried again.
    { key: "waiting", n: waiting, says: say("no answer yet"), colour: "bg-ink-faint/50" },
    { key: "unasked", n: counts.not_asked, says: say("not asked yet"), colour: "bg-chart-neutral" },
  ].filter((part) => part.n > 0);
  const what = counts.total === 1 ? words.booking : words.bookings;
  const day = dayInside(list.day, today);
  return (
    <section
      aria-label={say("{bookings} {day}", { bookings: what, day })}
      data-place="sea"
      style={{ ...lightGround("sea"), "--coming": COMING } as CSSProperties}
      className="rounded-[1.375rem] p-2 sm:p-2.5"
    >
      <div className="rounded-[0.9375rem] bg-surface px-4 py-3.5">
        <div className="flex items-end gap-3">
          <p aria-hidden className="text-[2.875rem] leading-none font-semibold tracking-tight text-(--place) tabular-nums">
            {formatCount(counts.total)}
          </p>
          <div className="min-w-0">
            <h2 className="text-heading text-ink [overflow-wrap:anywhere]">
              <span className="sr-only">{formatCount(counts.total)}</span> {say("{bookings} {day}", { bookings: what, day })}
            </h2>
            {next ? (
              <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                {next.name ? say("Next: {who} at {time}", { who: next.name, time: timeOf(next.starts_at) }) : say("Next at {time}", { time: timeOf(next.starts_at) })}
              </p>
            ) : null}
          </div>
        </div>
        {parts.length > 0 ? (
          <div aria-hidden className="mt-3.5 flex h-3 gap-[3px] overflow-hidden rounded-full">
            {parts.map((part) => (
              <span key={part.key} className={`min-w-3 rounded-[0.25rem] ${part.colour}`} style={{ flexGrow: part.n, flexBasis: 0 }} />
            ))}
          </div>
        ) : null}
        <ul aria-label={say("How the day stands")} className="flex flex-wrap gap-x-4 gap-y-1 pt-2.5 text-body text-ink empty:hidden">
          {parts.map((part) => (
            <li key={part.key} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-2.5 rounded-[0.1875rem] ${part.colour}`} />
              <span>
                <span className="font-semibold tabular-nums">{formatCount(part.n)}</span> {part.says}
              </span>
            </li>
          ))}
          {/* Not a part of the bar: a cancelled one is no longer among the day's. */}
          {counts.cancelled > 0 ? (
            <li className="flex items-center gap-1.5 text-ink-muted">
              <span aria-hidden className="size-2.5 rounded-[0.1875rem] border border-ink-faint" />
              <span>
                <span className="font-semibold tabular-nums">{formatCount(counts.cancelled)}</span> {say("cancelled")}
              </span>
            </li>
          ) : null}
        </ul>
      </div>
    </section>
  );
}
