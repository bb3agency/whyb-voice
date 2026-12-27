"use client";

/**
 * `/auth/admin/bootstrap?token=…` — an operator's setup link (D-171, D-174).
 *
 * How a deployment acquires its first operator, and how each one a super admin adds later sets
 * their first password (`authn/operators.create_operator` mails the same link). Unauthenticated by
 * necessity: there is nobody to authenticate as until it succeeds. What stands in for a session is the token —
 * 256 bits, mailed to an address a deploying operator named on the command line, single-use,
 * one hour, and refused outright once the named account already has a password, so a leaked
 * link from a finished deploy opens nothing.
 *
 * **Admin realm only, structurally.** `POST /v1/auth/client/bootstrap/confirm` is not
 * declared on the client router at all and answers 404, and there is no client-realm
 * spelling of this page either — see `lib/authn/adminAuthn.ts`.
 *
 * The email transport is an external blocker (AUTH-MIGRATION §9 Q2 / §11: "a real email
 * transport … until an account exists, the bootstrap link is read off the operator's own
 * terminal"), so today this link is copied from `scripts/bootstrap_admin.py`'s output. The
 * page is identical either way; only where the operator got the link differs.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON } from "@/components/authn/fields";
import { MissingLinkCode, SetPasswordForm } from "@/components/authn/setPasswordForm";
import { PRIMARY_BUTTON } from "@/components/controls";
import { ADMIN_SIGN_IN_PATH, confirmAdminBootstrap } from "@/lib/authn/adminAuthn";
import { AUTHN_CODES } from "@/lib/authn/problems";

export default function AdminBootstrapPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Operator console" about={false}>
        <AuthCard>
          <SetPasswordForm
            realm="admin"
            title="Set up your operator account"
            submitLabel="Set the password"
            intro={
              <>
                <p>
                  Choose the password you will sign in with.
                </p>
                <p className="text-meta">
                  The address is fixed in the link. Wrong one? Get a new link.
                </p>
              </>
            }
            // Used, expired, or the account has its password: the form could only be refused again.
            deadLink={{
              codes: [AUTHN_CODES.alreadyBootstrapped, AUTHN_CODES.invalidBootstrapToken],
              href: ADMIN_SIGN_IN_PATH,
              label: "Go to sign-in",
            }}
            onSubmit={({ token, password }) => confirmAdminBootstrap({ token, password })}
            renderSuccess={() => (
              <>
                <AuthHeading
                  arrived
                  title="Your operator account is ready"
                  lead="Sign in with this address and an emailed code."
                />
                <Link href={ADMIN_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
                  Go to sign-in
                </Link>
              </>
            )}
            renderMissingToken={
              <MissingLinkCode remedy="Or ask whoever gave you the account for a new link." />
            }
          />
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}
