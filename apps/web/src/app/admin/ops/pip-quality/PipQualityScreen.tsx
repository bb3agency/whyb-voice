"use client";

import Link from "next/link";
import { Gauge, LayoutGrid, MessageCircleWarning, ThumbsDown, Wrench } from "lucide-react";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { CampaignTop } from "@/app/c/[slug]/campaigns/CampaignTop";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { WaitingFigures, WaitingTable } from "@/components/arc/waiting";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { Metric, MetricRow } from "@/components/console/metric";
import { PageStack, Panel } from "@/components/console/panel";
import { OPEN_ALL_UNDER, RowBody, RowValue } from "@/components/console/rowValue";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { CopyButton } from "@/components/interior/copy-button";
import { ANY_LENGTH_LABEL, formatCount, formatCountOf } from "@/components/ui";
import {
  LOW_LABELS,
  PIP_DEFAULT_WINDOW_DAYS,
  PIP_WINDOW_CHOICES,
  WHY_LABELS,
  areaLabel,
  providerName,
  reasonLabel,
  formatShare,
  toolLabel,
  usePipQuality,
  type PipAreaQuality,
  type PipQualityFigures,
  type PipQualityReport,
  type PipRealm,
  type PipToolQuality,
} from "@/lib/api/pipQuality";
import { formatWait } from "@/lib/api/replyTimes";
import { useKeptState } from "@/lib/keptState";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { asText } from "@/lib/copilot/types";

import { ReadFailure, Refused } from "@/components/admin/readFailure";
import { useClientNames } from "../useClientNames";
import { PipWhatsAppUse } from "./PipWhatsAppUse";

const REALM_OPTIONS: { value: PipRealm; label: string }[] = [
  { value: "client", label: "Client Pip" },
  { value: "admin", label: "Admin Pip" },
];

/**
 * The console half of `GET /v1/ops/copilot-quality` (D-937): how Pip's answers went, per
 * area and per tool, over the last 7 or 30 days, for the client Pip or the admin Pip. Each
 * low score lists example answer ids to review. `ops:manage` gates the read.
 */
export function PipQualityScreen() {
  const [days, setDays] = useKeptState("ops.pip-quality:days", PIP_DEFAULT_WINDOW_DAYS);
  const [realm, setRealm] = useKeptState<PipRealm>("ops.pip-quality:realm", "client");
  const access = useAdminAccess("ops:manage", "read Pip's quality scores");
  const mayRead = useMayRead(access);
  const report = usePipQuality(realm, days, mayRead);
  const data = report.data;

  useCopilotSurface({
    route: "/admin/ops/pip-quality",
    title: "Pip quality",
    realm: "admin",
    saves: "view",
    fields: [
      {
        id: "pip-quality-days",
        label: "Window (days)",
        type: "select",
        value: String(days),
        options: PIP_WINDOW_CHOICES.map((choice) => ({
          value: String(choice),
          label: `Last ${choice} days`,
        })),
      },
      {
        id: "pip-quality-realm",
        label: "Which Pip",
        type: "select",
        value: realm,
        options: REALM_OPTIONS,
      },
    ],
    facts: access.refused
      ? [{ key: "report", label: "The report", value: "withheld — this admin account may not read it" }]
      : data
        ? [
            { key: "answers", label: "Answers in the window", value: String(data.overall.answers) },
            { key: "done", label: "Share ending with the thing done", value: formatShare(data.overall.done_share) },
            {
              key: "thumbs",
              label: "Thumbs up / down",
              value: `${data.overall.thumbs_up} / ${data.overall.thumbs_down}`,
            },
            {
              key: "low_areas",
              label: "Areas with a low score",
              value:
                data.by_area
                  .filter((row) => row.figures.low.length > 0)
                  .map((row) => `${areaLabel(row.area)}: ${row.figures.low.map((l) => LOW_LABELS[l]).join(", ")}`)
                  .join("; ") || "none",
            },
          ]
        : [
            {
              key: "report",
              label: "The report",
              value: report.error ? "could not be read" : "still loading",
            },
          ],
    apply: (items) => {
      for (const item of items) {
        const value = asText(item.value);
        if (item.field_id === "pip-quality-days" && PIP_WINDOW_CHOICES.includes(Number(value))) {
          setDays(Number(value));
        }
        if (item.field_id === "pip-quality-realm" && (value === "client" || value === "admin")) {
          setRealm(value);
        }
      }
    },
  });

  return (
    <PageStack className="relative">
      <CampaignTop list />
      {access.refused ? null : (
        // Level with the tabs where the page is wide enough for both.
        <div className="flex gap-2 max-sm:[&>*]:min-w-0 max-sm:[&>*]:flex-auto xl:absolute xl:-top-13 xl:right-0">
          <SegmentedControl
            fill
            label="Which Pip"
            value={realm}
            onValueChange={(value) => setRealm(value === "admin" ? "admin" : "client")}
            options={REALM_OPTIONS}
          />
          <SegmentedControl
            fill
            label="Window"
            value={String(days)}
            onValueChange={(value) => setDays(Number(value))}
            options={PIP_WINDOW_CHOICES.map((choice) => ({ value: String(choice), label: `${choice} days` }))}
          />
        </div>
      )}

      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : report.error != null ? (
        <Panel>
          <ReadFailure error={report.error} what="Pip's scores did not load." onRetry={() => void report.refetch()} />
        </Panel>
      ) : !data ? (
        <>
          <Panel>
            <WaitingFigures label="Loading Pip's scores" />
          </Panel>
          <Panel>
            <WaitingTable rows={5} columns={3} />
          </Panel>
        </>
      ) : (
        <>
          <PipQualityReportView report={data} />
          <PipWhatsAppUse enabled={mayRead} />
        </>
      )}
    </PageStack>
  );
}

