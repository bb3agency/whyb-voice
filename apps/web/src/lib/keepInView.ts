/**
 * Keep an element where it is on screen while the page around it changes height: a section
 * folding, a row opening for review (founder, 16 Nov 2026: the view jumped elsewhere after a
 * collapse). Measured before the change and corrected on the next frame, by scrolling the
 * nearest scrolling box (the app's main column) or the window.
 *
 * Only an element on screen is held: one the reader has scrolled away from is left alone.
 * `again` finds it after the change, where the change may have drawn it anew somewhere else.
 */
export function keepInView(element: HTMLElement | null, again: () => HTMLElement | null = () => element): void {
  if (!element || typeof window === "undefined") return;
  const before = element.getBoundingClientRect().top;
  if (before < 0 || before > window.innerHeight) return;
  window.requestAnimationFrame(() => {
    const now = again();
    if (!now) return;
    const moved = now.getBoundingClientRect().top - before;
    if (Math.abs(moved) < 1) return;
    const box = scrollingAncestor(now);
    if (box) box.scrollTop += moved;
    else window.scrollBy(0, moved);
  });
}

/**
 * Bring an element to the top of its scrolling box when neither side of it has `height` free: what is
 * about to open there would be cut short. Left alone where it fits as the page stands.
 */
export function makeRoomBy(element: HTMLElement | null, height: number): void {
  if (!element) return;
  const { top, bottom } = element.getBoundingClientRect();
  if (Math.max(top, window.innerHeight - bottom) >= height) return;
  const box = scrollingAncestor(element);
  if (box) box.scrollTop += top - box.getBoundingClientRect().top - GAP;
}

/** Between the element and the edge of its box. */
const GAP = 12;

function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = window.getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}
