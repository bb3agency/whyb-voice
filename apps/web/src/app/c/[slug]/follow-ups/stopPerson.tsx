"use client";

import { useEffect } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useFollowUpPerson, useStopPerson, type FollowUpPlan, type StopAnswer } from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { listWords } from "@/lib/dayWords";
import type { OwnWords } from "@/lib/ownWords";
import { useNow } from "@/lib/useNow";

import { nextChip } from "./peopleCopy";

/** What stopping would take away: all that is planned. */
export function plannedToStop(plan: FollowUpPlan) {
  return [...(plan.next ? [plan.next] : []), ...plan.held];
}

/** What the server says it did, the most of it first: "Stopped 1 Follow-up and 2 calls", "Left out of
 *  1 campaign", "Their booking stays". */
function stoppedWords(done: StopAnswer, own: OwnWords): string[] {
  const of = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const stopped = [...of(done.follow_ups, "Follow-up", "Follow-ups"), ...of(done.calls, "call", "calls")];
  const said = [
    ...(stopped.length ? [`Stopped ${listWords(stopped)}`] : []),
    ...of(done.campaigns, "campaign", "campaigns").map((campaigns) => `Left out of ${campaigns}`),
    ...(done.bookings === 1 ? [`Their ${own.booking} stays`] : done.bookings > 1 ? [`Their ${own.bookings} stay`] : []),
  ];
  return said.length ? said : ["Nothing was planned for them"];
}

/** Asks before everything planned for one person is stopped, and names each thing. */
export function StopPersonDialog({ leadId, name, onClose }: { leadId: string; name: string; onClose: () => void }) {
  const own = useOwnWords();
  const session = useClientSession();
  const now = useNow();
  const plan = useFollowUpPerson(session, leadId);
  const stop = useStopPerson(session, leadId);
  const feedback = useActionFeedback(stop, {
    errorDisplay: "inline",
    successToast: (done) => stoppedWords(done, own)[0],
    successDescription: (done) => stoppedWords(done, own).slice(1).map((words) => `${words}.`).join(" ") || undefined,
  });
  // `run` says what was stopped even as this closes.
  const { isSuccess } = stop;
  useEffect(() => {
    if (isSuccess) onClose();
  }, [isSuccess, onClose]);
  const planned = plan.data ? plannedToStop(plan.data) : [];
  return (
    <ConfirmDialog
      title={`Stop everything for ${name}?`}
      confirmLabel="Stop it all"
      pendingLabel="Stopping…"
      cancelLabel="Keep going"
      status={feedback.status}
      confirmDisabled={!plan.data}
      error={stop.error}
      onCancel={() => {
        stop.reset();
        onClose();
      }}
      onConfirm={() => feedback.run()}
    >
      {plan.data ? (
        <>
          {planned.length > 0 ? (
            <>
              <p>
                <strong className="font-semibold text-ink">
                  {planned.length === 1 ? "1 thing is planned, and it will not go out:" : `${planned.length} things are planned, and none will go out:`}
                </strong>
              </p>
              <ul aria-label="What will not go out" className="list-disc space-y-0.5 pl-5">
                {planned.map((thing) => (
                  <li key={thing.token}>{nextChip(thing, now).words}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>Nothing has a time yet.</p>
          )}
          <p>They leave every Follow-up, and every campaign still to call them. You can put them back on the campaign’s page.</p>
          {plan.data.person?.booking_at ? <p>{`Their ${own.booking} stays. Nothing more goes out about it.`}</p> : null}
        </>
      ) : plan.error ? (
        <ProblemNotice what="What is planned for them did not load." error={plan.error} onRetry={() => void plan.refetch()} />
      ) : (
        <Skeleton rows={2} label="Looking at what is planned" />
      )}
    </ConfirmDialog>
  );
}
