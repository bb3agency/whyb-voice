/**
 * SETTINGS AS PICTURED CARDS (founder, 1 Jan 2027). A `PageCard` opens the page it names and shows what
 * that page holds now; what is changed on Settings itself stands on a `TintCard`. Every figure is a
 * read's own: one on its way is a grey bar, and one that failed says so.
 */
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";

import { CardName } from "@/components/console/lightCards";
import type { Place } from "@/lib/places";

import { NOT_LOADED } from "../campaigns/FoldSection";

/** An icon as the menu's list types it, which is a lucide icon everywhere but for Pip's own mark. */
export type MenuIcon = ComponentType<{ className?: string }>;

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

export function CardGroup({ heading, className, children }: { heading: string; className: string; children: ReactNode }) {
  return (
    // Without a card in it (somebody who may change nothing here) its heading goes too.
    <section aria-label={heading} className="not-has-[[data-place]]:hidden">
      <h2 className="mb-3 text-heading text-ink">{heading}</h2>
      <div className={`grid gap-3.5 ${className}`}>{children}</div>
    </section>
  );
}

/** A card of its place's tint that opens a page of its own. */
export function PageCard({
  href,
  icon,
  place,
  title,
  className = "",
  children,
}: {
  href: string;
  icon: MenuIcon;
  place: Place;
  title: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      data-place={place}
      className={`group flex min-w-0 flex-col rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5 ${FOCUS} focus-visible:ring-offset-2 ${className}`}
    >
      {/* Two of these share a phone's width: a name too long for its half goes under the mark. */}
      <span className="flex items-start justify-between gap-2 [&_h3]:[overflow-wrap:break-word] [&>div]:flex-wrap">
        <CardName icon={icon as LucideIcon} place={place} tinted>
          {title}
        </CardName>
        <ChevronRight aria-hidden className="mt-1.75 size-4.5 shrink-0 text-ink-muted transition-transform duration-(--duration-fast) group-hover:translate-x-0.5" />
      </span>
      {children}
    </Link>
  );
}

/** What a card holds now, large, and the line under it. */
export function CardFigure({ under, children }: { under?: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className="mt-3 block text-title text-ink tabular-nums [overflow-wrap:anywhere]">{children}</span>
      {under ? <span className="mt-0.5 block text-meta text-ink-muted">{under}</span> : null}
    </>
  );
}

/** In a figure's place while its read is on the way, or when it failed. A refused read shows neither. */
export function CardWaits({ read }: { read: { isPending: boolean; isError: boolean; error: unknown } }) {
  if (read.isPending) {
    return <span aria-hidden className="mt-4 block h-5 w-2/3 animate-pulse rounded bg-ink/[0.07] motion-reduce:animate-none" />;
  }
  return read.isError && !isRefusal(read.error) ? <span className="mt-3 block text-body text-ink-muted">{NOT_LOADED()}</span> : null;
}

/** Around a switch: its words first and the switch at the card's edge. */
export const SWITCH_AT_THE_END = "[&_label]:flex-row-reverse [&_label]:justify-between";

export function isRefusal(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 403;
}

/** What stands at a card's foot, level with its neighbours'. */
export function CardFoot({ children }: { children: ReactNode }) {
  return <div className="mt-auto pt-3.5">{children}</div>;
}

/** A paper: white, its corner folded, with how it stands at its foot. */
export function PaperCard({
  href,
  icon: Icon,
  title,
  about,
  state,
  className = "",
}: {
  href: string;
  icon: MenuIcon;
  title: string;
  about: string;
  state?: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      data-place="green"
      className={`relative flex min-w-0 flex-col rounded-[0.75rem] rounded-tr-none border border-line bg-surface p-3.5 [clip-path:polygon(0_0,calc(100%-1.25rem)_0,100%_1.25rem,100%_100%,0_100%)] after:absolute after:-right-px after:-top-px after:size-5.5 after:rounded-bl-md after:bg-line after:content-[''] hover:bg-ink/[0.02] sm:p-4 ${FOCUS} focus-visible:ring-inset ${className}`}
    >
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
        <Icon className="size-4.5" />
      </span>
      <h3 className="mt-3 text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
      <span className="mt-0.5 block text-meta text-ink-muted">{about}</span>
      {state ? <span className="mt-auto block pt-3">{state}</span> : null}
    </Link>
  );
}
