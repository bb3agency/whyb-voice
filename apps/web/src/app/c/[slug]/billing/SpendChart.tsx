"use client";

import type { UseQueryResult } from "@tanstack/react-query";

import { BarChart } from "@/components/arc/bar-chart";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { Metric, MetricRow } from "@/components/console/metric";
import { AgentName } from "@/components/console/agentMark";
import { Section } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  ProblemNotice,
  Skeleton,
  formatINR,
  hasNonZeroDigit,
} from "@/components/ui";
import {
  type AgentDailySpend,
  type SpendDay,
  type SpendSeries,
  type SpendWindowDays,
} from "@/lib/api/billingHistory";
import { say } from "@/lib/words/say";

const WINDOWS: SpendWindowDays[] = [7, 30, 90];

/** "2026-10-01" → "1 Oct", built and read in UTC so the day is the one the string names. */
function dayLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return at.toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
}

const AGENT_COLUMNS: DataColumn<AgentDailySpend>[] = [
  {
    id: "agent",
    get header() { return say("Agent"); },
    cell: (row) =>
      row.agent_name ? (
        <AgentName id={row.agent_id} name={row.agent_name} />
      ) : (
        <span className="text-ink-muted">{say("No agent")}</span>
      ),
    sort: { value: (row) => row.agent_name ?? "" },
  },
  {
    id: "calls_inr",
    get header() { return say("Spent on calls"); },
    align: "right",
    cell: (row) => <span className="tabular-nums">{formatINR(row.calls_inr)}</span>,
    sort: { value: (row) => row.calls_inr, kind: "decimal", first: "desc" },
  },
];

/**
 * What left the wallet each IST day, over a window the reader picks (D-655: 7 / 30 / 90
 * days are peer views of one series). Owner-only, like every figure behind `billing:read`:
 * the read is not even sent for a session that may not see it.
 */
export function SpendOverTime({
  series,
  days,
  onDays,
}: {
  /** Read by the row this stands in, which says so while folded when it did not load. */
  series: UseQueryResult<SpendSeries>;
  days: SpendWindowDays;
  onDays: (days: SpendWindowDays) => void;
}) {
  const data = series.data;
  return (
    <Section
      headingLevel={3}
      title={say("Spending")}
      info={
        <p>
          {say("Credit used each day (IST): calls, number rental, extra AI help and any correction. Credit you add is not shown.")}
        </p>
      }
      action={
        <SegmentedControl
          label={say("Spending period")}
          value={String(days)}
          onValueChange={(next) => onDays(Number(next) as SpendWindowDays)}
          options={WINDOWS.map((window) => ({ value: String(window), label: say("{window} days", { window }) }))}
        />
      }
    >
      {series.error ? (
        <ProblemNotice what={say("Your spending did not load.")} error={series.error} onRetry={() => void series.refetch()} />
      ) : !data ? (
        <Skeleton rows={4} label={say("Loading your spending")} />
      ) : !hasNonZeroDigit(data.spent_inr) ? (
        <EmptyState message={say("No spending in the last {days} days.", { days })} />
      ) : (
        <div className="space-y-5">
          {/* The total; the parts it is made of are a step smaller. */}
          <Metric label={say("Spent")} value={formatINR(data.spent_inr)} />
          <MetricRow className="gap-y-4 [&_.tabular-nums]:text-title">
            <Metric label={say("Calls")} value={formatINR(data.calls_inr)} />
            {hasNonZeroDigit(data.number_rental_inr) && (
              <Metric label={say("Phone number rental")} value={formatINR(data.number_rental_inr)} />
            )}
            {hasNonZeroDigit(data.ai_assist_inr) && (
              <Metric label={say("Extra AI help")} value={formatINR(data.ai_assist_inr)} />
            )}
            {hasNonZeroDigit(data.adjustments_inr) && (
              <Metric label={say("Corrections")} value={formatINR(data.adjustments_inr)} />
            )}
          </MetricRow>
          {data.days.length > 0 ? <DailyBars days={data.days} /> : null}
          {data.by_agent.length > 0 && (
            <DataTable
              label={say("Calls charged by agent, last {days} days", { days })}
              columns={AGENT_COLUMNS}
              rows={data.by_agent}
              getRowId={(row) => row.agent_id ?? "unattributed"}
              defaultSort={{ id: "calls_inr", direction: "desc" }}
            />
          )}
        </div>
      )}
    </Section>
  );
}

/**
 * What left the wallet each day. `Number()` sizes the bars only (the kit's chart rule);
 * the readout and the table print the server's string through `formatINR`. A negative day
 * draws as no bar rather than one below the baseline, which would be a second axis.
 */
function DailyBars({ days }: { days: SpendDay[] }) {
  return (
    <BarChart
      title={say("Spending by day (IST)")}
      hideTitle
      description={say("Rupees spent each day")}
      labelColumn={say("Day")}
      categories={days.map((day) => dayLabel(day.date))}
      series={[
        {
          label: say("Spent"),
          values: days.map((day) => Math.max(0, Number(day.spent_inr))),
          display: days.map((day) => formatINR(day.spent_inr)),
        },
      ]}
      height={160}
      empty={say("No spending in the last {n} days.", { n: days.length })}
    />
  );
}

