/** The business's calling hours on Lead sources & hours: every link that offers to change them opens here. */
export const CALLING_HOURS_ANCHOR = "calling-hours";

/** Opens the folded hours, brings them into view and puts the cursor in them. */
export function openCallingHours(): void {
  const box = document.getElementById(CALLING_HOURS_ANCHOR);
  const fold = box?.closest("details");
  if (fold) fold.open = true;
  box?.scrollIntoView?.({ block: "center" });
  box?.focus({ preventScroll: true });
}
