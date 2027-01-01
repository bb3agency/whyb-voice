import type { ReactNode } from "react";

/**
 * The save of a form made of cards: it stands over the foot of the window while there is something to
 * save, in reach from every card, so an answer pressed at the top is saved without going to the end.
 */
export function FloatBar({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-3 z-raised space-y-3 rounded-card border border-line bg-surface p-3 shadow-raised">{children}</div>;
}
