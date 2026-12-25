"use client";

import { usePathname } from "next/navigation";

import { BrandIcon } from "@/components/brand";
import { PageTopFrame } from "@/components/console/pageTop";
import { PlaceIcon } from "@/components/console/placeMark";
import {
  HeaderBrand,
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_IDENTITY_ROW_CLASS,
  SIDEBAR_ROW_CLASS,
  sidebarNavClass,
} from "@/components/sidebarCollapse";
import { MAIN_CONTENT_ID, SHELL_MAIN_CLASS, SHELL_RAIL_CLASS } from "@/components/ui";
import { clientNavigation } from "@/lib/clientNav";
import { clientPageTitle } from "@/lib/clientPageTitle";
import { GUIDE_MAIN_CLASS, isFirstAgentGuide } from "@/lib/firstAgentGuide";
import { useLook } from "@/lib/look";
import { placeOf } from "@/lib/places";

import { KeptAnnouncement } from "./ClientAnnouncements";
import { clientPlace, opensRecord, PageLoading } from "./ClientPageTop";
import { currentItem, SELECTED_ROW } from "./ClientSidebar";
import { GuideOpening } from "./agents/first/guide";

const GREY = "block shrink-0 rounded-md bg-ink/[0.06]";

/**
 * The console's frame while the session is being checked: the sidebar, the top bar with
 * this page's name, and a skeleton only where the page goes.
 *
 * A bare skeleton in an empty window read as a blank site on a slow phone. The frame needs
 * no session (the nav is `clientNavigation(slug)`, a pure function), so it can be drawn at
 * once. Its rows are plain text, not links: until the session is known there is no view-as
 * parameter to carry, and the real sidebar replaces this one a moment later.
 */
export function ClientShellFallback({
  slug,
  at,
}: {
  slug: string;
  /** The page being opened, when the address is not there yet (`ConsoleOpening`). */
  at?: string;
}) {
  const here = usePathname();
  const pathname = at ?? here;
  const groups = clientNavigation(slug);
  const current = currentItem(groups, pathname);
  const look = useLook();
  const title = clientPageTitle(slug, pathname);
  if (isFirstAgentGuide(pathname))
    return (
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className={GUIDE_MAIN_CLASS}>
        <GuideOpening />
      </main>
    );

  return (
    <>
      <KeptAnnouncement slug={slug} />
      <header className={`max-sm:[--spacing:4px] sticky top-0 z-header flex ${look ? "h-14" : "h-[72px]"} shrink-0 items-center border-b border-line bg-surface`}>
        <HeaderBrand title="WHYB Voice" subtitle="AI agents" />
        <div className="min-w-0 flex-1 px-4 lg:px-8">
          <div className={`${SHELL_RAIL_CLASS} flex items-center gap-3`}>
            <span className="sm:hidden">
              <BrandIcon size={32} />
            </span>
            {look ? (
              // The bar's own controls as grey shapes, where they are about to stand.
              <span aria-hidden className="flex flex-1 items-center gap-3">
                <span className={`h-9 w-9 max-sm:hidden lg:hidden ${GREY}`} />
                <span className={`h-9 w-9 lg:w-64 ${GREY}`} />
                <span className="ml-auto flex gap-1.5 sm:gap-3">
                  <span className={`h-9 w-9 ${GREY}`} />
                  <span className={`h-9 w-9 ${GREY}`} />
                </span>
              </span>
            ) : (
              <span className="line-clamp-2 text-heading text-ink [overflow-wrap:anywhere] sm:line-clamp-1 sm:text-title">{title}</span>
            )}
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          aria-hidden
          className="hidden w-[15.9375rem] shrink-0 flex-col border-r border-line bg-surface lg:flex"
        >
          <div className={sidebarNavClass}>
            {groups.map((group, index) => (
              <div
                key={group.heading ?? `${group.footer ? "footer" : "main"}-${index}`}
                className={group.footer ? "mt-2 border-t border-line pt-3" : "mb-4"}
              >
                {/* The real sidebar's heading face (`SidebarGroupHeading`), so nothing changes
                    size when it replaces this one. */}
                {group.heading && (
                  <span className="mb-1 block h-7 truncate px-4 text-[0.75rem] leading-7 text-ink-faint [:root:has([data-look=whyb])_&]:text-meta">
                    {group.heading}
                  </span>
                )}
                {group.items.map((item) => {
                  const active = item === current;
                  return (
                    <span
                      key={item.href}
                      data-place={placeOf(item.href)}
                      className={`${SIDEBAR_ROW_CLASS} ${
                        active
                          ? SELECTED_ROW
                          : "text-ink-muted"
                      }`}
                    >
                      <PlaceIcon icon={item.icon} active={active} />
                      <span className="truncate">{item.label}</span>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          {/* The credit left, whose account this is, and the buttons under it. */}
          <div className={SIDEBAR_FOOTER_CLASS}>
            <span className={SIDEBAR_ROW_CLASS}>
              <span className={`my-1 h-3 w-28 ${GREY}`} />
            </span>
            <span className={SIDEBAR_IDENTITY_ROW_CLASS}>
              <span className="h-9 w-9 shrink-0 rounded-full bg-ink/[0.06]" />
              <span className={`h-3 w-28 ${GREY}`} />
            </span>
            <span className="block h-9 touch:h-11" />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* A `<main>` with the shell's id: `SkipLink` renders in every state of the shell,
              so its target must exist in every state too (WCAG 2.4.1). */}
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className={SHELL_MAIN_CLASS}>
            <div className={SHELL_RAIL_CLASS}>
              {/* The shape `loading.tsx` draws next, so one wait does not look like two. */}
              {look && opensRecord(pathname) ? (
                <PageLoading at={at} />
              ) : (
                <PageTopFrame on={look !== undefined} title={title} badge={clientPlace(slug, pathname)}>
                  <PageLoading at={at} />
                </PageTopFrame>
              )}
            </div>
          </main>
          <div
            aria-hidden
            className="flex shrink-0 justify-around border-t border-line bg-surface pb-[env(safe-area-inset-bottom,0px)] sm:hidden"
          >
            {["home", "leads", "calls", "pip", "more"].map((tab) => (
              <span key={tab} className="flex min-h-14 items-center">
                <span className={`h-8 w-8 ${GREY}`} />
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
