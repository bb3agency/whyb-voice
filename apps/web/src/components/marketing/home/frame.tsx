import type { ReactNode } from "react";

/**
 * THE PUBLIC SITE'S FRAME: one column between two hairlines, and a hairline across the window
 * between sections. The lines are the layout, so nothing on the page needs a card to say
 * where it begins. Text is one size of heading, one of body, and short; pictures stand on the
 * one grey tray.
 */

/** The column. 1176px, the width the header takes on this page too (`SiteHeader framed`). */
const COLUMN = "mx-auto w-full max-w-[73.5rem] border-x border-line";

export const TITLE =
  "text-[1.75rem] leading-[1.15] font-normal tracking-[-0.015em] text-balance break-words text-ink sm:text-[2.125rem] sm:leading-[1.12]";

/** Words under a title or in a cell. */
export const WORDS = "text-base leading-6 text-pretty text-ink-muted";

/** The name of one cell or one item. */
export const NAME = "text-lg leading-6 font-emphasis text-ink";

/** The tray a picture stands on. */
export const TRAY = "overflow-hidden rounded-2xl border border-line bg-app";

/** A section: its lines and its name. `id` is on the `<section>` so a link lands on the title. */
export function Section({
  id,
  children,
  className = "",
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} data-home-section={id} className="scroll-mt-16 border-t border-line px-3 first:border-t-0 sm:px-5">
      <div className={`${COLUMN} ${className}`}>{children}</div>
    </section>
  );
}

/** A section's opening: the title at the left, one sentence at the right. */
export function Head({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="grid gap-x-10 gap-y-4 px-4 pt-12 pb-6 sm:px-8 sm:pb-8 sm:pt-20 lg:grid-cols-2 lg:items-end lg:pt-28">
      <h2 className={`${TITLE} max-w-md`}>{title}</h2>
      {children ? <p className="max-w-lg text-base leading-6 text-pretty text-ink">{children}</p> : null}
    </div>
  );
}
