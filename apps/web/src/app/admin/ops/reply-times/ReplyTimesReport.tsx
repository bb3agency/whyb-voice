"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";

import { configHref } from "@/app/admin/ops/config/configSections";
import { FIELD_FLUSH } from "@/components/arc/field";
import { DataTable } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { FoldPanel, FoldPanels } from "@/components/console/foldPanel";
import { Metric, MetricRow } from "@/components/console/metric";
import { PageStack, Panel, PanelSections } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  Disclosure,
  NoticeBox,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatCountOf,
} from "@/components/ui";
import { Why } from "@/components/why";
import {
  ANSWER_NOTE,
  EMPTY_COPY,
  RECOGNISER_NOTE,
  formatMs,
  formatSeconds,
  formatWait,
  type FirstWordTimes,
  type ReplyTimeReport,
} from "@/lib/api/replyTimes";
import { useKeptState } from "@/lib/keptState";
import { lookup } from "@/lib/lookup";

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

/** The sentence at the top of the page, from the report that arrived. */
export function OverTargetSummary({ report }: { report: ReplyTimeReport }) {
  const overall = report.overall;
  if (overall.calls_answer_measured === 0) return <>No call has an answer time yet.</>;
  const over = overall.calls_over_target;
  return (
    <>
      Callers usually wait <b>{formatWait(overall.answer_typical_ms)}</b>.{" "}
      <span className={over > 0 ? "font-semibold text-danger" : undefined}>
        {formatCount(over)} of {formatCountOf(overall.calls_answer_measured, "call")}{" "}
        {over === 1 ? "is" : "are"} over target.
      </span>
    </>
  );
}

/**
 * The breakdowns, in the order they answer "who waited": the clients and calls to open first
 * stand open, the rest are one press away.
 */
const PARTS = [
  { id: "reply-client", label: "By client", open: true },
  { id: "reply-slowest", label: "Slowest calls", open: true },
  { id: "reply-agent", label: "By agent", open: false },
  { id: "reply-split", label: "Where the wait goes", open: false },
  { id: "reply-day", label: "By day", open: false },
  { id: "reply-voice", label: "By voice", open: false },
  { id: "reply-setting", label: "By call setting", open: false },
] as const;
type PartId = (typeof PARTS)[number]["id"];

