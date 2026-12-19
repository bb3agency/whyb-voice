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
import { AuthProblemNotice } from "@/components/authn/fields";
import { PasswordRow } from "@/components/authn/passwordRow";
import { AccountPageSkeleton } from "@/components/authn/skeletons";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { SettingRows } from "@/components/console/settingRow";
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
            {/* `/c` rather than `/c/<slug>`, even when the slug is on screen: `/c` is the
                junction that resolves "which console is mine" and already renders every
                failure of that question, including the read this page could not make.
                Absolute: on the apex the junction is served but `/c/<slug>` is refused. */}
            <header className="space-y-3">
              <Link href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={BACK_LINK}>
                <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
                Back to your console
              </Link>
              <h1 className="text-title text-ink">Your account</h1>
            </header>
            <AccountGate>
              <ClientAccountBody />
            </AccountGate>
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

function ClientAccountBody() {
  const { session, retry } = useClientSession();
  // `useUnscopedMe` because this page is inside a session and outside an account.
  const me = useUnscopedMe();
  const slug = me.data?.organization?.slug ?? null;

  useEffect(() => {
    // Absolute and a full load: on the apex this page is served but `/c/<slug>` is refused.
    if (slug) window.location.replace(clientConsoleUrl(clientAccountPath(slug)) + window.location.hash);
  }, [slug]);

  // Held until the answer is in, so a person being sent on never sees this page first.
  if (me.isPending || slug) return <AccountPageSkeleton />;

  return (
    <div className="mt-6 flex flex-col gap-(--panel-gap,2.5rem)">
      {me.error != null ? (
        <div className="space-y-3">
          <AuthProblemNotice error={me.error} />
          <p className="text-meta text-ink-muted">
            Your sign-in is fine; only the account details failed.{" "}
            <button type="button" className={TEXT_ACTION} onClick={() => void me.refetch()}>
              Try again
            </button>
          </p>
        </div>
      ) : (
        <p className="text-body text-ink-muted">
          Not linked to an account yet. Ask for a new invitation.
        </p>
      )}
      <Section panel title="Sign-in">
        <SettingRows className="-my-3.5">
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
