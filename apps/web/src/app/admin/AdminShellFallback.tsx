"use client";

import { usePathname } from "next/navigation";

import { adminPageHeading, adminPlace, menuEntries } from "@/app/admin/adminNav";
import { AdminPlaceTabsShape } from "@/app/admin/AdminPlaceTabs";
import { PageTopFrame } from "@/components/console/pageTop";
import { PlaceIcon } from "@/components/console/placeMark";
import { RouteLoading } from "@/components/console/routeLoading";
import {
  HeaderBrand,
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_ROW_CLASS,
  SidebarLabel,
  sidebarNavClass,
  sidebarPanelClass,
} from "@/components/sidebarCollapse";
import { MAIN_CONTENT_ID, SHELL_MAIN_CLASS, SHELL_RAIL_CLASS } from "@/components/ui";
import { useLook } from "@/lib/look";

/** Round an entry that begins a part of the menu: the line over it. */
export const MENU_PART = "mt-3 border-t border-line pt-3";

const GREY = "block shrink-0 rounded-md bg-ink/[0.06]";

/** What an account may do, before it is asked who it is. */
const NOT_KNOWN = { allowed: false, refused: false, reason: null };

/**
 * The console's frame while the session is being checked: the bar, the sidebar and a grey page,
 * where they are about to stand (the client console's is `ClientShellFallback`).
 *
 * Its rows are plain text, not links, and a screen only some accounts have is left out: nobody
 * is known yet.
 */
export function AdminShellFallback() {
  const pathname = usePathname() ?? "";
  const look = useLook();
  const place = adminPlace(pathname);
  const title = adminPageHeading(place);

  return (
    <div data-app-shell className="fixed inset-0 flex flex-col overflow-hidden bg-app font-sans">
      <header className="max-sm:[--spacing:4px] flex h-14 shrink-0 items-center border-b border-line bg-surface">
        <HeaderBrand title="WHYB Voice admin" subtitle="Operator console" />
        <div className="min-w-0 flex-1 px-3 sm:px-4 lg:px-8">
          <div aria-hidden className={`${SHELL_RAIL_CLASS} flex items-center gap-1 sm:gap-3`}>
            <span className={`size-9 lg:hidden ${GREY}`} />
            <span className="text-body font-semibold text-ink sm:hidden">Operator console</span>
            <span className={`size-9 max-sm:ml-auto xl:h-9.5 xl:w-[28.75rem] ${GREY}`} />
            <span className={`ml-auto h-9.5 w-55 max-sm:hidden ${GREY}`} />
            <span className={`h-9 w-9 lg:w-28 max-sm:hidden ${GREY}`} />
            <span className="size-8.5 shrink-0 rounded-full bg-ink/[0.06]" />
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          aria-hidden
          className={`hidden shrink-0 flex-col border-r border-line bg-surface lg:flex ${sidebarPanelClass(false)}`}
        >
          <div className={sidebarNavClass}>
            {menuEntries(() => NOT_KNOWN).map(({ group, heading }) => {
              const active = group === place?.group;
              return (
                <div key={heading} data-place={group.place} className={group.divider ? MENU_PART : undefined}>
                  <span className={`${SIDEBAR_ROW_CLASS} ${active ? "bg-(--place-tint) font-semibold text-ink" : "text-ink-muted"}`}>
                    <PlaceIcon icon={group.icon} active={active} />
                    <SidebarLabel isCollapsed={false}>{heading}</SidebarLabel>
                  </span>
                </div>
              );
            })}
          </div>
          <div className={SIDEBAR_FOOTER_CLASS}>
            <span className={`${SIDEBAR_ROW_CLASS} mb-0`}>
              <span className={`size-4 ${GREY}`} />
              <span className={`h-3 w-28 ${GREY}`} />
            </span>
          </div>
        </aside>
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className={SHELL_MAIN_CLASS}>
          <div className={SHELL_RAIL_CLASS}>
            <PageTopFrame
              on={look !== undefined}
              title={title}
              badge={place ? { place: place.group.place, icon: place.item.icon ?? place.group.icon } : undefined}
              tabs={place?.tabs ? <AdminPlaceTabsShape place={place} /> : null}
            >
              {look === undefined && <h1 className="sr-only">{title}</h1>}
              <RouteLoading label="Checking your operator console session…" />
            </PageTopFrame>
          </div>
        </main>
      </div>
    </div>
  );
}
