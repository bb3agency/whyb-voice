"use client";

import { LogOut, ShieldCheck, UserPlus } from "lucide-react";

import { useAdminMe } from "@/app/admin/access";
import { Menu, type MenuItem } from "@/components/arc/menu";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { BuildStamp } from "@/components/UpdateWatcher";
import { initialsOf } from "@/components/ui";
import { ROLE_COPY } from "@/lib/api/adminOperators";
import { ADMIN_SIGN_IN_PATH, adminAuthn } from "@/lib/authn/adminAuthn";
import { lookup } from "@/lib/lookup";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { useNewClient } from "./newClient";

export const ACCOUNT_LABEL = "Your account";

/**
 * WHICH CONSOLE THIS IS, WITHOUT READING A WORD: the operator's mark is dark, where a client's is the
 * pale green of the product. An operator who takes this console for a client's is one press from
 * changing the wrong account, and colour is seen before "Operator console" is read. On a phone, where
 * those words may have no room, it is what is left.
 */
export const ADMIN_REALM_MARK = "bg-ink text-surface";

/** "asha.rao@example.com" is AR: an operator's account has an address and no name. */
function initials(email: string): string {
  return initialsOf((email.split("@")[0] ?? "").replace(/[._+-]+/g, " "));
}

/**
 * THE OPERATOR, at the end of the bar: the tier and the address the server gives, the version and the
 * way out. On a phone the bar has no room for New client, so it is in here too.
 *
 * Signing out never waits for the identity read: an operator whose `/v1/admin/me` fails is the one who
 * needs it most.
 */
export function AdminAccountMenu() {
  const me = useAdminMe();
  const small = useMediaQuery("(max-width: 39.99rem)");
  const create = useNewClient();
  const { busy, signOut } = useSignOut({ authn: adminAuthn, signInPath: ADMIN_SIGN_IN_PATH, asToast: true });

  const tier = me.data ? (lookup(ROLE_COPY, me.data.role)?.label ?? me.data.role) : null;
  const unread = me.data === undefined && me.error != null;
  const who = [tier, me.data?.email].filter(Boolean).join(", ");
  const icon = "size-4";
  const items: MenuItem[] = [
    ...(small
      ? [
          {
            id: "new-client",
            label: "New client",
            icon: <UserPlus className={icon} />,
            ...(create.refused ? { disabled: true, detail: create.reason ?? undefined } : { href: create.href }),
          },
        ]
      : []),
    {
      id: "sign-out",
      label: busy ? "Signing out…" : "Sign out",
      icon: <LogOut className={icon} />,
      separated: small,
      disabled: busy,
      onSelect: signOut,
    },
  ];

  return (
    <Menu
      label={ACCOUNT_LABEL}
      items={items}
      heading={
        <div className="min-w-0 max-w-72">
          {/* A failed read is said, never a tier nobody reported. */}
          <p className={`text-body font-semibold ${unread ? "text-warn" : "text-ink"}`}>
            {unread ? "Account not read" : (tier ?? "Operator console")}
          </p>
          <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
            {unread ? "Reload to see which account this is" : (me.data?.email ?? "All clients")}
          </p>
          <BuildStamp className="mt-1" />
        </div>
      }
      trigger={
        <button
          type="button"
          data-realm-marker="admin"
          aria-label={who ? `${ACCOUNT_LABEL}: ${who}` : ACCOUNT_LABEL}
          title={who || ACCOUNT_LABEL}
          className="press flex size-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11"
        >
          <span
            aria-hidden
            className={`flex size-8.5 items-center justify-center rounded-full text-[0.8125rem] font-semibold ${ADMIN_REALM_MARK}`}
          >
            {me.data?.email ? initials(me.data.email) : <ShieldCheck className="size-4" />}
          </span>
        </button>
      }
    />
  );
}
