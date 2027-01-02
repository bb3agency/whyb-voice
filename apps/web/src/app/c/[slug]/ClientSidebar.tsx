"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";

import { AheadLink } from "@/components/console/aheadLink";
import { PlaceIcon } from "@/components/console/placeMark";
import { NavDrawer } from "@/components/navDrawer";
import {
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_ROW_CLASS,
  SidebarBrand,
  SidebarLabel,
  SidebarCollapseRow,
  sidebarFadeClass,
  sidebarNavClass,
  sidebarPanelClass,
  useCurrentRowInView,
  useSidebarCollapse,
} from "@/components/sidebarCollapse";
import { ACCOUNT_TOUR_ATTR, accountTourIdOf } from "@/lib/accountTour";
import { useAgreementsReadiness } from "@/lib/api/agreements";
import { useAppointmentsShown } from "@/lib/api/appointments";
import { useFirstRun } from "@/lib/api/firstRun";
import { BELL_ROWS, useNotifications } from "@/lib/api/notifications";
import { useClientRealm } from "@/lib/api/session";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { useOwnWords } from "@/lib/api/ownWords";
import {
  clientNavigation,
  inAccountWords,
  noTestCallYet,
  sidebarEntries,
  withBookings,
  type NavEntry,
  type NavGroup,
  type NavItem,
} from "@/lib/clientNav";
import { useLook } from "@/lib/look";
import { placeOf } from "@/lib/places";
import { currentNavItem } from "@/lib/nav";
import { say } from "@/lib/words/say";

import { BalanceRow } from "./BalanceRow";

/**
 * The nav entry this path belongs to — the ONE answer the header title and the sidebar
 * highlight both read.
 *
 * They used to be computed separately, four lines apart: the title by longest prefix and
 * the highlight by exact match. On `/calls/<id>` the header said "Calls" while the
 * sidebar lit nothing and no element in the document carried `aria-current="page"`. The
 * rule itself now lives in `lib/nav.ts` because Next's route typing forbids exporting it
 * from a layout, and both shells needed the same one.
 */
export function currentItem(groups: NavGroup[], pathname: string): NavItem | undefined {
  const found = currentNavItem(
    groups.flatMap((group) => group.items),
    pathname,
  );
  // `/c/<slug>` begins every address, so a screen the menu does not list (Help, Go live) came out
  // as the dashboard. The dashboard is only its own address.
  const isHome = found !== undefined && found.href.split("/").length === 3;
  return isHome && pathname.replace(/\/$/, "") !== found.href ? undefined : found;
}

/** The current page's row: its part's own tint (`data-place` on the row), full ink and more weight. */
export const SELECTED_ROW = "bg-(--place-tint) font-semibold text-ink";

/** Round an entry that begins a part of the menu: the line over it. */
export const MENU_PART = "mt-3 border-t border-line pt-3";

/** A badge's fill: the text tokens, so the white count on them keeps 4.5:1. */
const BADGE_FILL: Record<NonNullable<NavItem["badgeTone"]>, string> = {
  warn: "bg-warn",
  stop: "bg-danger",
};

