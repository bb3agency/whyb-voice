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
import { AUTH_BUTTON, AuthProblemNotice } from "@/components/authn/fields";
import { NoticeBox, PRIMARY_BUTTON } from "@/components/ui";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
  completeGoogleSignIn,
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

  useEffect(() => {
    // Strict mode runs effects twice in development; the code is single-use.
    if (started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    const refused = url.searchParams.get("error");
    window.history.replaceState(null, "", url.pathname);
    if (refused || !code || !state) {
      setView({ kind: "cancelled" });
      return;
    }
    completeGoogleSignIn({ code, state })
      .then((done) => {
        const destination = done.joined_slug
          ? clientConsoleUrl(`/c/${done.joined_slug}`)
          : clientConsoleUrl(safeNextPath(done.next, CLIENT_CONSOLE_PATH) ?? CLIENT_CONSOLE_PATH);
        if (done.invitation_mismatch) {
          setView({ kind: "mismatch", destination });
          return;
        }
        // A new account has no business yet, so it goes to name one, not through a console it lacks.
        window.location.replace(done.account_created && !done.joined_slug ? "/signup" : destination);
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
      <AuthPageFrame realmLabel="Client console">
        <AuthCard>
          {view.kind === "cancelled" && (
            <>
              <AuthHeading
                title="Google sign-in was cancelled"
                lead="Nothing was changed. Try again or use your email."
              />
              <FromAnInvitation />
              <Link href={CLIENT_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                Back to sign-in
              </Link>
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
              <FromAnInvitation />
              <Link href={CLIENT_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                {codeOf(view.error) === AUTHN_CODES.googleUnreachable ? "Try again" : "Back to sign-in"}
              </Link>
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

/** "Accept with Google" ends here too, and the invitation's code did not come back with it. */
function FromAnInvitation() {
  return (
    <p className="text-body text-ink-muted">Came from an invitation? Open its link again.</p>
  );
}
