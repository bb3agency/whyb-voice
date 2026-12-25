import type { ComponentType } from "react";

import { lightGround } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";

type Icon = ComponentType<{ className?: string }>;

/** A part of a console as a page's top shows it: its colour and its own icon from the menu. */
export type PlaceBadge = { place: Place; icon: Icon };

/**
 * An icon of the menu on its part's colour. Pulled out on both sides, so its middle stays on the
 * closed rail's centre line and its words start where the words of a plain row do.
 *
 * Reads the colour from the `data-place` round it; `quiet` is an entry this person may not open.
 */
export function PlaceIcon({ icon: Icon, active = false, quiet = false }: { icon: Icon; active?: boolean; quiet?: boolean }) {
  return (
    <span
      aria-hidden
      className={`-mx-[5px] -my-[3px] flex size-[26px] shrink-0 items-center justify-center rounded-lg ${
        quiet ? "text-ink-faint" : `text-(--place) ${active ? "bg-surface" : "bg-(--place-tint)"}`
      }`}
    >
      <Icon className="size-[15px] shrink-0" />
    </span>
  );
}

/** The part a page belongs to, beside its title: its icon on white, on its light. */
export function PlaceTile({ place, icon: Icon }: PlaceBadge) {
  return (
    <span
      aria-hidden
      data-place={place}
      data-slot="place-tile"
      className="mt-0.5 flex size-12 shrink-0 items-center justify-center rounded-2xl rounded-br-[4px] text-(--place) print:hidden sm:size-[52px]"
      style={lightGround(place)}
    >
      <span className="flex size-[30px] items-center justify-center rounded-[9px] rounded-br-[2px] bg-surface">
        <Icon className="size-[17px]" />
      </span>
    </span>
  );
}