function LowPills({ figures }: { figures: PipQualityFigures }) {
  if (figures.low.length === 0) return <span className="text-ink-faint">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {figures.low.map((low) => (
        <StatusPill key={low} tone="warn">
          {LOW_LABELS[low]}
        </StatusPill>
      ))}
    </span>
  );
}

const DASH = <span className="text-ink-faint">—</span>;

/** "4 done, 1 undone": what went well first, and a bad count only where there is one. */
function Counted({ good, bad }: { good: [number, string]; bad: [number, string][] }) {
  const wrong = bad.filter(([count]) => count > 0);
  if (good[0] === 0 && wrong.length === 0) return DASH;
  return (
    <span className="inline-block">
      <span className="whitespace-nowrap">
        {formatCount(good[0])} {good[1]}
      </span>
      {wrong.length > 0 ? (
        <span className="block whitespace-nowrap text-meta text-warn">
          {wrong.map(([count, word]) => `${formatCount(count)} ${word}`).join(", ")}
        </span>
      ) : null}
    </span>
  );
}

const Actions = ({ figures }: { figures: PipQualityFigures }) => (
  <Counted good={[figures.actions_done, "done"]} bad={[[figures.actions_undone, "undone"], [figures.actions_failed, "failed"]]} />
);

const AREA_COLUMNS: DataColumn<PipAreaQuality>[] = [
  { id: "area", header: "Area", cell: (row) => areaLabel(row.area), sort: { value: (row) => areaLabel(row.area) } },
  { id: "low", header: "Low", cell: (row) => <LowPills figures={row.figures} /> },
  {
    id: "answers",
    header: "Answers",
    align: "right",
    cell: (row) => formatCount(row.figures.answers),
    sort: { value: (row) => row.figures.answers, kind: "number", first: "desc" },
  },
  {
    id: "done",
    header: "Done",
    align: "right",
    cell: (row) => formatShare(row.figures.done_share),
    sort: { value: (row) => row.figures.done_share, kind: "number" },
  },
  {
    id: "thumbs",
    header: "Rated",
    align: "right",
    cell: (row) => <Counted good={[row.figures.thumbs_up, "up"]} bad={[[row.figures.thumbs_down, "down"]]} />,
  },
  {
    id: "actions",
    header: "Actions",
    // Counts, not buttons: a phone's card keeps the column's name beside them.
    card: "field",
    align: "right",
    cell: (row) => <Actions figures={row.figures} />,
  },
  {
    id: "first",
    header: "First word",
    align: "right",
    cell: (row) => <span className="whitespace-nowrap">{formatWait(row.figures.first_token_typical_ms)}</span>,
    hideBelow: "xl",
  },
];

