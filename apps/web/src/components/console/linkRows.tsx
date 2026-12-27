import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";

import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";
import type { Place } from "@/lib/places";
import { say } from "@/lib/words/say";

import { OPEN_ROW_QUIET } from "./openRowQuiet";
import { EVEN_ROWS } from "./rowValue";

/**
 * One white card of `LinkRow`s, with an optional quiet heading over it. `fold` is a `FoldSection` that
 * leads the card: a row that opens in place rather than on a page of its own.
 */
export function LinkRows({ heading, fold, children }: { heading?: string; fold?: ReactNode; children: ReactNode }) {
  return (
    <section>
      {heading ? <h2 className="mb-2 px-0.5 text-body font-semibold text-ink-muted">{heading}</h2> : null}
      {fold === undefined ? (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{children}</ul>
      ) : (
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          {fold}
          <ul data-fold-row className="divide-y divide-line overflow-hidden border-line bg-surface">
            {children}
          </ul>
        </FoldGroup>
      )}
    </section>
  );
}

/**
 * A row that opens a page: its icon on its place's colour, its name, what it holds now, and at its end
 * what is left to do or a tick. The same line as a folded `FoldSection`, whose rows open in place.
 *
 * The value is cut at the row's end rather than wrapped: the whole of it is on the page the row opens.
 * `chip` is for what waits on the reader; on a phone it takes the value's place.
 */
export function LinkRow({
  href,
  icon: Icon,
  place,
  title,
  value,
  chip,
  done = false,
}: {
  href: string;
  icon: ComponentType<{ className?: string }>;
  place: Place;
  title: string;
  value?: ReactNode;
  chip?: string;
  done?: boolean;
}) {
  return (
    <li data-place={place}>
      <Link
        href={href}
        className="flex min-h-14.5 items-center gap-x-3 px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
      >
        <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)">
          <Icon className="size-4.25" />
        </span>
        <span className="shrink-0 text-body font-semibold text-ink sm:min-w-44">{title}</span>
        <span className={`min-w-0 flex-1 truncate text-body text-ink-muted max-sm:text-right max-sm:text-meta ${chip ? "max-sm:invisible" : ""}`}>{value}</span>
        {chip ? (
          <span data-place="festival" className="shrink-0 rounded-[7px] bg-(--place-tint) px-2 py-0.5 text-meta font-semibold text-(--place)">
            {chip}
          </span>
        ) : null}
        {done ? <Check role="img" aria-label={say("Done")} className="size-4 shrink-0 text-brand" /> : null}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
      </Link>
    </li>
  );
}
