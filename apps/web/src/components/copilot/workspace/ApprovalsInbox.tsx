"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  useApprovalPreview,
  useApproveAction,
  useCopilotApprovals,
  useRejectAction,
  type CopilotActionOut,
} from "@/lib/copilot/workspace";

import { PlanCard } from "../PlanCard";

/**
 * THE APPROVALS INBOX: the steps a background task or a routine reached that call someone,
 * spend money or cannot be undone, waiting for a person (D-694).
 *
 * Nothing here runs on its own. Opening a row asks the server what approving would do NOW
 * (the planner re-run against today's records), so the person reads what changes, the cost
 * and whether it can be taken back before the button that does it — and Approve is offered
 * only while that reading says the step still applies.
 */
export function ApprovalsInbox({ session }: { session: Session }) {
  const approvals = useCopilotApprovals(session);
  // A decided row's place holds what the decision did, in the server's words, where the person's
  // hand is; the row itself leaves the server's list.
  const [decided, setDecided] = useState<Decided[]>([]);
  const items: (CopilotActionOut | Decided)[] = (approvals.data?.actions ?? []).filter(
    (row) => !decided.some((one) => one.row.id === row.id),
  );
  for (const one of decided) items.splice(Math.min(one.at, items.length), 0, one);

  if (approvals.error != null && approvals.data === undefined) {
    return <ProblemNotice what="What waits for you did not load." error={approvals.error} onRetry={() => void approvals.refetch()} />;
  }
  if (approvals.data === undefined) return <Skeleton rows={3} label="Loading approvals…" />;
  if (items.length === 0) {
    return (
      <EmptyState
        illustration={<EmptySketch kind="attention" />}
        message="Nothing is waiting for you."
        hint="Calls, spending and changes that can't be undone wait here for you."
      />
    );
  }
  return (
    <ul className="-my-3.5 divide-y divide-line border-y border-line" aria-label="Waiting for your approval">
      {items.map((item, at) =>
        "sentence" in item ? (
          <DecidedRow key={item.row.id} decided={item} />
        ) : (
          <ApprovalRow
            key={item.id}
            session={session}
            row={item}
            onResult={(sentence) => setDecided((before) => [...before, { row: item, at, sentence }])}
          />
        ),
      )}
    </ul>
  );
}

type Decided = { row: CopilotActionOut; at: number; sentence: string };

/** The button that was pressed goes with its row, so this takes the keyboard's place there. */
function DecidedRow({ decided }: { decided: Decided }) {
  const line = useRef<HTMLLIElement>(null);
  useEffect(() => line.current?.focus({ preventScroll: true }), []);
  return (
    <li ref={line} tabIndex={-1} className="py-3.5 focus-visible:outline-none">
      <p className="break-words text-body font-semibold text-ink [overflow-wrap:anywhere]">
        {decided.row.summary ?? "A change that waited for you"}
      </p>
      <p role="status" className="mt-0.5 break-words text-body text-ink-muted [overflow-wrap:anywhere]">
        {decided.sentence}
      </p>
    </li>
  );
}

