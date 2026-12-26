"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";
import type { ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { Panel } from "@/components/console/panel";
import { MAIN_CONTENT_ID, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useMe, useUnscopedMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { CLIENT_CONSOLE_PATH, CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";

const codeOf = (error: unknown) => (error instanceof ApiProblem && error.status === 403 ? error.code : null);

/**
 * The console, or one plain page for somebody this account is not open to: taken off the team, or
 * the account closed. Without it they stood in a whole console whose every part failed to load,
 * each with a "Try again" that never could. `WrongAccountRedirect` still takes a person with
 * exactly one other business there. An operator viewing the account is told by the view-as bar.
 */
export function AccountDoor({ children }: { children: ReactNode }) {
  const { session } = useClientRealm();
  const me = useMe(session);
  const code = session.impersonateOrg ? null : codeOf(me.error);
  if (code === "account_closed") {
    return (
      <Shut title="This account is closed">
        <ProblemNotice error={me.error} />
      </Shut>
    );
  }
  return code === "forbidden" ? <NotOnTheTeam>{children}</NotOnTheTeam> : children;
}

function NotOnTheTeam({ children }: { children: ReactNode }) {
  const own = useUnscopedMe();
  const code = codeOf(own.error) ?? (own.error instanceof ApiProblem ? own.error.code : null);
  // On the way to their own account, or that read has not said: the page stays as it is.
  if (code !== "forbidden" && code !== "org_required" && code !== "account_closed") return children;
  return (
    <Shut title="You are not on this account's team">
      <p>An owner may have removed you, or the address is wrong. An owner can invite you again.</p>
      {code === "org_required" ? (
        <Link href={CLIENT_CONSOLE_PATH} className={SECONDARY_BUTTON}>
          Open another business
        </Link>
      ) : null}
    </Shut>
  );
}

function Shut({ title, children }: { title: string; children: ReactNode }) {
  const leaving = useSignOut({ authn: clientAuthn, signInPath: CLIENT_SIGN_IN_PATH, asToast: true });
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4 focus-visible:outline-none">
      <div className="w-full max-w-lg">
        <Panel>
          <div className="space-y-4 text-body text-ink-muted">
            <h1 className="text-title text-ink">{title}</h1>
            {children}
            <ActionButton
              variant="secondary"
              status={leaving.busy ? "pending" : "idle"}
              pendingLabel="Signing out…"
              onClick={leaving.signOut}
            >
              <LogOut aria-hidden className="h-4 w-4" />
              Sign out
            </ActionButton>
          </div>
        </Panel>
      </div>
    </main>
  );
}
