"use client";

/**
 * Smooth scrolling for the marketing pages (D-161), and whether a reader wants motion at all.
 *
 * ## MOTION IS AN ENHANCEMENT, AND THE PAGE IS FINISHED WITHOUT IT
 *
 * Everything animated on these pages degrades to a completely readable static page:
 *
 * 1. **Content is visible by default.** Entrances are CSS, started by a visibility observer
 *    (`home/mockups/stage.tsx`, `scenes/scene.tsx`), and only on what the reader cannot see
 *    yet. An `opacity: 0` in the markup, animated to 1, ships a page that is permanently blank
 *    if the bundle fails to load.
 * 2. **`prefers-reduced-motion` is honoured and is not a lesser experience.** Lenis is never
 *    loaded and every entrance rests in its end state.
 */

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";

import { useReducedMotion } from "@/lib/reducedMotion";

const MotionContext = createContext<{ reduced: boolean }>({ reduced: true });

/** Whether this subtree should animate. */
export function useMotion(): { reduced: boolean } {
  return useContext(MotionContext);
}

/**
 * Installs Lenis for its subtree. It renders nothing of its own beyond a context: the scroller is
 * the document, so there is no wrapper element to introduce.
 *
 * Lenis only smooths a mouse wheel here, so it is fetched only where there is a mouse, and after
 * the page works: a phone neither downloads it nor runs its frame loop. Touch keeps the native
 * inertia, which is tuned per platform; overriding it is the most common way these libraries make
 * phones worse.
 */
export function SmoothScroll({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const value = useMemo(() => ({ reduced }), [reduced]);

  useEffect(() => {
    if (reduced || !window.matchMedia("(any-pointer: fine)").matches) return;
    let left = false;
    let stop: () => void = () => undefined;
    import("lenis").then(
      ({ default: Lenis }) => {
        if (left) return;
        // Slightly longer than the 1.0 default: the page is a reading surface, and a heavier
        // glide makes a long section feel slow to get through.
        const lenis = new Lenis({ duration: 1.05, smoothWheel: true, syncTouch: false, autoRaf: true });
        stop = () => lenis.destroy();
      },
      // Without it the page scrolls as the browser does.
      () => undefined,
    );
    return () => {
      left = true;
      stop();
    };
  }, [reduced]);

  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
}
