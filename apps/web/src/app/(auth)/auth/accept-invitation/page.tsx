"use client";

/**
 * `/auth/accept-invitation?token=…` — redeem a colleague's invitation (D-174).
 *
 * One call where the Clerk-era flow took two, because there is no vendor to have made the
 * account first: `POST /v1/auth/client/invitations/accept` creates the `users` row, sets
 * the password, burns the invitation under a CAS on `used_at` and issues a session.
 *
 * ## The address is not a field here, and that is a security property
 *
 * It comes from the INVITATION and never from the request, which the API's own docstring
 * calls "strictly stronger than the old comparison" — it removes `invitation_wrong_recipient`
 * from this path entirely. So there is nothing on this screen for an invitee to get wrong,
 * and no branch in which we tell a stranger whose address an invitation was for.
 *
 * ## Nothing is redeemed on mount
 *
 * The `/invite` page argues this at length for the Clerk path and the argument holds
 * harder here: the burn is a CAS on `used_at IS NULL`, so an effect that POSTed on mount
 * would spend the token on a page load — including React Strict Mode's second one in
 * development, whose reward is telling an invitee their brand-new invitation has already
 * been used. Redemption is a button press, by the person the audit row is about to name.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON } from "@/components/authn/fields";
import { GoogleSignIn } from "@/components/authn/googleSignIn";
import { MissingLinkCode, SetPasswordForm } from "@/components/authn/setPasswordForm";
import { PRIMARY_BUTTON } from "@/components/controls";
import { lookup } from "@/lib/lookup";
import { ROLE_COPY } from "@/lib/api/members";
import { AUTHN_CODES } from "@/lib/authn/problems";
import {
  CLIENT_CONSOLE_PATH,
  CLIENT_FORGOT_PATH,
  CLIENT_SIGN_IN_PATH,
  acceptInvitation,
  type AcceptedInvitation,
} from "@/lib/authn/clientAuthn";

export default function AcceptInvitationPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          <SetPasswordForm<AcceptedInvitation>
            realm="client"
            title="Accept your invitation"
            submitLabel="Accept and create my account"
            pendingLabel="Joining…"
            askForName
            existing={{ submitLabel: "Accept and join", forgotPath: CLIENT_FORGOT_PATH }}
            intro={(token) => (
              <>
                <GoogleSignIn
                  invitationToken={token}
                  label="Accept with Google"
                  divider="or use a password"
                />
                <p>You join with the email the invitation went to.</p>
              </>
            )}
            // A used link is most often this person's own earlier press (a second tab, the
            // email opened twice): they are a member already, so the way out is signing in.
            deadLink={{
              codes: [AUTHN_CODES.invitationInvalid],
              href: CLIENT_SIGN_IN_PATH,
              label: "Already joined? Sign in",
            }}
            onSubmit={({ token, password, name }) => acceptInvitation({ token, password, name })}
            renderSuccess={(result) => <Joined result={result} />}
            renderMissingToken={
              <MissingLinkCode remedy="Or ask whoever invited you for a new link." />
            }
          />
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}

/** Done — and every word of it is the server's own answer. */
function Joined({ result }: { result: AcceptedInvitation }) {
  return (
    <>
      <AuthHeading
        arrived
        title={`You joined ${result.business_name ?? "the team"}`}
        lead={lookup(ROLE_COPY, result.role)?.can}
      />
      <Link href={result.slug ? `/c/${result.slug}` : CLIENT_CONSOLE_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
        Open the dashboard
      </Link>
      <p className="text-meta text-ink-muted">
        Next time, sign in with the email the invitation went to.
      </p>
    </>
  );
}
