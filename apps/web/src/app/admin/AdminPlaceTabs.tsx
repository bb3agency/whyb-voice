"use client";

import { useId, useRef } from "react";
import { Lock } from "lucide-react";

import { Tooltip } from "@/components/arc/tooltip";
import { AheadLink } from "@/components/console/aheadLink";
import { PLACE_TAB, PLACE_TAB_ON } from "@/components/interior/tabs";
import { ScrollRegion } from "@/components/ui";
import { useOpenInView } from "@/lib/useOpenInView";

import { adminAccess, useAdminMe } from "./access";
import type { AdminPlace, NavItem } from "./adminNav";
import {
  useChecksCount,
  useHealerCount,
  useHealthCount,
  useMenuCounts,
  useReviewCounts,
  type Counts,
} from "./menuCounts";

const words = (item: NavItem) => item.tab ?? item.label;

/** The same row while the session is checked: words, with the screens only some accounts have left out. */
export function AdminPlaceTabsShape({ place }: { place: AdminPlace }) {
  return (
    <div aria-hidden data-place={place.group.place} className="mb-4 flex gap-2 overflow-hidden">
      {place.tabs
        ?.filter((item) => !item.hideUnlessAllowed)
        .map((item) => (
          <span key={item.href} className={`${PLACE_TAB} ${item === place.item ? PLACE_TAB_ON : ""}`}>
            {words(item)}
          </span>
        ))}
    </div>
  );
}

/**
 * The screens of one menu entry, over the one that is open. The admin twin of the client console's
 * `PlaceTabs`, kept apart because that one reads the client realm's session, and because here a
 * screen can be refused: it is shown and closed with its reason, as in the menu.
 */
export function AdminPlaceTabs({ place }: { place: AdminPlace }) {
  const counts = useMenuCounts();
  if (place.group.heading === "Clients") return <ClientsRow place={place} counts={counts} />;
  if (place.group.heading === "To review") return <ReviewRow place={place} counts={counts} />;
  if (place.group.heading === "Operations") return <OperationsRow place={place} counts={counts} />;
  if (place.group.heading === "Call quality") return <QualityRow place={place} counts={counts} />;
  return <Row place={place} counts={counts} />;
}

function ReviewRow({ place, counts }: { place: AdminPlace; counts: Counts }) {
  return <Row place={place} counts={{ ...counts, ...useReviewCounts() }} />;
}

function OperationsRow({ place, counts }: { place: AdminPlace; counts: Counts }) {
  return <Row place={place} counts={{ ...counts, "/admin/ops/healer": useHealerCount() }} />;
}

function QualityRow({ place, counts }: { place: AdminPlace; counts: Counts }) {
  return <Row place={place} counts={{ ...counts, "/admin/qa-sampling": useChecksCount() }} />;
}

function ClientsRow({ place, counts }: { place: AdminPlace; counts: Counts }) {
  return <Row place={place} counts={{ ...counts, "/admin/health": useHealthCount() }} />;
}

function Row({ place, counts }: { place: AdminPlace; counts: Counts }) {
  const me = useAdminMe();
  const row = useRef<HTMLDivElement>(null);
  const reasons = useId();
  useOpenInView(row, place.item.href);
  if (!place.tabs || place.group.heading === null) return null;
  const name = `${place.group.heading}: pages`;
  return (
    <nav data-place={place.group.place} aria-label={name} className="mb-4">
      <ScrollRegion label={name} edgeCue="fade" className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div ref={row} className="flex w-max gap-2">
          {place.tabs.map((item) => {
            const on = item === place.item;
            const access = adminAccess(me, item.permission, item.action);
            if (item.hideUnlessAllowed && !access.allowed) return null;
            if (access.refused) {
              const why = `${reasons}-${item.href}`;
              return (
                <span key={item.href} className="contents">
                  <Tooltip content={access.reason} side="bottom" at="once" opensOnPress>
                    <button
                      type="button"
                      aria-disabled="true"
                      aria-current={on ? "page" : undefined}
                      aria-describedby={why}
                      className={`${PLACE_TAB} cursor-default gap-1.5 ${on ? PLACE_TAB_ON : "text-ink-faint! hover:border-line!"}`}
                    >
                      {words(item)}
                      <Lock aria-hidden className="size-3.5 shrink-0" />
                    </button>
                  </Tooltip>
                  <span hidden id={why}>
                    {access.reason}
                  </span>
                </span>
              );
            }
            const waiting = counts[item.href];
            return (
              <AheadLink
                key={item.href}
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={`${PLACE_TAB} ${on ? PLACE_TAB_ON : ""}`}
              >
                {words(item)}
                {waiting ? <TabCount value={waiting} /> : null}
              </AheadLink>
            );
          })}
        </div>
      </ScrollRegion>
    </nav>
  );
}

/** How many wait under a tab. The client console's own is in its shell, which holds that realm's session. */
function TabCount({ value }: { value: number }) {
  return (
    <span
      data-place="festival"
      className="ml-2 rounded-md bg-(--place-tint) px-1.5 text-meta font-semibold text-(--place) [[aria-current=page]>&]:bg-surface"
    >
      {value > 99 ? "99+" : value}
    </span>
  );
}
