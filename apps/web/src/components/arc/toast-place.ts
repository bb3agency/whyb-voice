import { MAIN_CONTENT_ID } from "@/lib/mainContent";

/**
 * WHERE THE TOAST STACK STANDS ON A COMPUTER: the middle of the foot of the page's own content
 * (founder, 23 Dec 2026). At the right it lay over a list's last column, where the row's buttons
 * are; the middle of the window would be off the page's middle by half the menu.
 *
 * What the person is using keeps its place: the stack stands over a bar at the foot, beside a panel
 * that takes the right side, and at the left or the right edge while a menu, a bubble or a dialog
 * holds the middle.
 */

type Box = { left: number; top: number; right: number; bottom: number };

export type ToastScene = {
  window: { width: number; height: number };
  /** The page's own content, without the menu beside it. */
  content: Box;
  /** Panels against the right edge: an open drawer, Pip's side panel. */
  beside: Box[];
  /** Menus, bubbles and dialogs over the page. */
  over: Box[];
  /** Bars stuck to the foot: a save bar, the bar of chosen rows. */
  bars: Box[];
  /** The stack's own height. */
  height: number;
};

const WIDTH = 360;
const NARROWEST = 280;
/** From the window's edge, and from anything beside it. */
const EDGE = 16;

/** `left` and `foot` are distances from the window's left and bottom edges. */
export function toastPlace({ window, content, beside, over, bars, height }: ToastScene): { left: number; foot: number; width: number } {
  const right = Math.min(content.right, window.width, ...beside.map((panel) => panel.left));
  const room = right - content.left;
  const width = room - 2 * EDGE >= NARROWEST ? Math.min(WIDTH, room - 2 * EDGE) : WIDTH;
  const middle = Math.round(content.left + (room - width) / 2);
  const inPage = middle >= content.left + EDGE;
  const footAt = (left: number) =>
    Math.max(
      0,
      ...bars
        .filter((bar) => bar.right > left && bar.left < left + width && bar.bottom > window.height - height - 2 * EDGE && bar.top < window.height)
        .map((bar) => window.height - bar.top),
    ) + EDGE;
  const covered = (left: number) => {
    const bottom = window.height - footAt(left);
    return [...beside, ...over].reduce((sum, box) => {
      const across = Math.min(box.right, left + width) - Math.max(box.left, left);
      const down = Math.min(box.bottom, bottom) - Math.max(box.top, bottom - height);
      return across > 0 && down > 0 ? sum + across * down : sum;
    }, 0);
  };
  // The first that covers nothing; with nowhere clear, the one that covers least.
  const places = [...(inPage ? [middle] : []), EDGE, window.width - width - EDGE];
  const left = places.reduce((best, place) => (covered(place) < covered(best) ? place : best));
  return { left, foot: footAt(left), width };
}

/** From the layout and not from the screen: a panel that is sliding in is not yet at its place. */
function layoutBox(el: HTMLElement): Box {
  let left = 0;
  let top = 0;
  for (let at: HTMLElement | null = el; at !== null; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  return { left, top, right: left + el.offsetWidth, bottom: top + el.offsetHeight };
}

const drawn = (box: Box) => box.right > box.left && box.bottom > box.top;

function all(selector: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(selector));
}

/** The page as it is now, for a stack this tall. */
export function readToastScene(height: number): ToastScene {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const main = document.getElementById(MAIN_CONTENT_ID)?.getBoundingClientRect();
  const beside = [...all("[data-drawer] > [role=dialog]"), ...all("[data-copilot-side]")];
  const over = all("[role=menu], [role=dialog], [role=alertdialog]").filter((el) => !beside.includes(el));
  const bars = all(".z-sticky").filter((el) => {
    const style = getComputedStyle(el);
    return (style.position === "sticky" || style.position === "fixed") && style.bottom !== "auto";
  });
  return {
    window: size,
    content: main && main.width > 0 ? main : { left: 0, top: 0, right: size.width, bottom: size.height },
    beside: beside.map(layoutBox).filter(drawn),
    over: over.map((el) => el.getBoundingClientRect()).filter(drawn),
    bars: bars.map((el) => el.getBoundingClientRect()).filter(drawn),
    height,
  };
}
