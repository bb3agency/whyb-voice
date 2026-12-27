"use client";

/**
 * `/auth/reset-password?token=…` — spend a client-realm reset link (D-174).
 *
 * The client twin of the operator page; see it for why the token is stripped from the URL
 * and why the idempotency key is derived from the token.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthHeading, AuthPageFrame } from "@/components/authPage";
import { AUTH_BUTTON, INLINE_LINK } from "@/components/authn/fields";
import { MissingLinkCode, SetPasswordForm } from "@/components/authn/setPasswordForm";
import { PRIMARY_BUTTON } from "@/components/controls";
import { CLIENT_FORGOT_PATH, CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { AUTHN_CODES } from "@/lib/authn/problems";
import { useIdempotencyKey } from "@/lib/authn/useIdempotencyKey";
import { useLinkToken } from "@/lib/authn/useLinkToken";

export default function ClientResetPasswordPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          <ClientResetBody />
        </AuthCard>
      </AuthPageFrame>
    </QueryProvider>
  );
}

function ClientResetBody() {
  const { token } = useLinkToken();
  const idempotencyKey = useIdempotencyKey(`reset-confirm:client:${token}`);

  return (
    <SetPasswordForm
      realm="client"
      title="Choose a new password"
      submitLabel="Set my new password"
      intro={
        <p>
          Works once, for 1 hour. Signs out your other devices.
        </p>
      }
      deadLink={{
        codes: [AUTHN_CODES.invalidResetToken],
        href: CLIENT_FORGOT_PATH,
        label: "Ask for a new reset link",
        afterNoAnswer: {
          title: "Your password may be changed already",
          lead: "Try to sign in with the new one first.",
          href: CLIENT_SIGN_IN_PATH,
          label: "Go to sign-in",
        },
      }}
      foot={
        <Link href={CLIENT_SIGN_IN_PATH} className={`inline-flex items-center touch:min-h-11 ${INLINE_LINK}`}>
          Back to sign-in
        </Link>
      }
      onSubmit={({ token: linkToken, password }) =>
        clientAuthn.confirmPasswordReset({ token: linkToken, password }, idempotencyKey)
      }
      renderSuccess={() => (
        <>
          <AuthHeading
            arrived
            title="Your password has been changed"
            lead="Signed out everywhere. Sign in with the new password."
          />
          <Link href={CLIENT_SIGN_IN_PATH} className={`${PRIMARY_BUTTON} ${AUTH_BUTTON}`}>
            Go to sign-in
          </Link>
        </>
      )}
      renderMissingToken={
        <MissingLinkCode
          remedy={
            <>
              Or{" "}
              <Link href={CLIENT_FORGOT_PATH} className={INLINE_LINK}>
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
