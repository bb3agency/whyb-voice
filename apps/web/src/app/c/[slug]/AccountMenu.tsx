"use client";

import { Building2, LogOut, Smartphone, UserRound } from "lucide-react";

import { Menu, type MenuItem } from "@/components/arc/menu";
import { useSignOut } from "@/components/authn/sidebarSignOut";
import { usePhoneView } from "@/components/MobilePreview";
import { Avatar } from "@/components/ui";
import { useMe } from "@/lib/api/hooks";
import { seatLabel } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";
import { CLIENT_SIGN_IN_PATH, clientAccountPath, clientAuthn } from "@/lib/authn/clientAuthn";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say } from "@/lib/words/say";

import { businessItems, openBusiness, useOtherBusinesses } from "./BusinessSwitch";
import { useHelpItems } from "./HelpMenu";

export const ACCOUNT_LABEL = () => say("Your account");

/**
 * THE PERSON, at the end of the bar: who is signed in, their own page, this page as a phone shows it and
 * the way out. On a phone the bar has no room for Help or for the business's own switch, so both are in
 * here too.
 *
 * An operator looking at the account has no login here: no page of theirs, and no other business.
 */
export function AccountMenu({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const me = useMe(session);
  const viewing = Boolean(session.impersonateOrg) || me.data?.impersonating === true;
  const phone = usePhoneView();
  const small = useMediaQuery("(max-width: 39.99rem)");
  const help = useHelpItems(slug);
  const businesses = useOtherBusinesses(slug, viewing);
  const { busy, signOut } = useSignOut({ authn: clientAuthn, signInPath: CLIENT_SIGN_IN_PATH, asToast: true });

  const business = me.data?.organization?.name ?? null;
  const name = me.data?.name?.trim() || business;
  const unread = me.data === undefined && me.error != null;
  const icon = "size-4";
  const items: MenuItem[] = [
    ...(viewing ? [] : [{ id: "account", label: ACCOUNT_LABEL(), icon: <UserRound className={icon} />, href: clientAccountPath(slug) }]),
    ...(phone.offered
      ? [{ id: "phone", label: say("See this page on a phone"), icon: <Smartphone className={icon} />, onSelect: phone.open }]
      : []),
    ...(small && businesses
      ? businessItems(businesses, slug, openBusiness).map((item, at) => ({ ...item, icon: <Building2 className={icon} />, separated: at === 0 }))
      : []),
    ...(small ? help.map((item, at) => ({ ...item, separated: at === 0 })) : []),
    {
      id: "sign-out",
      label: busy ? say("Signing out…") : say("Sign out"),
      icon: <LogOut className={icon} />,
      separated: true,
      disabled: busy,
      onSelect: signOut,
    },
  ];

  return (
    <>
      <Menu
        label={ACCOUNT_LABEL()}
        items={items}
        heading={
          <span className="flex min-w-0 items-center gap-2.5">
            <Avatar name={name} className="size-8.5" />
            <span className="min-w-0">
              {/* A failed read is said, so two dashes never stand for a name. */}
              <span className={`block text-body font-semibold [overflow-wrap:anywhere] ${unread ? "text-warn" : "text-ink"}`}>
                {unread ? say("Account not read") : (name ?? "—")}
              </span>
              <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">
                {unread
                  ? say("Reload to see whose account this is")
                  : [seatLabel(me.data), business === name ? null : business].filter(Boolean).join(", ") || "—"}
              </span>
            </span>
          </span>
        }
        trigger={
          <button
            type="button"
            aria-label={name ? `${ACCOUNT_LABEL()}: ${name}` : ACCOUNT_LABEL()}
            title={ACCOUNT_LABEL()}
            className="press flex size-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11"
          >
            {me.data === undefined && me.error == null ? (
              <span aria-hidden className="size-8.5 rounded-full bg-ink/[0.06] motion-safe:animate-pulse" />
            ) : (
              <Avatar name={name} className="size-8.5" />
            )}
          </button>
        }
      />
      {phone.frame}
    </>
  );
}
