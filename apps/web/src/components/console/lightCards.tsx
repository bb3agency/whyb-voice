/**
 * THE PICTURED CARDS INSIDE A SECTION (founder, 31 Dec 2026 and 1 Jan 2027): what matters first
 * stands on white tiles over a band of light, and the rest on cards of a place's own tint. A card's
 * mark and name are in its colour; the words under them are not, so they read in both palettes.
 */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { lightGround, type LightName } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";

/** The cards' colours in turn: neighbours differ, and a colour says nothing about what is on it. */
const TURNS: readonly Place[] = ["evening", "sunrise", "sea", "rose", "festival", "garden"];
export const turnOf = (at: number): Place => TURNS[at % TURNS.length]!;

/** The light the white tiles stand on. `className` says how they share its width. */
export function LightBand({ light, className = "", children }: { light: LightName; className?: string; children: ReactNode }) {
  return (
    <div style={lightGround(light)} className={`grid grid-cols-1 gap-2 rounded-[1.375rem] p-2 sm:p-2.5 ${className}`}>
      {children}
    </div>
  );
}

export function LightTile({ id, className = "", children }: { id?: string; className?: string; children: ReactNode }) {
  return <div id={id} className={`flex min-w-0 scroll-mt-24 flex-col rounded-[0.9375rem] bg-surface px-4 py-3.5 sm:px-4.5 sm:py-4 ${className}`}>{children}</div>;
}

/** What a tile says in one look, and the line under it. */
export function TileFigure({ under, children }: { under?: ReactNode; children: ReactNode }) {
  return (
    <>
      <p className="mt-3 text-figure text-ink tabular-nums [overflow-wrap:anywhere]">{children}</p>
      {under ? <p className="text-body text-ink-muted">{under}</p> : null}
    </>
  );
}

/** A card's mark and its name, in its place's colour. */
export function CardName({
  icon: Icon,
  place,
  tinted = false,
  heading: Heading = "h3",
  info,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  /** On a card of the same tint, where the mark's own ground is white. */
  tinted?: boolean;
  heading?: "h2" | "h3" | "h4";
  info?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-place={place} className="flex min-w-0 items-center gap-2.5 text-(--place)">
      <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-[0.5625rem] ${tinted ? "bg-surface" : "bg-(--place-tint)"}`}>
        <Icon className="size-4.5" />
      </span>
      <Heading className="min-w-0 text-body font-semibold [overflow-wrap:anywhere]">{children}</Heading>
      {info}
    </div>
  );
}

/** A card of its place's tint, under its own name. */
export function TintCard({
  icon,
  place,
  title,
  heading = "h3",
  end,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  title: string;
  heading?: "h3" | "h4";
  /** At the end of its name's line. */
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} data-place={place} className="flex min-w-0 flex-col rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5">
      <div className="flex items-center justify-between gap-3">
        <CardName icon={icon} place={place} tinted heading={heading}>
          {title}
        </CardName>
        {end}
      </div>
      {children}
    </section>
  );
}
