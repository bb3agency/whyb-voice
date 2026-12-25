"use client";

import { useState } from "react";

import { ActivityHeatmap } from "@/components/arc/activity-heatmap";
import { BrushChart } from "@/components/arc/brush-chart";
import { DateRangePicker, type DateRange } from "@/components/arc/calendar";
import {
  addDays,
  compareDates,
  daysBetween,
  formatDateShort,
  formatDateRange,
  isISODate,
  todayIST,
} from "@/components/arc/ist-dates";
import { Ridgeline } from "@/components/arc/ridgeline";
import { StatsBand } from "@/components/arc/stats-band";
import { useAgentColour } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatCount,
} from "@/components/ui";
import {
  useActivityHeatmap,
  useActivityTimeline,
  useAnalyticsStats,
  useCallDurations,
  type AnalyticsRange,
} from "@/lib/api/analytics";
import { useMe } from "@/lib/api/hooks";
import { usePerformance } from "@/lib/api/performance";
import { useClientSession } from "@/lib/api/session";
import { useAgents } from "@/lib/api/agents";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { leadWords, useAccountCapabilities } from "@/lib/businessCapabilities";
import { endingLabel } from "@/lib/callReview";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useKeptState } from "@/lib/keptState";

import { istDayLabel, metricLabel, statItems } from "../analyticsFigures";
import { chartError } from "../ChartRetry";
import { CallGroupsTable, PeriodTable } from "./Breakdowns";
import { PerformanceFilters, isNarrowed, type Narrowing } from "./Filters";
import { LastHour } from "./LastHour";
import { QualityWeeks } from "./QualityWeeks";
import { ReplySpeed } from "./ReplySpeed";
import {
  DURATIONS_NOTE,
  MOST_CALLS_UNDER,
  TYPICAL_LENGTH,
  Funnel,
  HEATMAP_NOTE,
  Outcomes,
  Updating,
  durationAxisEnd,
  durationRows,
} from "./PerformanceCharts";
import { PERFORMANCE_COPY as COPY, periodHeadline } from "./copy";

/**
 * How the agents are doing over a range of IST days the owner picks (SURFACES §2).
 *
 * Every figure is the server's. The range drives the analytics reads (`days` ending on
 * `to`, D-869), and so do the funnel and the outcome list from `/v1/performance`, which
 * takes the same `days`, `to` and test-call switch.
 *
 * The activity timeline reads a longer stretch than the range (at least 90 days) so the
 * brush has context, and opens on the chosen range.
 */

const MAX_DAYS = 366;
const TIMELINE_MIN_DAYS = 90;

/** Two panels side by side once each has about 500px; the shorter one fills its row. */
const PAIR = "grid grid-cols-1 gap-(--panel-gap) @5xl:grid-cols-2";

function defaultRange(): DateRange {
  const today = todayIST();
  return { start: addDays(today, -29), end: today };
}

/** A picked range, cut to the last `MAX_DAYS` days of it: the reads cover at most that
 *  many, and the page must not name dates its figures do not include. */
export function clampRange(next: DateRange): DateRange {
  if (daysBetween(next.start, next.end) <= MAX_DAYS) return next;
  return { start: addDays(next.end, -(MAX_DAYS - 1)), end: next.end };
}

/** Few rows stand taller, so the drawing ends about where the busy-hours grid beside it does. */
const lengthRowHeight = (rows: number): number => Math.max(36, Math.min(56, Math.round(178 / (rows + 0.6))));

