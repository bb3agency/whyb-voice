import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { FOLD_MARK } from "./fold";

/**
 * A list whose words are folded: each row says its point in a few words, and opens on the rest.
 * The browser's own disclosure, so it works without script, is found by a search engine and by
 * the page's own Find.
 */
export interface Detail {
  /** The point, in a few words. */
  readonly name: ReactNode;
  readonly key: string;
  /** A short fact beside the name that is worth seeing without opening the row. */
  readonly mark?: ReactNode;
  readonly words: ReactNode;
}

export function Details({
  items,
  as: Name = "h3",
  className = "",
}: {
  items: readonly Detail[];
  as?: "h2" | "h3" | "h4";
  className?: string;
}) {
  return (
    <div className={`divide-y divide-dashed divide-ink/20 ${className}`}>
      {items.map(({ key, name, mark, words }) => (
        <details key={key} className="group/fold print:open">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-4 rounded-sm py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong [&::-webkit-details-marker]:hidden">
            <Name className="min-w-0 flex-1 text-lg leading-6 text-pretty text-ink">{name}</Name>
            {mark ? <span className="shrink-0 text-base text-ink-muted max-sm:hidden">{mark}</span> : null}
            <ChevronDown aria-hidden className={`${FOLD_MARK} text-ink-faint`} />
          </summary>
          <div className="max-w-2xl space-y-3 pb-5 text-base leading-6 text-pretty text-ink-muted">{words}</div>
        </details>
      ))}
    </div>
  );
}
