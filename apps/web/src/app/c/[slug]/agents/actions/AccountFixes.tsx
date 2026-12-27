"use client";

/**
 * THE ONE PRESS THAT MENDS AN ACTION'S ACCOUNT, beside every place that says the account is the
 * problem: "Reconnect" where it stopped working, "Connect" where there is none.
 *
 * An account you sign in to opens its sign-in from here. Reconnecting renews the same
 * connection, so every agent on it works again; a new one opens the action's own form with the
 * account chosen, because which account an action uses is saved there. An account kept by a
 * pasted key is mended on Integrations, where keys are.
 *
 * One per view, not one per row: each sign-in hook listens for the popup's answer, and the first
 * to hear it takes it.
 */

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON_SM } from "@/components/ui";
import { useConnectionsStatus, type IntegrationCredential } from "@/lib/api/actions";
import type { Session } from "@/lib/api/client";
import { useActAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { whatsappConnectPath } from "@/lib/api/whatsapp";

import { INTEGRATION_KEYS } from "../../integrations/anchors";
import { useAccountSignIn } from "../../integrations/useAccountSignIn";
import { accountFix, type SetUpAction } from "./jobs";

/** The button for one action, or null when neither its account nor what that opened is the problem. */
export type FixFor = (tool: (SetUpAction & { stopped?: string | null; stopped_href?: string | null }) | undefined, title: string, openForm: () => void) => ReactNode;

export function AccountFixes({
  session,
  accounts,
  children,
}: {
  session: Session;
  accounts: readonly IntegrationCredential[] | undefined;
  children: (fixFor: FixFor) => ReactNode;
}) {
  const { href } = useClientRealm();
  const status = useConnectionsStatus(session);
  // Connecting an account is the owner's; an operator viewing as the client opens the action.
  const access = useActAccess(session, "org:manage", "integrations.connect", "connect an account");
  const { signIn, connect, complete, error, statusFor } = useAccountSignIn(session);
  const formOfNew = useRef<(() => void) | null>(null);

  const connected = complete.data;
  useEffect(() => {
    if (!connected) return;
    formOfNew.current?.();
    formOfNew.current = null;
  }, [connected]);

  const fixFor: FixFor = (tool, title, openForm) => {
    // The account is well; what it opened is gone. It is chosen again where it was chosen: the
    // shared set-up, or this campaign's or line's own form. An agent's own older settings have
    // no form, and its row's menu goes back to the shared ones.
    if (tool?.stopped_href) {
      const label = "Choose again";
      const name = `${label}: ${title}`;
      if (tool.stopped_href.startsWith("/integrations#")) {
        return (
          <Link className={SECONDARY_BUTTON_SM} aria-label={name} href={href(`/c/${session.orgSlug}${tool.stopped_href}`)}>
            {label}
          </Link>
        );
      }
      return tool.stopped_href.startsWith("/agents/") ? null : (
        <button type="button" className={SECONDARY_BUTTON_SM} aria-label={name} onClick={openForm}>
          {label}
        </button>
      );
    }
    const fix = tool && access.allowed ? accountFix(tool, accounts) : null;
    if (!fix) return null;
    const name = `${fix.label} the account for ${title}`;
    const { signInTo, replaces } = fix;
    // Where the read failed, the sign-in is offered and the server answers for itself.
    if (signInTo && (status.isError || status.data?.[signInTo] !== false)) {
      return (
        <ActionButton
          variant="secondary-sm"
          status={statusFor(signInTo, replaces)}
          disabled={connect.isPending && connect.variables !== signInTo}
          aria-label={name}
          pendingLabel="Opening…"
          successLabel={replaces ? "Reconnected" : "Connected"}
          onClick={() => {
            formOfNew.current = replaces ? null : openForm;
            signIn(signInTo, replaces);
          }}
        >
          {fix.label}
        </ActionButton>
      );
    }
    if (fix.onIntegrations) {
      const to = fix.onIntegrations === "whatsapp" ? whatsappConnectPath(session.orgSlug) : `/c/${session.orgSlug}/integrations#${INTEGRATION_KEYS}`;
      return (
        <Link className={SECONDARY_BUTTON_SM} aria-label={name} href={href(to)}>
          {fix.label}
        </Link>
      );
    }
    return (
      <button type="button" className={SECONDARY_BUTTON_SM} aria-label={name} onClick={openForm}>
        {fix.label}
      </button>
    );
  };

  return (
    <>
      {children(fixFor)}
      {error ? <ProblemNotice error={error} /> : null}
    </>
  );
}
