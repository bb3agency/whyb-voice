"use client";

import { ActionButton } from "@/components/arc/actionButton";
import { EmailVerificationPanel } from "@/components/authn/emailVerificationPanel";
import { SetupHeading, SetupPanel } from "@/components/authn/setupFrame";
import { clientAuthn } from "@/lib/authn/clientAuthn";

import { StillRefused } from "../SignupClosed";

/**
 * "Confirm your email address first" — a step, done here and not on another page: the answers
 * already typed are held by `BusinessForm`, which renders this, and they are sent again as soon
 * as the address is confirmed. The second button is for a person who confirmed it in another
 * tab.
 */
export function ConfirmYourAddress({
  sending,
  stillRefused,
  onConfirmed,
}: {
  sending: boolean;
  /** Sent again, and the address is still not confirmed. */
  stillRefused: boolean;
  onConfirmed: () => void;
}) {
  return (
    <SetupPanel>
      <SetupHeading
        arrived
        title="Confirm your email address first"
        lead="Then we set up your business. Your answers are kept."
      />
      <EmailVerificationPanel authn={clientAuthn} onVerified={onConfirmed} />
      <div className="border-t border-line pt-3">
        <ActionButton
          variant="text"
          status={sending ? "pending" : "idle"}
          pendingLabel="Setting up your business…"
          onClick={onConfirmed}
        >
          I have confirmed it already
        </ActionButton>
        <StillRefused shown={stillRefused && !sending}>Not confirmed yet.</StillRefused>
      </div>
    </SetupPanel>
  );
}
