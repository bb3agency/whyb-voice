import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { CardName } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import type { Place } from "@/lib/places";

/** Rows on a card of a place's tint, where the page's own hairline would be a second colour. */
export const TINT_ROWS = "divide-y divide-ink/10";
/** The foot of a card: its buttons stand level with its neighbours'. */
export const CARD_END = "mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-4";

/** A white card beside the tinted ones. */
export const WHITE_CARD = "flex min-w-0 scroll-mt-24 flex-col rounded-[1.125rem] border border-line bg-surface p-4 sm:p-4.5";

/** A part of the page: its name, one line of what it is, and what stands at its end. */
export function PartHead({ id, title, children, end }: { id?: string; title: string; children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="mb-3 mt-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 sm:mt-8">
      <div className="min-w-0">
        <h2 id={id} className="scroll-mt-24 text-heading text-ink">
          {title}
        </h2>
        {children ? <p className="text-body text-ink-muted">{children}</p> : null}
      </div>
      {end}
    </div>
  );
}

/** The way on from a card. */
export function GoOn({ href, label, children }: { href: string; label?: string; children: ReactNode }) {
  return (
    <Link href={href} aria-label={label} className={TEXT_ACTION}>
      {children}
      <ChevronRight aria-hidden className="size-4 shrink-0" />
    </Link>
  );
}

/** A white card under its own coloured name. */
export function WhiteCard({
  id,
  icon,
  place,
  title,
  end,
  children,
}: {
  id?: string;
  icon: LucideIcon;
  place: Place;
  title: string;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className={WHITE_CARD}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <CardName icon={icon} place={place}>
          {title}
        </CardName>
        {end}
      </div>
      {children}
    </section>
  );
}

/** A figure and its words, or a short fact, in a rounded label. */
export function Figure({ count, tinted = false, children }: { count?: string; tinted?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-meta text-ink ${tinted ? "bg-(--place-tint)" : "bg-surface-muted"}`}>
      {count ? <b className="font-semibold tabular-nums">{count}</b> : null}{" "}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}
