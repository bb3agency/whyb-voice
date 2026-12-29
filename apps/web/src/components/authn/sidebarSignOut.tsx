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
 * A REFUSED SIGN-OUT STAYS ON THIS SCREEN and never says "signed out": the cookie is
 * `HttpOnly`, so only the server's answer can end the session, and without one the next
 * person at a shared computer is still signed in. Leaving for the sign-in page would hide
 * that, since it sends anyone with a live session straight back in. The words say "may",
 * because a lost reply can follow a sign-out that did go through; pressing again then gets
 * "no session", which is the sign-out confirmed.
 *
 * The collapsed rail is 72px and cannot hold a sentence, so there the same words are a toast,
 * which stays until it is dismissed.
 */

import { useRef, type ReactNode } from "react";

import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, LogOut } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { SIDEBAR_STRIP_BUTTON_CLASS } from "@/components/sidebarCollapse";
import { TEXT_ACTION } from "@/components/console/section";
import { NoticeBox } from "@/components/ui";
import { isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";
import { forgetSession } from "@/lib/authn/signedOutNotice";
import { say } from "@/lib/words/say";

export interface SidebarSignOutProps {
  /** The realm's session object: how to sign out, and which realm's tab mark goes with it. */
  readonly authn: { readonly realm: string; signOut(): Promise<number> };
  /** Where this realm's people sign in — `ADMIN_SIGN_IN_PATH` or `CLIENT_SIGN_IN_PATH`. */
  readonly signInPath: string;
  /** On the collapsed rail the buttons stand under the avatar instead of beside the name. */
  readonly isCollapsed: boolean;
  /** Who this is: the avatar and the name. */
  readonly children: ReactNode;
  /** Another icon button before the sign-out (`SIDEBAR_STRIP_BUTTON_CLASS`). */
  readonly beside?: ReactNode;
}

/**
 * Signing out, for a control that has no room to say it was refused (the closed rail, a menu that has
 * closed): the refusal is a toast, which stays until it is dismissed.
 */
export function useSignOut({ authn, signInPath, asToast }: Pick<SidebarSignOutProps, "authn" | "signInPath"> & { asToast: boolean }) {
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

  // The refusal is said above or in the notice below, in this screen's own words; a success
  // leaves the console.
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  const busy = feedback.status === "pending";
  const refused = signOut.error != null && !isSessionGone(signOut.error);
  return { busy, refused, signOut: () => feedback.run() };
}

export function SidebarSignOut({ authn, signInPath, isCollapsed, children, beside }: SidebarSignOutProps) {
  const { busy, refused, signOut } = useSignOut({ authn, signInPath, asToast: isCollapsed });
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="space-y-2">
      <div className={`flex items-center gap-0.5 ${isCollapsed ? "lg:flex-col" : ""}`}>
        <div className={`min-w-0 flex-1 ${isCollapsed ? "lg:w-full lg:flex-none" : ""}`}>{children}</div>
        {beside}
        <button
          ref={button}
          type="button"
          // Presses are ignored while in flight. `aria-disabled` rather than `disabled`, as
          // `ActionButton` does, so focus stays on the pressed button.
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (!busy) signOut();
          }}
          title={say("Sign out")}
          aria-label={busy ? say("Signing out…") : say("Sign out")}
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
          tone="stop"
          role="alert"
          title={NOT_SIGNED_OUT.title}
          className="text-meta"
          action={
            <button
              type="button"
              onClick={() => {
                // This notice goes while it works, and focus would go with it.
                button.current?.focus();
                signOut();
              }}
              className={TEXT_ACTION}
            >
              {say("Try again")}
            </button>
          }
        >
          {NOT_SIGNED_OUT.detail}
        </NoticeBox>
      )}
    </div>
  );
}
