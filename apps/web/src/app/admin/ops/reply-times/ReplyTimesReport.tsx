"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AudioLines,
  BarChart3,
  Bot,
  Building2,
  CalendarDays,
  Hourglass,
  MessageCircle,
  Ruler,
  SlidersHorizontal,
  Snail,
  type LucideIcon,
} from "lucide-react";

import { configHref } from "@/app/admin/ops/config/configSections";
import { FoldGroup, FoldSection, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { DataTable } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { Metric, MetricRow } from "@/components/console/metric";
import { PageStack, Panel } from "@/components/console/panel";
import { EVEN_ROWS, OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  NoticeBox,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { Why } from "@/components/why";
import {
  ANSWER_NOTE,
  EMPTY_COPY,
  RECOGNISER_NOTE,
  SPLIT_STEPS,
  TIER_LABELS,
  formatDay,
  formatMs,
  formatSeconds,
  formatWait,
  type FirstWordTimes,
  type ReplyTimeReport,
} from "@/lib/api/replyTimes";
import { useKeptState } from "@/lib/keptState";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

import {
  FIGURE_VIEWS,
  SPLIT_VIEWS,
  agentColumns,
  agentSplitColumns,
  callColumns,
  clientColumns,
  dayColumns,
  figureColumns,
  modeSplitColumns,
  settingColumns,
  splitColumns,
  tierColumns,
  type FigureColumn,
  type FigureView,
  type SplitView,
} from "./columns";

const CONFIG_HREF = configHref("voice-engine", { setting: "reply_time_typical_target_ms" });

/** A breakdown with calls behind it but no answer time on any of them. */
const NONE_TIMED = "No timed calls in this window.";

/** Over the target, when there is a figure to judge. */
function overTarget(value: number | null | undefined, target: number): boolean {
  return value !== null && value !== undefined && value > target;
}

/**
 * The breakdowns, in the order they answer "who waited". Each says on its folded row what it found.
 * A link that names one by its id (`#reply-client`) opens it.
 */
const PARTS = {
  "reply-client": { label: "By client", tone: "settings", icon: Building2 },
  "reply-slowest": { label: "Slowest calls", tone: "task", icon: Snail },
  "reply-agent": { label: "By agent", tone: "agent", icon: Bot },
  "reply-split": { label: "Where the wait goes", tone: "script", icon: Hourglass },
  "reply-day": { label: "By day", tone: "people", icon: CalendarDays },
  "reply-voice": { label: "By voice", tone: "test", icon: AudioLines },
  "reply-setting": { label: "By call setting", tone: "settings", icon: SlidersHorizontal },
} as const satisfies Record<string, { label: string; tone: FoldTone; icon: LucideIcon }>;

/** The report, given one that arrived. Every figure is the server's. */
export function ReplyTimesReport({ report }: { report: ReplyTimeReport }) {
  const overall = report.overall;
  const empty = report.empty_reason ? lookup(EMPTY_COPY, report.empty_reason) : undefined;
  const [view, setView] = useKeptState<FigureView>("ops.reply-times:view", "waits");
  const [splitView, setSplitView] = useState<SplitView>("steps");
  const over = overall.calls_over_target;
  /** Which figures the tables show: one choice for them all, in reach in each open one. */
  const choice = (
    <div className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-1">
      <SegmentedControl
        label="Figures in the tables"
        value={view}
        onValueChange={(value) => setView(FIGURE_VIEWS.find((one) => one.value === value)?.value ?? "waits")}
        options={[...FIGURE_VIEWS]}
      />
      <Glossary columns={figureColumns(view)} />
    </div>
  );

  return (
    <PageStack className="pb-0">
      {!report.complete && (
        <NoticeBox tone="warn" title="These figures cover only the most recent calls">
          <p>
            Too many calls for one report. Narrow the window.
          </p>
        </NoticeBox>
      )}

      {empty ? (
        <Panel>
          <EmptyState align="start" message={empty.message} hint={empty.hint} />
        </Panel>
      ) : (
        <section aria-label="Across every client">
          <MetricRow className="gap-3! border-b-0! pb-0!">
            <Metric
              place="green"
              label="Usual wait"
              value={formatWait(overall.answer_typical_ms)}
              tone={overTarget(overall.answer_typical_ms, report.typical_target_ms) ? "warn" : "default"}
              hint={`Target ${formatWait(report.typical_target_ms)}`}
            />
            <Metric
              place="festival"
              label="Slow wait"
              value={formatWait(overall.answer_slow_ms)}
              tone={overTarget(overall.answer_slow_ms, report.slow_target_ms) ? "warn" : "default"}
              hint={
                overall.answer_slow_ms == null ? "Needs ten timed calls" : `Target ${formatWait(report.slow_target_ms)}`
              }
            />
            <Metric place="sunrise" label="Over 5 s" value={formatCountOf(overall.slow_reply_problems, "call")} />
            <Metric place="rose" label="Model errors" value={formatCount(overall.model_errors)} />
          </MetricRow>
          {overall.calls_answer_measured === 0 ? (
            <p className="mt-3 text-meta text-ink-muted">No call has an answer time yet.</p>
          ) : null}
        </section>
      )}

      {/* These follow the figures with no tabs over them, so Open all goes under the rows. */}
      <div className={OPEN_ALL_UNDER}>
        <FoldGroup rows className={EVEN_ROWS}>
          {empty ? null : (
            <>
              <Part
                id="reply-client"
                value={slowestClient(report)}
                chip={over > 0 ? formatCountOf(over, "slow call") : null}
                hint="Most calls over target first."
              >
                {report.by_client.length === 0 ? (
                  <EmptyState align="start" message={NONE_TIMED} />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.by_client}
                      columns={clientColumns(view)}
                      getRowId={(row) => row.tenant_id}
                      label="Reply times by client"
                      className="-mb-2"
                    />
                  </>
                )}
              </Part>

              <Part
                id="reply-slowest"
                value={slowestCall(report)}
                hint="By each call's slow wait. Opening one views it as the client."
              >
                {report.worst_calls.length === 0 ? (
                  <EmptyState align="start" message="No measured calls in this window." />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.worst_calls}
                      columns={callColumns(view)}
                      getRowId={(row) => row.call_id}
                      label="Slowest calls"
                      className="-mb-2"
                    />
                  </>
                )}
              </Part>

              <Part
                id="reply-agent"
                value={report.by_agent.length === 0 ? "None timed" : formatCountOf(report.agents_total, "agent")}
                hint={
                  report.agents_total > report.by_agent.length
                    ? `The ${formatCount(report.by_agent.length)} agents with the most calls over target, of ${formatCount(report.agents_total)}.`
                    : "Most calls over target first."
                }
              >
                {report.by_agent.length === 0 ? (
                  <EmptyState align="start" message={NONE_TIMED} />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.by_agent}
                      columns={agentColumns(view)}
                      getRowId={(row) => `${row.tenant_id}:${row.agent_id ?? "none"}`}
                      label="Reply times by agent"
                      className="-mb-2"
                    />
                  </>
                )}
              </Part>

              <Part
                id="reply-split"
                value={longestStep(report)}
                hint="Usual times over every timed turn. Steps overlap, so they do not add up to the wait."
              >
                {report.split_by_turn_detection.length === 0 ? (
                  <EmptyState
                    align="start"
                    message="No turns timed step by step in this window."
                    hint="Each turn is timed from 27 Oct 2026, a few minutes after its call."
                  />
                ) : (
                  <div className="space-y-6">
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                      <SegmentedControl
                        label="Steps to show"
                        value={splitView}
                        onValueChange={(value) => setSplitView(value === "inside" ? "inside" : "steps")}
                        options={[...SPLIT_VIEWS]}
                      />
                      <Glossary columns={splitColumns(splitView)} />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-heading text-ink">By how the agent knows the caller has finished</h3>
                      <DataTable
                        rows={report.split_by_turn_detection}
                        columns={modeSplitColumns(splitView)}
                        getRowId={(row) => row.turn_detection}
                        label="Where the wait goes, by how the agent knows the caller has finished"
                      />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-heading text-ink">By agent</h3>
                      <DataTable
                        rows={report.split_by_agent}
                        columns={agentSplitColumns(splitView)}
                        getRowId={(row) => `${row.tenant_id}:${row.agent_id ?? "none"}:${row.turn_detection}`}
                        label="Where the wait goes, by agent"
                        className="-mb-2"
                      />
                    </div>
                  </div>
                )}
              </Part>

              <Part id="reply-day" value={slowestDay(report)} hint="Calls by the IST day they started.">
                {report.by_day.length === 0 ? (
                  <EmptyState align="start" message={NONE_TIMED} />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.by_day}
                      columns={dayColumns(view)}
                      getRowId={(row) => row.day}
                      label="Reply times by day"
                      className="-mb-2"
                      defaultSort={{ id: "day", direction: "desc" }}
                    />
                  </>
                )}
              </Part>

              <Part id="reply-voice" value={eachVoice(report)} hint="By the voice each call was billed on.">
                {report.by_tier.length === 0 ? (
                  <EmptyState align="start" message={NONE_TIMED} />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.by_tier}
                      columns={tierColumns(view)}
                      getRowId={(row) => row.tier}
                      label="Reply times by voice"
                      className="-mb-2"
                    />
                  </>
                )}
              </Part>

              <Part
                id="reply-setting"
                value={settingsCompared(report)}
                hint="Each call counts under the settings its agent had when it began."
              >
                {report.by_setting.length === 0 ? (
                  <EmptyState align="start" message="No calls in this window." />
                ) : (
                  <>
                    {choice}
                    <DataTable
                      rows={report.by_setting}
                      columns={settingColumns(view)}
                      getRowId={(row) => `${row.setting}:${row.value}`}
                      label="Reply times by call setting"
                      className="-mb-2"
                    />
                  </>
                )}
              </Part>
            </>
          )}
          {report.first_word && <FirstWord times={report.first_word} />}
          {empty ? null : (
            <FoldSection
              id="reply-more"
              title="More figures"
              tone="results"
              icon={BarChart3}
              value={
                <RowValue>
                  {formatCount(overall.calls_answer_measured)} of {formatCountOf(overall.calls, "call")} timed
                </RowValue>
              }
            >
              <RowBody>
                <MoreFigures report={report} />
              </RowBody>
            </FoldSection>
          )}
          <HowMeasured report={report} />
        </FoldGroup>
      </div>
    </PageStack>
  );
}

