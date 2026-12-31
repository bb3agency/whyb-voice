"use client";

/**
 * The code prompt that clears a step-up refusal, without leaving the screen (D-210).
 *
 * `core/stepup.py` demands a recently-proved second factor before a dangerous admin
 * action, and `authn/stepup.py::reauthentication_required` prints the two
 * endpoints that clear it — because "an operator mid-incident must not have to find the
 * source to learn how to get past this". They should not have to find the source OR a
 * curl either, which is what this panel is: the refusal's own remediation, as two buttons.
 *
 * ## Why it is mounted once in the shell rather than per screen
 *
 * The refusal can arrive from anywhere, including from `lib/api/admin.ts::
 * confirmedAdminRequest`, which runs inside a mutation function and has no component in
 * scope.
 * `lib/authn/stepUpPrompt.ts` is the external store that lets any of them ask; this is the
 * one subscriber. A per-screen prompt would mean the sixteen gated routes each need their
 * own, and the one nobody wrote would be the one an operator hits at 3am.
 *
 * ## What it deliberately does NOT do
 *
 * It does not retry anything. Proving the factor resolves the ask and the ORIGINAL caller
 * decides what to do next — because only that caller knows whether its request is safe to
 * repeat. `withActionCode` repeats because every step-up gate refuses before it writes
 * anything (`apps/api/core/stepup.py`); a caller without that proof must not have a retry imposed on it from
 * here (`lib/api/client.ts` records the same rule for its own deleted retry rung).
 *
 * It also does not read `mfa_complete` and decide anything from it. The server's answer to
 * `/step-up/verify` is the authority: a 2xx means `mfa_verified_at` was restamped, and
 * anything else is a refusal this panel renders rather than interprets.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { KeyRound, LogOut, Mail, ShieldCheck } from "lucide-react";

import { CodeField, CodeResent, ResendCode, useCodeEntry } from "@/components/authn/codeEntry";
import { AuthProblemNotice } from "@/components/authn/fields";
import { ApiProblem } from "@/lib/api/client";
import { codeWasJustSent, codeWasRefused, isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { ActionButton } from "@/components/arc/actionButton";
import { MODAL_PANEL, MODAL_SCRIM } from "@/components/controls";
import { PlainNotice } from "@/components/notice";
import {
  ADMIN_SIGN_IN_PATH,
  adminAuthn,
  confirmAdminStepUp,
  requestAdminStepUp,
} from "@/lib/authn/adminAuthn";
import {
  CLIENT_SIGN_IN_PATH,
  clientAuthn,
  confirmClientStepUp,
  requestClientStepUp,
} from "@/lib/authn/clientAuthn";
import { markSignedOut } from "@/lib/authn/signedOutNotice";
import { OTP_RESEND_COOLDOWN_MS } from "@/lib/authn/otp";
import { useCountdown } from "@/lib/authn/useCountdown";
import {
  completeStepUpPrompt,
  dismissStepUpPrompt,
  readStepUpPrompt,
  subscribeToStepUpPrompt,
} from "@/lib/authn/stepUpPrompt";
import { useFocusTrap } from "@/lib/focusTrap";
import { say } from "@/lib/words/say";

/**
 * The modal on the `z-reauth` layer (above `z-modal`), held to a fixed top at every width
 * rather than centred or laid at the bottom: the code step and a refusal each add lines, and
 * this way they move only what stands under them.
 */
const REAUTH_SCRIM = `${MODAL_SCRIM.replace("z-modal", "z-reauth").replace("items-end", "items-start").replace("sm:items-center", "")} p-4 pt-[10svh] sm:pt-[18svh]`;
const REAUTH_PANEL = MODAL_PANEL.replace("rounded-t-2xl", "rounded-card").replace(
  "max-h-[calc(100dvh-1.5rem)]",
  "max-h-full",
).replace("sm:max-h-[calc(100dvh-2rem)]", "");

/**
 * How long a proved factor lasts, in minutes — `authn/stepup.REAUTH_MAX_AGE`.
 *
 * A SECOND COPY OF A SERVER NUMBER, so it is pinned rather than trusted. This sentence
 * read "the last five minutes" as a hardcoded string while the constant it describes was
 * being changed to thirty; nothing would have caught that, and the operator would have
 * been told the wrong thing by the one screen whose whole job is explaining this control.
 * `tests/step_up_window_mirror_test.py` reads this literal out of this file and compares
 * it to the Python constant, so the two cannot drift again.
 */
export const REAUTH_WINDOW_MINUTES = 30;

/**
 * Each realm's half of the prompt (D-730). The client realm has step-up codes too now, for
 * the few client actions that hand out data or store a credential; it has no second
 * factor, so its answer buys a proof for one action and never restamps a session.
 */