export function ClientSidebar({
  slug,
  isMobileOpen,
  onClose,
}: {
  slug: string;
  isMobileOpen: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const { href, session } = useClientRealm();
  const { isCollapsed, toggle } = useSidebarCollapse();
  const look = useLook();
  // THE OUTSTANDING COUNT, injected rather than fetched inside `navigation()`, which is a
  // pure function the a11y sweep and `currentNavItem` walk without a provider. The number
  // is the SERVER's `outstanding_documents` and never a length computed here — the same
  // rule `lib/api/agreements.ts` states and `aiQuota.ts` argues: a browser that recounts a
  // list can disagree with the gate that refuses the dial.
  const readiness = useAgreementsReadiness(session);
  const outstanding = readiness.data?.outstanding_documents;
  // Every problem still unresolved, from the header bell's own query (same key, no extra request):
  // the number the bell's sentence and the dashboard give. What is new is the bell's badge.
  const waiting = useNotifications(session, BELL_ROWS).data?.attention_total;
  // Until the first test minute the agreements are asked for where they matter, in the Hear-it
  // step's ticks, so Settings carries no outstanding count, and Agents leads to the set-up that is
  // due. Every entry is in sight from the first day (founder, 2 Jan 2027: no "Show less").
  const newTrial = noTestCallYet(useTrialPanel(session).data);
  const firstRun = useFirstRun(session, newTrial && !session.impersonateOrg);
  const agentsTo = newTrial && firstRun.data?.due === true ? `/c/${slug}/agents/first` : undefined;
  const menu = withBookings(clientNavigation(slug), slug, useAppointmentsShown(session));
  const groups = inAccountWords(menu, slug, useOwnWords()).map((group) => ({
    ...group,
    items: group.items.map((item): NavItem =>
      item.href === `/c/${slug}/settings`
        ? newTrial
          ? item
          : { ...item, badge: outstanding, badgeTone: "stop" }
        : item.href.endsWith("/attention")
          ? { ...item, badge: waiting, badgeTone: "warn" }
          : item,
    ),
  }));
  // The SAME entry the header names — see `currentItem`.
  const current = currentItem(groups, pathname);
  const navRef = useRef<HTMLElement>(null);
  useCurrentRowInView(navRef, current?.href);

  const renderItem = (item: NavEntry) => {
    // An entry is open on every one of its screens, and "this page" only on its own.
    const here = item.href === current?.href;
    const active = here || item.screens.some((screen) => screen.href === current?.href);
    const tourId = accountTourIdOf(item.href.slice(`/c/${slug}`.length));
    return (
      <AheadLink
        key={item.href}
        {...(tourId ? { [ACCOUNT_TOUR_ATTR]: tourId } : {})}
        href={href(item.href === `/c/${slug}/agents` ? (agentsTo ?? item.href) : item.href)}
        onClick={onClose}
        title={isCollapsed ? item.label : undefined}
        aria-current={here ? "page" : active ? "true" : undefined}
        data-place={placeOf(item.href)}
        // Geometry (padding, the 44px finger target, the clip that keeps a collapsing row
        // from pushing its icon off centre) is `SIDEBAR_ROW_CLASS`, shared with the admin
        // shell so the two consoles' rows cannot drift apart or animate differently.
        className={`${SIDEBAR_ROW_CLASS} transition-colors ${
          active
            ? SELECTED_ROW
            : "text-ink-muted hover:bg-ink/[0.04] hover:text-ink"
        }`}
      >
        <span className="relative flex shrink-0">
          <PlaceIcon icon={item.icon} active={active} />
          {/* The collapsed rail fades the count out with the label, so the icon keeps a
              dot in the badge's colour: the rail still says something is waiting. */}
          {item.badge !== undefined && item.badge > 0 && (
            <span
              aria-hidden
              className={`absolute -right-1 -top-1 size-2 rounded-full ring-2 ring-surface ${look ? "bg-danger" : BADGE_FILL[item.badgeTone ?? "stop"]} ${
                isCollapsed ? "opacity-0 lg:opacity-100" : "opacity-0"
              }`}
            />
          )}
        </span>
        {/* MOUNTED IN BOTH STATES, faded and clipped rather than removed — see
            `components/sidebarCollapse.tsx`. It used to be `{!isCollapsed && …}`, which
            both popped (the label vanished a frame before anything moved) and took all 21
            destination names out of the accessibility tree for a collapsed reader. */}
        <SidebarLabel isCollapsed={isCollapsed}>{item.label}</SidebarLabel>
        {/* Zero renders as NO badge rather than a "0", which reads like an unread marker
            — the bell's rule in `TopHeader`, applied here so the two cannot drift. While
            the read is in flight or has failed, `badge` is `undefined` and nothing
            renders: the sidebar does not get to claim there is nothing outstanding. */}
        {item.badge !== undefined && item.badge > 0 && (
          <span
            aria-label={say("{badge} outstanding", { badge: item.badge })}
            className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 ${look ? "bg-danger-soft text-meta font-semibold text-danger" : `text-[0.625rem] font-bold text-white ${BADGE_FILL[item.badgeTone ?? "stop"]}`} ${sidebarFadeClass(
              isCollapsed,
            )}`}
          >
            {item.badge > 99 ? "99+" : item.badge}
          </span>
        )}
      </AheadLink>
    );
  };

  return (
    <NavDrawer
      isOpen={isMobileOpen}
      onClose={onClose}
      label={say("Navigation")}
      // Width, the width TRANSITION, and the rule that the mobile drawer keeps a base
      // width of its own whatever `isCollapsed` holds — all one expression, shared with
      // the admin shell. See `components/sidebarCollapse.tsx`.
      className={sidebarPanelClass(isCollapsed)}
    >
      <SidebarBrand onClose={onClose} title="WHYB Voice" subtitle={say("AI agents")} />

      <nav ref={navRef} aria-label={say("Main menu")} className={sidebarNavClass}>
        <div>
          {sidebarEntries(groups).map((entry) => (
            <div key={entry.href} className={entry.divider ? MENU_PART : undefined}>
              {renderItem(entry)}
            </div>
          ))}
        </div>
      </nav>

      {/* Who is signed in, their businesses, Help and the way out are in the bar over every screen
          (`ClientTopHeader`). What is left to call with has no room there on a phone while something
          else is news, so the drawer has it. */}
      <div className={`${SIDEBAR_FOOTER_CLASS} sm:max-lg:hidden max-sm:not-has-[a]:hidden`}>
        <div className="sm:hidden">
          <BalanceRow slug={slug} isCollapsed={false} onOpen={onClose} />
        </div>
        <div className="max-lg:hidden [&>div]:mt-0">
          <SidebarCollapseRow isCollapsed={isCollapsed} onToggle={toggle}>
            {null}
          </SidebarCollapseRow>
        </div>
      </div>
    </NavDrawer>
  );
}
