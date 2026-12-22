"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * What a press was answered with, under its button. It opens below the finger, so on a phone it
 * can open below the window too: it is brought just into view, once for each answer.
 */
export function Answer({ at, children }: { /** Changes with each answer. */ at: unknown; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [at]);
  return (
    <div ref={box} role="status" className="scroll-my-20">
      {children}
    </div>
  );
}
