"use client";

import Link from "next/link";

import { useAdminAccess } from "@/app/admin/access";
import { useMayRead } from "@/app/admin/ops/useMayRead";
import { WaitingFigures, WaitingTable } from "@/components/arc/waiting";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { FoldPanel } from "@/components/console/foldPanel";
import { InfoTip } from "@/components/console/infoTip";
import { Metric, MetricRow } from "@/components/console/metric";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel, PanelSections } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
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
  const report = usePipQuality(realm, days, useMayRead(access));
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

  const pending = !access.refused && !data && report.error == null;
  return (
    <PageStack>
      <PageTop
        summaryPending={pending && "2 areas and 1 tool are low."}
        summary={
          <>
            {data && data.questions > 0 ? (
              <NeedsALook report={data} />
            ) : pending ? null : (
              "How Pip's answers went: done, rated, failed or slow."
            )}{" "}
            <InfoTip label="What these scores are">
              <p>
                An answer is done when an action it took is still in place, it opened a screen,
                or the person gave it a thumbs up.
              </p>
              <p>
                An action is undone when someone took it back, and failed when it did not go
                through. A proposal is accepted when someone pressed its confirm button.
              </p>
              <p>Only answer ids are kept here, never what was said.</p>
            </InfoTip>
          </>
        }
        actions={
          access.refused ? undefined : (
            <>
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
            </>
          )
        }
      />

      {access.refused ? (
        <Panel>
          <Refused reason={access.reason} />
        </Panel>
      ) : report.error != null ? (
        <Panel>
          <ReadFailure error={report.error} what="Pip's scores could not be read" onRetry={() => void report.refetch()} />
        </Panel>
      ) : !data ? (
        <>
          <Panel className="space-y-6">
            <WaitingFigures label="Loading Pip's scores" />
            <WaitingFigures />
          </Panel>
          <Panel>
            <WaitingTable rows={6} columns={6} />
          </Panel>
        </>
      ) : (
        <PipQualityReportView report={data} />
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

/** What needs a look, in the page's first line. */
function NeedsALook({ report }: { report: PipQualityReport }) {
  const areas = report.by_area.filter((row) => row.figures.low.length > 0).length;
  const tools = report.by_tool.filter((row) => row.figures.low.length > 0).length;
  if (areas === 0 && tools === 0) return <>No area or tool is low.</>;
  return (
    <>
      <b>
        {[areas > 0 ? formatCountOf(areas, "area") : null, tools > 0 ? formatCountOf(tools, "tool") : null]
          .filter(Boolean)
          .join(" and ")}
      </b>{" "}
      {areas + tools === 1 ? "is" : "are"} low.
    </>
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
          message="No questions in this window"
          hint="Scores appear once people ask Pip something."
        />
      </Panel>
    );
  }
  const lowGroups = [
    ...report.by_area
      .filter((row) => row.figures.low.length > 0)
      .map((row) => ({ name: areaLabel(row.area), figures: row.figures })),
    ...report.by_tool
      .filter((row) => row.figures.low.length > 0)
      .map((row) => ({ name: toolLabel(row.tool), figures: row.figures })),
  ];
  const lowTools = report.by_tool.filter((row) => row.figures.low.length > 0).length;
  const attempts = overall.actions_done + overall.actions_undone + overall.actions_failed;
  return (
    <>
      <Panel>
      {!report.complete && (
        <p className="mb-4 text-meta text-ink-muted">
          This window had more answers than one report reads; the newest are shown.
        </p>
      )}
      <PanelSections>
      <MetricRow label="Overall">
        <Metric
          label="Ended with it done"
          value={formatShare(overall.done_share)}
          hint={`${formatCount(overall.done)} of ${formatCount(overall.answers)} answers`}
        />
        <Metric
          label="Thumbs down"
          value={formatShare(overall.thumbs_down_share)}
          tone={overall.low.includes("thumbs_down") ? "warn" : "default"}
          hint={`${formatCount(overall.thumbs_up)} up · ${formatCount(overall.thumbs_down)} down`}
        />
        <Metric
          label="Actions failed"
          value={formatShare(overall.action_failure_share)}
          tone={overall.low.includes("action_failures") ? "warn" : "default"}
          hint={`${formatCount(overall.actions_failed)} of ${formatCount(attempts)} · ${formatCount(overall.actions_undone)} undone`}
        />
        <Metric
          label="Usual first word"
          value={formatWait(overall.first_token_typical_ms)}
          hint={
            [
              overall.first_token_slow_ms == null ? null : `Slow ${formatWait(overall.first_token_slow_ms)}`,
              overall.total_typical_ms == null ? null : `Whole answer ${formatWait(overall.total_typical_ms)}`,
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
      </MetricRow>

      <MetricRow label="Refusals and backups">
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
      </PanelSections>
      </Panel>

      {/* What to open next comes straight after the score; the tables behind it follow. */}
      <Section panel title="Answers to review">
        {lowGroups.length === 0 ? (
          <p className="text-body text-ink-muted">No area or tool is low in this window.</p>
        ) : (
          <div className="space-y-4">
            {lowGroups.map((group) => (
              <div key={group.name}>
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
      </Section>

      <Section
        panel
        title="By area"
      >
        <p className="mb-2 max-w-prose text-meta text-ink-muted">
          Low means at least {formatShare(report.thumbs_down_low_share)} thumbs down over{" "}
          {formatCount(report.min_votes)} votes, or {formatShare(report.action_failure_low_share)} of actions failing
          over {formatCount(report.min_attempts)}.
        </p>
        {report.by_area.length === 0 ? (
          <EmptyState align="start" message="No area had an answer in this window" />
        ) : (
          <DataTable
            rows={report.by_area}
            columns={AREA_COLUMNS}
            getRowId={(row) => row.area}
            label="Pip's scores by area"
            className="-mb-2"
          />
        )}
      </Section>

      <div className="flex min-w-0 flex-col gap-3 empty:hidden">
      <FoldPanel
        title="By tool"
        aside={
          lowTools > 0 ? <StatusPill tone="warn">{lowTools} low</StatusPill> : formatCountOf(report.by_tool.length, "tool")
        }
        defaultOpen={false}
      >
        {report.by_tool.length === 0 ? (
          <EmptyState align="start" message="No answer used a tool in this window" />
        ) : (
          <DataTable
            rows={report.by_tool}
            columns={TOOL_COLUMNS}
            getRowId={(row) => row.tool}
            label="Pip's scores by tool"
            className="-mb-2"
          />
        )}
      </FoldPanel>

      {overall.reasons.length > 0 && (
        <FoldPanel
          title="Why people rated answers down"
          aside={formatCountOf(overall.reasons.length, "reason")}
          defaultOpen={false}
        >
          <ul className="space-y-1 text-body text-ink">
            {overall.reasons.map((row) => (
              <li key={row.reason}>
                {reasonLabel(row.reason)}: {formatCount(row.count)}
              </li>
            ))}
          </ul>
        </FoldPanel>
      )}
      </div>
    </>
  );
}
