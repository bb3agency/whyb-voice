"use client";

/**
 * SWITCH BUSINESS WITHOUT SIGNING OUT (W12.6). The business's name in the top bar opens the businesses this login can open (`GET /v1/auth/client/accounts`, the
 * same read `/c` chooses from). Drawn only when there is more than one.
 *
 * Choosing one LOADS THE PAGE AFRESH at `/c/<slug>` rather than routing inside the app, so
 * nothing read for this business stays in the query cache while the next one is shown; the
 * realm's session is the same login, so nobody signs in again (D-177's client realm only).
 * An operator viewing an account is in no business's login and gets no switcher.
 */

import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDown } from "lucide-react";

import { Menu, type MenuItem } from "@/components/arc/menu";
import { useMe } from "@/lib/api/hooks";
import { ROLE_COPY } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";
import { MY_ACCOUNTS_KEY, listMyAccounts, type MyAccount } from "@/lib/authn/myAccounts";
import { lookup } from "@/lib/lookup";
import { say } from "@/lib/words/say";

export const SWITCH_LABEL = () => say("Switch business");

export function businessItems(accounts: readonly MyAccount[], current: string, open: (slug: string) => void): MenuItem[] {
  return accounts.map((account) => ({
    id: account.slug,
    label: account.name,
    hint: account.slug === current ? say("Open now") : (lookup(ROLE_COPY, account.role)?.label),
    disabled: account.slug === current,
    onSelect: () => open(account.slug),
  }));
}

/** The businesses this login can open, when there is more than one; null otherwise and while that is not
 *  known. The switch is a shortcut: the `/c` picker still lists them all. */
export function useOtherBusinesses(slug: string, viewing: boolean): readonly MyAccount[] | null {
  const accounts = useQuery({ queryKey: MY_ACCOUNTS_KEY, queryFn: listMyAccounts, retry: false, enabled: !viewing });
  if (viewing || accounts.isPending || accounts.isError || accounts.data.accounts.length < 2) return null;
  return accounts.data.accounts;
}

/**
 * Whose console this is, under the product's name at the left of the bar. With more than one business to
 * the login it is the button that switches between them.
 */
export function BusinessName({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const me = useMe(session);
  const viewing = Boolean(session.impersonateOrg) || me.data?.impersonating === true;
  const list = useOtherBusinesses(slug, viewing);
  const name = me.data?.organization?.name;
  if (!name) {
    return me.error != null && me.data === undefined ? (
      <span className="block truncate text-meta text-warn">{say("Account not read")}</span>
    ) : (
      <span aria-hidden className="my-1 block h-2.5 w-20 rounded bg-ink/[0.06] motion-safe:animate-pulse" />
    );
  }
  if (!list) {
    return (
      <span title={name} className="block truncate text-meta text-ink-muted">
        {name}
      </span>
    );
  }
  return (
    <Menu
      label={say("Your businesses")}
      align="start"
      items={businessItems(list, slug, openBusiness)}
      trigger={
        <button
          type="button"
          aria-label={say("{switchLabel}. Open now: {name}", { switchLabel: SWITCH_LABEL(), name })}
          title={name}
          className="-mx-1 flex max-w-full items-center gap-1 rounded px-1 text-meta text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <span className="truncate">{name}</span>
          <ChevronsUpDown aria-hidden className="size-3 shrink-0" />
        </button>
      }
    />
  );
}

/** A page load and not a route change: nothing read for this business stays for the next one. */
export function openBusiness(slug: string): void {
  window.location.assign(`/c/${slug}`);
}
