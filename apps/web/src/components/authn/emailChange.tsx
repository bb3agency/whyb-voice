"use client";

/**
 * The email address of a person's own login, changed under its row on the client account pages:
 * the new address and the current password, then the code we emailed to the new address.
 *
 * What it costs is said before the first button, because it lands elsewhere: other devices are
 * signed out, Google is unlinked, and what we confirm by email waits a day
 * (`apps/api/authn/service._refuse_right_after_email_change`).
 */

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import { AuthField, AuthProblemNotice } from "@/components/authn/fields";
import { revokedSentence } from "@/components/authn/passwordRow";
import { useFormValidation } from "@/components/formValidation";
import { ApiProblem } from "@/lib/api/client";
import { latestFailure } from "@/lib/api/latestOutcome";
import { OTP_RESEND_COOLDOWN_MS } from "@/lib/authn/otp";
import { askEmailChange, confirmEmailChange, type EmailChanged } from "@/lib/authn/ownEmail";
import { MAX_PASSWORD_CHARS } from "@/lib/authn/password";
import { AUTHN_CODES, codeOf, codeWasJustSent, codeWasRefused, signInMessage } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { useCountdown } from "@/lib/authn/useCountdown";
import { say } from "@/lib/words/say";

const ABOUT_THE_ADDRESS: ReadonlySet<string | null | undefined> = new Set([
  AUTHN_CODES.emailUnchanged,
  AUTHN_CODES.emailUndeliverable,
]);

/** What `EmailRow` draws for a person who may change the address. */
export type EmailEditor = {
  open: boolean;
  begin: () => void;
  button: Ref<HTMLButtonElement>;
  form: ReactNode;
  /** What the last change did, until the next one is begun. */
  said: ReactNode;
};

export function useEmailChange({
  email,
  after,
}: {
  email: string | null | undefined;
  /** What else still uses the address they had, said under a finished change. */
  after?: (old: string) => ReactNode;
}): EmailEditor {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<{ old: string; out: EmailChanged } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (!open && wasOpen.current) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return {
    open,
    button,
    begin: () => {
      setDone(null);
      setOpen(true);
    },
    form: open ? (
      <EmailChangeForm
        onCancel={() => setOpen(false)}
        onChanged={async (out) => {
          setDone({ old: email ?? "", out });
          // Who am I, and which of our emails bounce.
          await Promise.all([
            client.invalidateQueries({ queryKey: ["me"] }),
            client.invalidateQueries({ queryKey: ["email-health"] }),
          ]);
          setOpen(false);
        }}
      />
    ) : null,
    said: done ? (
      <>
        <span role="status" className="flex items-start gap-1 text-brand-strong dark:text-brand-bright">
          <Check aria-hidden className="mt-1 h-3.5 w-3.5 shrink-0" />
          <span>
            Email changed. Sign in with this address from now on. {revokedSentence(done.out.revoked)}
            {done.out.google_unlinked ? " Google no longer signs you in with the old address." : null}
          </span>
        </span>
        {done.old ? after?.(done.old) : null}
      </>
    ) : null,
  };
}

