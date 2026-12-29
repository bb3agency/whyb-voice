"use client";

import Link from "next/link";
import { X } from "lucide-react";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { Section } from "@/components/console/section";
import { withMonth } from "@/components/monthField";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatDecimal, formatIST } from "@/components/ui";
import { currentISTMonth } from "@/lib/api/invoice";
import { useDearestCalls, type CallSpan, type DearCall } from "@/lib/api/costPerMinute";

import { KIND_NAME, rupees, shortDay } from "./costWords";

const num = "whitespace-nowrap tabular-nums";

const COLUMNS: DataColumn<DearCall>[] = [
  {
    id: "client",
    header: "Client",
    width: "grow",
    cell: (call) => (
      <Link
        href={withMonth(`/admin/tenants/${call.tenant_id}/spend`, currentISTMonth(new Date(call.ended_at)))}
        className="rounded-sm font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        {call.client}
      </Link>
    ),
  },
  { id: "when", header: "When", width: "fit", cell: (call) => <span className={num}>{formatIST(call.ended_at)}</span> },
  { id: "voice", header: "Voice", width: "fit", cell: (call) => KIND_NAME[call.voice] },
  { id: "minutes", header: "Minutes", align: "right", width: "fit", cell: (call) => <span className={num}>{formatDecimal(call.minutes)}</span> },
  { id: "cost", header: "Cost", align: "right", width: "fit", cell: (call) => <span className={num}>{rupees(call.inr)}</span> },
  {
    id: "per-minute",
    header: "A minute",
    align: "right",
    width: "fit",
    cell: (call) => <span className={`${num} font-semibold`}>{rupees(call.inr_per_min)}</span>,
  },
];

/** The calls behind a figure, the dearest minute first. Each line opens that client's spend. */
export function DearestCalls({ span, onClose }: { span: CallSpan; onClose: () => void }) {
  const calls = useDearestCalls(span);
  const rows = calls.data?.calls;
  return (
    <Section
      panel
      title="Calls that cost most for each minute"
      description={`${KIND_NAME[span.voice]}, ${shortDay(span.start)} to ${shortDay(span.end)}`}
      action={
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onClose}>
          <X aria-hidden className="size-4" />
          Close
        </button>
      }
    >
      {calls.error ? (
        <ProblemNotice error={calls.error} what="The calls did not load." onRetry={() => void calls.refetch()} />
      ) : !rows ? (
        <Skeleton rows={4} label="Looking through every client's calls" />
      ) : rows.length === 0 ? (
        <EmptyState message="No calls in these days." />
      ) : (
        <DataTable rows={rows} columns={COLUMNS} getRowId={(call) => call.call_id} label="Calls that cost most for each minute" />
      )}
    </Section>
  );
}
