"use client";

import Link from "next/link";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PRIMARY_BUTTON, ProblemNotice, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { type PipConsent, useTurnPipOn } from "@/lib/copilot/conversation";

/**
 * What stands in Pip's place while it is not on for the account (D-1363): one line saying why, and
 * for the owner the button that puts it right. Either the account has not accepted the terms that
 * let Pip read it, or its owner turned Pip off.
 */
export function PipNotOn({ session, consent }: { session: Session; consent: PipConsent }) {
  const termsDue = consent.status === "terms_due";
  return (
    <div className="flex flex-col items-start gap-3" data-testid="pip-not-on">
      <p role="status" className="text-body text-ink">
        {termsDue ? <TermsDue mine={consent.can_accept} /> : <TurnedOff consent={consent} />}
      </p>
      {!consent.can_accept ? null : termsDue ? (
        <Link href={`/c/${session.orgSlug}/agreements`} className={PRIMARY_BUTTON}>
          Read and accept
        </Link>
      ) : (
        <TurnOn session={session} />
      )}
    </div>
  );
}

function TermsDue({ mine }: { mine: boolean }) {
  return mine
    ? `Accept our terms to use ${ASSISTANT_NAME}.`
    : `${ASSISTANT_NAME} starts once the account owner accepts our terms.`;
}

function TurnedOff({ consent }: { consent: PipConsent }) {
  const since = consent.withdrawn_at ? `, since ${formatIST(consent.withdrawn_at)}` : "";
  return `${ASSISTANT_NAME} is off for everyone on this account${since}.${
    consent.can_accept ? "" : " The account owner can turn it on."
  }`;
}

function TurnOn({ session }: { session: Session }) {
  const turnOn = useTurnPipOn(session);
  const feedback = useActionFeedback(turnOn, { errorDisplay: "inline" });
  return (
    <>
      <ActionButton status={feedback.status} successLabel="Turned on" onClick={() => feedback.run()}>
        Turn on {ASSISTANT_NAME}
      </ActionButton>
      {turnOn.error != null && <ProblemNotice error={turnOn.error} />}
    </>
  );
}
