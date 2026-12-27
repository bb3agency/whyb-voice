"use client";

/**
 * `/auth/forgot-password` — ask for a client-realm password-reset link (D-174).
 *
 * The client twin of the operator page. Separate file, separate realm literal — see
 * `lib/authn/clientSession.tsx` on why the duplication is the point.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthFoot, AuthPageFrame } from "@/components/authPage";
import { INLINE_LINK } from "@/components/authn/fields";
import { ResetRequestForm } from "@/components/authn/resetRequestForm";
import { CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";

export default function ClientForgotPasswordPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Client dashboard">
        <AuthCard>
          <ResetRequestForm title="Reset your password" authn={clientAuthn} />
        </AuthCard>
        <AuthFoot>
          <Link href={CLIENT_SIGN_IN_PATH} className={`inline-flex items-center touch:min-h-11 ${INLINE_LINK}`}>
            Back to sign-in
          </Link>
        </AuthFoot>
      </AuthPageFrame>
    </QueryProvider>
  );
}
