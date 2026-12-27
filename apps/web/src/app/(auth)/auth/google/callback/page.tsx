"use client";

/**
 * `/auth/google/callback` — where Google returns someone who chose "Continue with Google"
 * (D-703). This address is `google_signin_redirect_uri`, registered on the platform's
 * Google OAuth client.
 *
 * It takes the `code` and `state` out of the address bar at once, hands them to the API
 * (which checks them against the cookie this browser got when sign-in started and starts
 * a session), then goes where the person belongs: the workspace an invitation just joined,
 * the page they were sent from, `/c`, or setting a business up for a person who has none.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON, AuthProblemNotice, INLINE_LINK } from "@/components/authn/fields";
import { SetupFrame, SetupHeading, SetupPanel } from "@/components/authn/setupFrame";
import { WayIn } from "@/components/authn/wayIn";
import { PRIMARY_BUTTON } from "@/components/controls";
import { PlainNotice } from "@/components/notice";
import { inviteLink } from "@/lib/api/members";
import { AppHostLink } from "@/components/marketing/appHostLink";
import { withCarriedPartnerCode } from "@/lib/api/partners";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
  completeGoogleSignIn,
  takeGoogleInvitation,
  takeGoogleNext,
} from "@/lib/authn/clientAuthn";
import { AUTHN_CODES, codeOf } from "@/lib/authn/problems";
import { rememberPlace } from "@/lib/authn/lastPlace";
import { safeNextPath, withNext } from "@/lib/authn/nextPath";
import { businessSetupUrl, noBusinessDestination } from "@/lib/authn/wayOnward";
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
  const [setOutFor, setSetOutFor] = useState<string | null>(null);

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
    setSetOutFor(takeGoogleNext());
    if (refused || !code || !state) {
      setView({ kind: "cancelled" });
      return;
    }
    completeGoogleSignIn({ code, state, invitationToken })
      .then(async (done) => {
        const asked = safeNextPath(done.next, CLIENT_CONSOLE_PATH);
        // A person with no business goes to set one up, not through a dashboard they lack. The
        // partner's code goes too: it cannot be added to an account later.
        const destination = done.joined_slug
          ? clientConsoleUrl(`/c/${done.joined_slug}`)
          : done.has_business
            ? clientConsoleUrl(asked ?? CLIENT_CONSOLE_PATH)
            : done.account_created
              ? businessSetupUrl(asked)
              : await noBusinessDestination(asked);
        if (done.invitation_mismatch) {
          setView({ kind: "mismatch", destination });
          return;
        }
        if (done.has_business || done.account_created) rememberPlace(done.has_business ? "dashboard" : "setup");
        window.location.replace(destination);
      })
      .catch((error: unknown) => setView({ kind: "failed", error }));
  }, []);

  if (view.kind === "working") {
    return (
      <QueryProvider>
        <WayIn first={<StillGround />} unsure={<Finishing />} />
      </QueryProvider>
    );
  }
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          {view.kind === "cancelled" && (
            <>
              <AuthHeading
                title="Google sign-in was cancelled"
                lead="Nothing was changed. Try again or use your email."
              />
              <WaysOn invitation={invitation} setOutFor={setOutFor} label="Back to sign-in" />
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
                setOutFor={setOutFor}
                label={codeOf(view.error) === AUTHN_CODES.googleUnreachable ? "Try again" : "Back to sign-in"}
              />
            </>
          )}
          {view.kind === "mismatch" && (
            <>
              <AuthHeading title="You are signed in" />
              <PlainNotice tone="warn" title="The invitation was for another email address">
                Not joined. Reopen it with the Google account it went to.
              </PlainNotice>
              <a href={view.destination} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                Continue
              </a>
            </>
          )}
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}

/**
 * The server's paint: the ground every page here stands on and nothing on it, since which page
 * comes next is not known until the browser reads where it last was.
 */
function StillGround() {
  return (
    <div role="status" className="min-h-0 flex-1 bg-app">
      <span className="sr-only">Signing you in…</span>
    </div>
  );
}

/** For a browser that has been in neither place: the page both a new person and an old one can come from. */
function Finishing() {
  return (
    <SetupFrame>
      <SetupPanel>
        <SetupHeading
          title="Signing you in"
          lead={
            <span role="status" className="text-shimmer">
              Opening your account…
            </span>
          }
        />
      </SetupPanel>
    </SetupFrame>
  );
}

/**
 * On from a Google sign-in that did not happen. "Accept with Google" and "Create your account" end
 * here too, so each has its own way back. Both ways on keep the page they set out for, and with it
 * a partner's code; where this tab no longer has that, the partner's own link is named.
 */
function WaysOn({
  invitation,
  setOutFor,
  label,
}: {
  invitation: string | null;
  setOutFor: string | null;
  label: string;
}) {
  if (invitation) {
    return (
      <Link href={inviteLink(invitation)} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
        Back to your invitation
      </Link>
    );
  }
  return (
    <>
      <Link href={withNext(CLIENT_SIGN_IN_PATH, setOutFor ?? "")} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
        {label}
      </Link>
      <div className="space-y-1 text-center text-body text-ink-muted">
        <p>
          New to WHYB Voice?{" "}
          <AppHostLink href={withCarriedPartnerCode("/signup", setOutFor)} className={INLINE_LINK}>
            Get started
          </AppHostLink>
        </p>
        {setOutFor === null ? <p>Sent by a partner? Open their link again.</p> : null}
      </div>
    </>
  );
}
