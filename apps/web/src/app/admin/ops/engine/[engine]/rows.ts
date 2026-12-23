/** Setting rows with a line between them, and no space of their own over the first or under the last. */
export const STEP_ROWS =
  "divide-y divide-line first:[&>*:first-child]:pt-0 last:[&>*:last-child]:pb-0";

/** A fold among a step's last things. When it is the last, its own foot goes: the step's is enough. */
export const STEP_FOLD =
  "last:[&:not([open])]:-mb-2 last:touch:[&:not([open])]:-mb-3 last:open:[&>div]:pb-0!";
