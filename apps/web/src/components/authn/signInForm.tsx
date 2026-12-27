"use client";

/**
 * Sign in: password, then — where the realm demands one — the emailed code (D-174, §5.6).
 *
 * Takes its realm as a prop, and each page passes a literal instance
 * (`adminAuthn` / `clientAuthn`). There is no branch on the realm below and no way for one
 * to be reached from the other's page; see `lib/authn/realm.ts` for the same argument made
 * about the factory, and `apps/api/authn/routes.py::_realm_router` for the server making it
 * first.
 *
 * ## Which step comes next is the SERVER'S answer, not this form's
 *
 * `POST /login` returns `authenticated` or `otp_required`, and this form reads that field
 * and nothing else. It does not know that `MFA_REQUIRED_REALMS` contains the admin realm
 * and not the client one, and it must not: a client that decided for itself which realms
 * need a second factor could be wrong about it in the direction of skipping one.
 *
 * ## The §5.7 defects this form is shaped by
 *
 * **2 — the user-enumeration oracle.** The server answers an unknown address, a wrong
 * password and a deactivated account identically, and this form renders one fixed sentence
 * chosen by problem code with no reference to the address that was typed.
 * `tests/authnScreens.test.tsx` drives two different upstream bodies through it and asserts
 * the DOM is character-identical.
 *
 * **3 — the dev OTP bypass.** No response carries a code, nothing reads `process.env` on
 * this path, and no code is ever auto-filled by us (the platform's own one-time-code
 * autofill is the person's, not ours). `tests/authnSourceGuards.test.ts` keeps it so.
 *
 * **4 — the duplicated countdown.** One `useCountdown`, keyed on an absolute deadline.
 * Resend replaces the deadline rather than starting a second interval.
 *
 * **5 — the password held across the OTP step.** Cleared the instant step one succeeds:
 * `POST /login` sets a session cookie on the `otp_required` branch too, that session can
 * reach exactly one route, and `POST /login/otp/resend` therefore takes no body.
 *
 * ## The code step
 *
 * The code submits itself when the last digit lands, through `submitOnce`, which a ref
 * guards so a paste, an autofill and a quick Enter cannot send the same code twice. The
 * boxes and the focus are `codeEntry.tsx`'s. The resend countdown starts at the server's
 * cooldown and, if the server refuses a resend anyway, restarts from its `Retry-After`.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AuthHeading } from "@/components/authPage";
import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import { AUTH_BUTTON, AuthField, AuthProblemNotice } from "@/components/authn/fields";
import { TEXT_ACTION } from "@/components/console/textAction";
import { useFormValidation } from "@/components/formValidation";
import { PlainNotice } from "@/components/notice";
import { ApiProblem } from "@/lib/api/client";
import { latestFailure } from "@/lib/api/latestOutcome";
import { OTP_RESEND_COOLDOWN_MS } from "@/lib/authn/otp";
import { MAX_PASSWORD_CHARS } from "@/lib/authn/password";
import { AUTHN_CODES, codeOf, codeWasRefused, isSessionGone } from "@/lib/authn/problems";
import type { AuthnSession, RealmAuthn } from "@/lib/authn/realm";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { rememberTypedAddress } from "@/lib/authn/typedAddress";
import { useCountdown } from "@/lib/authn/useCountdown";

/** How long the button may say the console is opening before it is a button again. */
const OPENING_MS = 15_000;

export interface SignInFormProps {
  /** The realm this form signs into. A literal at every call site. */
  authn: RealmAuthn;
  /** Where to go once there is a full session. */
  onSignedIn: (session: AuthnSession | null) => void;
  /** This realm's password-reset page. */
  forgotPath: string;
  /** The screen's heading and lead for the password step. */
  heading: ReactNode;
  /** Extra copy under the form — the invitation hint, the bootstrap hint. */
  footer?: ReactNode;
  /** Other ways in, shown above the email field: the client realm's Google button. */
  alternatives?: ReactNode;
  /** Drawn in the form's place once signed in, until the console's own page arrives. */
  openingScreen?: ReactNode;
}

