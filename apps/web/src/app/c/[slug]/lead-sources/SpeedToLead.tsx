"use client";

import { CalendarDays, Download, ListFilter, RotateCw, Timer } from "lucide-react";
import type { ReactNode } from "react";

import { StatsBand, type StatItem } from "@/components/arc/stats-band";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { Drawer } from "@/components/console/drawer";
import { InfoTip } from "@/components/console/infoTip";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { DatePick, type DateChoice } from "@/components/console/dateChoice";
import { ProblemNotice, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton, formatCallCap, formatCount, shareText } from "@/components/ui";
import {
  useSpeedToLead,
  type SpeedFigures,
  type SpeedSource,
  type SpeedToLead as SpeedToLeadData,
} from "@/lib/api/analytics";
import type { Session } from "@/lib/api/client";
import { saveCsv, tableCsv } from "@/lib/csvDownload";
import { useOwnWords } from "@/lib/api/ownWords";

import { NOT_LOADED } from "../campaigns/FoldSection";

import { sourceLabel } from "./sourceKinds";

/** Where a link to "How fast we called" lands. */
export const SPEED_ID = "how-fast-we-called";

export const SPEED_COPY = {
  title: "How fast we called",
  info:
    "From the moment somebody reached us to our first call to them. Somebody who came outside your calling hours is timed from when you released them, or from when your hours opened. India time.",
  loading: "Timing your first calls",
  error: "How fast people were called did not load.",
  empty: "Nobody new from your sources in these dates.",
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

/** One part of the bar: everybody new is in exactly one of them, so they add up to `leads`. */
export interface SpeedPart {
  key: "minute" | "later" | "none" | "waiting";
  count: number;
  words: string;
}

/**
 * Everybody new, by how soon the first call to them went out. "Never reached" is not a part: the
 * server counts somebody we rang who did not pick up as called and as never reached, so beside the
 * called ones it would count them twice. It stays a figure of its own in the details.
 */
export function speedParts(total: SpeedFigures): SpeedPart[] {
  const parts: SpeedPart[] = [
    { key: "minute", count: total.within_60s, words: "called within a minute" },
    { key: "later", count: total.called - total.within_60s, words: "called later" },
    { key: "none", count: total.leads - total.called - total.waiting, words: "not called" },
    { key: "waiting", count: total.waiting, words: "waiting for a call" },
  ];
  return parts.filter((part) => part.count > 0);
}

const PART_LOOK: Record<SpeedPart["key"], string> = {
  minute: "bg-(--place)",
  later: "bg-(--place)/45",
  none: "bg-ink/15",
  waiting: "bg-chart-warn",
};

/** The dates the figures cover, as a line of its own. */
const datesWords = (dates: DateChoice) => (dates.picked ? dates.words : `Last ${dates.usualDays} days`);

/**
 * "How fast we called" in one look: proof that new people are rung at once, from the account's own
 * deliveries (`/v1/analytics/speed-to-lead`). By source, other dates and the comparison are one press
 * away (`SpeedDrawer`).
 */
export function SpeedTile({
  session,
  dates,
  connected,
  onMore,
}: {
  session: Session;
  dates: DateChoice;
  /** Whether the business has a source at all; null until that is read. */
  connected: boolean | null;
  onMore: () => void;
}) {
  const own = useOwnWords();
  const speed = useSpeedToLead(session, dates);
  const total = speed.data?.total;
  const more = (label: string, Icon: typeof Timer) => (
    <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={onMore}>
      <Icon aria-hidden className="size-4" />
      {label}
    </button>
  );
  const foot = (button: ReactNode) => (
    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 pt-4">
      {button}
      <span className="text-meta text-ink-muted">{datesWords(dates)}</span>
    </div>
  );
  return (
    <LightTile id={SPEED_ID}>
      <CardName icon={Timer} place="evening" heading="h2" info={<InfoTip label="how fast we called">{SPEED_COPY.info}</InfoTip>}>
        {SPEED_COPY.title}
      </CardName>
      {total === undefined ? (
        speed.error ? (
          <>
            <TileFigure>{NOT_LOADED()}</TileFigure>
            <div className="mt-auto pt-4">
              <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={() => void speed.refetch()}>
                <RotateCw aria-hidden className="size-4" />
                Try again
              </button>
            </div>
          </>
        ) : (
          <div className="mt-4">
            <Skeleton rows={4} label={SPEED_COPY.loading} />
          </div>
        )
      ) : total.leads === 0 ? (
        connected === false && !dates.picked ? (
          <TileFigure under={`Once ${own.people} arrive, this says how soon we called`}>Nobody new yet</TileFigure>
        ) : (
          <>
            {/* Somebody who arrived at a source nobody calls from is not timed, so this does not say nobody came. */}
            <TileFigure under={`No new ${own.people} to call in these dates`}>Nobody to call</TileFigure>
            {foot(more("Choose other dates", CalendarDays))}
          </>
        )
      ) : (
        <>
          <TileFigure under={total.called === 0 ? undefined : total.called === 1 ? "The one person called" : SPEED_COPY.waitHint}>
            {total.median_s === null ? "Nobody called yet" : waitWords(total.median_s)}
          </TileFigure>
          <div data-place="evening" className="mt-4">
            <div aria-hidden className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
              {speedParts(total).map((part) => (
                <span key={part.key} data-part={part.key} className={`min-w-1.5 basis-0 rounded-[2px] ${PART_LOOK[part.key]}`} style={{ flexGrow: part.count }} />
              ))}
            </div>
            <ul className="mt-2.5 space-y-1 text-body text-ink" aria-label={`New ${own.people}, by how soon we called`}>
              {speedParts(total).map((part) => (
                <li key={part.key} className="flex items-baseline gap-2">
                  <span aria-hidden className={`size-2.5 shrink-0 rounded-[3px] ${PART_LOOK[part.key]}`} />
                  <span>
                    <b className="font-semibold tabular-nums">{formatCount(part.count)}</b> {part.words}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {foot(more("See by source", ListFilter))}
        </>
      )}
    </LightTile>
  );
}

/** The dates, every figure, fast calls against later ones, and the sources one by one to download. */
export function SpeedDrawer({ open, onClose, ...details }: { open: boolean; onClose: () => void } & SpeedDetailsProps) {
  return (
    <Drawer open={open} onClose={onClose} title={SPEED_COPY.title} width="lg" initialFocus="container" dirty={false}>
      <SpeedDetails {...details} />
    </Drawer>
  );
}

interface SpeedDetailsProps {
  session: Session;
  dates: DateChoice;
  /** "added 12 Dec" for a source of a kind there are two of (`addedWords`). */
  added?: (sourceId: string) => string | null;
}

/** Every figure is the server's; the comparison of fast and later calls appears only from the
 *  server's floor, with its counts. */
export function SpeedDetails({ session, dates, added = () => null }: SpeedDetailsProps) {
  const own = useOwnWords();
  const speed = useSpeedToLead(session, dates);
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
    <>
      <div className="mb-4 flex">
        <DatePick choice={dates} />
      </div>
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
                onClick={() => saveCsv(tableCsv(HEADERS, data.sources.map((row) => sourceCells(row, added(row.source_id)))), `first-call-speed-${dates.range.start}-to-${dates.to}`)}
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
    </>
  );
}
