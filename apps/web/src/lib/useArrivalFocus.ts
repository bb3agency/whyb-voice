import { useCallback, useEffect, useRef } from "react";

/** How long a save may take to redraw the screen (its records are read again first). */
const WAIT_MS = 10_000;

/** Focus on nothing, or only parked: on a drawer's own panel, or where `MainFocus` rested it. */
function isLost(at: Element | null): boolean {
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
  // On every render, because the save's answer and the redraw it causes are separate renders.
  useEffect(() => {
    if (asked.current === null) return;
    if (Date.now() - asked.current > WAIT_MS) {
      asked.current = null;
      return;
    }
    if (!isLost(document.activeElement) || !ref.current) return;
    asked.current = null;
    ref.current.focus();
  });
  const arrive = useCallback(() => {
    asked.current = Date.now();
  }, []);
  return { ref, arrive };
}
