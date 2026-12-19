"use client";

/**
 * The identity strip at the foot of both sidebars: who you are signed in as, and on the same
 * line the way out. One line rather than a row each, because the footer is fixed height taken
 * from the list of screens above it.
 *
 * ONE COMPONENT, BOTH REALMS, and that is not a violation of the rule that keeps the two
 * realms' session logic apart. CLAUDE.md forbids SHARED SESSION LOGIC; this holds none.
 * It is presentation over a `signOut` function and a path, both handed in by the caller —
 * `adminAuthn` in the admin shell, `clientAuthn` in the client one — so the two realms
 * still have separate instances, separate cookies and separate sign-in URLs, exactly as
 * `adminAuthn.ts` and `clientAuthn.ts` declare them. What would break the rule is this
 * file IMPORTING either realm and deciding between them, which is why it takes `authn` as
 * a parameter and names no realm anywhere.
 *
 * A REFUSED SIGN-OUT STAYS ON SCREEN, and this was written the other way first. The
 * original navigated away on failure too, reasoning that `RealmAuthn.signOut` clears
 * local state in a `finally` before it re-raises, so the console was already sitting over
 * a dead session and had to move. `tests/surfaceStatesGuard.test.ts` — BUILD-LOG §52,
 * "failure is a refusal" — caught it, and it was right: `reset()` clears the realm's
 * internal caches and notifies NOBODY, so nothing re-renders and nothing bounces. Staying
 * is not only possible, it is the only way the person finds out. So a failure now states
 * itself where the click happened, with the one action that resolves it.
 *
 * "Signed out" and "signed out here only" are different facts and the second is the
 * person's to act on: this browser has stopped holding the session, but the server never
 * confirmed it ended, so it may still be open on another device until the 12-hour idle or
 * 14-day absolute bound retires it. The remedy is to sign in and use "Sign out
 * everywhere", which is why the refusal offers exactly that door and carries the reason
 * with it.
 *
 * THE COLLAPSED RAIL IS THE ONE EXCEPTION, because 72px cannot hold a sentence. There the
 * refusal travels instead of being stated — to the sign-in screen, as a query parameter
 * the shared `SignInForm` renders. The information is never dropped; only its location
 * depends on whether there is room to read it.
 */

import { useCallback, useEffect, type ReactNode } from "react";

import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, LogOut } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { SIDEBAR_STRIP_BUTTON_CLASS } from "@/components/sidebarCollapse";
import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox } from "@/components/ui";

/**
 * The query parameter a sign-in screen can read to explain an incomplete sign-out.
 *
 * Exported so the screen that renders the notice and the button that causes it cannot
 * drift to two spellings — the defect class D-103/D-105 exist for, in one string.
 */
export const SIGN_OUT_INCOMPLETE_PARAM = "signout";
export const SIGN_OUT_INCOMPLETE_VALUE = "incomplete";

export interface SidebarSignOutProps {
  /** The realm's session object. Only `signOut` is used; the realm is never named here. */
  readonly authn: { signOut(): Promise<number> };
  /** Where this realm's people sign in — `ADMIN_SIGN_IN_PATH` or `CLIENT_SIGN_IN_PATH`. */
  readonly signInPath: string;
  /** On the collapsed rail the buttons stand under the avatar instead of beside the name. */
  readonly isCollapsed: boolean;
  /** Who this is: the avatar and the name. */
  readonly children: ReactNode;
  /** Another icon button before the sign-out (`SIDEBAR_STRIP_BUTTON_CLASS`). */
  readonly beside?: ReactNode;
}

export function SidebarSignOut({ authn, signInPath, isCollapsed, children, beside }: SidebarSignOutProps) {
  const leave = useCallback(
    (complete: boolean) => {
      const url = complete
        ? signInPath
        : `${signInPath}?${SIGN_OUT_INCOMPLETE_PARAM}=${SIGN_OUT_INCOMPLETE_VALUE}`;
      // `assign`, not the router: the whole point is to discard every cache and provider
      // this console built while signed in. A client-side navigation would keep the React
      // tree — and its TanStack cache of another account's data — alive across the change.
      window.location.assign(url);
    },
    [signInPath],
  );

  const signOut = useMutation({
    mutationFn: () => authn.signOut(),
    onSuccess: () => leave(true),
    // NO `onError` that navigates. The refusal is rendered below instead -- see the
    // module docstring for why staying is both possible and necessary. The collapsed rail
    // is the exception, and it is handled where the refusal would otherwise be drawn.
  });

  // The refusal is the notice below (or the sign-in screen's, from the collapsed rail), so
  // it is not toasted; a success leaves the console.
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  const busy = feedback.status === "pending";
  const refused = signOut.error != null;

  // 72px of rail cannot state a refusal, so it carries one instead — to the sign-in
  // screen, which has room. In an EFFECT, not in the render body: `leave` navigates, and a
  // navigation fired while React is rendering is a side effect during render, which
  // StrictMode double-invokes and which can re-enter before the assign settles.
  useEffect(() => {
    if (refused && isCollapsed) leave(false);
  }, [refused, isCollapsed, leave]);

  return (
    <div className="space-y-2">
      <div className={`flex items-center gap-0.5 ${isCollapsed ? "lg:flex-col" : ""}`}>
        <div className={`min-w-0 flex-1 ${isCollapsed ? "lg:w-full lg:flex-none" : ""}`}>{children}</div>
        {beside}
        <button
          type="button"
          // Presses are ignored while in flight: a second click would issue a second POST against
          // a session the first one is already revoking, and the second reliably 401s, turning a
          // successful sign-out into the incomplete notice. `aria-disabled` rather than
          // `disabled`, as `ActionButton` does, so focus stays on the pressed button.
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (!busy) feedback.run();
          }}
          title="Sign out"
          aria-label={busy ? "Signing out…" : "Sign out"}
          className={SIDEBAR_STRIP_BUTTON_CLASS}
        >
          {busy ? (
            <LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
          ) : (
            <LogOut aria-hidden className="h-4 w-4" />
          )}
        </button>
      </div>
    {refused && !isCollapsed && (
      // `role="alert"`, because this appears after an action the person took and a screen
      // reader is otherwise never told the control did anything.
      <NoticeBox
        tone="warn"
        role="alert"
        title="Signed out on this device only"
        className="text-meta"
        action={
          <button type="button" onClick={() => leave(false)} className={TEXT_ACTION}>
            Go to sign-in to end it everywhere
          </button>
        }
      >
        We could not be reached. Other devices may stay signed in.
      </NoticeBox>
    )}
    </div>
  );
}
