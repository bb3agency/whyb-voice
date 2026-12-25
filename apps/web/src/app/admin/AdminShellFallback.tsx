"use client";

import { usePathname } from "next/navigation";

import { ADMIN_NAV } from "@/app/admin/adminNav";
import { useNavFolds } from "@/app/admin/navFolds";
import { BrandIcon } from "@/components/brand";
import { PageTopFrame } from "@/components/console/pageTop";
import { PlaceIcon } from "@/components/console/placeMark";
import { placeOf } from "@/lib/places";
import { RouteLoading } from "@/components/console/routeLoading";
import {
  HeaderBrand,
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_IDENTITY_ROW_CLASS,
  SIDEBAR_ROW_CLASS,
  SidebarGroupHeading,
  SidebarLabel,
  sidebarNavClass,
  sidebarPanelClass,
} from "@/components/sidebarCollapse";
import { MAIN_CONTENT_ID, SHELL_MAIN_CLASS, SHELL_RAIL_CLASS } from "@/components/ui";
import { useLook } from "@/lib/look";
import { currentNavItem } from "@/lib/nav";

const GREY = "block shrink-0 rounded-md bg-ink/[0.06]";

/**
 * The console's frame while the session is being checked: the bar, the sidebar and a grey page,
 * where they are about to stand (the client console's is `ClientShellFallback`).
 *
 * Its rows are plain text, not links, and an entry only some accounts have is left out: nobody
 * is known yet. A group stays folded as the operator left it.
 */
export function AdminShellFallback() {
  const pathname = usePathname() ?? "";
  const look = useLook();
  const folds = useNavFolds();
  const current = currentNavItem(
    ADMIN_NAV.flatMap((group) => group.items),
    pathname,
  );
  const title = current?.label ?? "Clients";

  return (
    <div data-app-shell className="fixed inset-0 flex flex-col overflow-hidden bg-app font-sans">
      <header className={`max-sm:[--spacing:4px] flex ${look ? "h-14" : "h-[72px]"} shrink-0 items-center border-b border-line bg-surface`}>
        <HeaderBrand title="WHYB Voice admin" subtitle="Operator console" />
        <div className="min-w-0 flex-1 px-4 lg:px-8">
          <div className={`${SHELL_RAIL_CLASS} flex items-center gap-3`}>
            <span className="shrink-0 sm:hidden">
              <BrandIcon size={32} />
            </span>
            <span aria-hidden className="flex flex-1 items-center gap-3">
              <span className={`h-9 w-9 lg:hidden ${GREY}`} />
              <span className={`h-9 w-9 lg:w-52 ${GREY}`} />
              <span className={`ml-auto h-9 w-9 ${GREY}`} />
            </span>
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          aria-hidden
          className={`hidden shrink-0 flex-col border-r border-line bg-surface lg:flex ${sidebarPanelClass(false)}`}
        >
          <div className={`${sidebarNavClass} [--row-y:0.3125rem]`}>
            {ADMIN_NAV.map((group) => {
              const { heading } = group;
              const open =
                heading === null ||
                (current !== undefined && group.items.includes(current)) ||
                (folds.chosen(heading) ?? !group.startsFolded);
              return (
                <div key={heading ?? "main"} className={open ? "mb-3" : ""}>
                  {heading && <SidebarGroupHeading isCollapsed={false}>{heading}</SidebarGroupHeading>}
                  {open &&
                    group.items
                      .filter((item) => !item.hideUnlessAllowed)
                      .map((item) => {
                        const active = item === current;
                        return (
                          <span
                            key={item.href}
                            data-place={placeOf(item.href)}
                            className={`${SIDEBAR_ROW_CLASS} ${active ? "bg-(--place-tint) font-semibold text-ink" : "text-ink-muted"}`}
                          >
                            <PlaceIcon icon={item.icon} active={active} />
                            <SidebarLabel isCollapsed={false}>{item.label}</SidebarLabel>
                          </span>
                        );
                      })}
                </div>
              );
            })}
          </div>
          <div className={SIDEBAR_FOOTER_CLASS}>
            <div className={SIDEBAR_IDENTITY_ROW_CLASS}>
              <span className="h-9 w-9 shrink-0 rounded-full bg-ink/[0.06]" />
              <span className={`h-3 w-28 ${GREY}`} />
            </div>
          </div>
        </aside>
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className={SHELL_MAIN_CLASS}>
          <div className={SHELL_RAIL_CLASS}>
            <PageTopFrame on={look !== undefined} title={title} badge={current && { place: placeOf(current.href), icon: current.icon }}>
              {look === undefined && <h1 className="sr-only">{title}</h1>}
              <RouteLoading label="Checking your operator console session…" />
            </PageTopFrame>
          </div>
        </main>
      </div>
    </div>
  );
}