/** The client with the most calls over target, when one stands out: the table's own order. */
function slowestClient({ by_client: rows }: ReplyTimeReport): string {
  const [first, second] = rows;
  if (!first) return "None timed";
  if (first.calls_over_target > (second?.calls_over_target ?? 0)) return `${first.client_name} is slowest`;
  return formatCountOf(rows.length, "client");
}

function slowestCall({ worst_calls: [worst] }: ReplyTimeReport): string {
  return worst ? `${formatWait(worst.answer_p90_ms)}, ${formatIST(worst.started_at).split(",")[0]}` : "None measured";
}

/** The step's own names are column heads; in a sentence each says what is being done. */
const STEP_DOING: Record<string, string> = {
  wait_before_decision_ms: "knowing they finished",
  model_first_sentence_ms: "thinking",
  voice_ms: "speaking",
};

/** The step the usual turn spends longest in, where most of the timed turns are. */
function longestStep({ split_by_turn_detection: rows }: ReplyTimeReport): string {
  const [most] = [...rows].sort((a, b) => b.turns_timed - a.turns_timed);
  const [longest] = SPLIT_STEPS.filter((step) => step.view === "steps")
    .map((step) => ({ doing: STEP_DOING[step.key] ?? step.label, ms: most?.[step.key] }))
    .filter((step): step is { doing: string; ms: number } => typeof step.ms === "number")
    .sort((a, b) => b.ms - a.ms);
  if (!longest) return "Not timed yet";
  return `Mostly ${longest.doing}, ${formatWait(longest.ms)}`;
}

