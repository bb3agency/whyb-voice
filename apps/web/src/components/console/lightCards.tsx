/**
 * THE PICTURED CARDS INSIDE A SECTION (founder, 31 Dec 2026 and 1 Jan 2027): what matters first
 * stands on white tiles over a band of light, and the rest on cards of a place's own tint. A card's
 * mark and name are in its colour; the words under them are not, so they read in both palettes.
 */
import type { ComponentType, ReactNode } from "react";

import { lightGround, type LightName } from "@/lib/light/palettes";
import type { Place } from "@/lib/places";

/** The cards' colours in turn: neighbours differ, and a colour says nothing about what is on it. */
const TURNS: readonly Place[] = ["evening", "sunrise", "sea", "rose", "festival", "garden"];
export const turnOf = (at: number): Place => TURNS[at % TURNS.length]!;

/** One of our line icons, or a service's own mark drawn at the size it is given. */
export type CardIcon = ComponentType<{ className?: string }>;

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
  icon: CardIcon;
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

/** A card of its place's tint, under its own name; `plain` is the white one, for a wide picture that
 *  has colours of its own. */
export function TintCard({
  icon,
  place,
  title,
  heading = "h3",
  info,
  end,
  endUnder = false,
  plain = false,
  className = "",
  children,
}: {
  icon: CardIcon;
  place: Place;
  title: string;
  heading?: "h3" | "h4";
  /** An (i) after its name. */
  info?: ReactNode;
  /** At the end of its name's line, or under it where the line has no room for both. */
  end?: ReactNode;
  /** The name is never broken to make room: for a switch, which then stands under it on a phone. */
  endUnder?: boolean;
  plain?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-place={place}
      className={`flex min-w-0 flex-col rounded-[1.125rem] p-4 sm:p-4.5 ${plain ? "border border-line bg-surface" : "bg-(--place-tint)"} ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5">
        <div className={`min-w-0 ${endUnder ? "flex-auto" : "flex-1 basis-28"}`}>
          <CardName icon={icon} place={place} tinted={!plain} heading={heading} info={info}>
            {title}
          </CardName>
        </div>
        {end}
      </div>
      {children}
    </section>
  );
}

/** A white card under its own name, for what is read and not pressed, and for long lists. */
export function PlainCard({
  icon,
  place,
  title,
  heading = "h2",
  end,
  className = "",
  children,
}: {
  icon: CardIcon;
  place: Place;
  title: string;
  heading?: "h2" | "h3";
  end?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col rounded-[1.125rem] border border-line bg-surface p-4 sm:p-4.5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-28">
          <CardName icon={icon} place={place} heading={heading}>
            {title}
          </CardName>
        </div>
        {end}
      </div>
      {children}
    </section>
  );
}
