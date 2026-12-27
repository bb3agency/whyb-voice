import { useEffect, useState } from "react";

/**
 * Does this reader want motion at all?
 *
 * Read as STATE rather than at module scope, because the media query can change while
 * the page is open (a reader turning the OS setting on mid-visit is exactly the person
 * this must respond to) and because a module-scope read runs during SSR where
 * `matchMedia` does not exist. Where the answer is unknown it is `true` — "reduce" —
 * because guessing the other way would start an animation for someone who asked for none.
 */
export function useReducedMotion(): boolean {
  /**
   * Read synchronously on the first client render, so every effect that reads it
   * runs once with the real answer instead of running with `true` and again a render
   * later. `typeof window` guards the server, where `true` is the safe answer; it cannot
   * cause a hydration mismatch because `reduced` is read only by effects, never rendered.
   */
  const [reduced, setReduced] = useState(
    () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  return reduced;
}
