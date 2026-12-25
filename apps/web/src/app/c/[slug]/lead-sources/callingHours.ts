import { openFold } from "../campaigns/FoldSection";

/** The business's calling hours on Sources and hours: every link that offers to change them opens here. */
export const CALLING_HOURS_ANCHOR = "calling-hours";

/** The row they are in. */
export const CALLING_PLAN_ID = "how-new-leads-are-called";

/** Opens the folded hours, brings them into view and puts the cursor in them. */
export function openCallingHours(): void {
  openFold(CALLING_PLAN_ID);
  // Once the row has opened: a box that is not drawn takes no cursor.
  window.setTimeout(() => {
    const box = document.getElementById(CALLING_HOURS_ANCHOR);
    const fold = box?.closest("details");
    if (fold) fold.open = true;
    box?.scrollIntoView?.({ block: "center" });
    box?.focus({ preventScroll: true });
  }, 0);
}