type Step = "credentials" | "code";

export function SignInForm({
  authn,
  onSignedIn,
  forgotPath,
  heading,
  footer,
  alternatives,
  openingScreen,
}: SignInFormProps) {
  const [step, setStep] = useState<Step>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const entry = useCodeEntry();
  const [resent, setResent] = useState(false);
  const [resendReadyAt, setResendReadyAt] = useState<number | null>(null);
  const cooldown = useCountdown(resendReadyAt);
  const valid = useFormValidation();
  const emailField = useRef<HTMLInputElement>(null);
  const codeInFlight = useRef(false);
  // Coming back from the code step, whose own boxes take focus when it opens; never on first
  // paint, where stealing focus would scroll a small screen past the heading and interrupt a
  // screen reader mid-page.
  const lastStep = useRef<Step>(step);
  useEffect(() => {
    if (lastStep.current === "code" && step === "credentials") emailField.current?.focus();
    lastStep.current = step;
  }, [step]);

  // Signed in, and the console is loading: the button goes on saying so. The limit is for a
  // page that never comes, and for a browser that brings this one back with the Back button.
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!opening) return undefined;
    const timer = window.setTimeout(() => setOpening(false), OPENING_MS);
    // Back from the console, on a page the browser had kept whole.
    const kept = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(false);
    };
    window.addEventListener("pageshow", kept);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", kept);
    };
  }, [opening]);
  const open = (session: AuthnSession | null) => {
    setOpening(true);
    onSignedIn(session);
  };

  const signIn = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.signIn({ email: email.trim(), password }),
    onSuccess: (status) => {
      // §5.7 defect 5: the password's last use has happened.
      setPassword("");
      if (status === "authenticated") {
        open(null);
        return;
      }
      entry.type("");
      setResent(false);
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      setStep("code");
    },
  });

  /** The sign-in waiting for its code is over (left too long, or ended elsewhere): no code
   *  can finish it now, so the person is taken back to the password, with their address kept. */
  const [ended, setEnded] = useState(false);
  const passwordAgain = () => {
    entry.type("");
    setResent(false);
    setResendReadyAt(null);
    setEnded(true);
    signIn.reset();
    setStep("credentials");
  };

  const submitCode = useMutation({
    ...SEND_NOW,
    mutationFn: (value: string) => authn.submitSecondFactor(value),
    onSuccess: (session) => {
      entry.type("");
      open(session);
    },
    onError: (refused) => {
      codeInFlight.current = false;
      if (codeWasRefused(refused)) entry.refuse();
      else if (isSessionGone(refused)) passwordAgain();
    },
  });

  // Every refusal is `AuthProblemNotice`'s generic sentence beside the form, never a toast
  // carrying the server's words: those must not say whether an address has an account.
  const signInFeedback = useActionFeedback(signIn, { errorDisplay: "inline" });
  const submitCodeFeedback = useActionFeedback(submitCode, { errorDisplay: "inline" });
  const runSubmitCode = submitCodeFeedback.run;

  const submitOnce = useCallback(
    (value: string) => {
      if (codeInFlight.current || !entry.isWhole(value)) return;
      codeInFlight.current = true;
      setResent(false);
      runSubmitCode(value);
    },
    [entry, runSubmitCode],
  );

  const resend = useMutation({
    ...SEND_NOW,
    // No arguments. The live session is the challenge — see the file docstring.
    mutationFn: () => authn.resendSecondFactor(),
    onSuccess: () => {
      entry.restart();
      setResent(true);
      setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      // The previous refusal is about a code that no longer exists; left on screen it
      // reads as the resend having failed.
      submitCode.reset();
    },
    onError: (error) => {
      if (isSessionGone(error)) passwordAgain();
      // The server's own clock wins: a refusal inside its cooldown says how long is left.
      if (
        codeOf(error) === AUTHN_CODES.resendTooSoon &&
        error instanceof ApiProblem &&
        error.retryAfterSeconds !== undefined
      ) {
        setResendReadyAt(Date.now() + error.retryAfterSeconds * 1000);
        // The button they pressed turns into the countdown.
        entry.field.current?.focus();
      }
    },
  });

  const resendFeedback = useActionFeedback(resend, { errorDisplay: "inline" });

  const startOver = useCallback(() => {
    // Ends the half-authenticated session rather than merely hiding it.
    void authn.signOut().catch(() => {
      // A failed sign-out must not trap the person on this step; the server-side session
      // expires on its own bound.
    });
    setStep("credentials");
    setPassword("");
    entry.type("");
    setResent(false);
    setResendReadyAt(null);
    codeInFlight.current = false;
    signIn.reset();
    submitCode.reset();
    resend.reset();
  }, [authn, entry, signIn, submitCode, resend]);

  const onCredentials = valid.onSubmit(() => {
    // Single flight: Enter in a text field submits the form, and a second Enter before
    // React re-renders would otherwise dispatch a second sign-in.
    if (signIn.isPending || opening) return;
    setEnded(false);
    signInFeedback.run();
  });

  const onCode = (event: FormEvent) => {
    event.preventDefault();
    if (!opening) submitOnce(entry.code);
  };

  if (opening && openingScreen) return <>{openingScreen}</>;

  if (step === "code") {
    return (
      <form className="flex flex-col gap-5" method="post" onSubmit={onCode} noValidate>
        {/* The address is NOT printed back, so a shoulder-surfed screenshot of this step
            does not pair an address with the fact that it signs in here. */}
        <AuthHeading title="Check your email" lead="We emailed a six-digit code. Valid for 10 minutes." />

        <CodeField entry={entry} onComplete={submitOnce} checking={submitCode.isPending || opening} />

        <AuthProblemNotice error={entry.short ? null : latestFailure(submitCode, resend)} />
        <CodeResent resent={resent && !submitCode.isPending && !opening} />

        <ActionButton
          type="submit"
          className={AUTH_BUTTON}
          status={opening ? "pending" : submitCodeFeedback.status}
          pendingLabel={opening ? "Opening…" : "Checking the code…"}
        >
          Finish signing in
        </ActionButton>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <ResendCode
            cooldown={cooldown}
            status={resendFeedback.status}
            onSend={() => resendFeedback.run()}
          />
          <button type="button" className={TEXT_ACTION} onClick={startOver}>
            <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
            Use a different email address
          </button>
        </div>
      </form>
    );
  }

  return (
    // `post`, because the browser submits this form itself when Enter comes before the page's
    // script: a GET would put the password in the address, the history and every log on the way.
    <form className="flex flex-col gap-5" method="post" onSubmit={onCredentials} noValidate>
      {heading}
      {alternatives}
      <AuthField
        label="Email address"
        type="email"
        name="email"
        autoComplete="username"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        valid={valid}
        ask="Enter your email address."
        inputRef={emailField}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <div>
        <AuthField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          enterKeyHint="go"
          valid={valid}
          ask="Enter your password."
          // The maximum only. NOT the minimum: an account whose password predates the
          // current floor still signs in, and refusing to SUBMIT it would lock out the
          // one person who cannot fix it from this screen.
          maxLength={MAX_PASSWORD_CHARS}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {/* Under the field rather than beside its label, so the tab order runs email,
            password, Sign in without a detour. */}
        <div className="mt-1.5 flex justify-end">
          <Link href={forgotPath} className={TEXT_ACTION} onClick={() => rememberTypedAddress(email)}>
            Forgot your password?
          </Link>
        </div>
      </div>

      <AuthProblemNotice error={signIn.error} />
      {ended ? (
        <PlainNotice tone="warn" title="This sign-in has ended">
          <p role="alert">Enter your password again.</p>
        </PlainNotice>
      ) : null}

      <ActionButton
        type="submit"
        className={AUTH_BUTTON}
        status={opening ? "pending" : signInFeedback.status}
        pendingLabel={opening ? "Opening…" : "Signing in…"}
      >
        Sign in
      </ActionButton>

      {footer}
    </form>
  );
}
