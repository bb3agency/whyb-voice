"use client";

import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { usePipConsent, useTurnPipOff } from "@/lib/copilot/conversation";

import { PipNotOn } from "../PipConsent";

/** What turning it off asks and means, the same on Pip's page and on its card of Settings. */
export const TURN_PIP_OFF = {
  press: `Turn ${ASSISTANT_NAME} off`,
  question: `Turn ${ASSISTANT_NAME} off for everyone?`,
  means: "Until you turn it on again, nobody here can ask it anything and no new task or routine runs. What it already did stays.",
} as const;

/** Pip's own settings, on its page. */
export function PipSwitch({ session }: { session: Session }) {
  return (
    <Section title={`${ASSISTANT_NAME} for this account`}>
      <PipSwitchBody session={session} />
    </Section>
  );
}

/**
 * Whether Pip is on for the account, and the owner's switch (D-839). Turning it off and on again
 * is the owner's alone, signed in as themselves; anyone else reads who can.
 */
function PipSwitchBody({ session }: { session: Session }) {
  const consent = usePipConsent(session);
  const turnOff = useTurnPipOff(session);
  // The dialog draws a refusal inside itself; on success the section itself says Pip is
  // off, where the person is looking.
  const turnOffFeedback = useActionFeedback(turnOff, { errorDisplay: "inline" });
  const [confirming, setConfirming] = useState(false);

  return (
    <>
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
              {TURN_PIP_OFF.press}
            </button>
          ) : (
            <p className="text-body text-ink-muted">Only an account owner can turn it off.</p>
          )}
        </div>
      ) : (
        <PipNotOn session={session} consent={consent.data} />
      )}

      {confirming && (
        <ConfirmDialog
          title={TURN_PIP_OFF.question}
          confirmLabel={TURN_PIP_OFF.press}
          pendingLabel="Turning off…"
          status={turnOffFeedback.status}
          error={turnOff.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => turnOff.mutate(undefined, { onSuccess: () => setConfirming(false) })}
        >
          <p>{TURN_PIP_OFF.means}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
