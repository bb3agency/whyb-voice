"use client";

import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { usePipConsent, useTurnPipOff } from "@/lib/copilot/conversation";

import { PipConsentGate } from "../PipConsent";

/**
 * Pip's settings: whether it is on for the account, and the owner's switch (D-839). Turning
 * it off is the owner's alone, signed in as themselves; anyone else reads who can. While it is
 * off the owner turns it on again here, through the same disclosure the panel shows.
 */
export function PipSwitch({ session }: { session: Session }) {
  const consent = usePipConsent(session);
  const turnOff = useTurnPipOff(session);
  // The dialog draws a refusal inside itself; on success the section itself says Pip is
  // off, where the person is looking.
  const turnOffFeedback = useActionFeedback(turnOff, { errorDisplay: "inline" });
  const [confirming, setConfirming] = useState(false);

  return (
    <Section title={`${ASSISTANT_NAME} for this account`}>
      {consent.error != null && !consent.data ? (
        <ProblemNotice what={`We could not check whether ${ASSISTANT_NAME} is on.`} error={consent.error} onRetry={() => void consent.refetch()} />
      ) : !consent.data ? (
        <Skeleton rows={2} label={`Reading whether ${ASSISTANT_NAME} is on`} />
      ) : consent.data.status === "accepted" ? (
        <div className="space-y-3">
          <p className="text-body text-ink">
            {ASSISTANT_NAME} is on for everyone on this account
            {consent.data.accepted_at ? `, since ${formatIST(consent.data.accepted_at)}` : ""}.
          </p>
          {consent.data.can_withdraw ? (
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirming(true)}>
              Turn {ASSISTANT_NAME} off
            </button>
          ) : (
            <p className="text-body text-ink-muted">Only an account owner can turn it off.</p>
          )}
        </div>
      ) : (
        <div>
          {consent.data.status === "withdrawn" && consent.data.withdrawn_at && (
            <p role="status" className="text-body text-ink">
              {ASSISTANT_NAME} is off for everyone on this account, since {formatIST(consent.data.withdrawn_at)}.
            </p>
          )}
          <PipConsentGate session={session} consent={consent.data} />
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title={`Turn ${ASSISTANT_NAME} off for everyone?`}
          confirmLabel={`Turn ${ASSISTANT_NAME} off`}
          pendingLabel="Turning off…"
          status={turnOffFeedback.status}
          error={turnOff.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => turnOff.mutate(undefined, { onSuccess: () => setConfirming(false) })}
        >
          <p>
            Until you turn it on again, nobody here can ask it anything and no new task or routine
            runs. What it already did stays.
          </p>
        </ConfirmDialog>
      )}
    </Section>
  );
}
