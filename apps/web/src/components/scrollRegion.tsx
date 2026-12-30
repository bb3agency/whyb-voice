"use client";

import clsx from "clsx";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Under this much of the next box, all of it is inside the fade: 1.5rem, and the box's own padding. */
const NEXT_SHOWS_PX = 34;

/**
 * A row cut just past one of its boxes ends cleanly there, and nothing says more follow: at 390px a
 * campaign's tabs seemed to stop at Script. Such a row is marked `data-snug` and its boxes stand a
 * little closer (`group-data-snug/row`), which brings the next one's first letters in. Measured
 * unmarked each time, so the mark cannot undo its own reason.
 */
export function cueNext(row: HTMLElement): void {
  row.removeAttribute("data-snug");
  if (row.scrollWidth <= row.clientWidth + 1) return;
  const start = row.getBoundingClientRect().left - row.scrollLeft;
  for (const box of row.querySelectorAll("a, button")) {
    const { left, right } = box.getBoundingClientRect();
    if (right - start <= row.clientWidth + 1) continue;
    row.toggleAttribute("data-snug", row.clientWidth - (left - start) < NEXT_SHOWS_PX);
    return;
  }
}

/**
 * A container that scrolls sideways, and can therefore be scrolled by a keyboard.
 *
 * There is no key that scrolls a non-focusable `<div>`. A wide table inside a bare
 * `overflow-x-auto` div is content a keyboard-only user simply cannot read the right-hand
 * side of — on the credit ledger and the invoice that is the money columns, on the leads
 * table it is whatever the column chooser put on the right. That is axe's
 * `scrollable-region-focusable` rule, and the WAI technique behind it is to make the
 * container focusable and name it (`role="region"` + `aria-label`), which also gives a
 * screen-reader user a landmark to jump to rather than a wall of cells.
 *
 * This shape was argued once, at `lib/legal/document.tsx`, and then not used by the
 * seventeen other scroll containers in the product. Hoisted here and every one of them
 * moved onto it in the same change — including `document.tsx`, which now imports it
 * rather than keeping the original.
 *
 * `label` is REQUIRED and unnamed regions are not offered: a `region` role with no
 * accessible name is not exposed as a landmark at all, so an optional label would let a
 * caller opt into a focus stop that buys a screen-reader user nothing.
 *
 * Note this cannot be guarded by the a11y sweep: jsdom implements no layout, so axe can
 * never determine that a container IS scrollable and `scrollable-region-focusable` never
 * fires there. `tests/responsive.test.ts` checks it from the class strings instead, which
 * is a check that can actually fail.
 *
 * The edge shadow (`scroll-shadow-x`, globals.css) is on by default: on a phone, where a
 * swipe is the only way to find a column past the right edge, a table cut cleanly at a
 * column boundary reads as complete. The shadow shows only on a side with more to scroll,
 * so a table that fits shows none. `edgeCue="fade"` thins the content out instead, for a row of
 * tabs or pills, on which a shadow reads as a smudge. `edgeCue={false}` is for a region drawn on a ground
 * other than `--surface`, where the shadow's cover gradient would show as a pale band.
 */
export function ScrollRegion({
  label,
  className,
  style,
  edgeCue = true,
  children,
}: {
  label: string;
  className?: string;
  style?: CSSProperties;
  edgeCue?: boolean | "fade";
  children: ReactNode;
}) {
  // A stop for Tab only while there is something to scroll: a table that fits is one more
  // press with nothing to do. A stop until it is measured, so what the server drew can be
  // scrolled from the keyboard before the page has woken up.
  const region = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(true);
  useEffect(() => {
    const element = region.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setScrolls(element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1);
      if (edgeCue === "fade") cueNext(element);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    for (const child of element.children) watch.observe(child);
    return () => watch.disconnect();
  });
  return (
    <div
      ref={region}
      role="region"
      aria-label={label}
      className={clsx(
        "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-strong",
        edgeCue === "fade" ? "group/row scroll-fade-x" : edgeCue && "scroll-shadow-x",
        className,
      )}
      style={style}
      // A browser counts a link cut in half by the edge as in view and leaves it there. Only for
      // the keyboard: a link that moved under a mouse press would lose its click.
      onFocus={(event) => {
        if (event.target !== event.currentTarget && event.target.matches(":is(a, button):focus-visible")) {
          event.target.scrollIntoView?.({ inline: "nearest", block: "nearest" });
        }
      }}
      // The one place a non-interactive element must take focus — see above. The lint
      // rule's default allowed-roles list knows only `tabpanel` and predates the WAI
      // guidance for scrollable regions. Waived HERE, once, which is the point of the
      // component: seventeen call sites no longer each need their own waiver.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
      tabIndex={scrolls ? 0 : undefined}
    >
      {children}
    </div>
  );
}
