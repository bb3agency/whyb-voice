"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";

const BAR = "block rounded bg-ink/[0.06] animate-pulse motion-reduce:animate-none dark:bg-white/10";
const NAMES = ["w-40", "w-52", "w-36", "w-48", "w-44"];

/** Said once for a page of shapes: the others leave their `label` out. */
function Announce({ label }: { label?: string }) {
  if (!label) return null;
  return (
    <span role="status" className="sr-only">
      {label}
    </span>
  );
}

/**
 * A table on its way, at the height it is about to have: `DataTable`'s head and its rows, or on a
 * phone the two lines each row folds to. For a list whose length is known in advance or
 * nearly so; a panel of words waits as `Skeleton`.
 */
export function WaitingTable({
  rows = 6,
  columns = 4,
  head = true,
  tall = false,
  label,
}: {
  rows?: number;
  columns?: number;
  /** False for a plain list of rows with no column names. */
  head?: boolean;
  /** Rows of three lines each, the same on a phone: a table that scrolls sideways there. */
  tall?: boolean;
  label?: string;
}) {
  return (
    <div data-waiting>
      <Announce label={label} />
      <div aria-hidden className="divide-y divide-line">
        {head ? (
          <div className="flex h-9 items-center gap-6 px-3 max-sm:hidden">
            {Array.from({ length: columns }, (_, column) => (
              <span key={column} className="flex-1">
                <span className={clsx(BAR, "h-3 w-16 max-w-full")} />
              </span>
            ))}
          </div>
        ) : null}
        {Array.from({ length: rows }, (_, row) => (
          <div
            key={row}
            className={clsx(
              "flex flex-col justify-center gap-2 sm:flex-row sm:items-center sm:gap-6 sm:px-3",
              tall ? "h-22" : "h-[4.75rem] sm:h-12",
            )}
          >
            {Array.from({ length: columns }, (_, column) => (
              <span key={column} className={clsx("min-w-0 sm:flex-1", column > 1 && "max-sm:hidden")}>
                <span className={clsx(BAR, "h-4 max-w-full", column === 0 ? NAMES[row % NAMES.length] : "w-20")} />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A row of figures on its way, two to a line on a phone as `MetricRow` stands them. */
export function WaitingFigures({ count = 4, label }: { count?: number; label?: string }) {
  return (
    <div data-waiting>
      <Announce label={label} />
      <div aria-hidden className="grid grid-cols-2 gap-x-6 gap-y-5 sm:flex">
        {Array.from({ length: count }, (_, figure) => (
          <span key={figure} className="space-y-2 sm:flex-1">
            <span className={clsx(BAR, "h-3.5 w-24 max-w-full")} />
            <span className={clsx(BAR, "h-7 w-16")} />
            <span className={clsx(BAR, "h-3.5 w-28 max-w-full")} />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Holds, while what is in it loads, the height it had the last time it was read in this browser, so
 * a list of unknown length does not push the page down when it arrives. It loads as long as a
 * `Skeleton`, `WaitingTable` or `WaitingFigures` stands in it. The first visit has only their shape.
 *
 * `name` is one per place, not per record. Stops measuring once the reader has pressed something
 * inside: a fold they opened is not the height the next visit starts with.
 */
export function KeepRoom({ name, className, children }: { name: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const key = () => `whyb.room.${name}.${window.innerWidth < 640 ? "phone" : window.innerWidth < 1024 ? "tablet" : "desk"}`;
    const look = () => {
      try {
        if (el.querySelector("[data-waiting]")) {
          el.style.minHeight = `${Number(window.localStorage.getItem(key())) || 0}px`;
        } else {
          el.style.minHeight = "";
          window.localStorage.setItem(key(), String(el.offsetHeight));
        }
      } catch {
        // Storage refused: the shape's own height stands.
      }
    };
    look();
    const size = new ResizeObserver(look);
    size.observe(el);
    const content = new MutationObserver(look);
    content.observe(el, { childList: true, subtree: true });
    const stop = () => {
      size.disconnect();
      content.disconnect();
      el.style.minHeight = "";
    };
    el.addEventListener("click", stop, { once: true });
    return () => {
      stop();
      el.removeEventListener("click", stop);
    };
  }, [name]);
  return (
    <div ref={box} className={clsx("grid grid-cols-[minmax(0,1fr)] empty:hidden", className)}>
      {children}
    </div>
  );
}
