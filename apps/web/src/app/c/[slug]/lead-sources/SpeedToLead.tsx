"use client";

import { Download, Timer } from "lucide-react";
import { useState } from "react";

import { StatsBand, type StatItem } from "@/components/arc/stats-band";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { WholeFigures } from "@/components/console/rowValue";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCallCap, formatCount, shareText } from "@/components/ui";
import {
  useSpeedToLead,
  type SpeedFigures,
  type SpeedPeriod,
  type SpeedSource,
  type SpeedToLead as SpeedToLeadData,
} from "@/lib/api/analytics";
import type { Session } from "@/lib/api/client";
import { saveCsv, tableCsv } from "@/lib/csvDownload";
import { useOwnWords } from "@/lib/api/ownWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

import { sourceLabel } from "./sourceKinds";

const PERIODS: { value: SpeedPeriod; label: string }[] = [
  { value: "24h", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];

export const SPEED_COPY = {
  title: "How fast we called",
  info:
    "From the moment somebody reached us to our first call to them. Somebody who came outside your calling hours is timed from when you released them, or from when your hours opened. India time.",
  period: "Period",
  loading: "Timing your first calls",
  error: "How fast people were called did not load.",
  empty: "Nobody new from your sources in this period yet.",
  wait: "Typical wait",
  waitHint: "Half were called within this",
  minute: "Called within a minute",
  never: "Never reached",
  neverHint: "Rung and not answered, or not allowed",
  waiting: "Waiting now",
  waitingHint: "Not called yet",
  sources: "By source",
  download: "Download",
  compareTitle: "Called within a minute vs later",
} as const;

function waitWords(seconds: number | null): string {
  return seconds === null ? "—" : formatCallCap(seconds);
}

function share(part: number, whole: number): string {
  return whole === 0 ? "—" : shareText(part, whole);
}

/** The four figures, in the order an owner asks them. */
export function speedItems(total: SpeedFigures): StatItem[] {
  return [
    { label: SPEED_COPY.wait, value: waitWords(total.median_s), hint: total.called > 0 ? SPEED_COPY.waitHint : undefined },
    {
      label: SPEED_COPY.minute,
      value: total.called === 0 ? "—" : share(total.within_60s, total.called),
      hint: `${formatCount(total.within_60s)} of ${formatCount(total.called)} called`,
    },
    { label: SPEED_COPY.never, value: formatCount(total.never_reached), hint: SPEED_COPY.neverHint, tone: total.never_reached > 0 ? "danger" : undefined },
    { label: SPEED_COPY.waiting, value: formatCount(total.waiting), hint: SPEED_COPY.waitingHint },
  ];
}

/** "Called within a minute vs later", one short line per side with both counts, or what
 *  is still missing before the server offers it. */
export function compareLines(data: SpeedToLeadData): string[] {
  const c = data.compare;
  if (c === null) {
    return [`Shown from ${formatCount(data.compare_min_leads)} people called. ${formatCount(data.total.called)} so far.`];
  }
  return [
    `Within a minute: ${formatCount(c.fast_interested)} of ${formatCount(c.fast_called)} interested (${share(c.fast_interested, c.fast_called)})`,
    `Later: ${formatCount(c.later_interested)} of ${formatCount(c.later_called)} interested (${share(c.later_interested, c.later_called)})`,
  ];
}

function sourceName(row: SpeedSource): string {
  return row.source ? sourceLabel(row.source) : "A source since removed";
}

const HEADERS = ["Source", "People", "Reached", "Interested", "Typical wait"] as const;

function sourceCells(row: SpeedSource, added: string | null): string[] {
  return [
    added ? `${sourceName(row)}, ${added}` : sourceName(row),
    String(row.leads),
    String(row.reached),
    String(row.interested),
    waitWords(row.median_s),
  ];
}

/** The answer in a few words, for the folded row: of the period chosen inside it. */
export function speedWords(total: SpeedFigures, period: string): string {
  if (total.leads === 0) return `Nobody new in ${period}`;
  const wait = total.median_s === null ? "None called yet" : `Half called within ${waitWords(total.median_s)} in ${period}`;
  return total.waiting > 0 ? `${wait}, ${formatCount(total.waiting)} waiting` : wait;
}

/**
 * "How fast we called": proof that new leads are rung at once, from the account's own
 * deliveries (`/v1/analytics/speed-to-lead`). Every figure is the server's; the comparison
 * of fast and later calls appears only from the server's floor, with its counts.
 */
export function SpeedToLead({
  session,
  added = () => null,
}: {
  session: Session;
  /** "added 12 Dec" for a source of a kind there are two of (`addedWords`). */
  added?: (sourceId: string) => string | null;
}) {
  const own = useOwnWords();
  const [period, setPeriod] = useState<SpeedPeriod>("7d");
  const speed = useSpeedToLead(session, period);
  const data = speed.data;

  const columns: DataColumn<SpeedSource>[] = [
    { id: "source", header: HEADERS[0], cell: (row) => (
        <div className="min-w-0">
          <p className="[overflow-wrap:anywhere]">{sourceName(row)}</p>
          {added(row.source_id) ? <p className="text-meta text-ink-muted">{added(row.source_id)}</p> : null}
        </div>
      ) },
    { id: "leads", header: HEADERS[1], align: "right", cell: (row) => formatCount(row.leads), sort: { value: (row) => row.leads, kind: "number", first: "desc" } },
    { id: "reached", header: HEADERS[2], align: "right", cell: (row) => formatCount(row.reached), sort: { value: (row) => row.reached, kind: "number", first: "desc" } },
    { id: "interested", header: HEADERS[3], align: "right", cell: (row) => <span className={row.interested > 0 ? "font-semibold text-info" : undefined}>{formatCount(row.interested)}</span>, sort: { value: (row) => row.interested, kind: "number", first: "desc" } },
    { id: "wait", header: HEADERS[4], align: "right", cell: (row) => waitWords(row.median_s), sort: { value: (row) => row.median_s, kind: "number" } },
  ];

  return (
    <FoldSection
      id="how-fast-we-called"
      title={SPEED_COPY.title}
      tone="results"
      icon={Timer}
      info={SPEED_COPY.info}
      value={data ? <WholeFigures>{speedWords(data.total, PERIODS.find((each) => each.value === period)?.label ?? "")}</WholeFigures> : speed.error ? NOT_LOADED() : undefined}
    >
      <SegmentedControl
        label={SPEED_COPY.period}
        value={period}
        onValueChange={(next) => setPeriod(PERIODS.find((p) => p.value === next)?.value ?? "7d")}
        options={PERIODS}
        className="mb-4 max-[22.4375rem]:[&_[role=radio]]:px-1"
      />
      {speed.error && !data ? (
        <ProblemNotice what={SPEED_COPY.error} error={speed.error} onRetry={() => void speed.refetch()} />
      ) : !data ? (
        <div className="max-sm:min-h-228">
          <Skeleton rows={10} label={SPEED_COPY.loading} />
        </div>
      ) : data.total.leads === 0 ? (
        <EmptyState message={SPEED_COPY.empty} />
      ) : (
        <div className="space-y-4">
          <StatsBand label={SPEED_COPY.title} items={speedItems(data.total)} />
          <div className="text-meta text-ink-muted">
            <p className="font-semibold text-ink">{SPEED_COPY.compareTitle}</p>
            {compareLines(data).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-body font-semibold text-ink">{SPEED_COPY.sources}</h3>
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                onClick={() => saveCsv(tableCsv(HEADERS, data.sources.map((row) => sourceCells(row, added(row.source_id)))), `first-call-speed-${period}`)}
              >
                <Download aria-hidden className="h-3.5 w-3.5" />
                {SPEED_COPY.download}
              </button>
            </div>
            <DataTable
              rows={data.sources}
              columns={columns}
              getRowId={(row) => row.source_id}
              label={`How fast ${own.people} from each source were called`}
              partialNote={
                data.other_sources > 0
                  ? `${formatCount(data.other_sources)} more came from other sources.`
                  : undefined
              }
            />
          </div>
        </div>
      )}
    </FoldSection>
  );
}
