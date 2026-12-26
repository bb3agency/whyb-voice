"use client";

import { History } from "lucide-react";

import { lastCallWords } from "@/app/admin/lastCall";
import { FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { RowBody, RowValue } from "@/components/console/rowValue";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { formatCount, formatIST } from "@/components/ui";
import type { MaintenanceWindow } from "@/lib/api/maintenance";

import { StatePill, stateCopy } from "./windowState";

const COLUMNS: DataColumn<MaintenanceWindow>[] = [
  {
    id: "state",
    header: "State",
    cell: (row) => (
      <div className="flex flex-col items-start gap-1">
        <StatePill tone={stateCopy(row.state).tone}>{stateCopy(row.state).label}</StatePill>
        {row.forced && <span className="text-meta text-ink-muted">Closed at the deadline</span>}
      </div>
    ),
  },
  {
    id: "when",
    header: "When",
    sort: { value: (row) => row.starts_at, kind: "time", first: "desc" },
    cell: (row) => (
      <span className="inline-block tabular-nums text-ink">
        <span className="whitespace-nowrap">{formatIST(row.starts_at, { year: true })}</span>
        <span className="block whitespace-nowrap text-ink-muted">to {formatIST(row.ends_at, { year: true })}</span>
      </span>
    ),
  },
  {
    id: "reason",
    header: "What clients were told",
    // Free operator text, wrapped rather than truncated: it is what clients were told, and a
    // title holding the rest is unreadable on a phone, which has no hover.
    cell: (row) => (
      <span className="block max-w-md text-ink-muted [overflow-wrap:anywhere] [text-wrap:pretty]">
        {row.reason}
      </span>
    ),
  },
];

export function WindowHistory({ history }: { history: MaintenanceWindow[] }) {
  const last = history.map((row) => row.starts_at).sort().at(-1);
  return (
    <FoldSection
      id="maintenance-history"
      title="Recent windows"
      tone="results"
      icon={History}
      value={
        <RowValue>
          {last === undefined ? "None yet" : `${formatCount(history.length)}, last ${lastCallWords(last)}`}
        </RowValue>
      }
    >
      {history.length === 0 ? (
        <EmptyState align="start" message="No windows yet. Called-off windows are listed here too." />
      ) : (
        <RowBody>
          <DataTable
            rows={history}
            columns={COLUMNS}
            getRowId={(row) => row.id}
            label="Recent maintenance windows"
            // Its last row brings room of its own, as a table ending any panel does.
            className="-mb-2"
          />
        </RowBody>
      )}
    </FoldSection>
  );
}