function slowestDay({ by_day: rows }: ReplyTimeReport): string {
  const [slowest] = rows
    .filter((row) => row.answer_typical_ms != null)
    .sort((a, b) => (b.answer_typical_ms ?? 0) - (a.answer_typical_ms ?? 0));
  if (!slowest) return "None timed";
  return rows.length === 1 ? formatDay(slowest.day) : `Slowest on ${formatDay(slowest.day)}`;
}

function eachVoice({ by_tier: rows }: ReplyTimeReport): string {
  const timed = rows.filter((row) => row.answer_typical_ms != null);
  if (timed.length === 0) return "None timed";
  return timed.map((row) => `${wordsFor(TIER_LABELS, row.tier)} ${formatWait(row.answer_typical_ms)}`).join(", ");
}

function settingsCompared({ by_setting: rows }: ReplyTimeReport): string {
  const settings = new Set(rows.map((row) => row.setting)).size;
  return settings === 0 ? "None" : formatCountOf(settings, "setting");
}

/** What each figure of the chosen set means. */
function Glossary({ columns }: { columns: readonly Pick<FigureColumn<never>, "id" | "header" | "gloss">[] }) {
  return (
    <Why label="What these mean">
      <dl className="space-y-1.5">
        {columns.map((column) => (
          <div key={column.id}>
            <dt className="inline font-semibold text-ink">{column.header}:</dt> <dd className="inline">{column.gloss}</dd>
          </div>
        ))}
      </dl>
    </Why>
  );
}