function ApprovalRow({
  session,
  row,
  onResult,
}: {
  session: Session;
  row: CopilotActionOut;
  onResult: (sentence: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // A staged PLAN (D-893) is shown as the plan card itself, not as a preview of one.
  const plan = row.plan_id ?? null;
  const preview = useApprovalPreview(session, open && plan === null ? row.id : null);
  const approve = useApproveAction(session, row.confirm_action ?? null);
  // The server's sentence takes a decided row's place (`onResult`); a refusal is drawn in the row.
  const approveFeedback = useActionFeedback(approve, { errorDisplay: "inline" });
  const reject = useRejectAction(session);
  const rejectFeedback = useActionFeedback(reject, { errorDisplay: "inline" });
  const detailsId = `approval-${row.id}`;
  const ready = preview.data !== undefined && preview.data.still_applies;

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((value) => !value)}
        className="press -mx-2 flex w-[calc(100%+1rem)] min-w-0 items-start gap-3 rounded-md px-2 py-3.5 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {row.summary ?? "A change waiting for you"}
          </span>
          <span className="mt-0.5 block text-meta text-ink-muted">
            Asked {formatIST(row.created_at)}
            {row.job_id !== null ? " · from a background task" : ""}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-body font-emphasis text-brand-strong">
          {open ? "Close" : "Review"}
          <ChevronDown
            aria-hidden
            className={`h-4 w-4 transition-transform duration-(--duration-fast) ease-out ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {open && plan !== null && (
        <div id={detailsId} className="space-y-3 pb-4">
          <PlanCard
            plain
            session={session}
            planId={plan}
            besideBusy={reject.isPending}
            beside={(approving) => (
              <ActionButton
                variant="secondary"
                status={rejectFeedback.status}
                disabled={approving}
                onClick={() =>
                  reject.mutate(row.id, { onSuccess: () => onResult("Declined. Nothing was changed.") })
                }
                successLabel="Declined"
              >
                Decline
              </ActionButton>
            )}
            decision={{ kind: "approval", actionId: row.id, confirmAction: row.confirm_action ?? null }}
            onDecided={(outcome) =>
              onResult(
                outcome === "approved"
                  ? "Approved. It is running now. See how it goes under Tasks."
                  : outcome === "cancelled"
                    ? "Cancelled. Nothing was changed."
                    : `Nothing to do. ${outcome.notRun}`,
              )
            }
          />
          {reject.error != null && <ProblemNotice error={reject.error} />}
        </div>
      )}
      {open && plan === null && (
        <div id={detailsId} className="space-y-3 pb-4">
          {preview.error != null && (
            <ProblemNotice what="We could not check what this would change." error={preview.error} onRetry={() => void preview.refetch()} />
          )}
          {preview.data === undefined && preview.error == null && (
            <Skeleton rows={3} label="Checking what this would change…" />
          )}
          {preview.data !== undefined && (
            <>
              <p className="text-body font-semibold text-ink">{preview.data.title}</p>
              {preview.data.still_applies ? (
                <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-body sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <dt className="text-ink-faint">What changes</dt>
                  <dd className="min-w-0 break-words text-ink [overflow-wrap:anywhere]">
                    {preview.data.summary}
                  </dd>
                  {preview.data.current != null && (
                    <>
                      <dt className="text-ink-faint">Now</dt>
                      <dd className="min-w-0 break-words text-ink-muted">{preview.data.current}</dd>
                    </>
                  )}
                  {preview.data.proposed != null && (
                    <>
                      <dt className="text-ink-faint">After</dt>
                      <dd className="min-w-0 break-words text-ink">{preview.data.proposed}</dd>
                    </>
                  )}
                  <dt className="text-ink-faint">Cost</dt>
                  <dd className="min-w-0 text-ink">{preview.data.cost ?? "Nothing"}</dd>
                  <dt className="text-ink-faint">Can it be undone?</dt>
                  <dd className="min-w-0 break-words text-ink">{preview.data.reversal}</dd>
                  <dt className="text-ink-faint">Decide by</dt>
                  <dd className="min-w-0 text-ink-muted">{formatIST(preview.data.expires_at)}</dd>
                </dl>
              ) : (
                <p className="text-body text-ink-muted">{preview.data.refusal}</p>
              )}
            </>
          )}
          {approve.error != null && <ProblemNotice error={approve.error} />}
          {reject.error != null && <ProblemNotice error={reject.error} />}
          <div className="flex flex-wrap gap-2 max-sm:*:flex-1">
            <ActionButton
              status={approveFeedback.status}
              disabled={!ready || reject.isPending}
              onClick={() =>
                approve.mutate(row.id, {
                  onSuccess: (result) =>
                    onResult(`${result.applied ? "Approved and done" : "Nothing to do"}. ${result.detail}`),
                })
              }
              successLabel="Approved"
            >
              Approve
            </ActionButton>
            <ActionButton
              variant="secondary"
              status={rejectFeedback.status}
              disabled={approve.isPending}
              onClick={() =>
                reject.mutate(row.id, {
                  onSuccess: () => onResult("Declined. Nothing was changed."),
                })
              }
              successLabel="Declined"
            >
              Decline
            </ActionButton>
          </div>
        </div>
      )}
    </li>
  );
}
