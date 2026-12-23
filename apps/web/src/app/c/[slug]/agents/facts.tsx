import type { ReactNode } from "react";

/**
 * Short facts joined by dots. A line breaks between two of them, and inside one only when it is
 * wider than the line; the dot of a fact that starts a line falls outside the clipped edge, so no
 * line begins or ends in one.
 */
export function Facts({ parts }: { parts: readonly ReactNode[] }) {
  return (
    <span className="block overflow-hidden">
      <span className="-ml-3 flex flex-wrap">
        {parts.filter(Boolean).map((part, index) => (
          <span key={index} className="relative max-w-full pl-3 [overflow-wrap:anywhere]">
            {index > 0 && <span className="absolute left-1"> · </span>}
            {part}
          </span>
        ))}
      </span>
    </span>
  );
}
