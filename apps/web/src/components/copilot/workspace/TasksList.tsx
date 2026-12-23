"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { EmptySketch } from "@/components/console/emptySketch";
import { StatusPill } from "@/components/console/statusPill";
import { EmptyState } from "@/components/console/emptyState";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatIST, type NoticeTone } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";
import { useCancelJob, useCopilotApprovals, useCopilotJobs, type CopilotJobOut } from "@/lib/copilot/workspace";

import {
  isActive,
  planStatusWords,
  useRecentPlans,
  type CopilotPlanOut,
  type PlanStatus,
} from "@/lib/copilot/plans";

import { JobProgress } from "../JobProgress";
import { PlanCard } from "../PlanCard";

const STATUS: Record<string, { words: string; tone: NoticeTone }> = {
  // Moving is blue, finished green, failed red: the same reading as the panel's task card.
  queued: { words: "Starting", tone: "info" },
  running: { words: "Working", tone: "info" },
  done: { words: "Finished", tone: "ok" },
  failed: { words: "Stopped", tone: "stop" },
  cancelled: { words: "Cancelled", tone: "neutral" },
};

/**
 * THE BACKGROUND TASKS: requests bigger than one answer, and every routine run (D-694).
 * Each shows what it has done, how it ended, and — while it runs — a Stop that halts it
 * before its next step. A task changes nothing itself: every change it reached waits in
 * Approvals (D-729).
 */
export function TasksList({
  session,
  onOpenApprovals,
}: {
  session: Session;
  onOpenApprovals: () => void;
}) {
  const jobs = useCopilotJobs(session);
  const plans = useRecentPlans(session);
  // PLANS FIRST (D-893): a change over many records, approved once, running here. A failed
  // read says so rather than reading as "no plans".
  const planList = plans.data?.plans ?? [];
  const planSection = plans.isError && plans.data === undefined ? (
    <ProblemNotice what="Your plans did not load." error={plans.error} onRetry={() => void plans.refetch()} />
  ) : planList.length > 0 ? (
      <section aria-label="Plans">
        <h3 className="mb-2 text-body font-semibold text-ink">Plans</h3>
        <ul className="divide-y divide-line border-y border-line">
          {planList.map((plan) => (
            <PlanRow key={plan.id} session={session} plan={plan} />
          ))}
        </ul>
      </section>
    ) : null;
  // A failed RE-read (the list polls every few seconds while a task runs) keeps the list it
  // already had, with the refusal above it; only a first read that failed has nothing to show.
  const refusal =
    jobs.error != null ? <ProblemNotice what={jobs.data ? "Your tasks did not refresh." : "Your tasks did not load."} error={jobs.error} onRetry={() => void jobs.refetch()} /> : null;
  if (jobs.data === undefined) return refusal ?? <Skeleton rows={3} label="Loading tasks…" />;
  if (jobs.data.jobs.length === 0) {
    return (
      <div className="space-y-6">
        {refusal}
        {planSection}
        {/* No tasks, and the plans still arriving: a blank tab would read as broken. */}
        {plans.isPending && <Skeleton rows={2} label="Loading plans…" />}
        {plans.isSuccess && planList.length === 0 && (
          <EmptyState
            illustration={<EmptySketch kind="chat" />}
            message="No tasks yet."
            hint="Bigger requests and routines run here in the background."
          />
        )}
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {refusal}
      {planSection}
      <ul className="-mb-3.5 divide-y divide-line border-y border-line first:-mt-3.5" aria-label="Background tasks">
        {jobs.data.jobs.map((job) => (
          <TaskRow key={job.id} session={session} job={job} onOpenApprovals={onOpenApprovals} />
        ))}
      </ul>
    </div>
  );
}

const PLAN_TONE: Partial<Record<PlanStatus, NoticeTone>> = {
  proposed: "warn",
  done: "ok",
};

/** One plan as a row: what and where it stands, and the rest on a tap. A plan at work is open. */
function PlanRow({ session, plan }: { session: Session; plan: CopilotPlanOut }) {
  const [open, setOpen] = useState(isActive(plan.status));
  const detailsId = `plan-row-${plan.id}`;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((value) => !value)}
        className="press -mx-2 flex w-[calc(100%+var(--spacing)*4)] min-w-0 items-center gap-3 rounded-md px-2 py-3.5 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="min-w-0 flex-1 break-words text-body font-semibold text-ink [overflow-wrap:anywhere]">
          {plan.title}
        </span>
        <StatusPill tone={PLAN_TONE[plan.status] ?? (isActive(plan.status) ? "info" : "neutral")}>
          {plan.status === "proposed" ? "Waiting for you" : planStatusWords(plan.status)}
        </StatusPill>
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 shrink-0 text-ink-faint transition-transform duration-(--duration-fast) ease-out ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div id={detailsId} className="pb-4">
          <PlanCard plain session={session} planId={plan.id} />
        </div>
      )}
    </li>
  );
}

function TaskRow({
  session,
  job,
  onOpenApprovals,
}: {
  session: Session;
  job: CopilotJobOut;
  onOpenApprovals: () => void;
}) {
  const cancel = useCancelJob(session);
  const cancelFeedback = useActionFeedback(cancel, { errorDisplay: "inline" });
  const status = lookup(STATUS, job.status) ?? STATUS.done;
  const running = job.status === "queued" || job.status === "running";
  // Once the change has been decided there is nothing left to open; until the approvals are read,
  // the task's own record of reaching one stands.
  const approvals = useCopilotApprovals(session);
  const waiting = approvals.data
    ? approvals.data.actions.some((action) => action.job_id === job.id)
    : job.progress.some((entry) => entry.kind === "approval");
  return (
    <li className="space-y-3 py-3.5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {job.goal}
          </p>
          <p className="mt-0.5 text-meta text-ink-muted">Asked {formatIST(job.created_at)}</p>
        </div>
        {/* While it runs, the step in progress below says so. */}
        {running ? null : <StatusPill tone={status.tone}>{status.words}</StatusPill>}
      </div>
      <JobProgress job={job} />
      {job.result != null && !running && (
        <p className="whitespace-pre-wrap break-words text-body text-ink [overflow-wrap:anywhere]">
          {job.result}
        </p>
      )}
      {cancel.error != null && <ProblemNotice error={cancel.error} />}
      {(running || waiting) && (
        <div className="flex flex-wrap gap-2">
          {waiting && (
            <button type="button" onClick={onOpenApprovals} className={SECONDARY_BUTTON_SM}>
              Open approvals
            </button>
          )}
          {running && (
            <ActionButton
              variant="secondary-sm"
              status={cancelFeedback.status}
              onClick={() => cancelFeedback.run(job.id)}
              pendingLabel="Stopping…"
              successLabel="Stopped"
            >
              Stop
            </ActionButton>
          )}
        </div>
      )}
    </li>
  );
}