function EmailChangeForm({
  onCancel,
  onChanged,
}: {
  onCancel: () => void;
  onChanged: (out: EmailChanged) => Promise<void>;
}) {
  const valid = useFormValidation();
  const entry = useCodeEntry();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sends, setSends] = useState(0);
  const [resendReadyAt, setResendReadyAt] = useState<number | null>(null);
  const cooldown = useCountdown(resendReadyAt);
  const address = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  useEffect(() => address.current?.focus(), []);

  const ask = useMutation({
    ...SEND_NOW,
    mutationFn: (to: string) => askEmailChange({ email: to, currentPassword: password }),
    onSuccess: (_out, to) => {
      setSentTo(to);
      setSends((n) => n + 1);
      entry.restart();
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
    },
    onError: (refused, to) => {
      if (refused instanceof ApiProblem && refused.retryAfterSeconds) {
        setResendReadyAt(Date.now() + refused.retryAfterSeconds * 1000);
      }
      // One is on its way already: this answers it.
      if (codeWasJustSent(refused)) setSentTo(to);
      else if (codeOf(refused) === AUTHN_CODES.invalidCurrentPassword) secret.current?.focus();
      else if (ABOUT_THE_ADDRESS.has(codeOf(refused))) address.current?.focus();
    },
  });
  const confirm = useMutation({
    ...SEND_NOW,
    mutationFn: (code: string) => confirmEmailChange({ email: sentTo ?? "", code }),
    onSuccess: onChanged,
    onError: (refused) => {
      if (codeWasRefused(refused)) entry.refuse();
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const askFeedback = useActionFeedback(ask, { errorDisplay: "inline" });
  const confirmFeedback = useActionFeedback(confirm, { errorDisplay: "inline" });
  const submitOnce = (code: string) => {
    if (inFlight.current || !entry.isWhole(code)) return;
    inFlight.current = true;
    confirmFeedback.run(code);
  };
  const cancel = (
    <ActionButton variant="text" disabled={ask.isPending || confirm.isPending} onClick={onCancel}>
      Cancel
    </ActionButton>
  );

  if (sentTo !== null) {
    return (
      <form
        method="post"
        aria-label="Confirm your new email address"
        className="flex max-w-sm flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submitOnce(entry.code);
        }}
      >
        <p className="text-body text-ink [overflow-wrap:anywhere]">
          Enter the code we emailed to <span className="font-semibold">{sentTo}</span>. It works for 10 minutes.
        </p>
        <CodeField entry={entry} onComplete={submitOnce} checking={confirm.isPending} />
        <AuthProblemNotice error={entry.short ? null : latestFailure(confirm, ask)} />
        <CodeResent resent={sends > 1 && entry.code === "" && !confirm.isPending && !confirm.isError} />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <ActionButton type="submit" status={confirmFeedback.status} pendingLabel="Checking…">
            Change email
          </ActionButton>
          <ResendCode
            cooldown={cooldown}
            status={askFeedback.status}
            onSend={() => {
              if (ask.isPending || cooldown > 0) return;
              confirm.reset();
              askFeedback.run(sentTo);
            }}
          />
          {cancel}
        </div>
      </form>
    );
  }

  const code = codeOf(ask.error);
  const aboutAddress = ABOUT_THE_ADDRESS.has(code) ? signInMessage(ask.error) : null;
  const aboutPassword = code === AUTHN_CODES.invalidCurrentPassword ? signInMessage(ask.error) : null;
  const typed = () => {
    if (ask.isError) ask.reset();
  };
  return (
    <form
      method="post"
      aria-label="Change your email address"
      className="flex max-w-sm flex-col gap-4"
      noValidate
      onSubmit={valid.onSubmit(() => {
        if (!ask.isPending) askFeedback.run(email.trim());
      })}
    >
      <AuthField
        label="New email address"
        type="email"
        inputMode="email"
        autoComplete="email"
        maxLength={254}
        valid={valid}
        ask="Enter the new address."
        inputRef={address}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
          typed();
        }}
        error={aboutAddress}
      />
      <AuthField
        label="Current password"
        type="password"
        reveals="current password"
        autoComplete="current-password"
        maxLength={MAX_PASSWORD_CHARS}
        valid={valid}
        ask="Enter your current password."
        inputRef={secret}
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
          typed();
        }}
        error={aboutPassword}
      />
      <div className="text-meta text-ink-muted">
        <p>Signs out your other devices and ends Google sign-in.</p>
        <p>What needs an emailed code, like exports, waits a day.</p>
      </div>
      <AuthProblemNotice error={aboutAddress === null && aboutPassword === null ? ask.error : null} />
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="submit" status={askFeedback.status} pendingLabel="Sending…">
          {say("Email me a code")}
        </ActionButton>
        {cancel}
      </div>
    </form>
  );
}
