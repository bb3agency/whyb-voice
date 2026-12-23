import clsx from "clsx";
import type { ReactNode } from "react";

import { Avatar, FIELD_NOTE } from "@/components/ui";
import { clientConsoleUrl } from "@/lib/consoleOrigin";

/**
 * A business's nameplate: its mark, its name in large letters, and its web address on the strip
 * under them. The set-up form's first box IS one, so a person writes their name on it, and the
 * page that says the business is made shows the same one finished.
 */
export const PLATE = "overflow-hidden rounded-xl border";
/** The strip is as tall empty as with an address and its button, so nothing under it ever moves. */
export const PLATE_STRIP = "flex min-h-12 items-center gap-x-2 border-t px-4 py-1 text-meta sm:px-5";

/** The name on the plate. Forced, because a phone sets every box a person types in at 16px (`globals.css`). */
export const PLATE_NAME = "text-[1.125rem]! tracking-[-0.01em] sm:text-[1.375rem]!";

/** The initials in the circle that stands for this business in its own menu; an empty circle before there is a name. */
export function BusinessMark({ name, className = "" }: { name: string; className?: string }) {
  if (name.trim() === "") {
    return (
      <span
        aria-hidden
        className={`block size-11 shrink-0 rounded-full border border-dashed border-ink-faint sm:size-12 ${className}`}
      />
    );
  }
  return <Avatar name={name} className={`size-11 text-[17px] sm:size-12 ${className}`} />;
}

/** Past this, the address and its host do not share a line with the button beside them. */
const HOST_FITS_BEFORE = 25;

/** Where the business's own pages stand. The host is left out where there is no room for it. */
export function BusinessAddress({ slug }: { slug: string }) {
  const host =
    clientConsoleUrl("").replace(/^https?:\/\//, "") || (typeof window === "undefined" ? "" : window.location.host);
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {slug.length < HOST_FITS_BEFORE ? <span className="hidden text-ink-muted sm:inline">{host}</span> : null}
      <span className="text-ink">/c/{slug}</span>
    </span>
  );
}

/**
 * The one line under a box: what the box is for, or in the same place what is wrong with it, so
 * neither one moves the form. `two` keeps room for a second line.
 */
export function LineUnder({ id, two = false, children }: { id?: string; two?: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      className={clsx("mt-1.5 text-ink-muted [overflow-wrap:anywhere] *:mt-0", FIELD_NOTE, two && "min-h-10")}
    >
      {children}
    </div>
  );
}
