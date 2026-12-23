import Link from "next/link";
import type { ReactNode } from "react";

import { SECONDARY_BUTTON_SM } from "@/components/ui";

/** The list `ActionRow`s sit in. Hairlines between rows only: the panel around them is the frame. */
export function ActionRows({ label, children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`@container ${className}`}>
      {/* The `wide` rows share these four columns, so each is as broad as its broadest chip, time or
          button on this list and no broader. */}
      <ul
        aria-label={label}
        className="divide-y divide-line @3xl:has-[>[data-wide]]:grid @3xl:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
      >
        {children}
      </ul>
    </div>
  );
}

const NARROW = {
  row: "flex flex-wrap items-center gap-x-3 gap-y-2",
  lead: "max-w-full shrink-0",
  words: "flex-1 basis-24",
  wordy: "flex-1 basis-72",
  when: "shrink-0",
  action: "shrink-0",
};
// Narrowest, a wrapping line: chip and time share the first, or the time goes under a long chip.
// From 28rem a grid, from 48rem the list's own columns; there the room between two of them belongs
// to the later one, so a list without chips or times has no hole where they would stand.
const WIDE = {
  row: "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 @md:grid @md:grid-cols-[minmax(0,1fr)_auto] @3xl:col-span-full @3xl:grid-cols-subgrid @3xl:gap-x-0",
  lead: "max-w-full shrink-0 @3xl:row-start-1 @3xl:pr-5",
  words: "order-1 basis-full @md:order-none @md:row-start-2 @3xl:col-start-2 @3xl:row-start-1",
  when: "shrink-0 @md:col-start-2 @md:row-start-1 @md:justify-self-end @3xl:col-start-3 @3xl:pl-5",
  action:
    "order-2 @md:order-none @md:col-start-2 @md:row-start-2 @md:justify-self-end @3xl:col-start-4 @3xl:row-start-1 @3xl:pl-5",
};

/**
 * ONE THING AND WHAT TO DO ABOUT IT: a chip or an agent's mark, the name, a line under it, and
 * one button. The rows of "Needs you", "Agents now" and every list of that shape.
 *
 * Text wraps and is never cut. On a narrow row the button moves under the text, so a Telugu name
 * and its button both stay whole at 320px. Columns of figures belong in a `DataTable`.
 *
 * `to` makes the WHOLE row the one link, named by its title; `action` is then a `RowActionFace`
 * or a state, never a second control.
 *
 * `wide` is for a list as broad as the page: chip, words, time and button each stand in a column
 * of their own. It measures the list, not the window: with less room the chip and the time share the
 * first line and the button sits beside the words, then under them.
 */
export function ActionRow({
  lead,
  title,
  status,
  detail,
  when,
  action,
  to,
  wide = false,
  wordy = false,
  className = "",
  "data-step": step,
}: {
  /** A `ResultChip`, `StatusPill` or `AgentMark`. */
  lead?: ReactNode;
  title: ReactNode;
  /** A state on the title's line, at its end: for a narrow list whose states are long words. */
  status?: ReactNode;
  detail?: ReactNode;
  /** When it happened, at the row's end. */
  when?: ReactNode;
  /** One button or link, or a state that stands where the button would. */
  action?: ReactNode;
  to?: string;
  wide?: boolean;
  /** The words run to a sentence: on a narrow list the buttons go under them, not beside. */
  wordy?: boolean;
  className?: string;
  "data-step"?: string;
}) {
  // The hover ground reaches past the words as a table row's does, and sits behind them.
  const pressable = to
    ? "group/row relative isolate before:pointer-events-none before:absolute before:-inset-x-3 before:inset-y-0 before:z-below before:rounded-md before:transition-colors before:duration-(--duration-fast) has-[a:hover]:before:bg-ink/[0.05] has-[a:active]:before:bg-ink/[0.08]"
    : "";
  const place = wide ? WIDE : NARROW;
  return (
    <li data-step={step} data-wide={wide || undefined} className={`py-3 first:pt-0 last:pb-0 ${place.row} ${pressable} ${className}`}>
      {lead ? <span className={`flex items-center ${place.lead}`}>{lead}</span> : null}
      <div className={`min-w-0 ${wordy && !wide ? NARROW.wordy : place.words}`}>
        <div className={`text-body font-semibold text-ink [overflow-wrap:anywhere] ${status ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1" : ""}`}>
          {to ? (
            <Link
              href={to}
              className="rounded-sm after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand"
            >
              {title}
            </Link>
          ) : (
            title
          )}
          {status}
        </div>
        {/* Under a state's chip the line needs room, or the chip's ground sits on its words. */}
        {detail ? <div className={`text-meta text-ink-muted [overflow-wrap:anywhere] ${status ? "mt-1.5" : ""}`}>{detail}</div> : null}
      </div>
      {when ? (
        <div className={`whitespace-nowrap text-meta tabular-nums text-ink-muted ${place.when}`}>{when}</div>
      ) : null}
      {action ? (
        <div className={`flex max-w-full flex-wrap items-center gap-2 ${place.action}`}>{action}</div>
      ) : null}
    </li>
  );
}

/**
 * What pressing a linked row does, drawn as the button it looks like. The row's own link covers
 * it, so it is not a second control for a keyboard or a screen reader to stop at.
 */
export function RowActionFace({ children }: { children: ReactNode }) {
  return <span className={`${SECONDARY_BUTTON_SM} pointer-events-none`}>{children}</span>;
}