const REALMS = {
  admin: {
    request: requestAdminStepUp,
    confirm: (code: string, action?: string) => confirmAdminStepUp(code, action),
    authn: adminAuthn,
    signInPath: ADMIN_SIGN_IN_PATH,
  },
  client: {
    request: requestClientStepUp,
    confirm: (code: string, action?: string) => confirmClientStepUp(code, action),
    authn: clientAuthn,
    signInPath: CLIENT_SIGN_IN_PATH,
  },
} as const;

export function StepUpPrompt({ realm = "admin" }: { realm?: "admin" | "client" } = {}) {
  const side = REALMS[realm];
  const prompt = useSyncExternalStore(subscribeToStepUpPrompt, readStepUpPrompt, readStepUpPrompt);
  const panel = useRef<HTMLDivElement>(null);
  const entry = useCodeEntry();
  const [error, setError] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sent, setSent] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendReadyAt, setResendReadyAt] = useState<number | null>(null);
  const cooldown = useCountdown(resendReadyAt);

  const reset = useCallback(() => {
    entry.type("");
    setError(null);
    setSent(false);
    setResent(false);
    setResendReadyAt(null);
  }, [entry]);

  const [leaving, setLeaving] = useState(false);
  const [notSignedOut, setNotSignedOut] = useState(false);

  /**
   * THE ONLY WAY OUT OF THIS PANEL THAT IS NOT PROVING THE FACTOR (D-473).
   *
   * There used to be an `X`. It was argued for on the grounds that this prompt "blocks
   * exactly one action the operator asked for", so trapping them would be unkind — and
   * that reasoning was sound about the ACTION and wrong about the SCREEN. A close control
   * on a second-factor challenge reads as "not now", which is exactly the posture the
   * challenge exists to refuse: the person who cannot answer it is either the operator,
   * who can, or somebody at their unattended keyboard, who cannot and should not be left
   * with the console open. Founder's call, and it is the stricter of the two.
   *
   * The prompt closes only once the session has ended. A request that failed leaves the
   * server's session alive, and going to the sign-in page then looks like a sign-out to a
   * person about to walk away, so the prompt stays and says so. Whatever waits on
   * `requireStepUp` goes on waiting with it, as for any open prompt.
   *
   * `markSignedOut` is what makes the sign-in page say "you have been signed out" instead
   * of appearing for no reason; it returns false for a session that never existed, so a
   * fresh tab is not told it lost something.
   */
  const signOutAndLeave = useCallback(() => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    // `window.location.assign`, not the router: the session cookie is gone, so every
    // client-side cache in this tree is about to describe a session that no longer
    // exists. A full document load is the same exit `adminIdleTimeoutModal` takes, for
    // the same reason.
    const leave = () => {
      reset();
      dismissStepUpPrompt();
      markSignedOut(realm);
      window.location.assign(side.signInPath);
    };
    void side.authn.signOut().then(leave, (refused: unknown) => {
      // No session to end is the sign-out already done.
      if (isSessionGone(refused)) {
        leave();
        return;
      }
      setNotSignedOut(true);
      setLeaving(false);
    });
  }, [leaving, reset, realm, side]);

  const send = useCallback(() => {
    if (sending || cooldown > 0) return;
    setSending(true);
    setError(null);
    void side
      .request()
      .then(() => {
        setResent(sent);
        setSent(true);
        entry.restart();
        setResendReadyAt(Date.now() + OTP_RESEND_COOLDOWN_MS);
      })
      .catch((refused: unknown) => {
        // Sent before this page was reloaded: the code is in their email and needs a box.
        if (codeWasJustSent(refused)) setSent(true);
        if (refused instanceof ApiProblem && refused.retryAfterSeconds) {
          setResendReadyAt(Date.now() + refused.retryAfterSeconds * 1000);
          entry.field.current?.focus();
        }
        setError(refused);
      })
      .finally(() => setSending(false));
  }, [cooldown, entry, sending, sent, side]);

  // `checkingRef` and not only the `checking` state: the last digit submits the code, and
  // an Enter or a paste in the same tick would otherwise read a stale `false`.
  const checkingRef = useRef(false);
  const submitCode = useCallback(
    (value: string) => {
      if (checkingRef.current || leaving || !entry.isWhole(value)) return;
      checkingRef.current = true;
      setChecking(true);
      setError(null);
      void side
        .confirm(value, prompt?.action)
        .then(() => {
          // Reset BEFORE completing: the ask resolves synchronously into callers that may
          // re-render this tree, and leaving a spent code in state would show it again the
          // next time the prompt opens.
          reset();
          setNotSignedOut(false);
          completeStepUpPrompt();
        })
        // NOT a dismissal. A wrong code, a 429 and a dropped connection all leave the
        // prompt open with a sentence — closing on a typo would fail the caller's action
        // for a keystroke, which is `problems.ts`'s §5.3 argument applied to this screen.
        .catch((caught: unknown) => {
          setError(caught);
          if (codeWasRefused(caught)) entry.refuse();
        })
        .finally(() => {
          checkingRef.current = false;
          setChecking(false);
        });
    },
    [entry, leaving, reset, side, prompt],
  );

  const submit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      submitCode(entry.code);
    },
    [entry.code, submitCode],
  );

  // THE ONLY SUBSCRIBER LEAVING MEANS NOBODY CAN ANSWER. The shell unmounts on sign-out
  // and when the session gate stops rendering its children, and an ask left pending then
  // is a caller waiting on a prompt that no longer exists anywhere. Settling it `false`
  // makes that a refusal the caller reports rather than a promise nothing will resolve.
  // Empty deps so this runs on unmount ONLY, never on a re-render.
  useEffect(() => dismissStepUpPrompt, []);

  // Escape does NOT dismiss, and that is the same decision as the missing `X` rather than
  // a separate one: leaving the close button off while Escape still closed it would hide
  // the exit rather than remove it, which is worse than either — the control would look
  // strict and behave loosely, and only a keyboard user would know. The two exits are
  // proving the factor and signing out, which is what an `alertdialog` is for. This
  // matches `adminIdleTimeoutModal`, whose trap takes the same no-op.
  useFocusTrap(panel, prompt !== null, () => {}, "first-tabbable");

  if (prompt === null || typeof document === "undefined") return null;

  // Portalled, on its own layer above every dialog: it opens FROM a dialog (a confirmation
  // whose request asked for the check), and on the dialog layer it sat behind that
  // dialog, which then spun on "…" with no way to reach the code.
  return createPortal(
    <div className={REAUTH_SCRIM}>
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="step-up-title"
        aria-describedby="step-up-body"
        tabIndex={-1}
        className={REAUTH_PANEL}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id="step-up-title"
            className="flex items-center gap-2 text-heading text-ink"
          >
            <ShieldCheck aria-hidden className="h-4 w-4" />
            {say("Confirm it is still you")}
          </h2>
        </div>

        <div id="step-up-body" className="mt-3 space-y-3 text-body text-ink-muted">
          <p>
            {/* The server's own words for what is waiting, not a sentence invented here —
                the caller knows which action it is and this panel does not. */}
            {prompt.reason} Enter a code from your email.
            {prompt.action === undefined ? ` It counts for ${REAUTH_WINDOW_MINUTES} minutes.` : null}
          </p>

          <form method="post" className="space-y-3" onSubmit={submit} noValidate>
            {!sent ? (
              <>
                <AuthProblemNotice error={error} />
                <ActionButton status={sending ? "pending" : "idle"} pendingLabel="Sending…" onClick={send}>
                  <Mail aria-hidden className="h-4 w-4" />
                  {say("Email me a code")}
                </ActionButton>
              </>
            ) : (
              <>
                {/* The address is not printed back, for the reason `SignInForm` gives:
                    a shoulder-surfed screen should not carry an operator's address. */}
                <p>We emailed a six-digit code to this account&apos;s address.</p>
                <CodeField entry={entry} onComplete={submitCode} checking={checking} />
                <AuthProblemNotice error={entry.short ? null : error} />
                <CodeResent resent={resent && entry.code === "" && !checking && !error} />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <ActionButton
                    type="submit"
                    status={checking ? "pending" : "idle"}
                    pendingLabel="Checking…"
                  >
                    <KeyRound aria-hidden className="h-4 w-4" />
                    Confirm
                  </ActionButton>
                  <ResendCode cooldown={cooldown} status={sending ? "pending" : "idle"} onSend={send} />
                </div>
              </>
            )}
          </form>

          {/* THE OTHER EXIT, and the only one. Separated from the form by a rule because
              it is not an alternative way to do the thing the operator came for — it is
              leaving. `DANGER`-weight styling would overstate it (signing out is not
              destructive); a secondary button understates it against the primary, which
              is correct: proving the factor is what this panel is for. */}
          <div className="border-t border-line pt-3">
            {notSignedOut && (
              <PlainNotice tone="stop" role="alert" title={NOT_SIGNED_OUT.title} className="mb-3">
                <p className="mt-1">{NOT_SIGNED_OUT.detail}</p>
              </PlainNotice>
            )}
            <ActionButton
              variant="secondary"
              status={leaving ? "pending" : "idle"}
              pendingLabel="Signing out…"
              onClick={signOutAndLeave}
            >
              <LogOut aria-hidden className="h-4 w-4" />
              {notSignedOut ? "Try again" : "Sign out"}
            </ActionButton>
            {!notSignedOut && (
              <p className="mt-2 text-meta text-ink-muted">Not you? Sign out. Nothing was changed.</p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
