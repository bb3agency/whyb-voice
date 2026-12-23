"use client";

import type { ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, PRIMARY_BUTTON, ProblemNotice } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useSendTestDelivery } from "@/lib/api/integrations";

/** What a form that adds a destination hands on once it has added one. */
export interface AddedDestination {
  readonly id: string;
  readonly title: string;
  readonly now: ReactNode;
  /** Only a client's own system takes a test: a sheet or LeadSquared would keep the made-up row. */
  readonly testable?: boolean;
}

/** The one ending of the three add forms: what happens from now on, a test where one is possible,
 *  and Done. It stands in place of the form, so nothing can be added twice from here. */
export function DestinationAdded({
  session,
  added,
  onDone,
}: {
  session: Session;
  added: AddedDestination;
  onDone: () => void;
}) {
  const test = useSendTestDelivery(session);
  const feedback = useActionFeedback(test, { errorDisplay: "inline" });
  return (
    <div className="space-y-5">
      <NoticeBox tone="ok" title={added.title} role="status">
        {added.now}
      </NoticeBox>
      {test.error ? <ProblemNotice error={test.error} what="Could not send the test." /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={PRIMARY_BUTTON} onClick={onDone}>
          Done
        </button>
        {added.testable ? (
          <ActionButton
            variant="secondary"
            status={feedback.status}
            retryable={feedback.retryable}
            pendingLabel="Sending…"
            successLabel="Test sent"
            onClick={() => feedback.run(added.id)}
          >
            Send a test
          </ActionButton>
        ) : null}
      </div>
      {test.isSuccess ? <p className="text-meta text-ink-muted">It shows under “Recent deliveries” in a few seconds.</p> : null}
    </div>
  );
}
