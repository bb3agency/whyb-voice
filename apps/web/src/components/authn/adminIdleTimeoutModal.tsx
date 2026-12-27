"use client";

/**
 * "You are about to be signed out" — the admin realm's idle bound, made visible (D-174).
 *
 * §5.6, and admin-only for the reason `clientSession.tsx` records: the two realms' idle
 * timeouts differ by an order of magnitude because their blast radii do.
 *
 * ## Extending re-checks the SERVER'S answer, never a claim this browser decoded
 *
 * §5.7 defect 7 is a client that base64-decodes a JWT payload with no signature check and
 * then treats what it finds as authorization — `isVerified: true` set unconditionally, and
 * a `hasPermission` that grants everything on a `"*"` entry. Rendering from unverified
 * claims is fine; deciding from them is not.
 *
 * **We hold no token to decode**, so the defect is structurally out of reach here, and the
 * equivalent check is stronger rather than merely different: extending reads the server's
 * own `SessionOut` (`GET /session`), freshly re-read from the subject row (`_session_out`
 * in `apps/api/authn/routes.py`, which exists precisely so a deactivation bites on the next
 * request), and this component accepts the extension only if that answer still says
 * `realm: "admin"` with the second factor complete. A deactivated operator pressing "stay
 * signed in" is signed out by it.
 *
 * ## Extending is a read, not a rotation
 *
 * The read verifies the session, and verification slides the idle bound, which is all an
 * extension needs. It used to call `session/refresh`, which ROTATES the cookie: a request
 * already in flight with the old cookie, from another tab or the change stream's reconnect,
 * then reads as a replayed token, and reuse detection revokes the whole session family
 * (`sessions.verify_session`). Rotation is for privilege changes, and staying signed in is
 * not one.
 *
 * The same read runs once a minute while the operator is active (`onActive`), so the
 * server's idle clock follows the person and not the polling; see `useIdleTimeout.ts`.
 *
 * ## Once a sign-out starts, the page stays covered
 *
 * By the button or by the clock, the console is covered whole until the sign-in page replaces
 * it. A sign-out whose request failed leaves the server's session alive, and the sign-in page
 * would send that session straight back into the console, on a screen nobody is watching.
 */

import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { LogOut, Timer } from "lucide-react";