function MoreFigures({ report }: { report: ReplyTimeReport }) {
  const { overall } = report;
  const slow = (ms: number | null | undefined, say: (ms: number | null | undefined) => string) =>
    ms == null ? undefined : `Slow ${say(ms)}`;
  return (
    <MetricRow>
      <Metric
        label="Calls over target"
        value={
          overall.calls_answer_measured === 0
            ? "—"
            : `${formatCount(overall.calls_over_target)} of ${formatCount(overall.calls_answer_measured)}`
        }
        tone={overall.calls_over_target > 0 ? "warn" : "default"}
        hint="More than one answer in ten was slow"
      />
      <Metric
        label="Turns saved by a backup model"
        value={formatCount(overall.rescues)}
        hint="The first model gave no answer"
      />
      <Metric
        label="Usual first sound"
        value={formatWait(overall.first_sound_typical_ms)}
        hint={slow(overall.first_sound_slow_ms, formatWait)}
      />
      <Metric
        label="Model's first word"
        value={formatMs(overall.first_token_typical_ms)}
        hint={slow(overall.first_token_slow_ms, formatMs)}
      />
      {overall.calls_provider_timed > 0 && (
        <>
          <Metric
            label="Model alone"
            value={formatMs(overall.thinking_first_byte_typical_ms)}
            hint={
              slow(overall.thinking_first_byte_slow_ms, formatMs) ??
              `${formatCountOf(overall.calls_provider_timed, "call")} timed`
            }
          />
          <Metric
            label="Voice alone"
            value={formatMs(overall.speaking_first_byte_typical_ms)}
            hint={slow(overall.speaking_first_byte_slow_ms, formatMs)}
          />
          <Metric
            label="Hearing alone"
            value={formatMs(overall.hearing_processing_typical_ms)}
            hint={slow(overall.hearing_processing_slow_ms, formatMs)}
          />
        </>
      )}
      <Metric label="Longest wait" value={formatWait(overall.answer_worst_ms)} hint="One reply, on one call" />
      <Metric
        label="Knowledge lookups"
        value={formatCount(overall.knowledge_turns)}
        hint={`Over ${formatCountOf(overall.turns, "answered turn")}`}
      />
      <Metric label="Interruptions" value={formatCount(overall.interruptions)} hint="Caller spoke over the agent" />
      <Metric
        label="Long silences"
        value={formatCount(overall.long_silences)}
        hint={`Over ${formatCountOf(overall.turns, "answered turn")}`}
      />
    </MetricRow>
  );
}

