import { useLayoutEffect, useState, type CSSProperties } from "react";

import { useKeyboardFit } from "./useKeyboardFit";

/** Marks the shell's bars: `top` over every screen, `foot` at the bottom of a client's phone. */
export const SHELL_BAR_ATTR = "data-shell-bar";

/** Tailwind's `sm`: under it the panel is as wide as the screen, so it would cover both bars. */
const PHONE = "(max-width: 639.98px)";

type Bars = { top: number; foot: number };

/** What the bars take from the top and the bottom of the window. One that is not drawn takes nothing. */
function measure(): Bars {
  const at = (which: string) => {
    const box = document.querySelector(`[${SHELL_BAR_ATTR}="${which}"]`)?.getBoundingClientRect();
    return box !== undefined && box.height > 0 ? box : null;
  };
  const top = at("top");
  const foot = at("foot");
  return {
    top: top === null ? 0 : Math.max(0, top.bottom),
    foot: foot === null ? 0 : Math.max(0, window.innerHeight - foot.top),
  };
}

/** The bars' room on a phone, or null on a wider screen, where the panel stands beside the page. */
function useShellBars(active: boolean): Bars | null {
  const [bars, setBars] = useState<Bars | null>(null);
  // Before the first paint, so the panel never flashes over the bars.
  useLayoutEffect(() => {
    if (!active) return undefined;
    const update = (): void => {
      const next = window.matchMedia?.(PHONE).matches ? measure() : null;
      setBars((held) => (held?.top === next?.top && held?.foot === next?.foot ? held : next));
    };
    update();
    window.addEventListener("resize", update);
    // A notice over the page moves the top bar without resizing the window; it takes its height
    // from the page, so the page is watched with the bars.
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    document.querySelectorAll(`[${SHELL_BAR_ATTR}], #main-content`).forEach((el) => watch?.observe(el));
    return () => {
      window.removeEventListener("resize", update);
      watch?.disconnect();
    };
  }, [active]);
  return active ? bars : null;
}

/**
 * Where a side panel stands: on a phone between the shell's two bars, so the way to every other
 * screen stays in reach (founder, 26 Dec 2026), and above an open keyboard. The bars are measured
 * rather than assumed: a notice moves the top one, larger words make them taller, and the bottom one
 * is not on every page.
 */
export function useSheetFit(active: boolean): CSSProperties | undefined {
  const keyboard = useKeyboardFit(active);
  const bars = useShellBars(active);
  if (bars === null) return keyboard;
  if (keyboard === undefined) {
    // The bar at the foot already keeps clear of the home indicator.
    return { top: bars.top, bottom: bars.foot, height: "auto", ...(bars.foot > 0 ? { paddingBottom: 0 } : {}) };
  }
  // The keyboard covers the bar at the foot, so the panel ends where the keys begin.
  const seenFrom = Number(keyboard.top ?? 0);
  const top = Math.max(bars.top, seenFrom);
  return { top, bottom: "auto", height: Math.max(0, seenFrom + Number(keyboard.height ?? 0) - top) };
}
