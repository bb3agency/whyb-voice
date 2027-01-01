"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { ChartPie, Clock, Timer, UserRound } from "lucide-react";

import { ActivityHeatmap } from "@/components/arc/activity-heatmap";
import { Ridgeline } from "@/components/arc/ridgeline";
import { InfoTip } from "@/components/console/infoTip";
import { LightBand, LightTile, TintCard } from "@/components/console/lightCards";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, Skeleton, formatCount, formatCountOf, formatDuration } from "@/components/ui";
import type { Durations, Heatmap } from "@/lib/api/analytics";
import { useOwnWords } from "@/lib/api/ownWords";
import type { Performance } from "@/lib/api/performance";
import { rateText } from "@/lib/numberDisplay";
import { leadWords, type OwnWords } from "@/lib/ownWords";

import { metricLabel } from "../analyticsFigures";
import { chartError } from "../ChartRetry";
import {
  ANSWERED_NOTE,
  CardInfo,
  DURATIONS_NOTE,
  GROUP_FILL,
  HEATMAP_NOTE,
  Headline,
  MOST_CALLS_UNDER,
  NotFiltered,
  OUTCOMES_NOTE,
  TYPICAL_LENGTH,
  busiestHour,
  durationAxisEnd,
  durationRows,
  endingFill,
  endingGroups,
  interestedNote,
  lengthUnder,
  type EndingGroup,
} from "./PerformanceCharts";
import { PERFORMANCE_COPY as COPY } from "./copy";

/** As many people as are drawn one by one; the rest are a number. */
const DRAWN_PEOPLE = 10;

const BIG = "text-[2.375rem] leading-[2.625rem] font-semibold tabular-nums text-ink";

/** "9 farmers interested", in the business's own word; never its sales word, which would say the
 *  person twice ("leads interested"). */
function interestedLabel(n: number, own: OwnWords): string {
  const [one, many] = own.sales ? ["person", "people"] : [own.person, own.people];
  return `${n === 1 ? one : many} interested`;
}

function cameFrom({ inbound, outbound }: Performance): string {
  const ways = [
    ...(outbound > 0 ? [`${formatCount(outbound)} we made`] : []),
    ...(inbound > 0 ? [`${formatCount(inbound)} came in`] : []),
  ];
  return ways.join(", ") || COPY.tilesNone;
}

/** Calls, the answered ones and the people who showed interest. The last counts people and not
 *  calls, so it is drawn as people and not as a part of the bar beside it. */
export function CallTiles({ read, narrowed }: { read: UseQueryResult<Performance>; narrowed: boolean }) {
  const own = useOwnWords();
  const data = read.data;
  return (
    <section aria-label={COPY.tilesTitle}>
      <LightBand light="festival" className={data ? "@2xl:grid-cols-3" : ""}>
        {!data ? (
          <LightTile>
            {read.error ? (
              <ProblemNotice what={COPY.tilesError} error={read.error} onRetry={() => void read.refetch()} />
            ) : (
              <Skeleton rows={3} label={COPY.loadingFigures} />
            )}
          </LightTile>
        ) : (
          <>
            <LightTile>
              <p className={BIG}>{formatCount(data.funnel.calls)}</p>
              <p className="text-heading text-ink">{data.funnel.calls === 1 ? "call" : "calls"}</p>
              <p className="text-body text-ink-muted">{cameFrom(data)}</p>
              <ShareBar part={data.funnel.calls} whole={data.funnel.calls} className="bg-(--place)" />
            </LightTile>
            <LightTile>
              <p className={BIG}>{formatCount(data.funnel.connected)}</p>
              <p className="text-heading text-ink">
                answered
                <InfoTip label={COPY.answered} afterWords>
                  {ANSWERED_NOTE}
                </InfoTip>
              </p>
              <p className="text-body text-ink-muted">
                {data.funnel.calls > 0 ? `${rateText(data.funnel.connected, data.funnel.calls)} of the calls` : COPY.tilesNone}
              </p>
              <ShareBar part={data.funnel.connected} whole={data.funnel.calls} className="bg-(--place)/65" />
            </LightTile>
            <LightTile>
              <p className={BIG}>{formatCount(data.funnel.qualified)}</p>
              <p className="text-heading text-ink [overflow-wrap:anywhere]">
                {interestedLabel(data.funnel.qualified, own)}
                <InfoTip label={interestedLabel(data.funnel.qualified, own)} afterWords>
                  {interestedNote(metricLabel("leads", own))}
                </InfoTip>
              </p>
              <p className="text-body text-ink-muted">{COPY.interestedOf}</p>
              <People count={data.funnel.qualified} />
            </LightTile>
          </>
        )}
      </LightBand>
      {narrowed ? <p className="mt-2 px-0.5 text-meta text-ink-muted">{COPY.everyCall}</p> : null}
    </section>
  );
}