import { ActionButton } from "@/components/arc/actionButton";
import { BrandWordmark } from "@/components/brand";
import { MODAL_ACTIONS, MODAL_PANEL, MODAL_SCRIM, SECONDARY_BUTTON } from "@/components/controls";
import { PlainNotice } from "@/components/notice";
import { useFocusTrap } from "@/lib/focusTrap";
import { ADMIN_SIGN_IN_PATH, adminAuthn } from "@/lib/authn/adminAuthn";
import { isSessionGone, isUnreachable, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { markSignedOut } from "@/lib/authn/signedOutNotice";
import { useCountdown } from "@/lib/authn/useCountdown";
import type { AuthnSession } from "@/lib/authn/realm";
import { useIdleTimeout } from "@/lib/authn/useIdleTimeout";

/**
 * The warning shows 5 minutes before the session's own idle bound, and the sign-out lands
 * exactly on it. The bound is the SERVER'S, read off this session's `SessionOut`
 * (`idle_timeout_seconds`): 30 minutes normally, 12 hours for an operator who switched
 * "Stay signed in" on (D-766). A copy of the 30 here would keep warning at 25 minutes on a
 * session the server allows to idle for twelve hours.
 *
 * The equality is the justification, not a coincidence: see `useIdleTimeout.ts` for why
 * the server's own bound never fires under a polling console, and why this is what makes
 * it true again. Five minutes of warning because the thing being protected from a false
 * positive is an operator mid-way through a KYC review, and because a warning short enough
 * to miss while making tea is a warning that only ever loses work.
 */
export const ADMIN_IDLE_LOGOUT_MS = 5 * 60 * 1000;

/** Where the operator's last activity in any tab is shared; see `useIdleTimeout`. */
export const ADMIN_IDLE_ACTIVITY_KEY = "whyb.admin.idle.last-activity";

/** "30 minutes", "12 hours", "1 hour": an idle bound in words, from the server's seconds. */
export function idleDurationLabel(idleTimeoutSeconds: number): string {
  if (idleTimeoutSeconds % 3600 === 0) {
    const hours = idleTimeoutSeconds / 3600;
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const minutes = Math.round(idleTimeoutSeconds / 60);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

/** Idle time before the warning, for a session the server lets idle `idleTimeoutSeconds`. */
export function idleWarningAfterMs(idleTimeoutSeconds: number): number {
  return idleTimeoutSeconds * 1000 - ADMIN_IDLE_LOGOUT_MS;
}

/** The time left as a screen reader hears it: once a minute, then once at 30 seconds. */
function timeLeftSaid(remaining: number): string {
  if (remaining <= 30) return "30 seconds left.";
  const minutes = Math.ceil(remaining / 60);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} left.`;
}

/** A sign-out under way: whether one has failed already, and whether one is running now. */
interface Ending {
  failed: boolean;
  pending: boolean;
}

/**
 * The whole page, covered and opaque, from the moment a sign-out starts. On the body and on
 * the top layer, or an open menu or a toast with a caller's name would stand above it.
 */
function SignOutCover({ ending, onRetry }: { ending: Ending; onRetry: () => void }) {
  const cover = useRef<HTMLDivElement>(null);
  useFocusTrap(cover, true, () => {}, "container");
  return createPortal(
    <div
      ref={cover}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sign-out-cover-title"
      tabIndex={-1}
      className="pointer-events-auto fixed inset-0 z-toast flex flex-col items-center overflow-y-auto bg-app p-4 outline-none"
    >
      <div className="my-auto w-full max-w-sm">
        <BrandWordmark height={36} className="mb-6" />
        {ending.failed ? (
          <div className="rounded-card border border-line bg-surface p-5">
            <div role="alert">
              <h2 id="sign-out-cover-title" className="text-heading text-ink">
                {NOT_SIGNED_OUT.title}
              </h2>
              <p className="mt-2 text-body text-ink-muted">{NOT_SIGNED_OUT.detail}</p>
            </div>
            <ActionButton
              className="mt-5"
              status={ending.pending ? "pending" : "idle"}
              pendingLabel="Trying again…"
              onClick={onRetry}
            >
              Try again
            </ActionButton>
          </div>
        ) : (
          <h2 id="sign-out-cover-title" role="status" className="text-body text-ink-muted">
            Signing you out…
          </h2>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * `session` is the realm's restored `SessionOut`, or `null` when there is none — then no
 * listeners and no timers run, and the idle bound is never read.
 */
export function AdminIdleTimeoutModal({ session }: { session: AuthnSession | null }) {
  const enabled = session !== null;
  const idleTimeoutSeconds = session?.idle_timeout_seconds ?? 0;
  const [deadline, setDeadline] = useState<number | null>(null);
  const [extending, setExtending] = useState(false);
  /**
   * WHY THIS HOLDS THE ERROR AND NOT A BOOLEAN.
   *
   * It was `failed: boolean`, and the panel rendered one sentence for it: "the request
   * did not reach WHYB Voice. Check your connection and try again." That sentence is a
   * CLAIM ABOUT THE NETWORK, and it was printed for every rejection the extension can
   * produce — including the one that matters most, a 401 saying the session is already
   * gone. An operator whose session had expired (a slept laptop is the ordinary way: the
   * warning runs on `setTimeout`, which does not advance while a machine is suspended, so
   * the countdown can show four minutes left on a session the server ended an hour ago)
   * was told their session "has not been ended", handed a button that could never work,
   * and left pressing it. That is what was reported from the live console.
   *
   * `problems.ts` already draws this line — `isSessionGone` vs `isUnreachable` — and
   * records why it is load-bearing: the two have opposite remedies. This screen simply
   * was not asking.
   */
  const [failure, setFailure] = useState<unknown>(null);
  const [ending, setEnding] = useState<Ending | null>(null);
  const endingNow = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const remaining = useCountdown(deadline);

  const endSession = useCallback(() => {
    if (endingNow.current) return;
    endingNow.current = true;
    setDeadline(null);
    setEnding((before) => ({ failed: before !== null, pending: true }));
    const leave = () => {
      // The door explains itself. `markSignedOut` returns false for a session that never
      // existed, so a fresh tab is not told it lost something; here there was always one.
      markSignedOut("admin");
      window.location.assign(ADMIN_SIGN_IN_PATH);
    };
    void adminAuthn.signOut().then(leave, (error: unknown) => {
      // No session to end is the sign-out already done.
      if (isSessionGone(error)) {
        leave();
        return;
      }
      endingNow.current = false;
      setEnding({ failed: true, pending: false });
    });
  }, []);

  const { resume } = useIdleTimeout({
    warningAfterMs: idleWarningAfterMs(idleTimeoutSeconds),
    logoutAfterWarningMs: ADMIN_IDLE_LOGOUT_MS,
    onWarning: () => {
      setFailure(null);
      setDeadline(Date.now() + ADMIN_IDLE_LOGOUT_MS);
    },
    onLogout: endSession,
    // Under the cover a moving pointer is not the operator at work, and must not tell the
    // server so.
    enabled: enabled && ending === null,
    crossTabKey: ADMIN_IDLE_ACTIVITY_KEY,
    onActiveElsewhere: () => {
      setFailure(null);
      setDeadline(null);
    },
    onActive: () => {
      void adminAuthn.readSession().catch((error: unknown) => {
        // Already ended on the server: say so now rather than at the next warning.
        if (isSessionGone(error)) endSession();
      });
    },
  });

  const visible = deadline !== null;

  const extend = useCallback(() => {
    setExtending(true);
    setFailure(null);
    void adminAuthn
      .readSession()
      .then((session) => {
        // The server's answer, re-read from the subject row. See the file docstring.
        if (session.realm === "admin" && session.mfa_complete) {
          // `resume()` and not merely hiding the panel: the warning is sticky (see
          // `useIdleTimeout.ts`), so the idle clock is stopped until something restarts
          // it. Dismissing without restarting would leave the console un-timed for the
          // rest of the tab's life — an idle bound that silently stops bounding.
          setDeadline(null);
          resume();
          return;
        }
        endSession();
      })
      .catch((error: unknown) => {
        // THE SERVER ANSWERED, AND ITS ANSWER IS THAT THERE IS NOTHING TO EXTEND. No
        // amount of pressing this button brings a dead session back, so the honest move
        // is the exit: sign out and land on the door, which now says why. Leaving the
        // operator on a modal that blames their connection is how a bug becomes a habit.
        if (isSessionGone(error)) {
          endSession();
          return;
        }
        // NOT a sign-out. A rotation that never landed is most often a dropped
        // connection, and ending a live admin session because one request did not arrive
        // is the §5.7 defect 9 mistake with real consequences. The countdown keeps
        // running, so an operator who is genuinely gone is still signed out on time.
        setFailure(error);
      })
      .finally(() => setExtending(false));
  }, [endSession, resume]);

  // Escape does NOT dismiss: closing the warning without extending would leave the
  // countdown running behind a screen that no longer mentions it. The two buttons are the
  // only exits, which is what an `alertdialog` is for.
  useFocusTrap(panel, visible, () => {}, "container");

  if (ending) return <SignOutCover ending={ending} onRetry={endSession} />;
  if (!visible) return null;

  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, "0");

  return (
    <div className={MODAL_SCRIM}>
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="admin-idle-title"
        aria-describedby="admin-idle-body"
        tabIndex={-1}
        className={MODAL_PANEL}
      >
        <h2 id="admin-idle-title" className="flex items-center gap-2 text-heading text-ink">
          <Timer aria-hidden className="h-4 w-4" />
          Still there?
        </h2>
        <div id="admin-idle-body" className="mt-3 space-y-3 text-body text-ink-muted">
          <p>
            This operator console signs itself out after {idleDurationLabel(idleTimeoutSeconds)}{" "}
            without activity.{" "}
            {/* The clock changes every second, so it is not a live region; the line below it
                says the time left often enough for somebody who cannot see it. */}
            <span role="timer" aria-live="off" className="font-semibold tabular-nums text-ink">
              {minutes}:{seconds}
            </span>{" "}
            remaining.
          </p>
          <p role="status" className="sr-only">
            {timeLeftSaid(remaining)}
          </p>
          <p>Unsaved typing will be lost.</p>
          {failure !== null && (
            <PlainNotice tone="warn" role="alert" title="We could not extend the session">
              {/* Two sentences, because there are two causes and only one of them is the
                  operator's connection. Claiming the network for a refusal we did not
                  diagnose is the same defect one layer down. */}
              <p className="mt-1">
                {isUnreachable(failure)
                  ? "The request did not reach WHYB Voice. Check your connection."
                  : "WHYB Voice refused it. If it fails again, sign in again."}
              </p>
            </PlainNotice>
          )}
        </div>
        <div className={MODAL_ACTIONS}>
          {/* The safe answer last here, which `MODAL_ACTIONS` puts at the top on a phone. */}
          <button type="button" className={SECONDARY_BUTTON} disabled={extending} onClick={endSession}>
            <LogOut aria-hidden className="h-4 w-4" />
            Sign out now
          </button>
          <ActionButton
            status={extending ? "pending" : "idle"}
            pendingLabel="Staying signed in…"
            onClick={extend}
          >
            Stay signed in
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
