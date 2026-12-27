"use client";

import { useRef } from "react";

import { AheadLink } from "@/components/console/aheadLink";
import { PLACE_TAB, PLACE_TAB_ON } from "@/components/interior/tabs";
import { ScrollRegion } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { placeOf } from "@/lib/places";
import type { PlaceOnScreen } from "@/lib/placeTabs";
import { useOpenInView } from "@/lib/useOpenInView";
import { say, wordsMark } from "@/lib/words/say";

/** The same row while the session is checked: words, because there is no view-as to carry yet. */
export function PlaceTabsShape({ place }: { place: PlaceOnScreen }) {
  return (
    <div aria-hidden data-slot="tabs-shape" data-place={placeOf(place.home)} className="mb-4 flex gap-2 overflow-hidden">
      {place.tabs?.map((tab) => (
        <span key={tab.href} className={`${PLACE_TAB} ${tab.href === place.current ? PLACE_TAB_ON : ""}`}>
          {tab.label}
        </span>
      ))}
    </div>
  );
}

type Count = (href: string) => number | undefined;

/**
 * The screens of one menu entry, over the one that is open. Links in a `nav` and not a tablist: each
 * is a page of its own, with its own address, Back and data.
 */
export function PlaceTabs({ place, count = () => undefined }: { place: PlaceOnScreen; count?: Count }) {
  const { href } = useClientRealm();
  const row = useRef<HTMLDivElement>(null);
  useOpenInView(row, place.current);
  if (!place.tabs) return null;
  return (
    <nav {...wordsMark()} data-place={placeOf(place.home)} aria-label={say("{heading}: pages", { heading: place.heading })} className="mb-4">
      <ScrollRegion label={say("{heading}: pages", { heading: place.heading })} edgeCue="fade" className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div ref={row} className="flex w-max gap-2">
          {place.tabs.map((tab) => {
            const on = tab.href === place.current;
            const waiting = count(tab.href);
            return (
              <AheadLink
                key={tab.href}
                href={href(tab.href)}
                aria-current={on ? "page" : undefined}
                className={`${PLACE_TAB} ${on ? PLACE_TAB_ON : ""}`}
              >
                {tab.label}
                {waiting ? <TabCount value={waiting} /> : null}
              </AheadLink>
            );
          })}
        </div>
      </ScrollRegion>
    </nav>
  );
}

/** How many wait under a tab. */
export function TabCount({ value }: { value: number }) {
  return (
    <span data-place="festival" className="ml-2 rounded-md bg-(--place-tint) px-1.5 text-meta font-semibold text-(--place) [[aria-current=page]>&]:bg-surface [[aria-selected=true]>&]:bg-surface">
      {value > 99 ? "99+" : value}
    </span>
  );
}
