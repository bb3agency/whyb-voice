"use client";

/**
 * Signing out, for the menus of both consoles.
 *
 * ONE HOOK, BOTH REALMS, and that is not a violation of the rule that keeps the two
 * realms' session logic apart. CLAUDE.md forbids SHARED SESSION LOGIC; this holds none.
 * It works over a `signOut` function and a path, both handed in by the caller —
 * `adminAuthn` in the admin shell, `clientAuthn` in the client one — so the two realms
 * still have separate instances, separate cookies and separate sign-in URLs, exactly as
 * `adminAuthn.ts` and `clientAuthn.ts` declare them. What would break the rule is this
 * file IMPORTING either realm and deciding between them, which is why it takes `authn` as
 * a parameter and names no realm anywhere.
 *
 * A REFUSED SIGN-OUT STAYS ON THIS SCREEN and never says "signed out": the cookie is
 * `HttpOnly`, so only the server's answer can end the session, and without one the next
 * person at a shared computer is still signed in. Leaving for the sign-in page would hide
 * that, since it sends anyone with a live session straight back in. The words say "may",
 * because a lost reply can follow a sign-out that did go through; pressing again then gets
 * "no session", which is the sign-out confirmed.
 */

import { useMutation } from "@tanstack/react-query";

import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { forgetSession } from "@/lib/authn/signedOutNotice";
import { say } from "@/lib/words/say";

interface SignOutOptions {
  /** The realm's session object: how to sign out, and which realm's tab mark goes with it. */
  readonly authn: { readonly realm: string; signOut(): Promise<number> };
  /** Where this realm's people sign in — `ADMIN_SIGN_IN_PATH` or `CLIENT_SIGN_IN_PATH`. */
  readonly signInPath: string;
  /**
   * For a control that has no room to say it was refused (a menu that has closed): the refusal is a
   * toast, which stays until it is dismissed. Otherwise the caller shows `refused` beside its button.
   */
  readonly asToast: boolean;
}

export function useSignOut({ authn, signInPath, asToast }: SignOutOptions) {
  // `assign`, not the router: the whole point is to discard every cache and provider this
  // console built while signed in. A client-side navigation would keep the React tree, and
  // its TanStack cache of another account's data, alive across the change.
  const leave = () => {
    forgetSession(authn.realm);
    window.location.assign(signInPath);
  };

  const toasts = useToast();
  const signOut = useMutation({
    ...SEND_NOW,
    mutationFn: () => authn.signOut(),
    onSuccess: leave,
    onError: (error) => {
      if (isSessionGone(error)) {
        leave();
      } else if (asToast) {
        toasts.toast({
          id: "sign-out",
          kind: "error",
          title: NOT_SIGNED_OUT.title,
          description: NOT_SIGNED_OUT.detail,
          action: { label: say("Try again"), onClick: () => feedback.run() },
        });
      }
    },
  });

  // The refusal is said above or by the caller, in this screen's own words; a success
  // leaves the console.
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  const busy = feedback.status === "pending";
  const refused = signOut.error != null && !isSessionGone(signOut.error);
  return { busy, refused, signOut: () => feedback.run() };
}
