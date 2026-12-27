/**
 * THE TERTIARY BUTTON a section or a row carries: "Change", "View all", "Skip for now".
 * Three ranks, one look each: the filled primary, the bordered secondary, and this, a
 * borderless button with the button's own shape (padding, radius, a tinted hover and press
 * ground). It used to be underlined green text, which on a calm screen read as a stray link
 * rather than a control (founder, 23 Oct 2026). Give it an icon when the verb is not enough
 * to recognise it at a glance (a plus to add, an arrow to move on, a cross to put aside).
 *
 * Optically aligned: the negative inline margin puts the label, not the padding, on the
 * column's left edge, so a row of these lines up with the text above. Inside a running
 * sentence use a plain link instead; a padded control there breaks the line. For the same reason a
 * label that has to wrap keeps its column's alignment: with no edge drawn, centred lines would
 * line up with nothing.
 */
export const TEXT_ACTION =
  "press button-words [text-align:inherit] -mx-2 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-body font-emphasis text-brand-strong transition-colors duration-(--duration-fast) dark:text-brand-bright [&:not(:disabled)]:hover:bg-brand/10 dark:[&:not(:disabled)]:hover:bg-white/5 [&:not(:disabled)]:active:bg-brand/15 disabled:cursor-not-allowed disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

/** The same at meta size, for an action that sits beside small text (a chart's "Show as
 * table"); no side margin, because it usually sits at a row's edge. */
export const TEXT_ACTION_SM =
  "press button-words [text-align:inherit] inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-meta font-emphasis text-brand-strong transition-colors duration-(--duration-fast) dark:text-brand-bright [&:not(:disabled)]:hover:bg-brand/10 dark:[&:not(:disabled)]:hover:bg-white/5 [&:not(:disabled)]:active:bg-brand/15 disabled:cursor-not-allowed disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

/** The same, for the one destructive action a row may carry ("Remove"). In ink until it is pointed
 * at: red on every row made a page of working accounts look like a page of faults. The question that
 * follows it keeps the red button. */
/** `TEXT_ACTION_DANGER`'s colours over `ActionButton variant="text"`, whose own brand colours
 * this has to beat, hence `!`. */
export const TEXT_DANGER_LOOK =
  "[&:not(:disabled)]:text-ink! [&:not(:disabled)]:hover:text-danger! [&:not(:disabled)]:hover:bg-danger/10! [&:not(:disabled)]:active:bg-danger/15! focus-visible:ring-danger!";
export const TEXT_ACTION_DANGER =
  "press button-words [text-align:inherit] -mx-2 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-body font-emphasis text-ink transition-colors duration-(--duration-fast) [&:not(:disabled)]:hover:text-danger [&:not(:disabled)]:hover:bg-danger/10 [&:not(:disabled)]:active:bg-danger/15 disabled:cursor-not-allowed disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger touch:min-h-11";
