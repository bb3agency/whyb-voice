"use client";

import { addMonths, daysBetween, formatDateRange, formatMonth, startOfMonth, todayIST } from "@/components/arc/ist-dates";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Section } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount, formatINR, hasNonZeroDigit } from "@/components/ui";
import { useActivitySummary, type Summary, type SummaryRow } from "@/lib/api/analytics";
import type { Session } from "@/lib/api/client";
import { useOwnWords } from "@/lib/api/ownWords";
import { say } from "@/lib/words/say";

import { metricLabel } from "./analyticsFigures";

/** This month and the eleven before it. */
const MONTHS = 12;

/**
 * The months there is something to say of, the newest first. The one the account began in is a part
 * of a month and says its dates; a quiet month after it stays, as a row of zeroes.
 */
function monthsOf({ rows, began_on: began }: Summary): { row: SummaryRow; name: string }[] {
  return rows
    .filter((row) => began === null || row.to_date >= began)
    .map((row) => ({
      row,
      name: began !== null && began > row.from_date ? formatDateRange(began, row.to_date) : formatMonth(row.from_date),
    }))
    .reverse();
}

/** Calls, people and money for each month (`/v1/analytics/summary`), the same count as Performance. */
export function MonthByMonth({ session }: { session: Session }) {
  const today = todayIST();
  const days = daysBetween(addMonths(startOfMonth(today), 1 - MONTHS), today);
  const summary = useActivitySummary(session, { days, to: today, bucket: "month", testCalls: false });
  const people = metricLabel("leads", useOwnWords());
  const data = summary.data;
  // Before anything was counted there is no month to list, and a year of zeroes would say there was.
  const nothing = data && data.began_on === null && data.calls === 0 && data.leads === 0 && !hasNonZeroDigit(data.spent_inr ?? "");
  const columns: DataColumn<ReturnType<typeof monthsOf>[number]>[] = [
    { id: "month", header: say("Month"), cell: ({ name }) => name },
    { id: "calls", header: say("Calls"), align: "right", card: "half", cell: ({ row }) => formatCount(row.calls) },
    { id: "answered", header: say("Picked up"), align: "right", card: "half", cell: ({ row }) => formatCount(row.answered) },
    { id: "leads", header: people, align: "right", card: "half", cell: ({ row }) => formatCount(row.leads) },
    // Only for a reader the server sends it to: the column says ₹0 for nobody who may not see spend.
    ...(data?.spend_withheld === null
      ? [{ id: "spent", header: say("Spent"), align: "right" as const, card: "half" as const, cell: ({ row }: { row: SummaryRow }) => formatINR(row.spent_inr) }]
      : []),
  ];
  return (
    <Section panel title={say("Month by month")}>
      {summary.error ? (
        <ProblemNotice
          what={data ? say("These figures did not refresh.") : say("This did not load.")}
          error={summary.error}
          onRetry={() => void summary.refetch()}
        />
      ) : null}
      {!data ? (
        summary.error ? null : <Skeleton rows={3} label={say("Loading")} />
      ) : nothing ? (
        <p className="text-body text-ink-muted">{say("None in this period")}</p>
      ) : (
        <DataTable label={say("Month by month")} columns={columns} rows={monthsOf(data)} getRowId={({ row }) => row.from_date} />
      )}
    </Section>
  );
}
