"use client";

/**
 * Create a WHYB Voice account without an invitation (D-703): "Continue with Google", or an
 * email address proved by a six-digit code and then a password.
 *
 * The server answers "code sent" the same way whether or not the address already has an
 * account (it mails that owner a way in instead), so this form always moves on to the code
 * step and never says which. On success the session cookie is set and `onCreated` runs;
 * the signup page then asks for the business.
 */

import { useMutation } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AuthHeading } from "@/components/authPage";
import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import {
  AUTH_BUTTON,
  AuthField,
  AuthProblemNotice,
  INLINE_LINK,
  NewPasswordHint,
} from "@/components/authn/fields";
import { GoogleSignIn } from "@/components/authn/googleSignIn";
import { TEXT_ACTION } from "@/components/console/textAction";
import { useFormValidation } from "@/components/formValidation";
import { latestFailure } from "@/lib/api/latestOutcome";
import { WrapAddress } from "@/components/wrapAddress";
import { withPartnerCode } from "@/lib/api/partners";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
  completeEmailSignup,
  startEmailSignup,
} from "@/lib/authn/clientAuthn";
import { OTP_LENGTH, OTP_RESEND_COOLDOWN_MS } from "@/lib/authn/otp";
import { MAX_PASSWORD_CHARS, MIN_PASSWORD_CHARS_BY_REALM } from "@/lib/authn/password";
import { codeWasRefused, mayHaveBeenDone, passwordFieldMessage } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { useCountdown } from "@/lib/authn/useCountdown";

type Step = "email" | "code";

/**
 * One sentence for a wrong code and an expired one. An address that has an account was sent no
 * code, so nothing of it can expire: "expired" would tell a stranger that the address is new.
 */
const CODE_REFUSED = "That code did not work. Check it, or send a new one.";

