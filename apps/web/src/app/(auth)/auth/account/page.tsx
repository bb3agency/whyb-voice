"use client";

/**
 * `/auth/account`: the sign-in of a person who has no business to open yet (a new self-serve
 * login), or whose business could not be read: verify the address, change the password, end
 * sessions (D-174).
 *
 * A person in a business has the same page inside their console (`/c/<slug>/account`) and is sent
 * there, anchor kept, so old links and bookmarks still land on the right row.
 */

import { useEffect, type ReactNode } from "react";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { Providers } from "@/app/providers";
import { AuthPageFrame } from "@/components/authPage";
import { BACK_LINK, EmailRow, SessionsSection } from "@/components/authn/accountSections";
import { PasswordRow } from "@/components/authn/passwordRow";
import { AccountPageSkeleton } from "@/components/authn/skeletons";
import { Section } from "@/components/console/section";
import { SettingRows } from "@/components/console/settingRow";
import { ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useUnscopedMe } from "@/lib/api/hooks";
import {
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
    <Providers>
      <ClientSessionProvider>
        <AuthPageFrame realmLabel="Client console" width="wide" ground="surface">
          <div>
            <header className="space-y-3">
              <BackToConsole />
              <h1 className="text-title text-ink">Your account</h1>
            </header>
            <div className="mt-6">
              <AccountGate>
                <ClientAccountBody />
              </AccountGate>
            </div>
          </div>
        </AuthPageFrame>
      </ClientSessionProvider>
    </Providers>
  );
}

/**
 * The realm's fail-closed gate, except that the wait is drawn as this page's own skeleton.
 * Every other state (unreachable, partial, signed out) is the shared gate's.
 */
function AccountGate({ children }: { children: ReactNode }) {
  const { status } = useClientSession();
  if (status === "restoring") return <AccountPageSkeleton />;
  return <ClientSessionGate>{children}</ClientSessionGate>;
}

/**
 * `/c` rather than `/c/<slug>`: `/c` is the junction that resolves "which console is mine".
 * Absolute: on the apex the junction is served but `/c/<slug>` is refused. Not offered to a
 * person the server has said has no business, who has no console to go back to.
 */
function BackToConsole() {
  const { session } = useClientSession();
  if (session !== null) return <BackUnlessNoBusiness />;
  return <BackLink />;
}

function BackUnlessNoBusiness() {
  const me = useUnscopedMe();
  return hasNoBusiness(me) ? null : <BackLink />;
}

function BackLink() {
  return (
    <Link href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={BACK_LINK}>
      <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
      Back to your console
    </Link>
  );
}

/** Signed in, and in no business yet: the server refuses `/v1/me` with 403, as `/c` reads it. */
function hasNoBusiness(me: ReturnType<typeof useUnscopedMe>): boolean {
  if (me.data !== undefined) return !me.data.organization;
  return me.error instanceof ApiProblem && me.error.status === 403 && me.error.code === "forbidden";
}

function ClientAccountBody() {
  const { session, retry } = useClientSession();
  // `useUnscopedMe` because this page is inside a session and outside an account.
  const me = useUnscopedMe();
  const noBusiness = hasNoBusiness(me);
  const slug = me.data?.organization?.slug ?? null;

  useEffect(() => {
    // Absolute and a full load: on the apex this page is served but `/c/<slug>` is refused.
    if (slug) window.location.replace(clientConsoleUrl(clientAccountPath(slug)) + window.location.hash);
  }, [slug]);

  // Held until the answer is in, so a person being sent on never sees this page first.
  if (me.isPending || slug) return <AccountPageSkeleton />;

  return (
    <div className="flex flex-col gap-(--panel-gap,2.5rem)">
      {noBusiness ? (
        <Section panel title="You have no business here yet">
          <p className="text-body text-ink-muted">
            Joining one? Open the link in your invitation email.
          </p>
          <Link href="/signup" className={`${SECONDARY_BUTTON} mt-3`}>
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
            unread={me.error != null && !noBusiness}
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
