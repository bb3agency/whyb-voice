"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/** The attribute on the answer being written, and on the latest one that is finished. */
export const ANSWER = "data-answer";

const SETTLE_MS = 200;

/**
 * THE ANSWER STAYS WHERE IT IS WHEN IT IS FINISHED.
 *
 * While Pip works, its header and its lookups stand above the answer; when the run ends they go,
 * and the lookups are listed below. An answer now appears sentence by sentence and is being read
 * by then, so what goes from above it would pull the words out from under the reader. This keeps
 * the first line where it was: by scrolling where there is room to, and by letting the rest of
 * the distance glide (200 ms, not at all under reduced motion).
 *
 * `hold` false leaves the ending to the panel, which scrolls to its foot: a card that waits for a
 * yes, a receipt or a chart is below the answer and matters more than the answer's place.
 *
 * Returns a ref that is true for the render in which the place was held, so the panel's own
 * "follow the answer" does not scroll away from it.
 */
export function useSteadyAnswer(
  scroller: RefObject<HTMLElement | null>,
  writing: boolean,
  hold: boolean,
  reduced: boolean,
): RefObject<boolean> {
  const top = useRef<number | null>(null);
  const held = useRef(false);
  useLayoutEffect(() => {
    const box = scroller.current;
    held.current = false;
    if (box === null) return;
    if (writing) {
      top.current = box.querySelector(`[${ANSWER}="live"]`)?.getBoundingClientRect().top ?? null;
      return;
    }
    const before = top.current;
    top.current = null;
    if (before === null || !hold) return;
    const answer = box.querySelector<HTMLElement>(`[${ANSWER}="latest"]`);
    if (answer === null) return;
    held.current = true;
    box.scrollTop += answer.getBoundingClientRect().top - before;
    const rest = before - answer.getBoundingClientRect().top;
    if (reduced || Math.abs(rest) < 1 || typeof answer.animate !== "function") return;
    answer.animate([{ transform: `translateY(${rest}px)` }, { transform: "none" }], {
      duration: SETTLE_MS,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
  });
  return held;
}
