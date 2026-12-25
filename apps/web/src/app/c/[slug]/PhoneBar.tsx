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
 * Pip opens the same panel as the header's launcher (`openAssistant`); More opens the
 * sidebar drawer, which holds every other screen.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Logs, Menu as MenuIcon, Users } from "lucide-react";
import type { ComponentType } from "react";

import { PipIcon } from "@/components/illustration/pip";
import { useClientRealm } from "@/lib/api/session";
import { ACCOUNT_TOUR_ATTR, ACCOUNT_TOUR_MENU, type AccountTourId } from "@/lib/accountTour";
import { useLeadNouns } from "@/lib/businessCapabilities";
import { useLook } from "@/lib/look";
import { placeOf } from "@/lib/places";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";

import { BOTTOM_TABS_ATTR } from "./agents/[agentId]/tour/tourModel";

// Five names side by side: larger words stop where the longest still fits its fifth of the screen.
const TAB =
  "press flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap px-0.5 text-[length:min(var(--type-meta),4.25vw)] leading-none font-emphasis focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";

type Tab = { path: string; label: string; icon: ComponentType<{ className?: string }>; tour?: AccountTourId };

/** The menu's own mark for the screen, a size up. */
function TabIcon({ icon: Icon }: { icon: Tab["icon"] }) {
  return (
    <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-(--place-tint) text-(--place)">
      <Icon className="size-[18px]" />
    </span>
  );
}

/** Is `pathname` this tab's screen? Home only on the dashboard itself. */
export function phoneTabActive(pathname: string, slug: string, path: string): boolean {
  const target = `/c/${slug}${path}`;
  return path === "" ? pathname === target : pathname === target || pathname.startsWith(`${target}/`);
}

export function PhoneBar({ slug, onMore }: { slug: string; onMore: () => void }) {
  const pathname = usePathname();
  const { href } = useClientRealm();
  const nouns = useLeadNouns();
  const chosen = useLook() ? "text-brand-strong" : "text-ink";
  const tabs: Tab[] = [
    { path: "", label: "Home", icon: LayoutDashboard, tour: "dashboard" },
    { path: "/leads", label: nouns.Leads, icon: Users, tour: "leads" },
    { path: "/calls", label: "Calls", icon: Logs },
  ];
  const onPip = phoneTabActive(pathname, slug, "/assistant");
  if (phoneTabActive(pathname, slug, "/agents/first")) return null;
  return (
    <nav
      aria-label="Quick links"
      {...{ [BOTTOM_TABS_ATTR]: "" }}
      className="flex shrink-0 border-t border-line bg-surface [--spacing:4px] pb-[env(safe-area-inset-bottom,0px)] sm:hidden [@media(max-height:500px)]:hidden"
    >
      {tabs.map((tab) => {
        const active = phoneTabActive(pathname, slug, tab.path);
        return (
          <Link
            key={tab.path}
            href={href(`/c/${slug}${tab.path}`)}
            {...(tab.tour ? { [ACCOUNT_TOUR_ATTR]: tab.tour } : {})}
            data-place={placeOf(`/c/${slug}${tab.path}`)}
            className={`${TAB} ${active ? `font-semibold ${chosen}` : "text-ink-muted"}`}
          >
            <TabIcon icon={tab.icon} />
            {tab.label}
            {/* Not `aria-current`: the sidebar's row is the page's one "you are here", and
                two would contradict each other wherever both are in the tree. */}
            {active ? <span className="sr-only"> (this page)</span> : null}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={() => openAssistant()}
        data-place={placeOf(`/c/${slug}/assistant`)}
        className={`${TAB} ${onPip ? `font-semibold ${chosen}` : "text-ink-muted"}`}
      >
        <TabIcon icon={PipIcon} />
        {ASSISTANT_NAME}
        {onPip ? <span className="sr-only"> (this page)</span> : null}
      </button>
      <button
        type="button"
        onClick={onMore}
        aria-label="More: open the menu"
        {...{ [ACCOUNT_TOUR_ATTR]: ACCOUNT_TOUR_MENU }}
        className={`${TAB} text-ink-muted`}
      >
        <span aria-hidden className="flex size-7 items-center justify-center">
          <MenuIcon className="size-[18px] text-ink-faint" />
        </span>
        More
      </button>
    </nav>
  );
}