function ShareBar({ part, whole, className }: { part: number; whole: number; className: string }) {
  return (
    <div aria-hidden data-place="festival" className="mt-auto pt-4">
      <div className="h-3 overflow-hidden rounded-full bg-surface-muted">
        {part > 0 ? <div className={`h-full min-w-3 rounded-full ${className}`} style={{ width: `${(part / whole) * 100}%` }} /> : null}
      </div>
    </div>
  );
}

function People({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div aria-hidden data-people className="mt-auto flex flex-wrap items-center gap-1 pt-3 text-success">
      {Array.from({ length: Math.min(count, DRAWN_PEOPLE) }, (_, at) => (
        <UserRound key={at} className="size-4.75" />
      ))}
      {count > DRAWN_PEOPLE ? <span className="pl-1 text-meta font-semibold tabular-nums">+{formatCount(count - DRAWN_PEOPLE)}</span> : null}
    </div>
  );
}

/** Every call once: first whether somebody picked up, as the tiles count it, and under that what it
 *  came to. */
export function HowCallsEnded({ read, narrowed }: { read: UseQueryResult<Performance>; narrowed: boolean }) {
  const data = read.data;
  const groups = data ? endingGroups(data.endings) : [];
  return (
    <TintCard icon={ChartPie} place="sea" title={COPY.outcomesTitle} info={<CardInfo name={COPY.outcomesTitle}>{OUTCOMES_NOTE}</CardInfo>} end={narrowed ? <NotFiltered /> : null}>
      {!data ? (
        <div className="mt-4">
          {read.error ? (
            <ProblemNotice what={COPY.tilesError} error={read.error} onRetry={() => void read.refetch()} />
          ) : (
            <Skeleton rows={4} label={`Loading ${COPY.outcomesTitle}`} />
          )}
        </div>
      ) : data.funnel.calls === 0 ? (
        <p className="mt-4 text-body text-ink-muted">{COPY.outcomesEmpty}</p>
      ) : (
        <>
          <EndingBar groups={groups} />
          <ul className="mt-3.5 space-y-2.5">
            {groups.map((group) => (
              <li key={group.pickup}>
                <p className="flex items-baseline justify-between gap-3 text-[1.1875rem] leading-[1.625rem] font-semibold text-ink">
                  <span className="min-w-0">
                    {group.pickup === "answered" ? null : <Dot fill={GROUP_FILL[group.pickup]} />}
                    {group.label}
                  </span>{" "}
                  <span className="tabular-nums">{formatCount(group.calls)}</span>
                </p>
                {group.parts.length > 0 ? (
                  <ul className="mt-1.5 space-y-1">
                    {group.parts.map((part) => (
                      <li key={part.key} className="flex items-baseline justify-between gap-3 text-body text-ink">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {group.pickup === "answered" ? <Dot fill={endingFill(part.key)} /> : null}
                          {part.label}
                        </span>{" "}
                        <span className="font-semibold tabular-nums">{formatCount(part.calls)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </TintCard>
  );
}

function Dot({ fill }: { fill: string }) {
  return <span aria-hidden className="mr-2 inline-block size-2.75 rounded-[3px] forced-color-adjust-none" style={{ background: fill }} />;
}

function EndingBar({ groups }: { groups: readonly EndingGroup[] }) {
  const pieces = groups.flatMap((group) =>
    group.pickup === "answered"
      ? group.parts.map((part) => ({ key: part.key, calls: part.calls, fill: endingFill(part.key) }))
      : [{ key: group.pickup, calls: group.calls, fill: GROUP_FILL[group.pickup] }],
  );
  return (
    <div aria-hidden className="mt-4 flex h-3.5 gap-0.75 overflow-hidden rounded-full">
      {pieces
        .filter((piece) => piece.calls > 0)
        .map((piece) => (
          <span key={piece.key} className="min-w-1.5 shrink-0 basis-0 rounded-[3px] forced-color-adjust-none" style={{ flexGrow: piece.calls, background: piece.fill }} />
        ))}
    </div>
  );
}

export function CallLength({
  read,
  groupBy,
  onGroupBy,
}: {
  read: UseQueryResult<Durations>;
  groupBy: "agent" | "outcome";
  onGroupBy: (next: "agent" | "outcome") => void;
}) {
  const data = read.data;
  const rows = data ? durationRows(data) : [];
  const said = [
    ...(rows.length === 1 && rows[0] ? [rows[0].label] : []),
    ...(data && data.other_calls > 0
      ? [`${formatCountOf(data.other_calls, "call")} from other ${groupBy === "agent" ? "agents" : "outcomes"} not shown`]
      : []),
  ].join(". ");
  return (
    <TintCard
      icon={Timer}
      place="evening"
      title={COPY.lengthTitle}
      info={<CardInfo name={COPY.lengthTitle}>{DURATIONS_NOTE}</CardInfo>}
      endUnder
      end={
        <SegmentedControl
          label={COPY.lengthCompare}
          value={groupBy}
          onValueChange={(next) => onGroupBy(next === "outcome" ? "outcome" : "agent")}
          options={[
            { value: "agent", label: "Agent" },
            { value: "outcome", label: "Outcome" },
          ]}
        />
      }
    >
      {data && data.median_s !== null && data.p90_s !== null ? (
        <Headline under={lengthUnder(data.calls, formatDuration(data.p90_s))}>{formatDuration(data.median_s)}</Headline>
      ) : null}
      {/* One call has no shape to draw: its length is the line above, whose agent or outcome it was here. */}
      {data?.calls === 1 ? (
        <p className="mt-3 text-body text-ink-muted">{said}</p>
      ) : (
        <Ridgeline
          className="mt-3.5 [--surface:var(--place-tint)]"
          title={COPY.lengthTitle}
          hideTitle
          description={said || undefined}
          series={rows}
          aloneFills
          rowHeight={rows.length === 1 ? 60 : 44}
          maxValue={data ? durationAxisEnd(data) : undefined}
          labelColumn={groupBy === "agent" ? "Agent" : "Outcome"}
          medianColumn={TYPICAL_LENGTH}
          p90Column={MOST_CALLS_UNDER}
          loading={!data && !read.error}
          error={data ? undefined : chartError(read.error, COPY.lengthError, () => void read.refetch())}
          empty={COPY.lengthEmpty}
        />
      )}
    </TintCard>
  );
}

export function BusyHours({
  read,
  metric,
  onMetric,
}: {
  read: UseQueryResult<Heatmap>;
  metric: "calls" | "leads";
  onMetric: (next: "calls" | "leads") => void;
}) {
  const own = useOwnWords();
  const busiest = read.data ? busiestHour(read.data.cells) : null;
  const { newLeads } = leadWords(own);
  return (
    <TintCard
      icon={Clock}
      place="sunrise"
      plain
      title={COPY.busyTitle}
      info={<CardInfo name={COPY.busyTitle}>{HEATMAP_NOTE}</CardInfo>}
      endUnder
      end={
        <SegmentedControl
          label={COPY.busyShow}
          value={metric}
          onValueChange={(next) => onMetric(next === "leads" ? "leads" : "calls")}
          options={[
            { value: "calls", label: COPY.busyCalls },
            { value: "leads", label: COPY.busyInterested },
          ]}
        />
      }
    >
      {busiest ? <Headline under={busiest.under}>{busiest.words}</Headline> : null}
      <ActivityHeatmap
        className="mt-3.5"
        title={COPY.busyTitle}
        hideTitle
        unit={metric === "calls" ? "calls" : newLeads}
        // The server numbers weekdays 1 (Monday) to 7; the chart counts from 0.
        cells={read.data ? read.data.cells.map((cell) => ({ weekday: cell.weekday - 1, hour: cell.hour, count: cell.count })) : []}
        loading={!read.data && !read.error}
        error={read.data ? undefined : chartError(read.error, COPY.busyError, () => void read.refetch())}
        empty={metric === "calls" ? COPY.groupsNone : `No ${newLeads} in this period.`}
      />
    </TintCard>
  );
}