const TOOL_COLUMNS: DataColumn<PipToolQuality>[] = [
  {
    id: "tool",
    header: "Tool",
    cell: (row) => (
      <span className="block">
        {toolLabel(row.tool)}
        <code className="block text-meta font-normal text-ink-muted [overflow-wrap:anywhere]">{row.tool}</code>
      </span>
    ),
    sort: { value: (row) => toolLabel(row.tool) },
  },
  { id: "low", header: "Low", cell: (row) => <LowPills figures={row.figures} /> },
  { id: "area", header: "Area", cell: (row) => areaLabel(row.area), hideBelow: "lg" },
  {
    id: "answers",
    header: "Answers",
    align: "right",
    cell: (row) => formatCount(row.figures.answers),
    sort: { value: (row) => row.figures.answers, kind: "number", first: "desc" },
  },
  {
    id: "failed",
    header: "Did not run",
    align: "right",
    cell: (row) => {
      const said = [
        row.figures.tool_failures > 0 ? `${formatCount(row.figures.tool_failures)} failed` : null,
        row.figures.permission_refusals > 0 ? `${formatCount(row.figures.permission_refusals)} refused` : null,
      ].filter(Boolean);
      return said.length > 0 ? <span className="whitespace-nowrap text-warn">{said.join(", ")}</span> : DASH;
    },
  },
  {
    id: "actions",
    header: "Actions",
    // Counts, not buttons: a phone's card keeps the column's name beside them.
    card: "field",
    align: "right",
    cell: (row) => (row.is_action ? <Actions figures={row.figures} /> : DASH),
  },
  {
    id: "proposals",
    header: "Proposals",
    align: "right",
    cell: (row) => (
      <Counted
        good={[row.figures.proposals_accepted, "accepted"]}
        bad={[[row.figures.proposals_abandoned, "left open"]]}
      />
    ),
    hideBelow: "xl",
  },
];

