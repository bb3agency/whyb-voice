/**
 * WHEN AND HOW OFTEN A CAMPAIGN CALLS, drawn: its hours on the day it may call in, its days, its
 * tries and how many calls go out together. Each stands under its own words and only repeats them,
 * so all of it is hidden from a screen reader.
 */
import { Phone } from "lucide-react";

import { clockWords } from "@/lib/clock";

import { CALLING_DAYS, PLATFORM_WINDOW, minutesOf, type Weekday } from "./callingWindow";

const DAY_FROM = minutesOf(PLATFORM_WINDOW.start);
const DAY_TO = minutesOf(PLATFORM_WINDOW.end);
/** Where a time of day stands on the line, in percent of it. */
const placeOf = (minutes: number) => ((Math.min(DAY_TO, Math.max(DAY_FROM, minutes)) - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100;
/** Two times nearer than this, in percent, would print over each other on a phone. */
const APART = 17;

export function DayLine({ start, end }: { start: string; end: string }) {
  const [from, to] = [minutesOf(start), minutesOf(end)];
  const hours = Array.from({ length: Math.ceil((DAY_TO - DAY_FROM) / 60) }, (_, at) => DAY_FROM + at * 60);
  const own = [
    { at: placeOf(from), words: clockWords(start) },
    { at: placeOf(to), words: clockWords(end) },
  ];
  const edges = [
    { at: 0, words: clockWords(PLATFORM_WINDOW.start) },
    { at: 100, words: clockWords(PLATFORM_WINDOW.end) },
  ].filter((edge) => own.every((time) => Math.abs(time.at - edge.at) >= APART));
  // Short hours have no room for both ends; the words over the line say them.
  const named = own[1]!.at - own[0]!.at >= APART ? own : [];
  return (
    <div aria-hidden>
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
        {hours.map((hour) => {
          const [a, b] = [Math.max(from, hour), Math.min(to, hour + 60)];
          return (
            <span key={hour} className="relative flex-1 overflow-hidden rounded-[2px] bg-ink/[0.08]">
              {b > a ? (
                <span
                  data-calls
                  className="absolute inset-y-0 bg-brand"
                  style={{ left: `${((a - hour) / 60) * 100}%`, width: `${((b - a) / 60) * 100}%` }}
                />
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="relative mt-1.5 h-5 text-meta tabular-nums">
        {[...edges, ...named].map(({ at, words }) => (
          <span
            key={`${at}-${words}`}
            className={`absolute whitespace-nowrap ${named.some((time) => time.at === at) ? "font-semibold text-brand-strong dark:text-brand-bright" : "text-ink-muted"}`}
            style={{ left: `${at}%`, transform: `translateX(${at < 5 ? 0 : at > 95 ? -100 : -50}%)` }}
          >
            {words}
          </span>
        ))}
      </div>
    </div>
  );
}

/** `filled`: on a card of its place's own tint, where a soft green would be a second colour. */
export function WeekDots({ days, filled = false }: { days: readonly Weekday[]; filled?: boolean }) {
  const onLook = filled ? "bg-(--place) text-surface" : "bg-success-soft text-success";
  const offLook = filled ? "bg-surface text-ink-muted" : "border border-dashed border-line text-ink-faint";
  return (
    <div aria-hidden className="flex max-w-68 justify-between gap-1">
      {CALLING_DAYS.map((day) => {
        const on = days.includes(day.key);
        return (
          <span
            key={day.key}
            data-on={on || undefined}
            className={`grid size-7 place-items-center rounded-full text-meta font-semibold ${on ? onLook : offLook}`}
          >
            {day.short[0]}
          </span>
        );
      })}
    </div>
  );
}

/** The most tries drawn on one line; the rest are said by the number over it. */
const TRIES_DRAWN = 7;

export function TrySteps({ tries }: { tries: number }) {
  const drawn = Math.min(tries, TRIES_DRAWN);
  return (
    <div aria-hidden data-place="sunrise" className="flex items-center">
      {Array.from({ length: drawn }, (_, at) => (
        <span key={at} className="contents">
          {at > 0 ? <span className="h-0.5 max-w-16 flex-1 bg-(--place)/35" /> : null}
          <span
            className={`grid size-7.5 shrink-0 place-items-center rounded-full text-meta font-semibold tabular-nums ${at === 0 ? "bg-(--place) text-surface" : "bg-(--place-tint) text-(--place)"}`}
          >
            {at === drawn - 1 ? tries : at + 1}
          </span>
        </span>
      ))}
    </div>
  );
}

/** The most calls drawn one by one; the last place says how many more. */
const CALLS_DRAWN = 10;

export function CallsTogether({ calls }: { calls: number }) {
  const drawn = calls > CALLS_DRAWN ? CALLS_DRAWN - 1 : calls;
  const box = "grid size-7.5 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)";
  return (
    <div aria-hidden data-place="sea" className="grid grid-cols-[repeat(5,1.875rem)] gap-1.75">
      {Array.from({ length: drawn }, (_, at) => (
        <span key={at} className={box}>
          <Phone className="size-3.5" />
        </span>
      ))}
      {calls > drawn ? <span className={`${box} text-meta font-semibold tabular-nums`}>+{calls - drawn}</span> : null}
    </div>
  );
}
