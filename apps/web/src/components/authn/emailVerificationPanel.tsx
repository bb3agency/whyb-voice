"use client";

/**
 * Verify the address on file, with a code emailed to it (D-174). Rendered under an account
 * page's Email address row once the person chooses "Verify"; the row already says the
 * address is not verified, so this panel does not say it again.
 *
 * `POST /otp/request` + `POST /otp/verify`, both scoped to the CALLER'S OWN subject: there
 * is no parameter naming whose mailbox to mail, which is what stops this being a way to
 * send mail to arbitrary addresses. So there is no address field here either.
 *
 * The countdown is the resend cooldown and nothing else. The API does not return the
 * code's expiry, so the ten minutes is stated as prose rather than counted down (D-174).
 */

import { useEffect, useRef, useState } from "react";

import { useMutation } from "@tanstack/react-query";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import { AuthProblemNotice } from "@/components/authn/fields";
import { ApiProblem } from "@/lib/api/client";
import { latestFailure } from "@/lib/api/latestOutcome";
import type { RealmAuthn } from "@/lib/authn/realm";
import { OTP_RESEND_COOLDOWN_MS } from "@/lib/authn/otp";
import { codeWasJustSent, codeWasRefused, mayHaveBeenDone } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { useCountdown } from "@/lib/authn/useCountdown";

export function EmailVerificationPanel({
  authn,
  arrived = false,
  onVerified,
}: {
  authn: RealmAuthn;
  /** Opened by a button that is gone now, so focus goes to the first thing to press. */
  arrived?: boolean;
  /** Re-read the session, so the page reflects the server's answer and not this one. */
  onVerified: () => void;
}) {
  const entry = useCodeEntry();
  const inFlight = useRef(false);
  const firstButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (arrived) firstButton.current?.focus();
  }, [arrived]);
  const [resendReadyAt, setResendReadyAt] = useState<number | null>(null);
  /** State, not `requestCode.isSuccess`: a resend in flight must not fold the code field away. */
  const [sent, setSent] = useState(false);
  /** How many codes were sent, so a second one is announced and the first is not. */
  const [sends, setSends] = useState(0);
  const cooldown = useCountdown(resendReadyAt);

  const requestCode = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.requestEmailCode(),
    onSuccess: () => {
      entry.restart();
      setSent(true);
      setSends((n) => n + 1);
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
    },
    onError: (refused) => {
      if (codeWasJustSent(refused)) setSent(true);
      if (refused instanceof ApiProblem && refused.retryAfterSeconds) {
        setResendReadyAt(Date.now() + refused.retryAfterSeconds * 1000);
        entry.field.current?.focus();
      }
    },
  });

  /** A try whose outcome never reached this page: it may have verified the address. */
  const unanswered = useRef(false);
  const verify = useMutation({
    ...SEND_NOW,
    mutationFn: async (value: string) => {
      try {
        await authn.verifyEmailCode(value);
      } catch (refused) {
        if (mayHaveBeenDone(refused)) unanswered.current = true;
        // The code was spent by a try we never heard back from: the session says which.
        const verified =
          unanswered.current &&
          codeWasRefused(refused) &&
          (await authn.readSession().then((session) => session.email_verified, () => false));
        if (!verified) throw refused;
      }
    },
    onSuccess: () => {
      entry.type("");
      setResendReadyAt(null);
      onVerified();
    },
    onError: (refused) => {
      inFlight.current = false;
      if (codeWasRefused(refused)) entry.refuse();
    },
  });

  // Refusals are `AuthProblemNotice`'s generic words beside the field, never toasted.
  const requestFeedback = useActionFeedback(requestCode, { errorDisplay: "inline" });
  const verifyFeedback = useActionFeedback(verify, { errorDisplay: "inline" });

  // One submission per code: the last digit submits it, and a paste, an autofill and an
  // Enter landing together must not send it twice.
  const submitOnce = (value: string) => {
    if (inFlight.current || !entry.isWhole(value)) return;
    inFlight.current = true;
    verifyFeedback.run(value);
  };

  const resend = () => {
    if (requestCode.isPending || cooldown > 0) return;
    // A refusal of the previous code is about a code this resend replaces, and the notice
    // below shows the verify error first: left in place it would hide a failed resend.
    verify.reset();
    requestFeedback.run();
  };

  if (!sent) {
    return (
      <div className="space-y-3">
        <p className="text-meta text-ink-muted">
          We email a six-digit code, valid for 10 minutes.
        </p>
        <AuthProblemNotice error={requestCode.error} />
        <ActionButton
          ref={firstButton}
          variant="secondary"
          status={requestFeedback.status}
          pendingLabel="Sending…"
          onClick={resend}
        >
          Email me a code
        </ActionButton>
      </div>
    );
  }

  return (
    <form method="post"
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submitOnce(entry.code);
      }}
    >
      <CodeField entry={entry} onComplete={submitOnce} checking={verify.isPending} />
      <AuthProblemNotice error={entry.short ? null : latestFailure(verify, requestCode)} />
      <CodeResent resent={sends > 1 && entry.code === "" && !verify.isPending && !verify.isError} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <ActionButton
          type="submit"
          status={verifyFeedback.status}
          pendingLabel="Checking…"
          successLabel="Verified"
        >
          Verify
        </ActionButton>
        <ResendCode cooldown={cooldown} status={requestFeedback.status} onSend={resend} />
      </div>
    </form>
  );
}
