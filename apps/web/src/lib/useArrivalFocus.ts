import { useCallback, useEffect, useRef } from "react";

/** How long a save may take to redraw the screen (its records are read again first). */
const WAIT_MS = 10_000;

/** How long after a redraw focus is still watched, for what closes without one. */
const LOOK_MS = 50;
const LOOKS = 12;

/** Focus on nothing, or only parked: on a drawer's own panel, or where `MainFocus` rested it. */
export function isLost(at: Element | null): boolean {
  return at === null || at === document.body || at.matches('[data-focus-rest], [role="dialog"][tabindex="-1"]');
}

/**
 * Where the reader stands after a save takes its own form off the screen. The pressed button
 * goes with the form and focus falls to the page's body, so a keyboard starts again from the
 * top, a screen reader hears nothing, and a phone is left looking at whatever slid up.
 *
 * Put `ref` on the heading of what comes instead (with `tabIndex={-1}`) and call `arrive()`
 * when the save succeeds. Focus moves once, and only if it was really lost: someone who has
 * already gone on to another control is left alone.
 */
export function useArrivalFocus<T extends HTMLElement = HTMLHeadingElement>() {
  const ref = useRef<T>(null);
  const asked = useRef<number | null>(null);
  // On every render, because the save's answer and the redraw it causes are separate renders; and
  // for a moment after each, because a dialog that closes last takes the focus with no redraw.
  useEffect(() => {
    if (asked.current === null) return undefined;
    /** True when there is nothing more to wait for. */
    const land = () => {
      if (asked.current === null) return true;
      if (Date.now() - asked.current > WAIT_MS) {
        asked.current = null;
        return true;
      }
      if (!isLost(document.activeElement) || !ref.current) return false;
      asked.current = null;
      ref.current.focus();
      return true;
    };
    if (land()) return undefined;
    let looks = 0;
    const timer = window.setInterval(() => {
      looks += 1;
      if (land() || looks >= LOOKS) window.clearInterval(timer);
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  });
  const arrive = useCallback(() => {
    asked.current = Date.now();
  }, []);
  return { ref, arrive };
}
