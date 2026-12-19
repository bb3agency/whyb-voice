"use client";

/**
 * "READY TO SWITCH ON": what the business has already set up and this agent does not use, one
 * press each (D-1155). A set-up no agent uses any more can be deleted from here, since no
 * agent's own list shows it.
 */

import { useState } from "react";
import type { ComponentType, SVGProps } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { IconTile } from "@/components/console/iconTile";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { ProblemNotice } from "@/components/ui";
import { useDeleteSetup, useUseSetup, type IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";

import { daysLabel, hoursLabel, keptHours, readBooking, toolLogo, toolProblem, toolSummary } from "./jobs";
import { namesOf, type ReadyJob } from "./sharing";

/** When a ready booking job takes bookings: "10 am – 6 pm · Mon – Sat". */
function bookingLine(job: ReadyJob): string {
  const [check, book] = job.setups;
  const kept = keptHours(check, book);
  return [hoursLabel(kept), kept?.perDay ? null : daysLabel(readBooking(check, book).days)].filter(Boolean).join(" · ");
}

export function ReadyList({
  jobs,
  agentId,
  agentName,
  session,
  accounts,
  titleOf,
  iconOf,
  onUsed,
}: {
  jobs: readonly ReadyJob[];
  agentId: string;
  agentName: string;
  session: Session;
  accounts: readonly IntegrationCredential[] | undefined;
  titleOf: (job: ReadyJob) => string;
  iconOf: (job: ReadyJob) => ComponentType<SVGProps<SVGSVGElement>>;
  /** After a set-up is switched on: the orchestrator switches actions on. */
  onUsed: () => void;
}) {
  const use = useUseSetup(session, agentId);
  const remove = useDeleteSetup(session);
  const useFeedback = useActionFeedback(use, { errorDisplay: "inline" });
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const [pressed, setPressed] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ReadyJob | null>(null);
  if (jobs.length === 0) return null;

  return (
    <Section panel headingLevel={3} title="Ready to switch on">
      <ul className="-my-4 divide-y divide-line">
        {jobs.map((job) => {
          const main = job.setups[job.setups.length - 1]!;
          const problem = toolProblem(main, accounts);
          const title = titleOf(job);
          return (
            <li key={job.key} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 max-sm:gap-x-3">
              <IconTile service={toolLogo(main)} icon={iconOf(job)} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold text-ink">
                  <span className="[overflow-wrap:anywhere]">{title}</span>
                  {problem ? <StatusPill tone="warn">{problem}</StatusPill> : null}
                </p>
                <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                  {main.kind === "calendar" ? bookingLine(job) : toolSummary(main)}
                </p>
                <p className="mt-0.5 text-meta text-ink-muted [overflow-wrap:anywhere]">
                  {job.usedBy.length > 0
                    ? `${namesOf(job.usedBy)} ${job.usedBy.length === 1 ? "uses" : "use"} this`
                    : "No agent uses it now"}
                </p>
              </div>
              <div className="flex items-center gap-4 max-sm:w-full max-sm:justify-end">
                {job.usedBy.length === 0 ? (
                  <button type="button" className={TEXT_ACTION} aria-label={`Delete ${title}`} onClick={() => setDeleting(job)}>
                    Delete
                  </button>
                ) : null}
                <ActionButton
                  variant="secondary-sm"
                  status={pressed === job.key ? useFeedback.status : "idle"}
                  disabled={use.isPending}
                  pendingLabel="Switching on…"
                  successLabel="Switched on"
                  aria-label={`Let ${agentName} use ${title}`}
                  onClick={() => {
                    setPressed(job.key);
                    use.mutate(
                      job.setups.map((s) => s.id),
                      { onSuccess: onUsed },
                    );
                  }}
                >
                  {`Let ${agentName} use it`}
                </ActionButton>
              </div>
            </li>
          );
        })}
      </ul>
      {use.error ? <ProblemNotice error={use.error} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${titleOf(deleting)}”?`}
          confirmLabel="Delete it"
          pendingLabel="Deleting…"
          successLabel="Deleted"
          status={removeFeedback.status}
          error={remove.error}
          onCancel={() => setDeleting(null)}
          onConfirm={() =>
            remove.mutate(
              deleting.setups.map((s) => s.id),
              { onSuccess: () => setDeleting(null) },
            )
          }
        >
          <p>No agent uses it. Its settings are deleted for good.</p>
          <p>The connected account stays.</p>
        </ConfirmDialog>
      ) : null}
    </Section>
  );
}
