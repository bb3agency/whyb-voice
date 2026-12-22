/**
 * The line that opens a `<details class="group/fold">`, and the mark beside its words: one
 * chevron on every fold of the site, turned over while the fold is open.
 *
 * Apart from `pageShell`, so a client component can use them without the page's frame.
 */
export const FOLD_SUMMARY =
  "inline-flex cursor-pointer list-none items-center gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong touch:min-h-11 [&::-webkit-details-marker]:hidden";

export const FOLD_MARK =
  "h-4 w-4 shrink-0 transition-transform duration-(--duration-base) ease-out group-open/fold:rotate-180";
