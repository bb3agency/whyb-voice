"use client";

import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { DatePick, useDateChoice } from "@/components/console/dateChoice";
import { Fact, ProblemNotice, Skeleton, formatCount } from "@/components/ui";
import { useFollowUpResults, type FollowUpOut, type FollowUpResultsOut } from "@/lib/api/followUps";
import { useClientRealm } from "@/lib/api/session";

import { exitWords } from "../followUpCopy";

/** What the results open on. */
const USUAL_DAYS = 30;

type StepResult = FollowUpResultsOut["steps"][number] & { summary: string };

/**
 * How it went over the dates chosen, the last 30 days until somebody picks: three totals, then each step's count and where its
 * leads went from it. A table, because the reader compares numbers along one row.
 */
export function ResultsTab({ followUp }: { followUp: FollowUpOut }) {
  const { session } = useClientRealm();
  const dates = useDateChoice(`follow-up-results:${session.orgSlug}`, USUAL_DAYS);
  const results = useFollowUpResults(session, followUp.id, dates);

  const data = results.data;
  if (!data)
    return (
      <div className="space-y-5">
        <DatePick choice={dates} />
        {results.isLoading ? (
          <Skeleton rows={4} label="Loading the results" />
        ) : (
          <ProblemNotice what="The results did not load." error={results.error} onRetry={() => void results.refetch()} />
        )}
      </div>
    );

  const summaries = new Map(followUp.steps.map((step) => [step.id, step.summary]));
  const rows: StepResult[] = data.steps.map((step) => ({
    ...step,
    summary: summaries.get(step.step_id) ?? "A step no longer in it",
  }));

  const columns: DataColumn<StepResult>[] = [
    {
      id: "step",
      header: "Step",
      // Capped, so its count stands near the name it belongs to; with a floor, because "Then" takes
      // all the room there is.
      cell: (row) => <span className="block text-ink [overflow-wrap:anywhere] sm:min-w-56 md:max-w-xs">{row.summary}</span>,
    },
    {
      id: "reached",
      header: "Reached",
      align: "right",
      cell: (row) => <span className="tabular-nums text-ink">{formatCount(row.reached)}</span>,
    },
    {
      id: "exits",
      header: "Then",
      card: "block",
      width: "grow",
      cell: (row) => {
        const exits = Object.entries(row.exits);
        return exits.length ? (
          <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-muted">
            {/* A phone's card has no column heading. */}
            <li aria-hidden className="sm:hidden">
              Then
            </li>
            {exits.map(([key, count]) => (
              <li key={key}>
                {exitWords(key)} <span className="font-semibold tabular-nums text-ink">{formatCount(count)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-meta text-ink-faint max-sm:hidden">—</span>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <DatePick choice={dates} />
        <dl className="grid grid-cols-3 gap-4">
          <Fact label="Started">
            <span className="tabular-nums">{formatCount(data.started)}</span>
          </Fact>
          <Fact label="Finished">
            <span className="tabular-nums">{formatCount(data.finished)}</span>
          </Fact>
          <Fact label="Reached goal">
            <span className="tabular-nums">{formatCount(data.goal_reached)}</span>
          </Fact>
        </dl>
      </div>
      <DataTable label={`Each step, ${dates.words}`} rows={rows} columns={columns} getRowId={(row) => row.step_id} />
    </div>
  );
}
