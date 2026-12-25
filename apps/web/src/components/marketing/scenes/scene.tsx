"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";

import { useMotion } from "@/components/marketing/motion";

/**
 * A SCENE: a picture that plays once, a few seconds long, and says what a paragraph would.
 *
 * All of it is CSS on markup that is complete from the server (`sc-*` in `globals.css`): each
 * part enters or gives way at its own beat, and its last frame is its resting state. So a
 * browser without the bundle, a printer and a reader who asked for less motion all get the
 * finished picture. This wrapper only holds a scene that is still below the window until it is
 * reached, and plays it again when asked; it never loops, because a picture that restarts while
 * the words beside it are being read is a distraction.
 */
export function Scene({
  label,
  children,
  className = "",
}: {
  /** What the picture says, for somebody who cannot see it. */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const { reduced } = useMotion();

  useEffect(() => {
    const el = stage.current;
    if (!el || reduced || typeof IntersectionObserver === "undefined") return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.85) return;
    el.dataset.scene = "wait";
    const play = () => delete el.dataset.scene;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        play();
        seen.disconnect();
      },
      { threshold: 0.35 },
    );
    seen.observe(el);
    window.addEventListener("beforeprint", play);
    return () => {
      seen.disconnect();
      window.removeEventListener("beforeprint", play);
    };
  }, [reduced]);

  const again = () => {
    const el = stage.current;
    if (!el) return;
    el.dataset.scene = "wait";
    // Read back, so the browser draws the first frame before the scene starts over.
    void el.offsetWidth;
    delete el.dataset.scene;
  };

  return (
    <div className={`relative w-full max-w-sm ${className}`}>
      <div ref={stage} role="img" aria-label={label}>
        {children}
      </div>
      {/* Hidden by CSS and not left out: the server cannot know who asked for less motion. */}
      <button
        type="button"
        onClick={again}
        aria-label="Play again"
        className="press absolute right-0 -bottom-9 flex size-8 cursor-pointer items-center justify-center rounded-full bg-surface text-ink-muted before:absolute before:-inset-1.5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong motion-reduce:hidden print:hidden"
      >
        <RotateCcw aria-hidden className="size-4" />
      </button>
    </div>
  );
}
