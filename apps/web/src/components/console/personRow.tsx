"use client";

/**
 * ONE SHAPE FOR A PERSON IN A PHONE'S LIST (founder, 26 Dec 2026: Calls, Leads and Call-backs looked
 * uneven). Every row is the same height and has the same places: a tile that says how it stands by its
 * colour (Calls has none: its room goes to the number and the result), then who and when on one line, then
 * what came of it on the next. One control ends the row, at the
 * same place in each (`SwipeActions` draws it). What does not fit is on the record's own page, one press
 * away, so a long name or a business's own long wording is cut and never makes a row taller.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { RESULT_CHIP } from "@/components/console/resultChip";
import { formatIST } from "@/components/ui";
import type { ResultFamily } from "@/lib/resultTone";
import { shortWhen } from "@/lib/shortWhen";
import { pageMemory } from "@/lib/pageMemory";

/** The name: the row's one link or button, whose press reaches over the whole row. */
export const PERSON_NAME =
  "block min-w-0 truncate rounded-sm text-left text-body font-semibold text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand";

export function PersonRow({
  tile,
  name,
  when,
  side,
  children,
}: {
  tile?: ReactNode;
  name: ReactNode;
  /** An instant, said short; or words for what has none ("Now"). */
  when: { at: string | null } | { words: string };
  /** A small figure under the time: the call's length, the hour of a day already named. */
  side?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative isolate flex min-h-17 min-w-0 items-center gap-3 py-2.5 pl-(--panel-x,1rem) pr-2">
      {tile}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 flex-1">{name}</span>
          <span className="shrink-0 text-meta tabular-nums text-ink-muted">
            {"words" in when ? (
              when.words
            ) : when.at ? (
              <time dateTime={when.at} title={formatIST(when.at)}>
                <span aria-hidden>{shortWhen(when.at)}</span>
                <span className="sr-only">{formatIST(when.at)}</span>
              </time>
            ) : null}
          </span>
        </span>
        <span className="mt-0.5 flex h-6 items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">{children}</span>
          {side ? <span className="shrink-0 text-meta tabular-nums text-ink-muted">{side}</span> : null}
        </span>
      </span>
    </div>
  );
}

/** The tile that opens a row, on the ground of what came of it. The words beside it say the same. */
export function PersonTile({ family, live = false, children }: { family: ResultFamily; live?: boolean; children: ReactNode }) {
  return (
    <span
      className={`flex size-10 shrink-0 items-center justify-center rounded-[11px] text-meta font-semibold ${live ? "bg-brand-soft text-brand-strong" : RESULT_CHIP[family]}`}
    >
      {children}
    </span>
  );
}

/** Where a row has no control, its text still ends where its neighbours' does. */
export const NO_CONTROL = <span aria-hidden className="mr-(--panel-x,1rem) w-11 shrink-0" />;

const SWIPED_KEY = "whyb:calls-swiped";
/** Further than a tap wanders: the row was pulled. */
const SWIPED_PX = 40;

/**
 * The rows, and over them how to use them until somebody has: a pull is not to be seen, so it is said.
 * Once this browser has pulled one row, in any of the lists, the line goes for good.
 */
export function PersonList({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  const from = useRef<number | null>(null);
  // True until the browser is asked, so the line never flashes at somebody who knows.
  const [known, setKnown] = useState(true);
  useEffect(() => setKnown(pageMemory.getItem(SWIPED_KEY) === "1"), []);
  const learned = useCallback(() => {
    setKnown(true);
    pageMemory.setItem(SWIPED_KEY, "1");
  }, []);
  return (
    <>
      {known ? null : (
        <p className="hidden border-t border-line bg-surface-muted px-(--panel-x,1rem) py-2 text-meta text-ink-muted touch:block">{hint}</p>
      )}
      <ul
        aria-label={label}
        onTouchStart={(event) => {
          from.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          const to = event.changedTouches[0]?.clientX;
          if (from.current !== null && to !== undefined && Math.abs(to - from.current) > SWIPED_PX) learned();
        }}
        className="divide-y divide-line border-t border-line"
      >
        {children}
      </ul>
    </>
  );
}
