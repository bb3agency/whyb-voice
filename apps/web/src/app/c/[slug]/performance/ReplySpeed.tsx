"use client";

import { Gauge } from "lucide-react";

import { ChartFrame, usePlotWidth } from "@/components/arc/chart-core";
import { addDays } from "@/components/arc/ist-dates";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice, Skeleton, formatCount, formatCountOf } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  ALL_LANGUAGES,
  secondsText,
  speedLanguageName,
  useReplySpeed,
  type ReplySpeed as ReplySpeedData,
  type WeekSpeed,
} from "@/lib/api/proof";
import { formatDayOfAxis, formatDaysOfAxis } from "@/lib/istTime";

import { CardInfo, Headline, NotFiltered } from "./PerformanceCharts";

export const SPEED_COPY = {
  title: "Reply speed",
  usual: "The usual wait before your agent speaks",
  none: "No call was timed in these dates.",
  tooFew: "Too few calls to say how long the slowest waited.",
  failed: "Your answer times did not load.",
  stale: "Your answer times did not refresh.",
  loading: "Loading how fast your agent answered",
} as const;

/** Nothing to measure, wherever a figure would stand in the table. */
const NONE = "—";

/** "1.6 seconds", from the same figure the table says as "1.6 s". */
const secondsWords = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;

/** The dates as one, whatever the language. */
const wholeOf = (speed: ReplySpeedData | undefined) => speed?.whole.find((row) => row.language === ALL_LANGUAGES);

/**
 * HOW FAST YOUR AGENT ANSWERED IN THE DATES CHOSEN (D-944, D-1412). The wait is from the caller
 * finishing to the first word of the answer, measured by the voice platform on each call; the server
 * takes the usual wait and the slow one (one wait in ten) over the dates as one, which is the
 * headline, and per IST week, which is the line. Test calls are always left out and the page's
 * filters do not reach it, so it says how many calls were timed and never how many there were or how
 * many were answered: those stand on the tiles above, counted another way.
 */
export function ReplySpeed({ session, days, to, narrowed }: { session: Session; days: number; to: string; narrowed: boolean }) {
  const speed = useReplySpeed(session, { days, to });
  const current = wholeOf(speed.data);
  return (
    <TintCard
      icon={Gauge}
      place="garden"
      title={SPEED_COPY.title}
      info={
        <CardInfo name={SPEED_COPY.title}>
          <p>
            From the caller stopping to the agent&apos;s first word, on the calls in these dates that were timed. Usual: the middle
            call. A week with no timed call is a gap in the line. Test calls are left out.
          </p>
        </CardInfo>
      }
      end={narrowed ? <NotFiltered /> : null}
    >
      {/* A failed refresh keeps the figures it had, under the notice. */}
      {speed.error ? (
        <div className="mt-4">
          <ProblemNotice what={speed.data ? SPEED_COPY.stale : SPEED_COPY.failed} error={speed.error} onRetry={() => void speed.refetch()} />
        </div>
      ) : null}
      {!speed.data ? (
        speed.error ? null : (
          <div className="mt-4">
            <Skeleton rows={4} label={SPEED_COPY.loading} />
          </div>
        )
      ) : current?.reply_typical_ms == null ? (
        <p className="mt-4 text-body text-ink-muted">{SPEED_COPY.none}</p>
      ) : (
        <>
          <Headline under={SPEED_COPY.usual}>{secondsWords(current.reply_typical_ms)}</Headline>
          <Weeks speed={speed.data} from={addDays(to, -(days - 1))} to={to} />
          <Languages speed={speed.data} />
          <p className="mt-auto pt-3.5 text-body text-ink">
            {current.reply_slow_ms == null ? (
              SPEED_COPY.tooFew
            ) : (
              <>
                1 call in 10 waited longer than <span className="font-semibold whitespace-nowrap tabular-nums">{secondsWords(current.reply_slow_ms)}</span>
              </>
            )}
            <span className="block text-meta text-ink-muted">{formatCountOf(current.calls_measured, "call")} timed</span>
          </p>
        </>
      )}
    </TintCard>
  );
}

