"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { QueryProvider } from "@/app/queryProvider";
import { ActionButton } from "@/components/arc/actionButton";
import { useActionFeedback } from "@/components/arc/feedback";
import { AUTH_BUTTON } from "@/components/authn/fields";
import {
  BusinessFormWait,
  SetupFrame,
  SetupHeading,
  SetupPanel,
} from "@/components/authn/setupFrame";
import { withPartnerCode } from "@/lib/api/partners";
import { CLIENT_CONSOLE_PATH, CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { ClientSessionProvider, useClientSession } from "@/lib/authn/clientSession";
import { listMyAccounts, MY_ACCOUNTS_KEY } from "@/lib/authn/myAccounts";
import { listWaitingInvitations, WAITING_INVITATIONS_KEY } from "@/lib/authn/waitingInvitations";
import { withNext } from "@/lib/authn/nextPath";
import { isSessionGone, NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { SEND_NOW } from "@/lib/authn/sendNow";

import { SignupGate } from "../SignupClosed";
import { BusinessForm } from "./BusinessForm";

/**
 * Setting a business up: the second step of signing up, at an address of its own (D-1184).
 *
 * ITS OWN ADDRESS, because the server cannot know who is asking (the session cookie is the API
 * host's) and paints the same page for everybody. At `/signup` that is the create-account form,
 * so a signed-in person saw it for a moment on every way in. Here the first paint is this form's
 * own shape, and a tab closed half-way, reloaded or signed out of comes back to the same place.
 *
 * Signed out, the sign-in page comes first and `signedInDestination` leads back here.
 */
export default function BusinessSetupPage() {
  return (
    // The PROVIDER and not the gate: the gate's own wait and refusals are the dashboard's.
    <ClientSessionProvider>
      <QueryProvider>
        <SetupFrame>
          <SignupGate waiting={<BusinessFormWait />}>
            <SignedInOnly />
          </SignupGate>
        </SetupFrame>
      </QueryProvider>
    </ClientSessionProvider>
  );
}

function SignedInOnly() {
  const { status, session, retry } = useClientSession();
  const router = useRouter();
  const out = status === "signed-out";
  useEffect(() => {
    if (out) router.replace(withNext(CLIENT_SIGN_IN_PATH, withPartnerCode(CLIENT_CONSOLE_PATH)));
  }, [out, router]);

  if (session !== null) return <SignedInSetup who={session.subject_id} />;
  if (status === "unreachable") {
    return (
      <SetupPanel>
        <SetupHeading title="We could not check if you are still signed in" lead="Check your connection." />
        <ActionButton className={AUTH_BUTTON} onClick={retry}>
          Try again
        </ActionButton>
      </SetupPanel>
    );
  }
  return <BusinessFormWait />;
}

/**
 * An owner may come here to add another business, so one who has a business is told so before
 * making a second, and somebody a business invited is offered to join it. Read before the form is drawn, so the notice does not push it down under
 * somebody typing; a read that fails only leaves the notice out.
 */
function SignedInSetup({ who }: { who: string }) {
  const accounts = useQuery({ queryKey: MY_ACCOUNTS_KEY, queryFn: listMyAccounts, retry: false });
  const invited = useQuery({
    queryKey: WAITING_INVITATIONS_KEY,
    queryFn: listWaitingInvitations,
    retry: false,
  });
  const [made, setMade] = useState(false);
  const onCreated = useCallback(() => setMade(true), []);
  if (accounts.isPending || invited.isPending) return <BusinessFormWait />;
  return (
    <>
      <BusinessForm
        who={who}
        already={accounts.isSuccess ? accounts.data.accounts.map((account) => account.name) : []}
        invitations={invited.data}
        foot={made ? null : <NotThisLogin />}
        onCreated={onCreated}
      />
    </>
  );
}

/**
 * The way out for a person signed in with the wrong login: an invited colleague whose Google
 * account is not the invited address lands on this form, and would otherwise set up a business
 * nobody wanted. The page is loaded again, so the partner's code in its address stays.
 */
function NotThisLogin() {
  const signOut = useMutation({
    ...SEND_NOW,
    mutationFn: () => clientAuthn.signOut(),
    onSuccess: () => window.location.reload(),
    onError: (error) => {
      if (isSessionGone(error)) window.location.reload();
    },
  });
  const feedback = useActionFeedback(signOut, { errorDisplay: "inline" });
  return (
    <div>
      Joining a colleague? Open the link in their email.
      <span className="flex flex-wrap items-center gap-x-1.5">
        Signed in with the wrong email?
        <ActionButton
          variant="text"
          status={feedback.status === "pending" ? "pending" : "idle"}
          pendingLabel="Signing out…"
          onClick={() => feedback.run()}
        >
          Sign out
        </ActionButton>
      </span>
      {signOut.isError && !isSessionGone(signOut.error) ? (
        <span role="alert" className="block text-ink">
          {NOT_SIGNED_OUT.title}. {NOT_SIGNED_OUT.detail}
        </span>
      ) : null}
    </div>
  );
}
