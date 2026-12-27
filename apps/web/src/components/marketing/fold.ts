/**
 * The mark beside the words that open a `<details class="group/fold">`: one chevron on every
 * fold of the site, turned over while the fold is open.
 *
 * Apart from `pageShell`, so a client component can use it without the page's frame.
 */
export const FOLD_MARK =
  "h-4 w-4 shrink-0 transition-transform duration-(--duration-base) ease-out group-open/fold:rotate-180";
