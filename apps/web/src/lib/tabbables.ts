/** Elements that can hold focus from a Tab press, in DOM order when queried. */
const TABBABLE =
  'a[href], summary, button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Elements a Tab press can actually reach. The selector alone is not that list: a control
 * hidden by CSS (`hidden lg:flex`, as the sidebar's collapse toggle is below `lg`) still
 * matches it, `focus()` on it does nothing, and a trap that picks it as `first` swallows
 * every Tab without moving focus. `checkVisibility()` answers "is it rendered" (display:
 * none on it or an ancestor, `visibility: hidden`); jsdom has no layout and no such
 * method, so there the list is the selector's. `[inert]` and `[hidden]` subtrees are
 * dropped by hand because jsdom implements neither for focus.
 */
export function tabbablesWithin(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (element) =>
      element.closest("[inert],[hidden]") === null &&
      (typeof element.checkVisibility !== "function" ||
        element.checkVisibility({ visibilityProperty: true })),
  );
}
