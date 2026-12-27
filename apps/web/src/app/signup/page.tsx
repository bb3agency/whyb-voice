"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";

import { QueryProvider } from "@/app/queryProvider";
import { AuthCard, AuthPageFrame } from "@/components/authPage";
import { CreateAccountForm } from "@/components/authn/createAccountForm";
import { SetupOpening } from "@/components/authn/setupFrame";
import { withPartnerCode } from "@/lib/api/partners";
import { BUSINESS_SETUP_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { ClientSessionProvider, useClientSession } from "@/lib/authn/clientSession";
import { rememberPlace } from "@/lib/authn/lastPlace";
import { hadSession } from "@/lib/authn/signedOutNotice";

import { SignInInstead, SignupGate } from "./SignupClosed";

/**
 * Self-serve signup — `app.whybvoice.com/signup` (D-34 motion 2, FLOWS §2; D-703).
 *
 * Two steps at two addresses, because the identity and the workspace are two things (D-37): a
 * WHYB Voice account here (`CreateAccountForm`: Google, or an email code and a password), then
 * the business (`/signup/business`), which starts the free trial. Somebody who already has an
 * account is sent on to the second.
 *
 * Whether signing up is open is the SERVER's live answer (`GET /v1/auth/client/sign-in-
 * options`, the `self_serve_signup_enabled` console switch), so a closed deployment says
 * so before any form, and an operator can open or close it without a deploy.
 *
 * No app shell wraps this route, so it carries its own frame and scroll container.
 */
export default function SignupPage() {
  return (
    // The PROVIDER and not the gate: a stranger with no session belongs on this page.
    <ClientSessionProvider>
      <QueryProvider>
        <AuthPageFrame>
          <SignupGate>
            <AccountOrOnward />
          </SignupGate>
        </AuthPageFrame>
      </QueryProvider>
    </ClientSessionProvider>
  );
}

function AccountOrOnward() {
  const { status, session } = useClientSession();
  const router = useRouter();
  // A tab that already held a session is on its way to the business form, so it waits on that
  // form's shape. Read after the first paint, which has to match the server's.
  const [had, setHad] = useState(false);
  useLayoutEffect(() => setHad(hadSession(clientAuthn.realm)), []);
  const [made, setMade] = useState(false);
  const onward = made || session !== null;
  useEffect(() => {
    // The account's new session is read by the next page, which also says when it cannot be.
    if (onward) router.replace(withPartnerCode(BUSINESS_SETUP_PATH));
  }, [onward, router]);

  // `unreachable` too: a form for a new account would send them round for one they have, and the
  // business page says what went wrong.
  const waiting = had && (status === "restoring" || status === "unreachable");
  useEffect(() => {
    if (had && status === "unreachable") router.replace(withPartnerCode(BUSINESS_SETUP_PATH));
  }, [had, status, router]);
  if (onward || waiting) return <SetupOpening over />;
  return (
    <>
      <AuthCard>
        <CreateAccountForm
          onCreated={() => {
            rememberPlace("setup");
            setMade(true);
          }}
        />
      </AuthCard>
      <SignInInstead />
    </>
  );
}
