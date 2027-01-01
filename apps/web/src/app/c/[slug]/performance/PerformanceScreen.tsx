"use client";

import { useId, useMemo, useState } from "react";
import { ChartPie, Clock, Filter, Timer } from "lucide-react";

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
import { InfoTip } from "@/components/console/infoTip";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { longPresets } from "@/components/console/dateChoice";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  ToggleSwitch,
  formatCount,
  formatCountOf,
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
import { useOwnWords } from "@/lib/api/ownWords";
import { leadWords } from "@/lib/ownWords";
import { endingLabel } from "@/lib/callReview";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";
import { useKeptState } from "@/lib/keptState";

import { formatDayShort } from "@/lib/istTime";
import { metricLabel, statItems } from "../analyticsFigures";
import { EVEN_ROWS, RowValue, WholeFigures } from "@/components/console/rowValue";
import { FoldGroup, FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { chartError } from "../ChartRetry";
import { CallGroupsTable, PeriodTable } from "./Breakdowns";
import { ActiveFilters, FiltersButton, PerformanceFilters, isNarrowed, type Narrowing } from "./Filters";
import { LastHour } from "./LastHour";
import { QualityWeeks } from "./QualityWeeks";
import { ReplySpeed } from "./ReplySpeed";
import {
  DURATIONS_NOTE,
  MOST_CALLS_UNDER,
  TYPICAL_LENGTH,
  Funnel,
  HEATMAP_NOTE,
  OUTCOMES_NOTE,
  Outcomes,
  Updating,
  busiestWords,
  durationAxisEnd,
  durationRows,
  funnelNote,
  longestWords,
  outcomeWords,
} from "./PerformanceCharts";
import { PERFORMANCE_COPY as COPY, funnelTitle } from "./copy";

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

function lastThirtyDays(today: string): DateRange {
  return { start: addDays(today, -29), end: today };
}

/** A picked range, cut to the last `MAX_DAYS` days of it: the reads cover at most that
 *  many, and the page must not name dates its figures do not include. */
export function clampRange(next: DateRange): DateRange {
  if (daysBetween(next.start, next.end) <= MAX_DAYS) return next;
  return { start: addDays(next.end, -(MAX_DAYS - 1)), end: next.end };
}

export function PerformanceScreen() {
  const session = useClientSession();
  const me = useMe(session);
  const own = useOwnWords();
  // Found again on the way back from a person or a call this page opened.
  const kept = `performance:${session.orgSlug}`;
  // Null is the last 30 days. Worked out from today and not once as the page opens, or a page left
  // open overnight goes on without the new day's calls.
  const [chosen, setChosen] = useKeptState<DateRange | null>(`${kept}:dates`, null);
  const today = todayIST();
  const standard = useMemo(() => lastThirtyDays(today), [today]);
  const range = chosen ?? standard;
  const [testCalls, setTestCalls] = useKeptState(`${kept}:test-calls`, false);
  const [heatmapMetric, setHeatmapMetric] = useKeptState<"calls" | "leads">(`${kept}:busy`, "calls");
  const [groupBy, setGroupBy] = useKeptState<"agent" | "outcome">(`${kept}:lengths`, "agent");
  const [narrow, setNarrow] = useKeptState<Narrowing>(`${kept}:filters`, {});
  const narrowed = isNarrowed(narrow);
  const agentColour = useAgentColour();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();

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
  const leadsLabel = metricLabel("leads", own);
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
            label: `${metricLabel(metric.key, own)} (this period, then the period before)`,
            value: `${metric.value ?? "nothing to measure"}; before: ${metric.previous ?? "nothing to measure"}`,
          }))
        : []),
      ...(perf.data
        ? [
            { key: "calls", label: "Calls in the period", value: String(perf.data.funnel.calls) },
            { key: "connected", label: "Of those, answered", value: String(perf.data.funnel.connected) },
            { key: "qualified", label: "People who showed interest (counted by person, not by call)", value: String(perf.data.funnel.qualified) },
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
        { before: `the ${daysBefore(stats.data.window.days)}`, own },
      )
    : [];
  const calls = stats.data ? statItems(stats.data, ["calls"], { before: "", own })[0] : undefined;
  const noCalls = stats.data !== undefined && !testCalls && (glance.length === 0 || calls?.value === "0");
  const spendLeftOut = stats.data?.spend_withheld === "narrowed" || stats.data?.spend_withheld === "one_agent";

  const narrowings = [narrow.agentId, narrow.campaignId ?? narrow.lineId, narrow.direction, testCalls].filter(Boolean).length;
  const unread = (read: { error: unknown }) => (read.error ? NOT_LOADED() : null);
  const busiest = heatmap.data ? busiestWords(heatmap.data.cells) : null;
  const busyIn = heatmapMetric === "calls" ? "" : `${leadsLabel}: `;
  // `/v1/performance` takes no filter, so its rows would stand unmarked beside figures that do.
  const notFiltered = narrowed ? COPY.notFiltered : null;

  return (
    <>
      <PageTop
        status={<Updating busy={busy} />}
        actions={
          <>
            <DateRangePicker
              label={COPY.dates}
              hideLabel
              value={range}
              // "Last 30 days" picked by hand is the usual range too, and follows the day like it.
              onChange={(next) =>
                setChosen(next && (next.start !== standard.start || next.end !== standard.end) ? clampRange(next) : null)
              }
              presets={longPresets(today)}
              clearable={chosen !== null}
              clearLabel="Show the last 30 days"
              max={today}
              min={addDays(today, -(MAX_DAYS * 2))}
              className="min-w-0 sm:w-64"
            />
            <FiltersButton
              open={filtersOpen}
              count={narrowings}
              panelId={filtersId}
              onToggle={() => setFiltersOpen(!filtersOpen)}
            />
          </>
        }
      />
      <PageStack>
        <div id={filtersId} hidden={!filtersOpen}>
          <Panel>
            {/* Two to a line until all of them fit on one, so none stands alone; one on the narrowest
                phone, where half a line cut "Every agent". */}
            <div className="@container">
              <div className="grid grid-cols-1 items-center gap-3 @2xs:grid-cols-2 @4xl:flex @4xl:flex-wrap">
                <PerformanceFilters session={session} value={narrow} onChange={setNarrow} />
                {/* A finger's 44px of switch hangs over the room around it. */}
                <div className="@max-lg:order-2 @2xs:@max-lg:col-span-2 @max-4xl:touch:-my-2.5">
                  <ToggleSwitch label={COPY.testCalls} checked={testCalls} onChange={setTestCalls} />
                </div>
              </div>
            </div>
          </Panel>
        </div>
        {narrowings > 0 ? (
          <ActiveFilters value={narrow} onChange={setNarrow} testCalls={testCalls} onTestCalls={setTestCalls} />
        ) : null}

        <LastHour session={session} range={window} />

        {stats.data && wordsKnown && glance.length > 0 ? (
          // A panel to the style sheet alone, which there sets how many figures stand on a line: these
          // are boxes of their own and need no other round them.
          <div data-slot="panel" className="space-y-2">
            <StatsBand
              label={COPY.glance}
              items={glance.map(({ hint, ...item }) => (isMeaning(hint) ? item : { ...item, hint }))}
              coloured
            />
            <p className="px-0.5 text-meta text-ink-muted">
              Against the {daysBefore(stats.data.window.days)}
              <InfoTip label="these figures" align="start" afterWords>
                {glance.map(({ label, hint }) =>
                  isMeaning(hint) ? (
                    <p key={label}>
                      {label}: {hint}.
                    </p>
                  ) : null,
                )}
              </InfoTip>
            </p>
          </div>
        ) : null}
        {stats.error || !stats.data || !wordsKnown || glance.length === 0 || noCalls || spendLeftOut ? (
          <Panel className="space-y-3">
            {/* A failed refresh keeps the figures it had, over the notice. */}
            {stats.error ? <ProblemNotice what={stats.data ? "Your figures did not refresh." : "Your figures did not load."} error={stats.error} onRetry={() => void stats.refetch()} /> : null}
            {!stats.data || !wordsKnown ? (
              stats.error ? null : <Skeleton rows={2} label={COPY.loadingFigures} />
            ) : glance.length === 0 ? (
              // No figure to show is said, not left as an empty white box.
              <section aria-label={COPY.glance}>
                <p className="text-body text-ink-muted">{COPY.activityEmpty}</p>
              </section>
            ) : null}
            {/* A new account's only calls are often its own tests, and the page would deny them. */}
            {noCalls ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p className="text-meta text-ink-muted">{COPY.groupsNote}</p>
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setTestCalls(true)}>
                  {COPY.countTests}
                </button>
              </div>
            ) : null}
            {spendLeftOut ? <p className="text-meta text-ink-muted">{COPY.spendNarrowed}</p> : null}
          </Panel>
        ) : null}

        <Panel>
          <BrushChart
            // Violet, as this part of the console is.
            className="[--series-1:var(--series-6)]"
            // A new range, or the data arriving, opens a new window on the chosen days; the
            // brush keeps its selection in state from its first render.
            key={`${range.end}:${timelineDays}:${days}:${drawnDays.length}`}
            heading={2}
            title={COPY.activityTitle}
            bars
            compact
            info={drawnDays.length > 1 ? COPY.activityNote : COPY.activityZone}
            seriesLabel="Calls"
            // The year only when the stretch crosses one, where "24 Oct" would name two days.
            labels={drawnDays.map((day) =>
              drawnDays[0]?.ist_date.slice(0, 4) === drawnDays[drawnDays.length - 1]?.ist_date.slice(0, 4)
                ? formatDayShort(day.ist_date)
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

        <div className="sm:pt-1">
        {/* The line Open all stands on. */}
        <p className="mb-3 px-0.5 text-body font-semibold text-ink-muted sm:flex sm:h-9 sm:items-center touch:sm:h-12">In detail</p>
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          <FoldSection
            id="performance-funnel"
            title={funnelTitle(own.people)}
            tone="compliance"
            icon={Filter}
            info={funnelNote(leadsLabel)}
            value={
              <RowValue chip={notFiltered} tone="neutral">
                {perf.data ? (
                  <WholeFigures>
                    {`${formatCountOf(perf.data.funnel.calls, "call")}, ${formatCount(perf.data.funnel.connected)} answered, ${formatCount(perf.data.funnel.qualified)} interested`}
                  </WholeFigures>
                ) : (
                  unread(perf)
                )}
              </RowValue>
            }
          >
            <Funnel title={funnelTitle(own.people)} funnel={perf.data?.funnel} period={everyCall} error={perfError} />
            {perf.data && perf.data.funnel.calls > 0 ? (
              <p className="mt-3 border-t border-line pt-3 text-meta text-ink-muted">
                {formatCount(perf.data.inbound)} incoming, {formatCount(perf.data.outbound)} outgoing
              </p>
            ) : null}
          </FoldSection>

          <FoldSection
            id="performance-outcomes"
            title={COPY.outcomesTitle}
            tone="materials"
            icon={ChartPie}
            info={OUTCOMES_NOTE}
            value={
              <RowValue chip={notFiltered} tone="neutral">
                {perf.data ? <WholeFigures>{outcomeWords(perf.data.outcomes)}</WholeFigures> : unread(perf)}
              </RowValue>
            }
          >
            <Outcomes outcomes={perf.data?.outcomes} period={everyCall} error={perfError} />
          </FoldSection>

          <PeriodTable range={window} />

          <FoldSection
            id="performance-busy"
            title={COPY.busyTitle}
            tone="task"
            icon={Clock}
            info={HEATMAP_NOTE}
            value={
              <RowValue>
                {!heatmap.data
                  ? unread(heatmap)
                  : busiest
                    ? `${busyIn}${busiest}`
                    : heatmap.data.cells.some((cell) => cell.count > 0)
                      ? "No one busiest hour"
                      : "None in this period"}
              </RowValue>
            }
          >
            <div className="mb-4">
              <SegmentedControl
                label={COPY.busyShow}
                value={heatmapMetric}
                onValueChange={(next) => setHeatmapMetric(next === "leads" ? "leads" : "calls")}
                options={[
                  { value: "calls", label: COPY.busyCalls },
                  { value: "leads", label: own.sales ? leadsLabel : COPY.busyInterested },
                ]}
              />
            </div>
            <ActivityHeatmap
              // At the row's whole width its squares would make it taller than a laptop's window.
              className="max-w-3xl"
              title={COPY.busyTitle}
              hideTitle
              description={rangeWords}
              unit={heatmapMetric === "calls" ? "calls" : leadWords(own).newLeads}
              // The server numbers weekdays 1 (Monday) to 7; the chart counts from 0.
              cells={heatmap.data ? heatmap.data.cells.map((cell) => ({ weekday: cell.weekday - 1, hour: cell.hour, count: cell.count })) : []}
              loading={!heatmap.data && !heatmap.error}
              error={chartError(heatmap.error, COPY.busyError, () => void heatmap.refetch())}
              empty={heatmapMetric === "calls" ? "No calls in this period." : `No ${leadWords(own).newLeads} in this period.`}
            />
          </FoldSection>

          <FoldSection
            id="performance-length"
            title={COPY.lengthTitle}
            tone="script"
            icon={Timer}
            info={DURATIONS_NOTE}
            value={<RowValue>{durations.data ? (longestWords(lengths) ?? "None in this period") : unread(durations)}</RowValue>}
          >
            <div className="mb-4">
              <SegmentedControl
                label={COPY.lengthCompare}
                value={groupBy}
                onValueChange={(next) => setGroupBy(next === "outcome" ? "outcome" : "agent")}
                options={[
                  { value: "agent", label: "Agent" },
                  { value: "outcome", label: "Outcome" },
                ]}
              />
            </div>
            <Ridgeline
              title={COPY.lengthTitle}
              hideTitle
              description={
                durations.data && durations.data.other_calls > 0
                  ? `${rangeWords}. ${formatCountOf(durations.data.other_calls, "call")} from other ${groupBy === "agent" ? "agents" : "outcomes"} are not shown.`
                  : rangeWords
              }
              series={lengths}
              rowHeight={44}
              maxValue={durations.data ? durationAxisEnd(durations.data) : undefined}
              labelColumn={groupBy === "agent" ? "Agent" : "Outcome"}
              medianColumn={TYPICAL_LENGTH}
              p90Column={MOST_CALLS_UNDER}
              loading={!durations.data && !durations.error}
              error={chartError(durations.error, COPY.lengthError, () => void durations.refetch())}
              empty={COPY.lengthEmpty}
            />
          </FoldSection>

          <CallGroupsTable range={window} />

          {/* These two keep to their own weeks, whatever the dates above, so they stand last: the platform
              times calls per week (D-944). */}
          <ReplySpeed session={session} days={days} to={range.end} />
          <QualityWeeks />
        </FoldGroup>
        </div>
      </PageStack>
    </>
  );
}

/** What a figure counts, which goes behind the ⓘ. That there was nothing before to set it against is
 *  the figure's own news and stays on its tile. */
const isMeaning = (hint: string | undefined) => hint !== undefined && !hint.startsWith("None in ");

function daysBefore(n: number): string {
  return n === 1 ? "day before" : `${formatCount(n)} days before`;
}