export function PerformanceScreen() {
  const session = useClientSession();
  const me = useMe(session);
  const caps = useAccountCapabilities();
  // Found again on the way back from a person or a call this page opened.
  const kept = `performance:${session.orgSlug}`;
  // Null is the last 30 days, worked out each time so it still ends today tomorrow.
  const [chosen, setChosen] = useKeptState<DateRange | null>(`${kept}:dates`, null);
  const [standard] = useState(defaultRange);
  const range = chosen ?? standard;
  const [testCalls, setTestCalls] = useKeptState(`${kept}:test-calls`, false);
  const [heatmapMetric, setHeatmapMetric] = useKeptState<"calls" | "leads">(`${kept}:busy`, "calls");
  const [groupBy, setGroupBy] = useKeptState<"agent" | "outcome">(`${kept}:lengths`, "agent");
  const [narrow, setNarrow] = useKeptState<Narrowing>(`${kept}:filters`, {});
  const narrowed = isNarrowed(narrow);
  const agentColour = useAgentColour();

  const today = todayIST();
  const days = Math.min(MAX_DAYS, daysBetween(range.start, range.end));
  const window: AnalyticsRange = { days, to: range.end, testCalls, ...narrow };

  const stats = useAnalyticsStats(session, window);
  const heatmap = useActivityHeatmap(session, { ...window, metric: heatmapMetric });
  const durations = useCallDurations(session, { ...window, groupBy, binSeconds: 30 });
  const timelineDays = Math.min(MAX_DAYS, Math.max(days, TIMELINE_MIN_DAYS));
  const timeline = useActivityTimeline(session, { ...window, days: timelineDays });
  const perf = usePerformance(session, days, { to: range.end, testCalls });
  // A stretch with no calls at all is the chart's empty state, not a flat line to drag along.
  const drawnDays = timeline.data && timeline.data.calls > 0 ? timeline.data.days : [];

  const refused = me.data !== undefined && !me.data.permissions.includes("calls:read");
  const rangeWords = formatDateRange(range.start, range.end);
  // `/v1/performance` takes the dates and the test-call switch, not the filters.
  const everyCall = narrowed ? `${rangeWords}. ${COPY.everyCall}` : rangeWords;
  const leadsLabel = metricLabel("leads", caps);
  // The business's own words for its callers and leads. Until they are read, what they name waits
  // with them: general words that change a second later read as another figure.
  const copyRead = useBusinessCopy(session);
  const roster = useAgents(session);
  // Fetched, not "no longer pending": a failed read is pending again each time a panel that reads the
  // same words is drawn, so the panels would be taken away and drawn again without end.
  const wordsKnown = copyRead.isFetched && roster.isFetched;

  useCopilotSurface({
    route: "/c/{slug}/performance",
    title: "How your agent is doing",
    realm: "client",
    saves: "view",
    fields: [
      { id: "performance-from", label: "First day of the period (IST)", type: "date", value: range.start },
      { id: "performance-to", label: "Last day of the period (IST)", type: "date", value: range.end },
      { id: "performance-test-calls", label: "Include your own test calls", type: "bool", value: testCalls ? "true" : "false" },
    ],
    facts: [
      {
        key: "state",
        label: "What is on screen",
        value: refused
          ? "a refusal — this session may not read call records, so no figure is shown"
          : stats.data
            ? "the figures below have loaded"
            : stats.error
              ? "the figures failed to load"
              : "still loading",
      },
      { key: "period", label: "Period the figures cover (IST)", value: rangeWords },
      {
        key: "narrowed",
        label: "Narrowed by agent, campaign or line, or direction",
        value: narrowed
          ? "yes; the funnel and how calls ended still count every call"
          : "no, every call",
      },
      ...(stats.data
        ? stats.data.metrics.map((metric) => ({
            key: `stat_${metric.key}`,
            label: `${metricLabel(metric.key, caps)} (this period, then the period before)`,
            value: `${metric.value ?? "nothing to measure"}; before: ${metric.previous ?? "nothing to measure"}`,
          }))
        : []),
      ...(perf.data
        ? [
            { key: "calls", label: "Calls in the period", value: String(perf.data.funnel.calls) },
            { key: "connected", label: "Of those, answered", value: String(perf.data.funnel.connected) },
            { key: "qualified", label: "Leads interested (lead-level, not call-level)", value: String(perf.data.funnel.qualified) },
            {
              key: "outcomes",
              label: "How calls ended",
              value:
                Object.entries(perf.data.outcomes)
                  .map(([outcome, count]) => `${endingLabel(outcome)}: ${count}`)
                  .join(", ") || "nothing recorded",
            },
          ]
        : []),
    ],
    apply: (items) => {
      let start = range.start;
      let end = range.end;
      for (const item of items) {
        const wanted = asText(item.value);
        if (item.field_id === "performance-from" && isISODate(wanted)) start = wanted;
        if (item.field_id === "performance-to" && isISODate(wanted)) end = wanted;
        if (item.field_id === "performance-test-calls") setTestCalls(wanted === "true");
      }
      if (compareDates(end, today) > 0) end = today;
      if (compareDates(start, end) <= 0 && daysBetween(start, end) <= MAX_DAYS) setChosen({ start, end });
    },
  });

  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason={COPY.refused} />
      </Panel>
    );
  }

  const lengths = durations.data ? durationRows(durations.data, agentColour) : [];
  const perfError = perf.data ? null : chartError(perf.error, "These calls did not load.", () => void perf.refetch());
  const busy = [stats, perf, timeline, heatmap, durations].some((read) => read.isFetching && read.data !== undefined);
  const glance = stats.data
    ? statItems(
        stats.data,
        ["calls", "answer_rate_pct", "leads", "interested_rate_pct", "avg_duration_s", "spent_inr"],
        { before: `the ${daysBefore(stats.data.window.days)}`, caps },
      )
    : [];
  const [calls, answered, leads] = stats.data
    ? statItems(stats.data, ["calls", "answer_rate_pct", "leads"], { before: "", caps })
    : [];

  return (
    <>
      <PageTop
        status={<Updating busy={busy} />}
        summaryPending={(stats.isPending || !wordsKnown) && "128 calls, 82% answered, 34 interested."}
        summary={
          <>
            {periodHeadline(rangeWords)}
            {wordsKnown && calls && calls.value !== "—" ? (
              <>
                {" "}
                <b>
                  {calls.value} {calls.value === "1" ? "call" : "calls"}
                </b>
                {answered && answered.value !== "—" ? (
                  <>
                    , <b>{answered.value}</b> answered
                  </>
                ) : null}
                {leads && leads.value !== "—" ? (
                  <>
                    , <b>{leads.value}</b> {leads.value === "1" ? leadWords(caps).newLead : leads.label.toLowerCase()}
                  </>
                ) : null}
                .
              </>
            ) : null}
          </>
        }
      />
      <PageStack>
        <Panel>
          {/* Two to a line until all of them fit on one, so none stands alone; one on the narrowest
              phone, where half a line cut "Every agent". */}
          <div className="@container">
            <div className="grid grid-cols-1 items-center gap-3 @2xs:grid-cols-2 @5xl:flex @5xl:flex-wrap">
              <DateRangePicker
                label={COPY.dates}
                hideLabel
                value={range}
                onChange={(next) => setChosen(next ? clampRange(next) : null)}
                max={today}
                min={addDays(today, -(MAX_DAYS * 2))}
                className="w-full @2xs:col-span-2 @lg:col-span-1 @5xl:w-72"
              />
              <PerformanceFilters session={session} value={narrow} onChange={setNarrow} />
              {/* A finger's 44px of switch hangs over the room around it. */}
              <div className="@max-lg:order-2 @2xs:@max-lg:col-span-2 @max-5xl:touch:-my-2.5">
                <ToggleSwitch label={COPY.testCalls} checked={testCalls} onChange={setTestCalls} />
              </div>
            </div>
          </div>
        </Panel>

        <LastHour session={session} range={window} />

        <Section
          panel
          title={COPY.glanceTitle}
          action={
            stats.data && glance.length > 0 ? (
              <p className="text-meta text-ink-muted">Against the {daysBefore(stats.data.window.days)}</p>
            ) : undefined
          }
        >
          {/* A failed refresh keeps the figures it had, under the notice. */}
          {stats.error ? <ProblemNotice what={stats.data ? "Your figures did not refresh." : "Your figures did not load."} error={stats.error} onRetry={() => void stats.refetch()} /> : null}
          {!stats.data || !wordsKnown ? (
            stats.error ? null :
            <Skeleton rows={2} label={COPY.loadingFigures} />
          ) : glance.length === 0 ? (
            // No figure to show is said, not left as an empty white box.
            <section aria-label={COPY.glance}>
              <p className="text-body text-ink-muted">{COPY.activityEmpty}</p>
            </section>
          ) : (
            <StatsBand label={COPY.glance} items={glance} coloured />
          )}
          {/* A new account's only calls are often its own tests, and the page would deny them. */}
          {stats.data && !testCalls && (glance.length === 0 || calls?.value === "0") ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="text-meta text-ink-muted">{COPY.groupsNote}</p>
              <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setTestCalls(true)}>
                {COPY.countTests}
              </button>
            </div>
          ) : null}
          {stats.data?.spend_withheld === "narrowed" || stats.data?.spend_withheld === "one_agent" ? (
            <p className="text-meta text-ink-muted">{COPY.spendNarrowed}</p>
          ) : null}
        </Section>

        <Panel>
          <BrushChart
            // Violet, as this part of the console is.
            className="[--series-1:var(--series-6)]"
            // A new range, or the data arriving, opens a new window on the chosen days; the
            // brush keeps its selection in state from its first render.
            key={`${range.end}:${timelineDays}:${days}:${drawnDays.length}`}
            heading={2}
            title={COPY.activityTitle}
            description={drawnDays.length > 1 ? COPY.activityNote : COPY.activityZone}
            seriesLabel="Calls"
            // The year only when the stretch crosses one, where "24 Oct" would name two days.
            labels={drawnDays.map((day) =>
              drawnDays[0]?.ist_date.slice(0, 4) === drawnDays[drawnDays.length - 1]?.ist_date.slice(0, 4)
                ? istDayLabel(day.ist_date)
                : formatDateShort(day.ist_date),
            )}
            values={drawnDays.map((day) => day.calls)}
            defaultRange={
              drawnDays.length > 1
                ? [Math.max(0, drawnDays.length - days), drawnDays.length - 1]
                : undefined
            }
            // Not arrived and not failed is still waiting (a paused query offline included), never "no calls".
            loading={!timeline.data && !timeline.error}
            error={chartError(timeline.error, COPY.activityError, () => void timeline.refetch())}
            empty={COPY.activityEmpty}
          />
        </Panel>

        <div className="@container">
          <div className={PAIR}>
            <Panel className="flex flex-col">
              {wordsKnown ? (
                <Funnel funnel={perf.data?.funnel} period={everyCall} error={perfError} leadsLabel={leadsLabel} />
              ) : (
                <div className="space-y-3">
                  <TitleWaiting />
                  <Skeleton rows={3} label={COPY.loadingFigures} />
                </div>
              )}
              {wordsKnown && perf.data && perf.data.funnel.calls > 0 ? (
                <div className="mt-auto pt-3">
                  <p className="border-t border-line pt-3 text-meta text-ink-muted">
                    {formatCount(perf.data.inbound)} incoming, {formatCount(perf.data.outbound)} outgoing
                  </p>
                </div>
              ) : null}
            </Panel>
            <Panel>
              <Outcomes outcomes={perf.data?.outcomes} period={everyCall} error={perfError} />
            </Panel>
          </div>
        </div>

        <PeriodTable range={window} />

        <div className="@container">
          <div className={PAIR}>
            <Panel>
              <ActivityHeatmap
                heading={2}
                title={COPY.busyTitle}
                info={HEATMAP_NOTE}
                action={
                  <SegmentedControl
                    label={COPY.busyShow}
                    value={heatmapMetric}
                    onValueChange={(next) => setHeatmapMetric(next === "leads" ? "leads" : "calls")}
                    options={[
                      { value: "calls", label: COPY.busyCalls },
                      { value: "leads", label: caps.sells === true ? leadsLabel : COPY.busyInterested },
                    ]}
                  />
                }
                description={rangeWords}
                unit={heatmapMetric === "calls" ? "calls" : leadsLabel.toLowerCase()}
                // The server numbers weekdays 1 (Monday) to 7; the chart counts from 0.
                cells={heatmap.data ? heatmap.data.cells.map((cell) => ({ weekday: cell.weekday - 1, hour: cell.hour, count: cell.count })) : []}
                loading={!heatmap.data && !heatmap.error}
                error={chartError(heatmap.error, COPY.busyError, () => void heatmap.refetch())}
                empty={heatmapMetric === "calls" ? "No calls in this period." : `No ${leadsLabel.toLowerCase()} in this period.`}
              />
            </Panel>

            <Panel>
              <Ridgeline
                heading={2}
                title={COPY.lengthTitle}
                info={DURATIONS_NOTE}
                action={
                  <SegmentedControl
                    label={COPY.lengthCompare}
                    value={groupBy}
                    onValueChange={(next) => setGroupBy(next === "outcome" ? "outcome" : "agent")}
                    options={[
                      { value: "agent", label: "Agent" },
                      { value: "outcome", label: "Outcome" },
                    ]}
                  />
                }
                description={
                  durations.data && durations.data.other_calls > 0
                    ? `${rangeWords}. ${formatCountOfCalls(durations.data.other_calls)} from other ${groupBy === "agent" ? "agents" : "outcomes"} are not shown.`
                    : rangeWords
                }
                series={lengths}
                rowHeight={lengthRowHeight(lengths.length)}
                maxValue={durations.data ? durationAxisEnd(durations.data) : undefined}
                labelColumn={groupBy === "agent" ? "Agent" : "Outcome"}
                medianColumn={TYPICAL_LENGTH}
                p90Column={MOST_CALLS_UNDER}
                loading={!durations.data && !durations.error}
                error={chartError(durations.error, COPY.lengthError, () => void durations.refetch())}
                empty={COPY.lengthEmpty}
              />
            </Panel>
          </div>
        </div>

        <CallGroupsTable range={window} />

        {/* These two keep to their own weeks, whatever the dates above, so they stand last: the platform
            times calls per week (D-944). */}
        <ReplySpeed session={session} />
        <QualityWeeks />
      </PageStack>
    </>
  );
}

/** Where a heading stands while its words are being read. */
function TitleWaiting() {
  return (
    <span className="inline-block h-4 w-48 max-w-full rounded bg-surface-muted align-middle">
      <span className="sr-only">{COPY.loadingFigures}</span>
    </span>
  );
}

function daysBefore(n: number): string {
  return n === 1 ? "day before" : `${formatCount(n)} days before`;
}

function formatCountOfCalls(n: number): string {
  return `${formatCount(n)} ${n === 1 ? "call" : "calls"}`;
}
