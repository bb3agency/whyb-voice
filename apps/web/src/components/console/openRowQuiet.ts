/**
 * For a `FoldGroup rows`: on a phone an open row drops what its folded line says. It is on screen under
 * the line, and beside the open row's (i) there is no room for it: a state was cut in half.
 */
export const OPEN_ROW_QUIET =
  "max-sm:[&>[data-fold-row]:has(>div>h2>[aria-expanded=true])>div>h2+div]:invisible";
