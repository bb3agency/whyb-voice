"use client";

/**
 * `/auth/admin/forgot-password` — ask for an operator password-reset link (D-174).
 *
 * One form, one answer, no oracle. See `components/authn/resetRequestForm.tsx`.
 */

import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthFoot, AuthPageFrame } from "@/components/authPage";
import { INLINE_LINK } from "@/components/authn/fields";
import { ResetRequestForm } from "@/components/authn/resetRequestForm";
import { ADMIN_SIGN_IN_PATH, adminAuthn } from "@/lib/authn/adminAuthn";

export default function AdminForgotPasswordPage() {
  return (
    <QueryProvider>
      <AuthPageFrame realmLabel="Operator console" about={false}>
        <AuthCard>
          <ResetRequestForm title="Reset your operator password" authn={adminAuthn} />
        </AuthCard>
        <AuthFoot>
          <Link href={ADMIN_SIGN_IN_PATH} className={`inline-flex items-center touch:min-h-11 ${INLINE_LINK}`}>
            Back to sign-in
          </Link>
        </AuthFoot>
      </AuthPageFrame>
    </QueryProvider>
  );
}
