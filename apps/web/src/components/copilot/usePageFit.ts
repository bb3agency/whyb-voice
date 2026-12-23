import { useLayoutEffect, useState, type RefObject } from "react";

import { MAIN_CONTENT_ID } from "@/components/ui";

/**
 * How tall a conversation laid into the page may be, so that its ask box ends at the foot of the
 * screen: what is left of the shell's scrolling `<main>` under the page's title, tabs and strips.
 *
 * Measured rather than written as `100dvh` less a number: the part above it is 170px on one screen
 * and 400px on another, and grows whenever a strip appears. `null` until there is a layout to
 * measure; the frame's own height stands meanwhile, and its minimum always wins.
 */
export function usePageFit(panel: RefObject<HTMLElement | null>, active: boolean): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const main = document.getElementById(MAIN_CONTENT_ID);
    if (!active || main === null || typeof ResizeObserver === "undefined") return undefined;
    const measure = (): void => {
      const own = panel.current;
      if (own === null || own.offsetParent === null || main.clientHeight === 0) return;
      const above = own.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      // The panel's own margin takes the page's foot back on a phone (`panelFrame`).
      const foot =
        (Number.parseFloat(getComputedStyle(main).paddingBottom) || 0) +
        (Number.parseFloat(getComputedStyle(own).marginBottom) || 0);
      setHeight(Math.floor(main.clientHeight - above - foot));
    };
    measure();
    // `<main>` changes with the window and the strips over it, its content with whatever stands
    // above the panel.
    const watch = new ResizeObserver(measure);
    watch.observe(main);
    for (const child of Array.from(main.children)) watch.observe(child);
    return () => watch.disconnect();
  }, [active, panel]);

  return height;
}
