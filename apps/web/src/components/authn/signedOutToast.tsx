"use client";

/**
 * "Your session ended" — said once, at the door, and only when it is true.
 *
 * ## Why this is a toast and not the screen
 *
 * The gate used to render a full red panel on the console URL and stop there. That is a
 * dead end: the only thing anybody can do from it is click through to sign in, so the
 * click is ceremony. `SessionGate` now sends people straight to the door, which leaves
 * one thing worth saying — WHY they are looking at a sign-in form they did not ask for —
 * and that is a passing remark, not a screen.
 *
 * ## Only when a session actually ended
 *
 * `takeSignedOut` answers false for a browser that never held a session in this realm, so
 * a first-time visitor who typed a console URL sees the sign-in page and nothing else.
 * They are not "signed out"; they are simply not signed in, and announcing an event that
 * did not happen is worse than silence.
 *
 * ## Announced, and left where it is
 *
 * `role="status"` + `aria-live="polite"` announces it once without stealing focus — this
 * is information, and a person's next action is to type a password. Deliberately NOT a
 * `role="alert"` or a focus trap: interrupting the form to say something the form is
 * already the answer to is the pattern this replaces.
 *
 * It stays until it is dismissed or the page is left. Going by itself moved the form up
 * under a finger already on its way to a field.
 */

import { useEffect, useState } from "react";

import { ShieldAlert, X } from "lucide-react";

import { takeSignedOut, takeTypingLost } from "@/lib/authn/signedOutNotice";
import { rest } from "@/lib/mainFocus";

export interface SignedOutToastProps {
  /** The realm whose mark to consume — `"admin"` or `"client"`. */
  realm: string;
  /** Names the session in the copy, so the sentence is about the right door. */
  realmLabel: string;
}

export function SignedOutToast({ realm, realmLabel }: SignedOutToastProps) {
  /**
   * `null` until the effect has run, and that is not the same as `false`.
   *
   * `takeSignedOut` reads `sessionStorage`, which does not exist during the server render
   * — reading it in the initial state would hydrate a different tree than the server sent.
   * Starting at `null` means the first paint matches the server (nothing) and the notice
   * appears on the client pass.
   */
  const [visible, setVisible] = useState<boolean | null>(null);
  const [typingLost, setTypingLost] = useState(false);

  useEffect(() => {
    // Consumed on mount, so the mark cannot survive to a later visit. `takeSignedOut`
    // clears as it reads; this component never has to remember to.
    setVisible(takeSignedOut(realm));
    if (takeTypingLost()) setTypingLost(true);
  }, [realm]);

  if (visible !== true) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="signed-out-toast"
      className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-surface py-3 pl-4 pr-2"
    >
      <ShieldAlert
        aria-hidden
        className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted"
      />
      <div className="min-w-0 flex-1 text-body">
        <p className="font-semibold text-ink">Your {realmLabel} session ended</p>
        <p className="mt-0.5 text-balance text-ink-muted">
          {typingLost
            ? "Anything typed and not saved is gone. Sign in to go back."
            : "Sign in again to pick up where you left off."}
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          setVisible(false);
          // This button goes with the notice; the next Tab goes on from the form's heading.
          const heading = document.querySelector<HTMLElement>("main h1");
          if (heading) rest(heading);
        }}
        aria-label="Dismiss"
        className="press -my-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-app hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:-my-3 touch:h-11 touch:w-11"
      >
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}
