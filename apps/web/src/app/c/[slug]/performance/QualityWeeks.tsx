"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, ChevronRight, Download, Target } from "lucide-react";

import { formatDateRange } from "@/components/arc/ist-dates";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, shareText } from "@/components/ui";
import { useQualityWeeks, type QualityWeek, type QualityWeeks as QualityWeeksData } from "@/lib/api/analytics";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { saveCsv, tableCsv } from "@/lib/csvDownload";

import { CardInfo, NotFiltered, TableToggle } from "./PerformanceCharts";

export const QUALITY_COPY = {
  title: "Goals and mistakes",
  info:
    "Always these weeks, whatever dates you choose above. Every answered call is read once after it ends. Reached the goal counts calls with a clear yes or no to their campaign's goal. Your own test calls are left out. India time, weeks start on Monday.",
  loading: "Reading the weeks",
  error: "Your goals and mistakes did not load.",
  empty: "No answered calls have been read in these weeks.",
  noGoal: "No goal set",
  noGoalUnder: "on the campaigns of these calls",
  noVerdict: "Not clear yet",
  noVerdictUnder: "whether a call reached its goal",
  reached: "reached the campaign's goal",
  notKnown: "could not answer something",
  mistakes: "had a mistake",
  fix: "See what to fix",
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

/** Each figure of the weekly read over all its weeks. */
const sum = (weeks: readonly QualityWeek[], key: "calls_read" | "judged" | "goal_reached" | "calls_not_known" | "calls_with_mistakes") =>
  weeks.reduce((total, week) => total + week[key], 0);

/** What is known of the goal: how many reached it, that no campaign has one, or that one has and no
 *  call said yes or no to it. The last two are both "nothing judged" and are not the same news. */
export function goalTile(data: Pick<QualityWeeksData, "weeks" | "goal_set">): { figure: string; words: string } {
  const judged = sum(data.weeks, "judged");
  if (judged > 0) return { figure: `${formatCount(sum(data.weeks, "goal_reached"))} of ${formatCount(judged)}`, words: QUALITY_COPY.reached };
  return data.goal_set
    ? { figure: QUALITY_COPY.noVerdict, words: QUALITY_COPY.noVerdictUnder }
    : { figure: QUALITY_COPY.noGoal, words: QUALITY_COPY.noGoalUnder };
}

/** "The last 8 weeks, 9 Nov 2026 – 1 Jan 2027": the read's own weeks, this one cut at today. */
export function weeksWords(weeks: readonly QualityWeek[]): string {
  const [first, last] = [weeks[0], weeks[weeks.length - 1]];
  if (!first || !last) return "";
  return `The last ${weeks.length === 1 ? "week" : `${formatCount(weeks.length)} weeks`}, ${formatDateRange(first.from_date, last.to_date)}`;
}

/**
 * The per-call scorecard over the last weeks (W8.5): included with every plan, from the
 * same after-call read the call page shows. It keeps to its own weeks, whatever the dates above, and
 * says which. "Could not answer" leads to each agent's Questions to answer, where the owner teaches
 * the missing answer.
 */
export function QualityWeeks({ narrowed }: { narrowed: boolean }) {
  const { session, href } = useClientRealm();
  const me = useMe(session);
  const quality = useQualityWeeks(session);
  const [asTable, setAsTable] = useState(false);
  const data = quality.data;
  const weeks = data ? [...data.weeks].reverse() : [];

  const columns: DataColumn<QualityWeek>[] = [
    { id: "week", header: HEADERS[0], cell: (w) => formatDateRange(w.from_date, w.to_date) },
    { id: "read", header: HEADERS[1], align: "right", cell: (w) => formatCount(w.calls_read) },
    { id: "goal", header: HEADERS[2], align: "right", cell: goalWords },
    { id: "unknown", header: HEADERS[3], align: "right", card: "half", cell: (w) => formatCount(w.calls_not_known) },
    { id: "mistakes", header: HEADERS[4], align: "right", card: "half", cell: (w) => formatCount(w.calls_with_mistakes) },
  ];

  const read = sum(weeks, "calls_read");
  const [notKnown, mistakes] = [sum(weeks, "calls_not_known"), sum(weeks, "calls_with_mistakes")];
  const goal = data ? goalTile(data) : null;
  // Improve refuses a person who may not read leads.
  const fixesRefused = me.data !== undefined && !me.data.permissions.includes("leads:read");
  const toFix = !fixesRefused && mistakes + notKnown > 0;

  return (
    <TintCard
      icon={Target}
      place="sunrise"
      title={QUALITY_COPY.title}
      info={<CardInfo name={QUALITY_COPY.title}>{QUALITY_COPY.info}</CardInfo>}
      endUnder
      end={
        narrowed || read > 0 ? (
          <div className="flex flex-wrap items-center gap-2.5">
            {narrowed ? <NotFiltered /> : null}
            {read > 0 ? (
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                aria-label={`${QUALITY_COPY.download}: ${QUALITY_COPY.title}`}
                onClick={() => saveCsv(tableCsv(HEADERS, weeks.map(cells)), "call-quality-weeks")}
              >
                <Download aria-hidden className="h-3.5 w-3.5" />
                <span className="max-sm:sr-only">{QUALITY_COPY.download}</span>
              </button>
            ) : null}
          </div>
        ) : null
      }
    >
      {quality.error && !data ? (
        <div className="mt-4">
          <ProblemNotice what={QUALITY_COPY.error} error={quality.error} onRetry={() => void quality.refetch()} />
        </div>
      ) : !data || !goal ? (
        <div className="mt-4">
          <Skeleton rows={3} label={QUALITY_COPY.loading} />
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-body text-ink-muted">{weeksWords(data.weeks)}</p>
            {read > 0 ? <TableToggle name={QUALITY_COPY.title} shown={asTable} onChange={setAsTable} /> : null}
          </div>
          {read === 0 ? (
            <p className="mt-2 text-body text-ink-muted">{QUALITY_COPY.empty}</p>
          ) : (
            <>
              <ul className="mt-2.5 grid grid-cols-1 gap-2.5 @md:grid-cols-2 @3xl:grid-cols-4">
                <Tile figure={formatCount(read)}>{read === 1 ? "call read" : "calls read"}</Tile>
                <Tile figure={goal.figure}>{goal.words}</Tile>
                <Tile figure={formatCount(notKnown)}>{QUALITY_COPY.notKnown}</Tile>
                <Tile figure={formatCount(mistakes)}>{QUALITY_COPY.mistakes}</Tile>
              </ul>
              {asTable ? (
                <div className="mt-3 rounded-card bg-surface">
                  <DataTable
                    rows={weeks}
                    columns={columns}
                    getRowId={(w) => w.from_date}
                    label="Answered calls read, campaign goal reached, questions not known and mistakes per week, newest first"
                  />
                </div>
              ) : null}
            </>
          )}
          {data.gap_agents.length > 0 || toFix ? (
            <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2.5">
              {toFix ? (
                <Link href={href(`/c/${session.orgSlug}/improve`)} className={`${TEXT_ACTION_SM} -mx-2 text-(--place)!`}>
                  {QUALITY_COPY.fix}
                  <ChevronRight aria-hidden className="size-4" />
                </Link>
              ) : null}
              {data.gap_agents.length > 0 ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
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
          ) : null}
        </>
      )}
    </TintCard>
  );
}

function Tile({ figure, children }: { figure: string; children: ReactNode }) {
  return (
    <li className="min-w-0 rounded-[0.8125rem] bg-surface px-4 py-3">
      <p className="text-[1.5rem] leading-[1.875rem] font-semibold tabular-nums text-ink">{figure}</p>
      <p className="text-body text-ink-muted">{children}</p>
    </li>
  );
}
