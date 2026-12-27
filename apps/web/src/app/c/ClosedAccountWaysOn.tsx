"use client";

import Link from "next/link";
import { LogOut } from "lucide-react";

import { ActionButton } from "@/components/arc/feedback";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { SECONDARY_BUTTON } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";
import { useUnscopedMe } from "@/lib/api/hooks";
import { CLIENT_CONSOLE_PATH, CLIENT_SIGN_IN_PATH, clientAuthn } from "@/lib/authn/clientAuthn";
import { NOT_SIGNED_OUT } from "@/lib/authn/problems";
import { businessSetupUrl } from "@/lib/authn/wayOnward";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

/**
 * Where a person goes from an account that is closed: another business of theirs, a new one when
 * they have none left, or out. The login itself still works, so signing in again only led back here.
 */
export function ClosedAccountWaysOn() {
  const own = useUnscopedMe({ askAgain: false });
  const code = own.error instanceof ApiProblem ? own.error.code : null;
  const hasAnother = Boolean(own.data?.organization) || code === "org_required";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasAnother ? (
        <Link href={clientConsoleUrl(CLIENT_CONSOLE_PATH)} className={SECONDARY_BUTTON}>
          Open another business
        </Link>
      ) : code === "account_closed" ? (
        <a href={businessSetupUrl()} className={SECONDARY_BUTTON}>
          Set up a new business
        </a>
      ) : null}
      <SignOutButton />
    </div>
  );
}

/** The refusal stands under the button: one of the pages this is on has no toasts. */
export function SignOutButton() {
  const { busy, refused, signOut } = useSignOut({ authn: clientAuthn, signInPath: CLIENT_SIGN_IN_PATH, asToast: false });
  return (
    <>
      <ActionButton
        variant="secondary"
        status={busy ? "pending" : "idle"}
        pendingLabel="Signing out…"
        onClick={signOut}
      >
        <LogOut aria-hidden className="h-4 w-4" />
        Sign out
      </ActionButton>
      {refused ? (
        <p role="alert" className="w-full text-body text-ink">
          {NOT_SIGNED_OUT.title}. {NOT_SIGNED_OUT.detail}
        </p>
      ) : null}
    </>
  );
}