function HowMeasured({ report }: { report: ReplyTimeReport }) {
  return (
    <FoldSection
      id="reply-how"
      title="How this is measured"
      tone="compliance"
      icon={Ruler}
      value={
        <RowValue>
          Targets {formatWait(report.typical_target_ms)} and {formatWait(report.slow_target_ms)}
        </RowValue>
      }
    >
      <div className="max-w-prose space-y-3 text-body text-ink-muted">
        <p>{ANSWER_NOTE}</p>
        <p>
          Each call counts once, however long it was. The usual wait is the middle of the calls&rsquo; own usual
          replies. The slow wait is the point nine calls in ten had their slow replies under.
        </p>
        <p>
          The usual wait is judged against its own target. A call is over target when more than one of its answers in
          ten took longer than the slow target. Calls from before answer times are not judged.{" "}
          <Link href={CONFIG_HREF} className={TEXT_ACTION}>
            Change the targets
          </Link>
        </p>
        <p>
          A call&rsquo;s waits arrive when it ends, and each turn&rsquo;s steps a few minutes later. When a filler spoke
          first, the answer&rsquo;s start is worked out from the sound queued behind it.
        </p>
        <p>
          The model&rsquo;s first word is part of the wait, timed from the turn reaching the voice platform, not from
          when the caller stopped.
        </p>
        <p>{RECOGNISER_NOTE}</p>
      </div>
    </FoldSection>
  );
}

/** What passed before the agent's first word, which no turn counts. Our own call loop only. */
function FirstWord({ times }: { times: FirstWordTimes }) {
  return (
    <FoldSection
      id="reply-first-word"
      title="First word"
      tone="test"
      icon={MessageCircle}
      value={
        <RowValue chip={times.cold_starts > 0 ? formatCountOf(times.cold_starts, "slow start") : null}>
          {formatWait(times.typical_ms)}
        </RowValue>
      }
      info={
        <>
          <p>
            From the phone company&rsquo;s audio reaching our call service to the agent&rsquo;s first
            sound. A call that waits for the person to speak first is left out.
          </p>
          <p>
            Time to connect comes before it: from our answer to the phone company to the call service
            asking for the call. It is right to within a second.
          </p>
        </>
      }
    >
      <RowBody>
      <MetricRow>
        <Metric
          label="Usual first word"
          value={formatWait(times.typical_ms)}
          hint={`${times.slow_ms == null ? "" : `Slow ${formatWait(times.slow_ms)} · `}${formatCountOf(times.calls_timed, "call")}`}
        />
        <Metric
          label="The voice's part of it"
          value={formatMs(times.voice_ms)}
          hint={
            [
              times.session_ms == null ? null : `Our own server ${formatMs(times.session_ms)}`,
              times.ready_ms == null ? null : `Getting ready ${formatMs(times.ready_ms)}`,
              times.openings_made_ahead > 0
                ? `${formatCountOf(times.openings_made_ahead, "opening")} made before the call`
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
        <Metric
          label="Time to connect"
          value={formatSeconds(times.connect_typical_s)}
          hint={`${times.connect_worst_s == null ? "" : `Longest ${formatSeconds(times.connect_worst_s)} · `}${formatCountOf(times.calls_connect_timed, "call")}`}
        />
        <Metric
          label="Slow starts"
          value={formatCount(times.cold_starts)}
          tone={times.cold_starts > 0 ? "warn" : "default"}
          hint={
            times.cold_starts > 0
              ? `No agent was ready · longest ${formatSeconds(times.cold_start_worst_s)}`
              : "An agent was ready for every call"
          }
        />
      </MetricRow>
      </RowBody>
    </FoldSection>
  );
}

/**
 * One breakdown, named once in `PARTS`. Each table ends its row with `-mb-2`: its last line already
 * brings room of its own, and look.css trims it only in a `Section`.
 */
function Part({
  id,
  value,
  chip,
  hint,
  children,
}: {
  id: keyof typeof PARTS;
  value: string;
  chip?: string | null;
  hint: ReactNode;
  children: ReactNode;
}) {
  const { label, tone, icon } = PARTS[id];
  return (
    <FoldSection id={id} title={label} tone={tone} icon={icon} hint={hint} value={<RowValue chip={chip}>{value}</RowValue>}>
      <RowBody>{children}</RowBody>
    </FoldSection>
  );
}
