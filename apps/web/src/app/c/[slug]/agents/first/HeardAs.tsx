import type { ReactNode } from "react";

/**
 * AN ANSWER AS A CALLER WILL HEAR IT: the agent's own bubble from the console's call card, holding
 * only what the owner typed or picked. The label says when it is said, so it never reads as a
 * sentence the agent has already been given.
 */
export function HeardAs({
  label,
  live = false,
  children,
}: {
  label: ReactNode;
  /** Read out as it changes, where the bubble is the only place the whole answer is put together. */
  live?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="text-meta text-ink-muted">{label}</p>
      <p
        aria-live={live ? "polite" : undefined}
        className="mt-1.5 w-fit max-w-full rounded-xl rounded-bl-sm bg-brand-soft px-4 py-2.5 text-body text-ink [overflow-wrap:anywhere]"
      >
        {children}
      </p>
    </div>
  );
}
