"use client";

import { useEffect, type RefObject } from "react";

/** Room kept beside the open tab: the faded edge of `scroll-fade-x` (24px) and a little more. */
const ROOM = 32;

/**
 * Brings the open tab of a sideways row into view, when the page opens on it and whenever
 * `open` changes. `list` is the row itself, inside its `ScrollRegion`; the open one
 * is found by `aria-selected` or `aria-current`, which a tab or a link already carries.
 *
 * The row alone is scrolled: `scrollIntoView` would move the page as well.
 */
export function useOpenInView(list: RefObject<HTMLElement | null>, open: string): void {
  useEffect(() => {
    const row = list.current;
    const bring = () => {
      const tab = row?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current]');
      const region = row?.closest<HTMLElement>('[role="region"]');
      if (!tab || !region) return;
      const box = region.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      const end = box.left + region.clientWidth;
      // At the row's own start or end the browser stops the scroll, and there nothing is faded.
      if (at.left < box.left + ROOM) region.scrollLeft = Math.max(0, region.scrollLeft - (box.left + ROOM - at.left));
      else if (at.right > end - ROOM) region.scrollLeft += at.right - end + ROOM;
    };
    bring();
    // Measured again whenever the row changes width (the web font arriving, a badge appearing
    // once its count is read), or the open tab can end up half off the row.
    if (typeof ResizeObserver === "undefined" || !row) return;
    const watch = new ResizeObserver(bring);
    watch.observe(row);
    return () => watch.disconnect();
  }, [list, open]);
}
