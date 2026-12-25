import type { ReactNode } from "react";

/**
 * The lines of a dashboard panel ("Needs you", "Agents", "Latest calls"): one fact to a line, a
 * hairline between them that runs to the panel's edges, and the whole line opens what it is about.
 */
export function HomeRows({ as: Tag = "ul", label, children }: { as?: "ul" | "ol"; label?: string; children: ReactNode }) {
  return (
    <Tag aria-label={label} className="@container -mx-(--panel-x) divide-y divide-line border-t border-line last:-mb-(--panel-y)">
      {children}
    </Tag>
  );
}

/** A line's own box. With one link in it that carries `HOME_ROW_LINK`, the line is its target. */
export const HOME_ROW =
  "relative min-h-12 items-center gap-x-3 px-(--panel-x) py-2 transition-colors duration-(--duration-fast) has-[a:hover]:bg-ink/[0.03]";
export const HOME_ROW_LINK =
  "rounded-sm after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand";
