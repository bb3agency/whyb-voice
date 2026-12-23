"use client";

/**
 * `/auth/google/callback` — where Google returns someone who chose "Continue with Google"
 * (D-703). This address is `google_signin_redirect_uri`, registered on the platform's
 * Google OAuth client.
 *
 * It takes the `code` and `state` out of the address bar at once, hands them to the API
 * (which checks them against the cookie this browser got when sign-in started and starts
 * a session), then goes where the person belongs: the workspace an invitation just joined,
 * the page they were sent from, or `/c`, which forwards a person with no workspace to set
 * one up.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ConsoleOpening } from "@/app/c/ConsoleOpening";
import { Providers } from "@/app/providers";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON, AuthProblemNotice, INLINE_LINK } from "@/components/authn/fields";
import { NoticeBox, PRIMARY_BUTTON } from "@/components/ui";
import { inviteLink } from "@/lib/api/members";
import { withCarriedPartnerCode } from "@/lib/api/partners";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
  completeGoogleSignIn,
  takeGoogleInvitation,
} from "@/lib/authn/clientAuthn";
import { AUTHN_CODES, codeOf } from "@/lib/authn/problems";
import { safeNextPath } from "@/lib/authn/nextPath";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

type View =
  | { kind: "working" }
  | { kind: "cancelled" }
  | { kind: "failed"; error: unknown }
  | { kind: "mismatch"; destination: string };

export default function GoogleCallbackPage() {
  const [view, setView] = useState<View>({ kind: "working" });
  const started = useRef(false);
  const [invitation, setInvitation] = useState<string | null>(null);

  useEffect(() => {
    // Strict mode runs effects twice in development; the code is single-use.
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    const refused = url.searchParams.get("error");
    window.history.replaceState(null, "", url.pathname);
    const invitationToken = takeGoogleInvitation();
    setInvitation(invitationToken);
    if (refused || !code || !state) {
      setView({ kind: "cancelled" });
      return;
    }
    completeGoogleSignIn({ code, state, invitationToken })
      .then((done) => {
        const asked = safeNextPath(done.next, CLIENT_CONSOLE_PATH);
        const destination = done.joined_slug
          ? clientConsoleUrl(`/c/${done.joined_slug}`)
          : clientConsoleUrl(asked ?? CLIENT_CONSOLE_PATH);
        if (done.invitation_mismatch) {
          setView({ kind: "mismatch", destination });
          return;
        }
        // A new account has no business yet, so it goes to name one, not through a console it lacks.
        // The partner's code goes too: it cannot be added to an account later.
        window.location.replace(
          done.account_created && !done.joined_slug ? withCarriedPartnerCode("/signup", asked) : destination,
        );
      })
      .catch((error: unknown) => setView({ kind: "failed", error }));
  }, []);

  // The same screen as every other way into the console, so signing in is one wait.
  if (view.kind === "working") {
    return (
      <Providers>
        <ConsoleOpening />
      </Providers>
    );
  }
  return (
    <Providers>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          {view.kind === "cancelled" && (
            <>
              <AuthHeading
                title="Google sign-in was cancelled"
                lead="Nothing was changed. Try again or use your email."
              />
              <WaysOn invitation={invitation} label="Back to sign-in" />
            </>
          )}
          {view.kind === "failed" && (
            <>
              {codeOf(view.error) === AUTHN_CODES.googleUnreachable ? (
                <AuthHeading title="Google did not answer" lead="Try again, or use your email." />
              ) : (
                <>
                  <AuthHeading title="We could not sign you in" />
                  <AuthProblemNotice title="Google sign-in did not finish" error={view.error} />
                </>
              )}
              <WaysOn
                invitation={invitation}
                label={codeOf(view.error) === AUTHN_CODES.googleUnreachable ? "Try again" : "Back to sign-in"}
              />
            </>
          )}
          {view.kind === "mismatch" && (
            <>
              <AuthHeading title="You are signed in" />
              <NoticeBox tone="warn" title="The invitation was for another email address">
                Not joined. Reopen it with the Google account it went to.
              </NoticeBox>
              <a href={view.destination} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                Continue
              </a>
            </>
          )}
        </AuthCard>
      </AuthPageFrame>
    </Providers>
  );
}

/**
 * On from a Google sign-in that did not happen. "Accept with Google" and "Create your account" end
 * here too, so each has its own way back. What Google does not hand back is the page they set out
 * for, and with it a partner's code, so the partner's own link is named.
 */
function WaysOn({ invitation, label }: { invitation: string | null; label: string }) {
  if (invitation) {
    return (
      <Link href={inviteLink(invitation)} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
        Back to your invitation
      </Link>
    );
  }
  return (
    <>
      <Link href={CLIENT_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
        {label}
      </Link>
      <div className="space-y-1 text-center text-body text-ink-muted">
        <p>
          New to WHYB Voice?{" "}
          <Link href="/signup" className={INLINE_LINK}>
            Get started
          </Link>
        </p>
        <p>Sent by a partner? Open their link again.</p>
      </div>
    </>
  );
}
