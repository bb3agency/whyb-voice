"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { ResultChip } from "@/components/console/resultChip";
import { LoadMore } from "@/components/interior/load-more";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST } from "@/components/ui";
import {
  useFollowUpRuns,
  useStopFollowUpRun,
  type FollowUpOut,
  type FollowUpRunOut,
  type FollowUpRunsFilter,
} from "@/lib/api/followUps";
import { useClientRealm } from "@/lib/api/session";
import { useOwnWords } from "@/lib/api/ownWords";

import { endWords, resultWords, runStatusWords } from "../followUpCopy";
import type { PeopleOf } from "./NowBand";
import { RunSteps } from "./RunSteps";

/**
 * The people going through this Follow-up, newest first, a page at a time. Somebody still in
 * it can be stopped; stopping is confirmed because the next step will not happen.
 */
export function RunsTab({
  followUp,
  canStop,
  who,
  onEverybody,
}: {
  followUp: FollowUpOut;
  canStop: boolean;
  /** Only those one figure or step counts; null for everybody. */
  who: PeopleOf | null;
  onEverybody: () => void;
}) {
  if (!who) return <Runs followUp={followUp} canStop={canStop} />;
  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onEverybody}
        aria-label={`Only: ${who.words}. Show everybody`}
        className="press inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-meta font-semibold text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
      >
        <span className="min-w-0 truncate">{`Only: ${who.words}`}</span>
        <X aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
      </button>
      {who.filters.map((filter) => (
        <Runs key={JSON.stringify(filter)} followUp={followUp} canStop={canStop} filter={filter} many={who.filters.length > 1} />
      ))}
    </div>
  );
}

function Runs({
  followUp,
  canStop,
  filter,
  many = false,
}: {
  followUp: FollowUpOut;
  canStop: boolean;
  filter?: FollowUpRunsFilter;
  /** One of several lists that are one figure together: an empty one is not worth a line. */
  many?: boolean;
}) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const runs = useFollowUpRuns(session, followUp.id, filter);
  const stop = useStopFollowUpRun(session, followUp.id);
  const feedback = useActionFeedback(stop, {
    errorDisplay: "inline",
    successToast: "Stopped",
    successDescription: "Nothing more happens for them here.",
  });
  const [stopping, setStopping] = useState<FollowUpRunOut | null>(null);
  const [reading, setReading] = useState<FollowUpRunOut | null>(null);
  const summaries = new Map(followUp.steps.map((step) => [step.id, step.summary]));
  const rows = runs.data?.pages.flatMap((page) => page.items);

  // `lead_name` is the lead's own name, which most callers never give: a lead on file with
  // no name is unnamed, not still being added (that is a run with no lead yet).
  const leadName = (run: FollowUpRunOut) =>
    run.lead_name?.trim() || (run.lead_id ? "No name yet" : "Being added");

  const columns: DataColumn<FollowUpRunOut>[] = [
    {
      id: "lead",
      header: own.Person,
      cell: (run) =>
        run.lead_id ? (
          <Link
            href={href(`/c/${slug}/follow-ups/people/${run.lead_id}`)}
            className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {leadName(run)}
          </Link>
        ) : (
          <span className="text-ink-muted">{leadName(run)}</span>
        ),
    },
    {
      id: "where",
      header: "Where they are",
      card: "block",
      cell: (run) =>
        run.status === "done" || run.status === "stopped" ? (
          <span className="text-ink-muted">Finished</span>
        ) : (
          <span className="block min-w-0">
            <span className="block text-ink [overflow-wrap:anywhere]">
              {run.step_summary ?? summaries.get(run.step_id) ?? "Starting"}
            </span>
            {run.status === "waiting" && run.wake_at && (
              <span className="block text-meta text-ink-muted">Next: {formatIST(run.wake_at)}</span>
            )}
          </span>
        ),
    },
    {
      id: "last",
      header: "Last result",
      cell: (run) => <span className="text-ink-muted">{run.end_reason ? endWords(run.end_reason, own) : resultWords(run.last_result)}</span>,
    },
    {
      id: "started",
      header: "Started",
      hideBelow: "md",
      sort: { value: (run) => run.started_at, kind: "time", first: "desc" },
      cell: (run) => <span className="whitespace-nowrap text-ink-muted">{formatIST(run.started_at)}</span>,
    },
    {
      id: "status",
      header: "Status",
      flash: (run) => run.status,
      cell: (run) => (
        // Only a reached goal has a colour. A stopped one may be good news (they replied), so
        // "Last result" says why and the label stays grey.
        <ResultChip family={run.goal_reached ? "won" : "other"}>
          {run.goal_reached ? "Reached goal" : runStatusWords(run.status)}
        </ResultChip>
      ),
    },
    {
      id: "steps",
      header: "Steps",
      card: "block",
      cell: (run) => (
        <button
          type="button"
          className={`${SECONDARY_BUTTON_SM} max-sm:min-h-11 max-sm:w-full max-sm:justify-center`}
          aria-haspopup="dialog"
          aria-label={`See the steps of ${leadName(run)}`}
          onClick={() => setReading(run)}
        >
          See steps
        </button>
      ),
    },
    ...(canStop
      ? [
          {
            id: "stop",
            header: "Action",
            align: "right" as const,
            card: "block" as const,
            cell: (run: FollowUpRunOut) =>
              run.status === "running" || run.status === "waiting" ? (
                <button
                  type="button"
                  className={`${SECONDARY_BUTTON_SM} max-sm:min-h-11 max-sm:w-full max-sm:justify-center`}
                  aria-label={`Stop for ${leadName(run)}`}
                  onClick={() => {
                    stop.reset();
                    setStopping(run);
                  }}
                >
                  Stop
                </button>
              ) : null,
          },
        ]
      : []),
  ];

  if (runs.isLoading) return <Skeleton rows={4} label="Loading who is in this Follow-up" />;
  if (!rows) return <ProblemNotice what="Who is in this Follow-up did not load." error={runs.error} onRetry={() => void runs.refetch()} />;

  if (many && rows.length === 0) return null;

  return (
    <div className="space-y-3">
      {rows.length === 0 ? (
        <EmptyState message={filter ? "Nobody is here now." : "Nobody is in it yet."} align="start" />
      ) : (
        <div>
          <DataTable
            label={filter && "status" in filter ? `${own.People} ${filter.status === "waiting" ? "waiting" : "going"} in it` : `${own.People} in this Follow-up`}
            rows={rows}
            columns={columns}
            getRowId={(run) => run.id}
            partialNote={runs.hasNextPage ? "Sorting only those loaded so far." : undefined}
          />
          {runs.hasNextPage && (
            <LoadMore
              auto={false}
              hasMore={runs.hasNextPage}
              labels={{ idle: "Show more" }}
              onLoad={async () => {
                const result = await runs.fetchNextPage();
                if (result.isError) throw result.error;
                return result.hasNextPage;
              }}
            />
          )}
        </div>
      )}

      {reading && (
        <RunSteps
          followUpId={followUp.id}
          run={reading}
          lead={leadName(reading)}
          summaries={summaries}
          onClose={() => setReading(null)}
        />
      )}

      {stopping && (
        <ConfirmDialog
          title={`Stop for ${leadName(stopping)}?`}
          confirmLabel="Stop it"
          pendingLabel="Stopping…"
          cancelLabel="Keep going"
          status={feedback.status}
          error={stop.error}
          onCancel={() => {
            stop.reset();
            setStopping(null);
          }}
          onConfirm={() => stop.mutate(stopping.id, { onSuccess: () => setStopping(null) })}
        >
          <p>The next step will not happen for them.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