/** The report, given one that arrived. Every figure is the server's. */
export function ReplyTimesReport({ report }: { report: ReplyTimeReport }) {
  const overall = report.overall;
  const empty = report.empty_reason ? lookup(EMPTY_COPY, report.empty_reason) : undefined;
  // A press on a jump opens the part it goes to; a second press opens it again if it was folded since.
  const [opened, setOpened] = useState<Partial<Record<PartId, number>>>({});

  const [view, setView] = useKeptState<FigureView>("ops.reply-times:view", "waits");
  const [splitView, setSplitView] = useState<SplitView>("steps");
  const jump = (id: PartId) => setOpened((was) => ({ ...was, [id]: (was[id] ?? 0) + 1 }));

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
        <>
        <Panel>
          <EmptyState align="start" message={empty.message} hint={empty.hint} />
        </Panel>
        {report.first_word && <FirstWord times={report.first_word} />}
        </>
      ) : (
        <>
          <Panel>
            <section aria-label="Across every client">
              <PanelSections>
                <MetricRow>
                  <Metric
                    label="Usual wait"
                    value={formatWait(overall.answer_typical_ms)}
                    tone={overTarget(overall.answer_typical_ms, report.typical_target_ms) ? "warn" : "default"}
                    hint={`Target ${formatWait(report.typical_target_ms)} · ${formatCount(overall.calls_answer_measured)} of ${formatCountOf(overall.calls, "call")} timed`}
                  />
                  <Metric
                    label="Slow wait"
                    value={formatWait(overall.answer_slow_ms)}
                    tone={overTarget(overall.answer_slow_ms, report.slow_target_ms) ? "warn" : "default"}
                    hint={
                      overall.answer_slow_ms == null
                        ? "Needs ten calls with an answer time"
                        : `Target ${formatWait(report.slow_target_ms)} · 9 calls in 10 were faster`
                    }
                  />
                  <Metric
                    label="Replies over 5 s"
                    value={formatCount(overall.slow_reply_problems)}
                    tone={overall.slow_reply_problems > 0 ? "warn" : "default"}
                    hint="Calls with at least one"
                  />
                  <Metric
                    label="Model errors"
                    value={formatCount(overall.model_errors)}
                    tone={overall.model_errors > 0 ? "warn" : "default"}
                    hint={`${formatCountOf(overall.rescues, "turn")} saved by a backup model`}
                  />
                </MetricRow>
                <Disclosure
                  variant="inline"
                  headingLevel={3}
                  title="More figures"
                  subtitle="First sound, the model's first word, longest wait, lookups, interruptions and silences."
                >
                  <MoreFigures report={report} />
                </Disclosure>
              </PanelSections>
            </section>
          </Panel>

          {report.first_word && <FirstWord times={report.first_word} />}

          <FoldPanels
            header={
              <>
                {/* Below 1100px the seven buttons take two lines and push Collapse all onto a third. */}
                <label className="block min-[68.75rem]:hidden sm:w-64" htmlFor="reply-jump">
                  <span className="sr-only">Jump to</span>
                  <select
                    id="reply-jump"
                    value=""
                    className={FIELD_FLUSH}
                    onChange={(event) => {
                      const part = PARTS.find((one) => one.id === event.target.value);
                      if (!part) return;
                      jump(part.id);
                      document.getElementById(part.id)?.scrollIntoView?.({ block: "start" });
                    }}
                  >
                    <option value="" disabled>
                      Jump to a part
                    </option>
                    {PARTS.map((part) => (
                      <option key={part.id} value={part.id}>
                        {part.label}
                      </option>
                    ))}
                  </select>
                </label>
                <nav aria-label="Parts of the report" className="flex flex-wrap gap-2 max-[68.75rem]:hidden">
                  {PARTS.map((part) => (
                    <a key={part.id} href={`#${part.id}`} className={SECONDARY_BUTTON_SM} onClick={() => jump(part.id)}>
                      {part.label}
                    </a>
                  ))}
                </nav>
              </>
            }
          >
            <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
              <SegmentedControl
                label="Figures in the tables"
                value={view}
                onValueChange={(value) => setView(FIGURE_VIEWS.find((one) => one.value === value)?.value ?? "waits")}
                options={[...FIGURE_VIEWS]}
              />
              <Glossary columns={figureColumns(view)} />
            </div>
            <Part id="reply-client" opened={opened["reply-client"]} hint="Most calls over target first.">
              {report.by_client.length === 0 ? (
                <EmptyState align="start" message={NONE_TIMED} />
              ) : (
                <DataTable
                  rows={report.by_client}
                  columns={clientColumns(view)}
                  getRowId={(row) => row.tenant_id}
                  label="Reply times by client"
                  className="-mb-2"
                />
              )}
            </Part>

            <Part
              id="reply-slowest"
              opened={opened["reply-slowest"]}
              hint="By each call's slow wait. Opening one views it as the client."
            >
              {report.worst_calls.length === 0 ? (
                <EmptyState align="start" message="No measured calls in this window." />
              ) : (
                <DataTable
                  rows={report.worst_calls}
                  columns={callColumns(view)}
                  getRowId={(row) => row.call_id}
                  label="Slowest calls"
                  className="-mb-2"
                />
              )}
            </Part>

            <Part
              id="reply-agent"
              opened={opened["reply-agent"]}
              hint={
                report.agents_total > report.by_agent.length
                  ? `The ${formatCount(report.by_agent.length)} agents with the most calls over target, of ${formatCount(report.agents_total)}.`
                  : "Most calls over target first."
              }
            >
              {report.by_agent.length === 0 ? (
                <EmptyState align="start" message={NONE_TIMED} />
              ) : (
                <DataTable
                  rows={report.by_agent}
                  columns={agentColumns(view)}
                  getRowId={(row) => `${row.tenant_id}:${row.agent_id ?? "none"}`}
                  label="Reply times by agent"
                  className="-mb-2"
                />
              )}
            </Part>

            <Part
              id="reply-split"
              opened={opened["reply-split"]}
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

            <Part id="reply-day" opened={opened["reply-day"]} hint="Calls by the IST day they started.">
              {report.by_day.length === 0 ? (
                <EmptyState align="start" message={NONE_TIMED} />
              ) : (
                <DataTable
                  rows={report.by_day}
                  columns={dayColumns(view)}
                  getRowId={(row) => row.day}
                  label="Reply times by day"
                  className="-mb-2"
                  defaultSort={{ id: "day", direction: "desc" }}
                />
              )}
            </Part>

            <Part id="reply-voice" opened={opened["reply-voice"]} hint="By the voice each call was billed on.">
              {report.by_tier.length === 0 ? (
                <EmptyState align="start" message={NONE_TIMED} />
              ) : (
                <DataTable
                  rows={report.by_tier}
                  columns={tierColumns(view)}
                  getRowId={(row) => row.tier}
                  label="Reply times by voice"
                  className="-mb-2"
                />
              )}
            </Part>

            <Part
              id="reply-setting"
              opened={opened["reply-setting"]}
              hint="Each call counts under the settings its agent had when it began."
            >
              {report.by_setting.length === 0 ? (
                <EmptyState align="start" message="No calls in this window." />
              ) : (
                <DataTable
                  rows={report.by_setting}
                  columns={settingColumns(view)}
                  getRowId={(row) => `${row.setting}:${row.value}`}
                  label="Reply times by call setting"
                  className="-mb-2"
                />
              )}
            </Part>
          </FoldPanels>
        </>
      )}
      <HowMeasured />
    </PageStack>
  );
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
    <MetricRow className="pt-2">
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

function HowMeasured() {
  return (
    <FoldPanel title="How this is measured" defaultOpen={false}>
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
    </FoldPanel>
  );
}

/** What passed before the agent's first word, which no turn counts. Our own call loop only. */
function FirstWord({ times }: { times: FirstWordTimes }) {
  return (
    <Section
      panel
      title="First word"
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
    </Section>
  );
}

/**
 * One breakdown, named once in `PARTS` for its jump and its own heading. Each table ends its fold
 * with `-mb-2`: its last row already brings room of its own, and look.css trims it only in a `Section`.
 */
function Part({ id, opened, hint, children }: { id: PartId; opened?: number; hint: ReactNode; children: ReactNode }) {
  const part = PARTS.find((entry) => entry.id === id);
  return (
    <FoldPanel id={id} title={part?.label ?? ""} hint={hint} defaultOpen={part?.open} reveal={opened}>
      {children}
    </FoldPanel>
  );
}
