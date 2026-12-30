import type { ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { StatusPill } from "@/components/console/statusPill";
import type { NoticeTone } from "@/components/ui";

/** Lines the values of a `FoldGroup rows` up with those of `LinkRow`, past the longest name. */
export const EVEN_ROWS = "sm:[&>[data-fold-row]>div>h2]:min-w-55";

/** Round a `FoldGroup rows` with no tabs over it for Open all to stand level with: it goes under the rows. */
export const OPEN_ALL_UNDER =
  "[&>div>button]:static! [&>div>button]:order-last [&>div>button]:mt-3 [&>div>button]:self-end";

/**
 * What a folded row holds now, and at its end the state that waits on the reader or stops something.
 *
 * Not the row's own `aside`: that is amber whatever it says and is not drawn on a phone, where a
 * limit that is reached or a payment that failed has to stay in sight too. On a phone the state
 * takes the value's place, as it does in `LinkRow`.
 */
export function RowValue({
  chip,
  tone = "warn",
  children,
}: {
  chip?: string | null;
  tone?: NoticeTone;
  children?: ReactNode;
}) {
  return (
    <span data-chip={chip ? "" : undefined} className="flex min-w-0 items-center gap-3">
      <span className={`min-w-0 flex-1 truncate max-sm:text-right max-sm:text-meta ${chip ? "w-0 max-sm:hidden" : ""}`}>
        {children}
      </span>
      {chip ? (
        // On a phone a long state takes two lines, and an open row says it in full underneath.
        <StatusPill
          tone={tone}
          className="ml-auto max-sm:min-w-0 max-sm:shrink! max-sm:whitespace-normal! max-sm:in-[div:has(>h2_[aria-expanded=true])]:hidden"
        >
          {chip}
        </StatusPill>
      ) : null}
    </span>
  );
}

/** A figure with its sign, its unit and the comma after it. */
const FIGURE = /([+\-\u2212]?₹?\d[\d,.:]*(?:%|am\b|pm\b)?,?)/;

/**
 * Words cut short on one line, whose figures are shown whole or not at all: "Missed 107" cut inside
 * the figure reads "Missed 1…". The ellipsis drops an inline block as one piece.
 */
export function WholeFigures({ children }: { children: string }) {
  return children.split(FIGURE).map((piece, at) =>
    at % 2 === 1 ? (
      <span key={at} className="inline-block">
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

/** What stands in an open row: a panel without its box, since the row is one, so that a table or a
 *  headed part inside draws no second frame. */
export function RowBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <Panel className={`rounded-none! border-0! bg-transparent! p-0! ${className}`}>{children}</Panel>;
}