function Languages({ speed }: { speed: ReplySpeedData }) {
  const languages = speed.whole.filter((row) => row.language !== ALL_LANGUAGES);
  if (languages.length < 2) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-meta text-ink-muted">
      {languages.map((row) => (
        <li key={row.language}>
          {speedLanguageName(row.language)}: {secondsText(row.reply_typical_ms) ?? "not measured"}
        </li>
      ))}
    </ul>
  );
}

const HEIGHT = 64;
/** Two names nearer than this, in percent of the line, would print over each other on a phone. */
const APART = 33;

/** The days of a week that are inside the dates chosen: the first and the last are cut to them. */
function daysOf(week: WeekSpeed, from: string, to: string): [string, string] {
  const last = addDays(week.week_start, 6);
  return [week.week_start < from ? from : week.week_start, last > to ? to : last];
}

/** The usual wait of each week that has one. Every week of the dates keeps its place, so a week with
 *  nothing timed is a gap: its neighbours are joined by dots only, and no point is drawn for it. */
function Weeks({ speed, from, to }: { speed: ReplySpeedData; from: string; to: string }) {
  const { ref, width } = usePlotWidth();
  const weeks = speed.weeks.filter((week) => week.language === ALL_LANGUAGES);
  const timed = weeks.flatMap((week, at) =>
    week.reply_typical_ms == null ? [] : [{ at, ms: week.reply_typical_ms, place: (at / Math.max(1, weeks.length - 1)) * 100, day: daysOf(week, from, to)[0] }],
  );
  const waits = timed.map((point) => point.ms);
  const [low, high] = [Math.min(...waits), Math.max(...waits)];
  const x = (place: number) => 6 + (place / 100) * (width - 12);
  const y = (ms: number) => (high === low ? HEIGHT / 2 : 8 + (1 - (ms - low) / (high - low)) * (HEIGHT - 16));
  const [first, last] = [timed[0], timed[timed.length - 1]];
  const apart = (a: typeof first, b: typeof first) => a !== undefined && b !== undefined && b.place - a.place >= APART;
  // The newest is always named, the oldest where there is room, and one between them where it is alone.
  const named = timed.filter(
    (point) => point === last || (point === first && apart(first, last)) || (timed.length === 3 && apart(first, point) && apart(point, last)),
  );
  return (
    <ChartFrame
      className="mt-3 [--surface:var(--place-tint)]"
      title={`${SPEED_COPY.title}, week by week`}
      hideTitle
      height={HEIGHT}
      isEmpty={false}
      table={{
        columns: ["Week", "Calls timed", "Usual wait", "Slow wait"],
        rows: [...weeks]
          .reverse()
          .map((week) => [
            formatDaysOfAxis(...daysOf(week, from, to)),
            formatCount(week.calls_measured),
            secondsText(week.reply_typical_ms) ?? NONE,
            secondsText(week.reply_slow_ms) ?? NONE,
          ]),
      }}
    >
      {/* One week is the figure above, and a line needs two. */}
      {timed.length > 1 ? (
        <div ref={ref}>
          <svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} className="block max-w-full">
            {timed.slice(1).map((point, i) => {
              const before = timed[i]!;
              const gap = point.at - before.at > 1;
              return (
                <line
                  key={point.at}
                  data-gap={gap || undefined}
                  x1={x(before.place)}
                  y1={y(before.ms)}
                  x2={x(point.place)}
                  y2={y(point.ms)}
                  stroke="var(--place)"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  {...(gap ? { strokeDasharray: "1 7", opacity: 0.6 } : {})}
                />
              );
            })}
            {timed.map((point) => (
              <circle key={point.at} cx={x(point.place)} cy={y(point.ms)} r={timed.length > 20 ? 3 : 5} fill="var(--place)" />
            ))}
          </svg>
          <div className="relative mt-1 h-5 text-meta tabular-nums text-ink-muted">
            {named.map((point) => (
              <span
                key={point.at}
                className="absolute whitespace-nowrap"
                style={{ left: `${point.place}%`, transform: `translateX(${point.place < 15 ? 0 : point.place > 85 ? -100 : -50}%)` }}
              >
                {secondsText(point.ms)}, {formatDayOfAxis(point.day)}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </ChartFrame>
  );
}
