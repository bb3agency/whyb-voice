"use client";

/**
 * THE PHONE BAR (W12.5): under 640px, the four things an owner opens on a phone and the
 * rest of the menu, at the bottom where the thumb is (navigation-patterns: a tab bar of
 * three to five destinations). It sits in the shell's column under the scrolling page
 * rather than over it, so it never covers content or Pip's panel, and pads itself by the
 * home-indicator inset (`env(safe-area-inset-bottom)`). A window under 500px tall (a laptop at
 * 200%, a phone on its side) has no height for it: there, and from 640px up, the top bar's menu
 * button stands in.
 *
 * The first agent's guide (`/agents/first`) keeps the foot of the screen for its own button, and
 * has its own way out, so the bar is not drawn there.
 *
 * Pip opens the same panel as the header's launcher (`openAssistant`), which stands between the top
 * bar and this one (`useSheetFit`), and closes it when pressed again. Every other button puts the panel
 * away: it would cover the screen or the menu it opens. More opens the sidebar drawer, which holds
 * every other screen.
 */

import { usePathname } from "next/navigation";
import { CalendarCheck, LayoutDashboard, Logs, Menu as MenuIcon, Users } from "lucide-react";
import type { ComponentType } from "react";

import { AheadLink } from "@/components/console/aheadLink";
import { SHELL_BAR_ATTR } from "@/components/copilot/useSheetFit";
import { PipIcon } from "@/components/illustration/pip";
import { useAppointmentsShown } from "@/lib/api/appointments";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { ACCOUNT_TOUR_ATTR, ACCOUNT_TOUR_MENU, type AccountTourId } from "@/lib/accountTour";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { clientNavigation } from "@/lib/clientNav";
import { currentNavItem } from "@/lib/nav";
import { placeOf } from "@/lib/places";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { closeAssistant, openAssistant, useAssistantOpen } from "@/lib/copilot/launcher";
import { say, sayWith, wordsMark } from "@/lib/words/say";

import { BOTTOM_TABS_ATTR } from "./agents/[agentId]/tour/tourModel";

// Five names side by side: larger words stop where the longest still fits its fifth of the screen.
const TAB =
  "press flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap px-0.5 text-[length:min(var(--type-meta),4.25vw)] leading-none font-emphasis focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";

type Tab = { path: string; label: string; icon: ComponentType<{ className?: string }>; tour?: AccountTourId };

/** The menu's own mark for the screen, a size up. Of the tab that is open it is filled with the place's colour. */
function TabIcon({ icon: Icon, open }: { icon: Tab["icon"]; open: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-7 items-center justify-center rounded-lg transition-colors duration-(--duration-fast) ${
        open ? "w-12 bg-(--place) text-surface" : "w-7 bg-(--place-tint) text-(--place)"
      }`}
    >
      <Icon className="size-[18px]" />
    </span>
  );
}

/** The word under the mark: in the place's own colour while its tab is open. */
const tabWord = (open: boolean) => (open ? "font-semibold text-(--place)" : "text-ink-muted");

/** Is `pathname` this tab's screen? Home only on the dashboard itself; another tab also on every screen that
 *  sits under its menu entry, as Call-backs sits under Calls. */
export function phoneTabActive(pathname: string, slug: string, path: string): boolean {
  const target = `/c/${slug}${path}`;
  if (path === "") return pathname === target;
  if (pathname === target || pathname.startsWith(`${target}/`)) return true;
  const groups = clientNavigation(slug);
  const item = currentNavItem(groups.flatMap((group) => group.items), pathname);
  const group = item && groups.find((each) => each.items.includes(item));
  return group != null && group.heading !== null && group.items[0]?.href === target;
}

export function PhoneBar({ slug, onMore }: { slug: string; onMore: () => void }) {
  const pathname = usePathname();
  const { href, session } = useClientRealm();
  const nouns = useLeadNouns();
  const bookings = useOwnWords().Bookings;
  const shown = useAppointmentsShown(session);
  const pipOpen = useAssistantOpen();
  const tabs: Tab[] = [
    { path: "", label: say("Home"), icon: LayoutDashboard, tour: "dashboard" },
    // Who is coming today is what a desk opens many times a day; its people are then under More.
    shown
      ? { path: "/appointments", label: bookings, icon: CalendarCheck }
      : { path: "/leads", label: nouns.Leads, icon: Users, tour: "leads" },
    { path: "/calls", label: say("Calls"), icon: Logs },
  ];
  const onPip = phoneTabActive(pathname, slug, "/assistant");
  if (phoneTabActive(pathname, slug, "/agents/first")) return null;
  return (
    <nav
      {...wordsMark()}
      aria-label={say("Quick links")}
      {...{ [BOTTOM_TABS_ATTR]: "", [SHELL_BAR_ATTR]: "foot" }}
      className="flex shrink-0 border-t border-line bg-surface [--spacing:4px] pb-[env(safe-area-inset-bottom,0px)] sm:hidden [@media(max-height:500px)]:hidden"
    >
      {tabs.map((tab) => {
        const active = phoneTabActive(pathname, slug, tab.path);
        const open = active && !pipOpen;
        return (
          <AheadLink
            key={tab.path}
            href={href(`/c/${slug}${tab.path}`)}
            onClick={closeAssistant}
            {...(tab.tour ? { [ACCOUNT_TOUR_ATTR]: tab.tour } : {})}
            data-place={placeOf(`/c/${slug}${tab.path}`)}
            className={`${TAB} ${tabWord(open)}`}
          >
            <TabIcon icon={tab.icon} open={open} />
            <span className="max-w-[28vw] truncate py-px">{tab.label}</span>
            {/* Not `aria-current`: the sidebar's row is the page's one "you are here", and
                two would contradict each other wherever both are in the tree. */}
            {active ? <span className="sr-only">{" "}{say("(this page)")}</span> : null}
          </AheadLink>
        );
      })}
      <button
        type="button"
        aria-expanded={onPip ? undefined : pipOpen}
        onClick={() => (pipOpen ? closeAssistant() : openAssistant())}
        data-place={placeOf(`/c/${slug}/assistant`)}
        className={`${TAB} ${tabWord(onPip || pipOpen)}`}
      >
        <TabIcon icon={PipIcon} open={onPip || pipOpen} />
        {ASSISTANT_NAME}
        {onPip ? <span className="sr-only">{" "}{say("(this page)")}</span> : null}
      </button>
      <button
        type="button"
        onClick={() => {
          closeAssistant();
          onMore();
        }}
        aria-label={say("More: open the menu")}
        {...{ [ACCOUNT_TOUR_ATTR]: ACCOUNT_TOUR_MENU }}
        className={`${TAB} text-ink-muted`}
      >
        {sayWith("{part}More", { part: <span aria-hidden className="flex size-7 items-center justify-center">
          <MenuIcon className="size-[18px] text-ink-faint" />
        </span> })}
      </button>
    </nav>
  );
}
