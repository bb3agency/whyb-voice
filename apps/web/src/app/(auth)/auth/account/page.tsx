"use client";

/**
 * `/auth/account`: the sign-in of a person who has no business to open yet (a new self-serve
 * login), or whose business could not be read: verify the address, change the password, end
 * sessions (D-174).
 *
 * A person in a business has the same page inside their console (`/c/<slug>/account`) and is sent
 * there, anchor kept, so old links and bookmarks still land on the right row.
 */

import { useEffect, useState, type ReactNode } from "react";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { QueryProvider } from "@/app/queryProvider";
import { AuthPageFrame } from "@/components/authPage";
import { BrandWordmark } from "@/components/brand";
import { BACK_LINK, EmailRow, SessionsSection } from "@/components/authn/accountSections";
import { PasswordRow } from "@/components/authn/passwordRow";
import { AccountPageSkeleton } from "@/components/authn/skeletons";
import { Section } from "@/components/console/section";
import { SettingRows } from "@/components/console/settingRow";
import { LookMarker } from "@/components/lookMarker";
import { SECONDARY_BUTTON } from "@/components/controls";
import { ProblemNotice } from "@/components/notice";
import { ApiProblem } from "@/lib/api/client";
import { useUnscopedMe } from "@/lib/api/hooks";
import {
  BUSINESS_SETUP_PATH,
  CLIENT_CONSOLE_PATH,
  CLIENT_SIGN_IN_PATH,
  clientAccountPath,
  clientAuthn,
} from "@/lib/authn/clientAuthn";
import { clientConsoleUrl } from "@/lib/consoleOrigin";
import {
  ClientSessionGate,
  ClientSessionProvider,
  useClientSession,
} from "@/lib/authn/clientSession";

export default function ClientAccountPage() {
  return (
    <QueryProvider>
      <ClientSessionProvider>
        <AccountPage />
      </ClientSessionProvider>
    </QueryProvider>
  );
}

function AccountPage() {
  const { status, session } = useClientSession();
  if (session !== null) return <SignedInAccount />;
  if (status === "restoring") return <OpeningAccount />;
  return <AccountFrame />;
}

/**
 * Before it is known whether the person belongs here or in their business's console. Neither
 * page's frame is drawn, so somebody sent on sees one page open and not two; the mark comes
 * only when the wait is long enough to be noticed.
 */
function OpeningAccount() {
  return (
    <main className="flex flex-1 bg-app">
      <LookMarker />
      <h1 className="sr-only">Your account</h1>
      <p role="status" className="sr-only">
        Opening your account…
      </p>
      <div aria-hidden className="m-auto [animation:stage-in_200ms_800ms_both]">
        <BrandWordmark height={36} />
      </div>
    </main>
  );
}

/** Signed in, and in no business yet: the server refuses `/v1/me` with 403, as `/c` reads it. */
function hasNoBusiness(me: ReturnType<typeof useUnscopedMe>): boolean {
  if (me.data !== undefined) return !me.data.organization;
  return me.error instanceof ApiProblem && me.error.status === 403 && me.error.code === "forbidden";
}

/** Mounted for as long as there is a session, so it asks who this is once. */
function SignedInAccount() {
  // `useUnscopedMe` because this page is inside a session and outside an account.
  const me = useUnscopedMe();
  const slug = me.data?.organization?.slug ?? null;
  useEffect(() => {
    // Absolute and a full load: on the apex this page is served but `/c/<slug>` is refused.
    if (slug) window.location.replace(clientConsoleUrl(clientAccountPath(slug)) + window.location.hash);
  }, [slug]);

  // Once the page has been drawn, asking again (Try again) keeps it on the screen.
  const [drawn, setDrawn] = useState(false);
  const stays = !me.isPending && slug === null;
  useEffect(() => {
    if (stays) setDrawn(true);
  }, [stays]);
  if (!stays && !drawn) return <OpeningAccount />;
  return (
    <AccountFrame noBusiness={hasNoBusiness(me)}>
      {stays ? <ClientAccountBody me={me} /> : <AccountPageSkeleton />}
    </AccountFrame>
  );
}

/**
 * The page's frame, and the realm's fail-closed gate in it. The wait of a session read again
 * (the address was just verified) is drawn as this page's own skeleton; every other state
 * (unreachable, partial, signed out) is the shared gate's.
 */
function AccountFrame({ noBusiness = false, children }: { noBusiness?: boolean; children?: ReactNode }) {
  const { status } = useClientSession();
  return (
    <AuthPageFrame realmLabel="Client dashboard" width="page" ground="surface">
      <div>
        <header className="space-y-3">
          {/* A person the server has said has no business has no console to go back to. */}
          {noBusiness ? null : <BackLink />}
          <h1 className="text-title text-ink">Your account</h1>
        </header>
        <div className="mt-6">
          {status === "restoring" ? <AccountPageSkeleton /> : <ClientSessionGate>{children}</ClientSessionGate>}
        </div>
      </div>
    </AuthPageFrame>
  );
}

/**
 * `/c` rather than `/c/<slug>`: `/c` is the junction that resolves "which console is mine".
 * Absolute: on the apex the junction is served but `/c/<slug>` is refused.
 */
function BackLink() {
  return (
    <Link href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={BACK_LINK}>
      <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
      Back to your dashboard
    </Link>
  );
}

function ClientAccountBody({ me }: { me: ReturnType<typeof useUnscopedMe> }) {
  const { session, retry } = useClientSession();
  const noBusiness = hasNoBusiness(me);

  return (
    <div className="flex flex-col gap-(--panel-gap,2.5rem)">
      {noBusiness ? (
        <Section panel title="You have no business here yet">
          <p className="text-body text-ink-muted">
            Joining one? Open the link in your invitation email.
          </p>
          <Link href={BUSINESS_SETUP_PATH} className={`${SECONDARY_BUTTON} mt-3`}>
            Set up your business
          </Link>
        </Section>
      ) : me.error != null ? (
        <ProblemNotice
          error={me.error}
          what="Your account details did not load."
          note="Your sign-in is fine."
          onRetry={() => void me.refetch()}
        />
      ) : null}
      <Section panel title="Sign-in">
        <SettingRows>
          <EmailRow
            authn={clientAuthn}
            email={me.data?.email}
            verified={session?.email_verified ?? false}
            onVerified={retry}
          />
          {/* The bare call: the client realm has no step-up to answer. */}
          <PasswordRow realm="client" changePassword={(input) => clientAuthn.changePassword(input)} />
        </SettingRows>
      </Section>

      <SessionsSection
        authn={clientAuthn}
        signInPath={CLIENT_SIGN_IN_PATH}
        lifetime="Ends after 12 hours idle, or 14 days at most."
        everywhereHint="Your phone, other browsers, and this one."
        everywhereConsequence="Signs you out on every device, this one too. Sign in again with your password."
      />
    </div>
  );
}
