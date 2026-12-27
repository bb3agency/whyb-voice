"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON_SM, formatIST } from "@/components/ui";
import { useCallbacks, useChangeCallbacks } from "@/lib/api/callbacks";
import { useClientRealm } from "@/lib/api/session";

/**
 * After "Call now": the call-backs already promised to the same person, which would ring them
 * again. Asked once the call is placed, because a refused one leaves the promise as it was, and
 * asked rather than done, because the later call may be the one that was wanted.
 */
export function StillWaiting({ leadId, phone }: { leadId: string | null; phone: string | null }) {
  const { session } = useClientRealm();
  const waiting = useCallbacks(session, true);
  const change = useChangeCallbacks(session);
  const feedback = useActionFeedback(change, { errorDisplay: "inline" });
  const [kept, setKept] = useState(false);

  if (change.isSuccess) {
    return (
      <NoticeBox tone="neutral" role="status">
        {change.data.changed > 0
          ? "Cancelled. They will not be called again for it."
          : "It could not be cancelled: they are being called now, or it has ended."}
      </NoticeBox>
    );
  }
  if (kept) return null;
  if (waiting.data === undefined) {
    return waiting.isError ? (
      <ProblemNotice
        what="We could not check if a call-back to them is waiting."
        error={waiting.error}
        onRetry={() => void waiting.refetch()}
      />
    ) : null;
  }
  const theirs = waiting.data
    .filter(
      (row) =>
        row.status === "scheduled" &&
        ((leadId !== null && row.lead_id === leadId) || (phone !== null && row.phone_e164 === phone)),
    )
    .sort((a, b) => Date.parse(a.requested_at) - Date.parse(b.requested_at));
  const [first] = theirs;
  if (!first) return null;
  const several = theirs.length > 1;
  return (
    <NoticeBox
      tone="warn"
      role="status"
      title={several ? `${theirs.length} call-backs to them are still waiting` : "A call-back to them is still waiting"}
    >
      <p>
        {several ? "The next one rings them" : "It rings them again"} on {formatIST(first.requested_at)}. Cancel{" "}
        {several ? "them" : "it"}?
      </p>
      <ProblemNotice what="It was not cancelled." error={change.error} />
      <div className="mt-2 flex flex-wrap gap-2">
        <ActionButton
          variant="secondary-sm"
          status={feedback.status}
          pendingLabel="Cancelling…"
          onClick={() => {
            if (!change.isPending) feedback.run({ action: "cancel", callback_ids: theirs.map((row) => row.id) });
          }}
        >
          {several ? "Cancel them" : "Cancel the call-back"}
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON_SM} disabled={change.isPending} onClick={() => setKept(true)}>
          Keep {several ? "them" : "it"}
        </button>
      </div>
    </NoticeBox>
  );
}
