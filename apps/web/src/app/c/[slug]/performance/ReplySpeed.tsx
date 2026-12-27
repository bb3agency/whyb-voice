"use client";

import { Gauge } from "lucide-react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Metric } from "@/components/console/metric";
import { ProblemNotice, Skeleton, formatCount, formatDuration } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  ALL_LANGUAGES,
  percentText,
  secondsText,
  speedLanguageName,
  useReplySpeed,
  type WeekSpeed,
} from "@/lib/api/proof";

import { istDayLabel } from "../analyticsFigures";
import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

const WEEKS = 4;
/** Nothing to measure, wherever a figure would stand: words at a figure's size read as a result. */
const NONE = "—";

const COLUMNS: DataColumn<WeekSpeed>[] = [
  { id: "week", header: "Week of", cell: (row) => istDayLabel(row.week_start) },
  {
    id: "calls",
    header: "Calls",
    align: "right",
    card: "half",
    cell: (row) => <span className="tabular-nums">{formatCount(row.calls)}</span>,
  },
  {
    id: "answered",
    header: "Answered",
    align: "right",
    card: "half",
    cell: (row) => percentText(row.answered_share) ?? NONE,
  },
  {
    id: "typical",
    header: "Usual wait",
    align: "right",
    card: "half",
    cell: (row) => secondsText(row.reply_typical_ms) ?? NONE,
  },
  {
    id: "slow",
    header: "Slow wait",
    align: "right",
    card: "half",
    hideBelow: "sm",
    cell: (row) => secondsText(row.reply_slow_ms) ?? NONE,
  },
  {
    id: "length",
    header: "Average call",
    align: "right",
    hideBelow: "md",
    cell: (row) => (row.average_call_s == null ? NONE : formatDuration(Math.round(row.average_call_s))),
  },
];

/**
 * HOW FAST YOUR AGENT ANSWERED THIS WEEK (D-944). The wait is from the caller finishing to
 * the first word of the answer, measured by the voice platform on each call; the server
 * takes the usual wait and the slow one (one wait in ten) per IST week. The current week is
 * the headline, the last four weeks the table, each language underneath. Test calls are left
 * out. A week the platform did not time shows a dash, never 0.
 */
export function ReplySpeed({ session }: { session: Session }) {
  const speed = useReplySpeed(session, WEEKS);
  const totals = speed.data?.weeks.filter((week) => week.language === ALL_LANGUAGES) ?? [];
  const usual = secondsText(totals[totals.length - 1]?.reply_typical_ms ?? null);

  return (
    <FoldSection
      id="performance-reply-speed"
      title="Reply speed"
      tone="agent"
      icon={Gauge}
      value={
        <RowValue chip={speed.data && speed.error ? "Did not refresh" : null}>
          {speed.data ? (usual ? `Usually ${usual} this week` : "Not measured this week") : speed.error ? NOT_LOADED() : null}
        </RowValue>
      }
      info={
        <p>
          The last four weeks, whatever dates are chosen above. From the caller stopping to
          the agent&apos;s first word. Usual: a typical call.
          Slow: the slowest call in ten, once enough are timed.
          A dash: too few calls to say. Test calls left out.
        </p>
      }
    >
      <p className="mb-3 text-meta text-ink-muted">How fast your agent answered. Last 4 weeks, not the dates above.</p>
      {/* A failed refresh keeps the weeks it had, under the notice. */}
      {speed.error ? <ProblemNotice what={speed.data ? "Your answer times did not refresh." : "Your answer times did not load."} error={speed.error} onRetry={() => void speed.refetch()} /> : null}
      {!speed.data ? (
        speed.error ? null :
        <Skeleton rows={3} label="Loading how fast your agent answered" />
      ) : (
        <ReplySpeedBody weeks={speed.data.weeks} />
      )}
    </FoldSection>
  );
}

function ReplySpeedBody({ weeks }: { weeks: WeekSpeed[] }) {
  const totals = weeks.filter((w) => w.language === ALL_LANGUAGES);
  const current = totals[totals.length - 1];
  if (!current || totals.every((w) => w.calls === 0)) {
    return <p className="text-body text-ink-muted">No calls in the last four weeks.</p>;
  }
  const languages = weeks.filter(
    (w) => w.language !== ALL_LANGUAGES && w.week_start === current.week_start,
  );
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <Metric
          label="Usual wait this week"
          value={secondsText(current.reply_typical_ms) ?? NONE}
          hint={`${formatCount(current.calls_measured)} ${current.calls_measured === 1 ? "call" : "calls"} timed`}
        />
        <Metric
          label="Slow wait this week"
          value={secondsText(current.reply_slow_ms) ?? NONE}
          hint={current.reply_slow_ms == null ? "Too few calls" : "1 call in 10 waited longer"}
        />
        <Metric
          label="Answered"
          value={percentText(current.answered_share) ?? NONE}
          hint={`${formatCount(current.answered)} of ${formatCount(current.calls)} calls`}
        />
        <Metric
          label="Average call"
          value={current.average_call_s == null ? NONE : formatDuration(Math.round(current.average_call_s))}
        />
      </div>
      {languages.length > 1 && (
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-meta text-ink-muted">
          {languages.map((w) => (
            <li key={w.language}>
              {speedLanguageName(w.language)}: {secondsText(w.reply_typical_ms) ?? "not measured"}
            </li>
          ))}
        </ul>
      )}
      <DataTable
        label="How fast your agent answered, by week"
        columns={COLUMNS}
        rows={[...totals].reverse()}
        getRowId={(row) => row.week_start}
      />
    </div>
  );
}