export function CreateAccountForm({ onCreated }: { onCreated: () => void }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const entry = useCodeEntry();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [resendReadyAt, setResendReadyAt] = useState<number | null>(null);
  const [resent, setResent] = useState(false);
  /** A try whose outcome never reached this page: it may have made the account and spent the code. */
  const [unanswered, setUnanswered] = useState(false);
  const cooldown = useCountdown(resendReadyAt);
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const valid = useFormValidation();

  const start = useMutation({
    ...SEND_NOW,
    mutationFn: () => startEmailSignup(email.trim()),
    onSuccess: () => {
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      setStep("code");
    },
  });
  const resend = useMutation({
    ...SEND_NOW,
    mutationFn: () => startEmailSignup(email.trim()),
    onSuccess: () => {
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      setResent(true);
      entry.restart();
      finish.reset();
    },
  });
  const finish = useMutation({
    ...SEND_NOW,
    mutationFn: () =>
      completeEmailSignup({
        email: email.trim(),
        code: entry.code,
        password,
        name: name.trim() || undefined,
      }),
    onSuccess: onCreated,
    // A refused password is fixed at the password, with the code still good; any other
    // refusal is about the code, which the server will not take twice.
    onError: (refused) => {
      if (mayHaveBeenDone(refused)) setUnanswered(true);
      if (passwordFieldMessage(refused) !== null) passwordField.current?.focus();
      else if (codeWasRefused(refused)) entry.refuse();
    },
  });
  // Every refusal is `AuthProblemNotice`'s generic sentence beside the form, never a toast
  // carrying the server's words: those must not say whether an address has an account.
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });

  // Coming back to the address, never on first paint; the code step focuses its own boxes.
  const lastStep = useRef<Step>(step);
  useEffect(() => {
    if (lastStep.current === "code" && step === "email") emailField.current?.focus();
    lastStep.current = step;
  }, [step]);

  const onEmail = valid.onSubmit(() => {
    if (!start.isPending) startFeedback.run();
  });
  const onFinish = (event: FormEvent<HTMLFormElement>) => {
    valid.onSubmit(() => {
      if (!finish.isPending && entry.code.length === OTP_LENGTH) finishFeedback.run();
    })(event);
    // After the other fields' own sentences: the code stands first, so focus ends there.
    entry.isWhole(entry.code);
  };
  const passwordRefusal = passwordFieldMessage(finish.error);
  const refusal = passwordRefusal === null && !entry.short ? latestFailure(finish, resend) : null;
  const aboutCode = codeWasRefused(refusal);

  if (step === "email") {
    return (
      <form className="flex flex-col gap-5" method="post" onSubmit={onEmail} noValidate>
        <AuthHeading
          title="Create your account"
          lead="Free trial, no card needed."
        />
        {/* Back through `/c`, which sends a person with no business here again: with the
            partner's code, when they came with one. */}
        <GoogleSignIn signingUp next={withPartnerCode(CLIENT_CONSOLE_PATH)} />
        <AuthField
          label="Email address"
          type="email"
          name="email"
          autoComplete="email"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          valid={valid}
          ask="Enter your email address."
          inputRef={emailField}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <AuthProblemNotice error={start.error} />
        <ActionButton
          type="submit"
          className={AUTH_BUTTON}
          status={startFeedback.status}
          pendingLabel="Sending a code…"
        >
          Email me a code
        </ActionButton>
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-5" method="post" onSubmit={onFinish} noValidate>
      {/* The address typed on the previous step, so a phone's password manager saves the
          new password against it rather than against no username (Chromium, "Create
          amazing password forms": a hidden autocomplete="username" field). */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      {/* The address as it was typed just now, so a slip in it is seen here and not after a
          wait for a code that cannot come. */}
      <AuthHeading
        title="Check your email"
        lead={
          <>
            If <WrapAddress>{email.trim()}</WrapAddress> is new, a six-digit code is on its way.
          </>
        }
      />
      <p className="-mt-3 text-meta text-ink-muted">
        Already have an account? We emailed a sign-in link instead.
      </p>
      <div className="-mb-2 space-y-2">
        <CodeField entry={entry} checking={finish.isPending} />
        {aboutCode && <AuthProblemNotice error={refusal} says={CODE_REFUSED} />}
        {aboutCode && unanswered && (
          <p className="text-body text-ink">
            Your account may be made already.{" "}
            <Link href={CLIENT_SIGN_IN_PATH} className={INLINE_LINK}>
              Try to sign in
            </Link>
          </p>
        )}
        {/* With the boxes it is about, not under the button at the other end of the form. */}
        <ResendCode cooldown={cooldown} status={resendFeedback.status} onSend={() => resendFeedback.run()} />
        <CodeResent resent={resent && entry.code === "" && !finish.isPending} />
      </div>
      <div className="flex flex-col gap-5 border-t border-line pt-5">
        <AuthField
          label="Your name (optional)"
          name="name"
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="next"
          maxLength={120}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <AuthField
          label="Choose a password"
          type="password"
          name="new-password"
          autoComplete="new-password"
          reveals="password"
          enterKeyHint="go"
          minLength={MIN_PASSWORD_CHARS_BY_REALM.client}
          maxLength={MAX_PASSWORD_CHARS}
          valid={valid}
          ask="Choose a password."
          inputRef={passwordField}
          hint={<NewPasswordHint password={password} realm="client" />}
          error={passwordRefusal}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            // The refusal was about the password that was sent, not the one being typed now.
            if (passwordRefusal !== null) finish.reset();
          }}
        />
        {!aboutCode && <AuthProblemNotice error={refusal} />}
        <ActionButton
          type="submit"
          className={AUTH_BUTTON}
          status={finishFeedback.status}
          pendingLabel="Creating your account…"
        >
          Create my account
        </ActionButton>
      </div>
      <div className="-my-1">
        <button
          type="button"
          className={TEXT_ACTION}
          onClick={() => {
            setStep("email");
            entry.type("");
            valid.reset();
            setPassword("");
            setResent(false);
            setResendReadyAt(null);
            setUnanswered(false);
            // A refusal of the last address's code must not greet the next address.
            finish.reset();
            resend.reset();
          }}
        >
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
          Use a different email address
        </button>
      </div>
    </form>
  );
}