/** The report itself, exported so a test can render it from a fixture. */
export function PipQualityReportView({ report }: { report: PipQualityReport }) {
  const overall = report.overall;
  const nameOf = useClientNames();
  if (report.questions === 0) {
    return (
      <Panel>
        <EmptyState
          align="start"
          message="No questions in this window."
          hint="Scores appear once people ask Pip something."
        />
      </Panel>
    );
  }
  const lowGroups = [
    ...report.by_area
      .filter((row) => row.figures.low.length > 0)
      .map((row) => ({ id: `area:${row.area}`, name: areaLabel(row.area), figures: row.figures })),
    ...report.by_tool
      .filter((row) => row.figures.low.length > 0)
      .map((row) => ({ id: `tool:${row.tool}`, name: toolLabel(row.tool), figures: row.figures })),
  ];
  const lowAreas = report.by_area.filter((row) => row.figures.low.length > 0);
  const lowTools = report.by_tool.filter((row) => row.figures.low.length > 0);
  // One answer stands under its area and its tool: one answer to review.
  const examples = [
    ...new Map(lowGroups.flatMap((group) => group.figures.examples).map((one) => [one.turn_id, one])).values(),
  ];
  return (
    <>
      {!report.complete && (
        <p className="text-meta text-ink-muted">
          This window had more answers than one report reads; the newest are shown.
        </p>
      )}
      <section aria-label="Overall" className="grid grid-cols-2 gap-3 max-[18rem]:grid-cols-1 lg:grid-cols-4">
        <Metric place="green" label="Did the job" value={formatShare(overall.done_share)} />
        <Metric
          place="sunrise"
          label="Thumbs down"
          value={formatShare(overall.thumbs_down_share)}
          tone={overall.low.includes("thumbs_down") ? "warn" : "default"}
        />
        <Metric
          place="garden"
          label="Actions failed"
          value={formatShare(overall.action_failure_share)}
          tone={overall.low.includes("action_failures") ? "warn" : "default"}
        />
        <Metric place="evening" label="First word" value={formatWait(overall.first_token_typical_ms)} />
      </section>

      {/* One left edge for what each row holds now. */}
      <div className={OPEN_ALL_UNDER}>
      <FoldGroup rows className="sm:[&>[data-fold-row]>div>h2]:min-w-60">
        <FoldSection
          id="review"
          title="Answers to review"
          tone="test"
          icon={MessageCircleWarning}
          value={
            <RowValue chip={examples.length > 0 ? formatCount(examples.length) : null} tone="stop">
              {examples.length === 0 ? "None" : capital(examples[0]!.note || WHY_LABELS[examples[0]!.why])}
            </RowValue>
          }
          done={lowGroups.length === 0}
          info={<p>Examples from each area and tool that is low. Only answer ids are kept here, never what was said.</p>}
        >
          {lowGroups.length === 0 ? (
            <p className="text-body text-ink-muted">No area or tool is low in this window.</p>
          ) : (
            <div className="space-y-4">
              {lowGroups.map((group) => (
                <div key={group.id}>
                  <h3 className="text-body font-semibold text-ink">{group.name}</h3>
                  <ul className="mt-1 divide-y divide-line">
                    {group.figures.examples.map((example) => (
                      <li key={example.turn_id} className="space-y-0.5 py-2 last:pb-0">
                        <p className="text-body text-ink">
                          {WHY_LABELS[example.why]}
                          {example.note ? <>: &ldquo;{example.note}&rdquo;</> : null}
                        </p>
                        {/* From a tablet up the line is one row high: its controls lie over the room under it. */}
                        <div className="flex flex-wrap items-baseline gap-x-3 text-meta text-ink-muted sm:-mb-2 sm:touch:-mb-3.5">
                          {example.tenant_id ? (
                            <Link href={`/admin/tenants/${example.tenant_id}`} className={`${TEXT_ACTION} ${ANY_LENGTH_LABEL}`}>
                              {nameOf(example.tenant_id) ?? "Open the client"}
                            </Link>
                          ) : null}
                          <span className="inline-flex min-w-0 items-baseline gap-1">
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              Answer <code>{example.turn_id}</code>
                            </span>
                            <CopyButton value={example.turn_id} label="Copy the answer's id" />
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </FoldSection>

        <FoldSection
          id="areas"
          title="By area"
          tone="people"
          icon={LayoutGrid}
          value={
            <RowValue chip={lowAreas.length > 0 ? `${formatCount(lowAreas.length)} low` : null}>
              {lowAreas.length > 0
                ? `${lowAreas.map((row) => areaLabel(row.area)).join(", ")} ${lowAreas.length === 1 ? "is" : "are"} rated low`
                : formatCountOf(report.by_area.length, "area")}
            </RowValue>
          }
          info={
            <>
              <p>
                Low means at least {formatShare(report.thumbs_down_low_share)} thumbs down over{" "}
                {formatCount(report.min_votes)} votes, or {formatShare(report.action_failure_low_share)} of actions failing
                over {formatCount(report.min_attempts)}.
              </p>
              <p>
                An answer is done when an action it took is still in place, it opened a screen,
                or the person gave it a thumbs up.
              </p>
              <p>
                An action is undone when someone took it back, and failed when it did not go
                through. A proposal is accepted when someone pressed its confirm button.
              </p>
            </>
          }
        >
          <RowBody className="space-y-3">
            <Totals figures={overall} />
            {report.by_area.length === 0 ? (
              <EmptyState align="start" message="No area had an answer in this window." />
            ) : (
              <DataTable
                rows={report.by_area}
                columns={AREA_COLUMNS}
                getRowId={(row) => row.area}
                label="Pip's scores by area"
                className="-mb-2"
              />
            )}
          </RowBody>
        </FoldSection>

        <FoldSection
          id="tools"
          title="By tool"
          tone="settings"
          icon={Wrench}
          value={
            <RowValue chip={lowTools.length > 0 ? `${formatCount(lowTools.length)} low` : null}>
              {formatCountOf(report.by_tool.length, "tool")}
            </RowValue>
          }
        >
          <RowBody>
            {report.by_tool.length === 0 ? (
              <EmptyState align="start" message="No answer used a tool in this window." />
            ) : (
              <DataTable
                rows={report.by_tool}
                columns={TOOL_COLUMNS}
                getRowId={(row) => row.tool}
                label="Pip's scores by tool"
                className="-mb-2"
              />
            )}
          </RowBody>
        </FoldSection>

        {overall.reasons.length > 0 && (
          <FoldSection
            id="reasons"
            title="Why people rated it down"
            tone="task"
            icon={ThumbsDown}
            value={formatCountOf(overall.reasons.length, "reason")}
          >
            <ul className="space-y-1 text-body text-ink">
              {overall.reasons.map((row) => (
                <li key={row.reason}>
                  {reasonLabel(row.reason)}: {formatCount(row.count)}
                </li>
              ))}
            </ul>
          </FoldSection>
        )}

        <FoldSection id="limits" title="Limits and backups" tone="results" icon={Gauge} value={limitsLine(report)}>
          <MetricRow label="Refusals and backups" className="border-b-0! pb-0!">
            {report.refusals.length === 0 ? (
              <Metric label="Questions refused" value="0" />
            ) : (
              report.refusals.map((row) => (
                <Metric key={row.reason} label={reasonLabel(row.reason)} value={formatCount(row.count)} />
              ))
            )}
            <Metric label="Permission refusals" value={formatCount(overall.permission_refusals)} />
            <Metric
              label="Backup model"
              value={formatCount(overall.fell_back)}
              hint={
                report.by_provider.length === 0
                  ? "Answers it gave"
                  : `Of ${formatCountOf(overall.answers, "answer")}: ${report.by_provider
                      .map((row) => `${formatCount(row.answers)} ${providerName(row.provider)}`)
                      .join(", ")}`
              }
            />
            <Metric
              label="Proposals accepted"
              value={`${formatCount(overall.proposals_accepted)} of ${formatCount(overall.proposals)}`}
              hint={`${formatCount(overall.proposals_abandoned)} left open`}
            />
          </MetricRow>
        </FoldSection>
      </FoldGroup>
      </div>
    </>
  );
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The counts behind the four figures at the top. */
function Totals({ figures }: { figures: PipQualityFigures }) {
  const attempts = figures.actions_done + figures.actions_undone + figures.actions_failed;
  return (
    <p className="max-w-prose text-body text-ink">
      {formatCount(figures.done)} of {formatCountOf(figures.answers, "answer")} did the job.{" "}
      {formatCount(figures.thumbs_up)} thumbs up, {formatCount(figures.thumbs_down)} down.{" "}
      {formatCount(figures.actions_failed)} of {formatCountOf(attempts, "action")} failed,{" "}
      {formatCount(figures.actions_undone)} undone.
      {figures.first_token_slow_ms == null ? null : ` A slow first word takes ${formatWait(figures.first_token_slow_ms)}.`}
      {figures.total_typical_ms == null ? null : ` The whole answer usually takes ${formatWait(figures.total_typical_ms)}.`}
    </p>
  );
}

/** What was refused and what the backup answered, on the row's one line. */
function limitsLine({ refusals, overall }: PipQualityReport): string {
  const limited = refusals.filter((row) => row.reason === "fair_use").reduce((sum, row) => sum + row.count, 0);
  const refused = refusals.filter((row) => row.reason !== "fair_use").reduce((sum, row) => sum + row.count, 0);
  return (
    [
      limited > 0 ? `${formatCount(limited)} hit the daily limit` : null,
      refused > 0 ? `${formatCount(refused)} refused` : null,
      overall.fell_back > 0 ? `${formatCount(overall.fell_back)} on backup` : null,
    ]
      .filter(Boolean)
      .join(", ") || "None"
  );
}
