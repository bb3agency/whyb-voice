import type { ReactNode } from "react";

import { SECTION, SHELL } from "@/components/marketing/classes";
import { Eyebrow } from "@/components/marketing/pageShell";

import { TITLE } from "./frame";

/**
 * A CHAPTER is one stretch of a page between two hairlines; a BAND is a section inside it: a
 * title, one sentence at most, and a picture or a short list. The words that explain are folded
 * (`marketing/details.tsx`), because an owner looks before they read (founder, 24 Dec 2026:
 * "less text to read and more information conveyed").
 */

/** The type and space every public page is set in. */
export const HOME = {
  /** A section's vertical rhythm. */
  chapter: SECTION,
  /** Heading to lede. */
  ledeGap: "mt-3",
  /** The heading block to what it introduces. */
  contentGap: "mt-8 sm:mt-10",
  /** Body copy. */
  body: "text-lg",
  /** Supporting copy: a caption, a line under a name. */
  bodySm: "text-base leading-6",
  /** The name of one item in a grid or a list. */
  itemTitle: "text-xl",
  /** Gap between items in a grid. */
  itemGap: "gap-3",
  /** A panel on the white ground. */
  panel: "rounded-2xl border border-line bg-app p-5 sm:p-6",
} as const;

export function Chapter({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`border-t border-line ${className}`}>
      <div className={`${SHELL} divide-y divide-line`}>{children}</div>
    </div>
  );
}

/** `id` is on the `<section>`, so a link lands on the title; the margin clears the header. */
export function Band({
  id,
  eyebrow,
  title,
  lede,
  className = "",
  children,
}: {
  id: string;
  /** Left out where the title already says it. */
  eyebrow?: string;
  title: ReactNode;
  lede?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section id={id} className={`-mx-4 scroll-mt-20 px-4 py-12 sm:-mx-8 sm:px-8 sm:py-16 lg:py-20 print:py-8 ${className}`}>
      <div className="grid grid-cols-1 gap-x-10 gap-y-3 lg:grid-cols-2 lg:items-end">
        <div>
          {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
          <h2 className={`max-w-lg ${TITLE}`}>{title}</h2>
        </div>
        {lede ? <p className="max-w-lg text-base leading-6 text-pretty text-ink">{lede}</p> : null}
      </div>
      {children}
    </section>
  );
}
