"use client";

/**
 * `/auth/admin/reset-password?token=…` — spend an operator reset link (D-174).
 *
 * The token leaves the URL on the first client render (`useLinkToken`), so it is not left
 * in the address bar, the history or a `Referer`. Confirming revokes every session on the
 * account — the API's own behaviour, stated on screen because it is the part a person
 * would otherwise discover by being signed out of another tab.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON, INLINE_LINK } from "@/components/authn/fields";
import { MissingLinkCode, SetPasswordForm } from "@/components/authn/setPasswordForm";
import { PRIMARY_BUTTON } from "@/components/controls";
import { ADMIN_FORGOT_PATH, ADMIN_SIGN_IN_PATH, adminAuthn } from "@/lib/authn/adminAuthn";
import { AUTHN_CODES } from "@/lib/authn/problems";
import { useIdempotencyKey } from "@/lib/authn/useIdempotencyKey";
import { useLinkToken } from "@/lib/authn/useLinkToken";

export default function AdminResetPasswordPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Operator console" about={false}>
        <AuthCard>
          <AdminResetBody />
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}

function AdminResetBody() {
  const { token } = useLinkToken();
  // Keyed on the token, so a retry after a dropped connection reuses the key and a
  // different link mints a fresh one. See `useIdempotencyKey`.
  const idempotencyKey = useIdempotencyKey(`reset-confirm:admin:${token}`);

  return (
    <SetPasswordForm
      realm="admin"
      title="Choose a new operator password"
      submitLabel="Set my new password"
      intro={
        <p>
          Works once, for 1 hour. Ends all operator sessions.
        </p>
      }
      deadLink={{
        codes: [AUTHN_CODES.invalidResetToken],
        href: ADMIN_FORGOT_PATH,
        label: "Ask for a new reset link",
        afterNoAnswer: {
          title: "Your password may be changed already",
          lead: "Try to sign in with the new one first.",
          href: ADMIN_SIGN_IN_PATH,
          label: "Go to sign-in",
        },
      }}
      foot={
        <Link href={ADMIN_SIGN_IN_PATH} className={`inline-flex items-center touch:min-h-11 ${INLINE_LINK}`}>
          Back to sign-in
        </Link>
      }
      onSubmit={({ token: linkToken, password }) =>
        adminAuthn.confirmPasswordReset({ token: linkToken, password }, idempotencyKey)
      }
      renderSuccess={() => (
        <>
          <AuthHeading
            arrived
            title="Your password has been changed"
            lead="All sessions ended. Sign in with the new password and code."
          />
          <Link href={ADMIN_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
            Go to sign-in
          </Link>
        </>
      )}
      renderMissingToken={
        <MissingLinkCode
          remedy={
            <>
              Or{" "}
              <Link href={ADMIN_FORGOT_PATH} className={INLINE_LINK}>
                ask for a new reset link
              </Link>
              .
            </>
          }
        />
      }
    />
  );
}
