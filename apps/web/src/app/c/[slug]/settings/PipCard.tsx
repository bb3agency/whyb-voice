"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { MessagesSquare } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { TURN_PIP_OFF } from "@/components/copilot/workspace/PipSwitch";
import { ProblemNotice, SECONDARY_BUTTON_SM, formatIST } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { say } from "@/lib/words/say";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { usePipConsent, useTurnPipOff, useTurnPipOn, type PipConsent } from "@/lib/copilot/conversation";

import { CardFigure, CardFoot } from "./cards";

/**
 * Pip's switch on its own card of Settings: our Terms say that the owner turns it off in Settings.
 * Nothing is drawn while the answer is not read, or for an operator viewing the account.
 */
export function PipCard() {
  const { session } = useClientRealm();
  const consent = usePipConsent(session).data;
  const [asking, setAsking] = useState(false);
  const turnOff = useRef<HTMLButtonElement>(null);
  const { ref, arrive } = useArrivalFocus<HTMLDivElement>();
  // Off now, here or on another screen: turned on again, it is not asked about by itself.
  if (asking && consent && consent.status !== "accepted") setAsking(false);
  if (!consent || session.impersonateOrg) return null;
  const on = consent.status === "accepted";
  return (
    <div ref={ref} id="pip" tabIndex={-1} className="grid scroll-mt-24 outline-none">
      <TintCard icon={MessagesSquare} place="evening" title={ASSISTANT_NAME}>
        {on && asking ? (
          <TurnOff
            onConfirm={arrive}
            onClose={() => {
              setAsking(false);
              // The button is drawn again only after this.
              window.setTimeout(() => turnOff.current?.focus(), 0);
            }}
          />
        ) : (
          <>
            <CardFigure under={underOf(consent)}>{on ? say("On") : say("Off")}</CardFigure>
            <CardFoot>
              {!on ? (
                <NotOn consent={consent} />
              ) : consent.can_withdraw ? (
                <button ref={turnOff} type="button" className={SECONDARY_BUTTON_SM} onClick={() => setAsking(true)}>
                  {TURN_PIP_OFF.press}
                </button>
              ) : (
                <p className="text-meta text-ink-muted">Only an account owner can turn it off.</p>
              )}
            </CardFoot>
          </>
        )}
      </TintCard>
    </div>
  );
}

function underOf(consent: PipConsent): string {
  const since = (at: string | null) => `For everyone on this account${at ? `, since ${formatIST(at)}` : ""}`;
  if (consent.status === "accepted") return since(consent.accepted_at);
  if (consent.status === "withdrawn" && consent.withdrawn_at) return since(consent.withdrawn_at);
  return "Ask it anything about your calls";
}

/** Why it is off, where that is somebody's to put right, and the one press that does. */
function NotOn({ consent }: { consent: PipConsent }) {
  const { session, href } = useClientRealm();
  const turnOn = useTurnPipOn(session);
  const feedback = useActionFeedback(turnOn, { errorDisplay: "inline" });
  if (consent.status === "terms_due") {
    return consent.can_accept ? (
      <div className="space-y-2.5">
        <p className="text-body text-ink">Accept our terms to use {ASSISTANT_NAME}.</p>
        <Link href={href(`/c/${session.orgSlug}/agreements`)} className={SECONDARY_BUTTON_SM}>
          Read and accept
        </Link>
      </div>
    ) : (
      <p className="text-meta text-ink-muted">{ASSISTANT_NAME} starts once the account owner accepts our terms.</p>
    );
  }
  if (!consent.can_accept) return <p className="text-meta text-ink-muted">The account owner can turn it on.</p>;
  return (
    <div className="space-y-2.5">
      {turnOn.error != null && <ProblemNotice error={turnOn.error} />}
      <ActionButton variant="secondary-sm" status={feedback.status} successLabel="Turned on" onClick={() => feedback.run()}>
        Turn {ASSISTANT_NAME} on
      </ActionButton>
    </div>
  );
}

/** The question before it goes off for everyone, in the card itself. */
function TurnOff({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { session } = useClientRealm();
  const turnOff = useTurnPipOff(session);
  const feedback = useActionFeedback(turnOff, { errorDisplay: "inline" });
  const title = useId();
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => question.current?.focus(), []);
  return (
    <div
      ref={question}
      role="group"
      aria-labelledby={title}
      tabIndex={-1}
      className="mt-3 flex flex-1 flex-col outline-none"
    >
      <p id={title} className="text-heading text-ink">
        {TURN_PIP_OFF.question}
      </p>
      <p className="mt-1 text-body text-ink">{TURN_PIP_OFF.means}</p>
      {turnOff.error != null ? (
        <div className="mt-3">
          <ProblemNotice error={turnOff.error} />
        </div>
      ) : null}
      <CardFoot>
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="primary-sm"
            status={feedback.status}
            pendingLabel="Turning off…"
            onClick={() => {
              onConfirm();
              turnOff.mutate();
            }}
          >
            {TURN_PIP_OFF.press}
          </ActionButton>
          {/* Once it is being turned off there is nothing left to cancel. */}
          {turnOff.isPending ? null : (
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={onClose}>
              Cancel
            </button>
          )}
        </div>
      </CardFoot>
    </div>
  );
}
