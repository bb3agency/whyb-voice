"use client";

import Link from "next/link";
import { ArrowRight, Download, Target } from "lucide-react";

import { formatDateRange } from "@/components/arc/ist-dates";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { SECONDARY_BUTTON_SM, Skeleton, formatCount, shareText } from "@/components/ui";
import { useQualityWeeks, type QualityWeek } from "@/lib/api/analytics";
import { useClientRealm } from "@/lib/api/session";
import { saveCsv, tableCsv } from "@/lib/csvDownload";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

export const QUALITY_COPY = {
  title: "Goals and mistakes",
  info:
    "Every answered call is read once after it ends. Campaign goal reached counts calls with a clear yes or no. Your own test calls are left out. India time, weeks start on Monday.",
  loading: "Reading the weeks",
  error: "Your goals and mistakes did not load.",
  empty: "No answered calls have been read yet.",
  none: "No calls read yet",
  download: "Download",
  questions: "Questions to answer",
} as const;

const HEADERS = ["Week", "Calls read", "Campaign goal reached", "Could not answer", "With a mistake"] as const;

function goalWords(week: QualityWeek): string {
  if (week.judged === 0) return "—";
  return `${formatCount(week.goal_reached)} of ${formatCount(week.judged)} (${shareText(week.goal_reached, week.judged)})`;
}

function cells(week: QualityWeek): string[] {
  return [
    formatDateRange(week.from_date, week.to_date),
    String(week.calls_read),
    goalWords(week),
    String(week.calls_not_known),
    String(week.calls_with_mistakes),
  ];
}

/**
 * The per-call scorecard as a weekly average (W8.5): included with every plan, from the
 * same after-call read the call page shows. "Could not answer" leads to each agent's
 * Questions to answer, where the owner teaches the missing answer.
 */
export function QualityWeeks() {
  const { session, href } = useClientRealm();
  const quality = useQualityWeeks(session);
  const data = quality.data;
  const weeks = data ? [...data.weeks].reverse() : [];

  const columns: DataColumn<QualityWeek>[] = [
    { id: "week", header: HEADERS[0], cell: (w) => formatDateRange(w.from_date, w.to_date) },
    { id: "read", header: HEADERS[1], align: "right", cell: (w) => formatCount(w.calls_read) },
    { id: "goal", header: HEADERS[2], align: "right", cell: goalWords },
    { id: "unknown", header: HEADERS[3], align: "right", card: "half", cell: (w) => formatCount(w.calls_not_known) },
    { id: "mistakes", header: HEADERS[4], align: "right", card: "half", cell: (w) => formatCount(w.calls_with_mistakes), hideBelow: "sm" },
  ];

  const read = weeks.some((w) => w.calls_read > 0);
  const judged = weeks.find((w) => w.judged > 0);
  const open = data?.gap_agents.reduce((sum, agent) => sum + agent.open_questions, 0) ?? 0;

  return (
    <FoldSection
      id="performance-goals"
      title={QUALITY_COPY.title}
      tone="task"
      icon={Target}
      info={QUALITY_COPY.info}
      value={
        <RowValue chip={open > 0 ? `${formatCount(open)} to answer` : null}>
          {!data
            ? quality.error
              ? NOT_LOADED()
              : null
            : !read
              ? QUALITY_COPY.none
              : judged
                ? `${formatCount(judged.goal_reached)} of ${formatCount(judged.judged)} reached the campaign's goal`
                : null}
        </RowValue>
      }
    >
      {quality.error && !data ? (
        <EmptyState variant="error" message={QUALITY_COPY.error} error={quality.error} onRetry={() => void quality.refetch()} />
      ) : !data ? (
        <Skeleton rows={3} label={QUALITY_COPY.loading} />
      ) : !read ? (
        <p className="text-body text-ink-muted">{QUALITY_COPY.empty}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              aria-label={`${QUALITY_COPY.download}: ${QUALITY_COPY.title}`}
              onClick={() => saveCsv(tableCsv(HEADERS, weeks.map(cells)), "call-quality-weeks")}
            >
              <Download aria-hidden className="h-3.5 w-3.5" />
              {QUALITY_COPY.download}
            </button>
          </div>
          <DataTable
            rows={weeks}
            columns={columns}
            getRowId={(w) => w.from_date}
            label="Answered calls read, campaign goal reached, questions not known and mistakes per week, newest first"
          />
          {data.gap_agents.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta text-ink-muted">{QUALITY_COPY.questions}:</span>
              {data.gap_agents.map((agent) => (
                <Link
                  key={agent.agent_id}
                  href={href(`/c/${session.orgSlug}/agents/${agent.agent_id}?section=training`)}
                  className={SECONDARY_BUTTON_SM}
                >
                  <span className="max-w-48 truncate" title={agent.name}>{agent.name}</span> ({formatCount(agent.open_questions)})
                  <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </FoldSection>
  );
}
