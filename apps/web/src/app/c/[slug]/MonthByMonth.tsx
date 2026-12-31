"use client";

import { formatDateRange, formatMonth } from "@/components/arc/ist-dates";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { Section } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatCount, formatINR } from "@/components/ui";
import { useActivitySummary, type SummaryRow } from "@/lib/api/analytics";
import { useOwnWords } from "@/lib/api/ownWords";
import type { Session } from "@/lib/api/client";

import { metricLabel } from "./analyticsFigures";

/** A year of whole months, the newest first. The first month of an account is a part of one. */
const DAYS = 366;

function monthOf(row: SummaryRow): string {
  return row.from_date.endsWith("-01") ? formatMonth(row.from_date) : formatDateRange(row.from_date, row.to_date);
}

/** Calls, people and money for each month (`/v1/analytics/summary`), the same count as Performance. */
export function MonthByMonth({ session }: { session: Session }) {
  const summary = useActivitySummary(session, { days: DAYS, bucket: "month", testCalls: false });
  const people = metricLabel("leads", useOwnWords());
  const rows = (summary.data?.rows ?? []).filter((row) => row.calls > 0).reverse();
  const columns: DataColumn<SummaryRow>[] = [
    { id: "month", header: "Month", cell: monthOf },
    { id: "calls", header: "Calls", align: "right", card: "half", cell: (row) => formatCount(row.calls) },
    { id: "answered", header: "Picked up", align: "right", card: "half", cell: (row) => formatCount(row.answered) },
    { id: "leads", header: people, align: "right", card: "half", cell: (row) => formatCount(row.leads) },
    ...(summary.data?.spend_withheld === null
      ? [{ id: "spent", header: "Spent", align: "right" as const, card: "half" as const, cell: (row: SummaryRow) => formatINR(row.spent_inr) }]
      : []),
  ];
  return (
    <Section panel title="Month by month">
      {summary.error && !summary.data ? (
        <ProblemNotice what="Your months did not load." error={summary.error} onRetry={() => void summary.refetch()} />
      ) : !summary.data ? (
        <Skeleton rows={3} label="Loading your months" />
      ) : (
        <DataTable label="Month by month" columns={columns} rows={rows} getRowId={(row) => row.from_date} />
      )}
    </Section>
  );
}
