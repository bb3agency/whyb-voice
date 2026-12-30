import { SHELL_BAR_ATTR } from "@/components/copilot/useSheetFit";
import { MAIN_CONTENT_ID } from "@/lib/mainContent";

/**
 * WHERE THE TOAST STACK STANDS, so that it never lies on what the person needs next.
 *
 * On a computer: the middle of the foot of the page's own content (founder, 23 Dec 2026). At the
 * right it lay over a list's last column, where the row's buttons are; the middle of the window
 * would be off the page's middle by half the menu. It stands over a bar at the foot, beside a panel
 * that takes the right side, and at the left or the right edge while a menu, a bubble or a dialog
 * holds the middle.
 *
 * On a phone: over the bar at the foot, where the thumb reaches its Undo and the page can be
 * scrolled out from under it. Not at the top: a page's title row, with its Add and its search, stands
 * there and cannot be scrolled clear. Over a bottom sheet's own edge while one is open. Where a place
 * would lie on a control that cannot be scrolled clear, or on what was just pressed, the next is taken.
 */

type Box = { left: number; top: number; right: number; bottom: number };

/** Something to press, and how far the page can still carry it. */
export type Control = Box & {
  /** What was pressed last, or stands beside it: the question it asked, its "Try again". */
  inUse: boolean;
  /** How far it can still be scrolled up, and down. */
  up: number;
  down: number;
};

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
  controls: Control[];
  /** The dialog or sheet on top of everything, with the end of its title row. */
  layer: (Box & { headEnd: number }) | null;
  /** What the shell's bars and the keyboard leave of the window. */
  free: { top: number; bottom: number };
  /** The stack's own height. */
  height: number;
};

/** `left` and `foot` are distances from the window's left and bottom edges. */
export type ToastPlace = { left: number; foot: number; width: number };

const WIDTH = 360;
const NARROWEST = 240;
/** From the window's edge, and from anything beside it. */
const EDGE = 16;
/** The same on a phone. */
const PHONE_EDGE = 12;
/** Tailwind's `sm`, below which drawers and dialogs are sheets from the foot. */
const PHONE = 640;
/** How finely a phone's screen is searched when no usual place is clear. */
const STEP = 8;

const meets = (a: Box, b: Box) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** What a stack here would take from the person: nothing for a control that a scroll brings back. */
function taken(stack: Box, controls: Control[], free: { top: number; bottom: number }): number {
  return controls.reduce((sum, control) => {
    if (!meets(stack, control)) return sum;
    if (control.inUse) return sum + 100;
    const tall = control.bottom - control.top;
    const clearsUp = control.up >= control.bottom - stack.top && stack.top - tall >= free.top;
    const clearsDown = control.down >= stack.bottom - control.top && stack.bottom + tall <= free.bottom;
    return clearsUp || clearsDown ? sum : sum + 10;
  }, 0);
}

export function toastPlace(scene: ToastScene): ToastPlace {
  return scene.window.width < PHONE ? onPhone(scene) : onComputer(scene);
}

function onPhone({ window, bars, controls, layer, free, height }: ToastScene): ToastPlace {
  const left = PHONE_EDGE;
  const width = window.width - 2 * PHONE_EDGE;
  const bottom = Math.min(free.bottom, ...(layer ? [] : bars.map((bar) => bar.top)));
  const highest = PHONE_EDGE;
  const lowest = Math.max(highest, bottom - PHONE_EDGE - height);
  const under = (end: number) => Math.min(lowest, end + PHONE_EDGE);
  const tops = layer ? [layer.top - PHONE_EDGE - height, lowest, under(layer.headEnd)] : [lowest, under(free.top)];
  for (let top = lowest; top >= highest; top -= STEP) tops.push(top);
  let best = lowest;
  let least = Infinity;
  for (const top of tops) {
    if (top < highest) continue;
    const cost = taken({ left, right: left + width, top, bottom: top + height }, controls, layer ? { top: layer.top, bottom } : free);
    if (cost < least) {
      least = cost;
      best = top;
    }
  }
  return { left, foot: window.height - best - height, width };
}

function onComputer({ window, content, beside, over, bars, controls, free, height }: ToastScene): ToastPlace {
  const right = Math.min(content.right, window.width, ...beside.map((panel) => panel.left));
  const room = right - content.left;
  const width = room - 2 * EDGE >= NARROWEST ? Math.min(WIDTH, room - 2 * EDGE) : WIDTH;
  const middle = Math.round(content.left + (room - width) / 2);
  const inPage = middle >= content.left + EDGE;
  const footAt = (left: number) =>
    Math.max(
      window.height - Math.min(window.height, free.bottom),
      ...bars
        .filter((bar) => bar.right > left && bar.left < left + width && bar.bottom > window.height - height - 2 * EDGE && bar.top < window.height)
        .map((bar) => window.height - bar.top),
    ) + EDGE;
  const covered = (at: Box) =>
    [...beside, ...over].reduce((sum, box) => {
      const across = Math.min(box.right, at.right) - Math.max(box.left, at.left);
      const down = Math.min(box.bottom, at.bottom) - Math.max(box.top, at.top);
      return across > 0 && down > 0 ? sum + across * down : sum;
    }, 0);
  const lefts = [...(inPage ? [middle] : []), EDGE, window.width - width - EDGE];
  // Under the bar at the top only where every place at the foot lies on something in use.
  const head = window.height - free.top - EDGE - height;
  const places = [...lefts.map((left) => ({ left, foot: footAt(left) })), ...(head > EDGE ? lefts.map((left) => ({ left, foot: head })) : [])].map((place) => {
    const bottom = window.height - place.foot;
    const at = { left: place.left, right: place.left + width, top: bottom - height, bottom };
    return { ...place, panel: covered(at), control: taken(at, controls, free) };
  });
  // The first that covers no control the person cannot scroll to and no panel; with nowhere clear,
  // the one that covers least.
  const { left, foot } = places.reduce((best, place) =>
    place.control !== best.control ? (place.control < best.control ? place : best) : place.panel < best.panel ? place : best,
  );
  return { left, foot, width };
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

function all(selector: string, within: ParentNode = document): HTMLElement[] {
  return Array.from(within.querySelectorAll<HTMLElement>(selector));
}

const PRESSABLE = "a[href], button, summary, input, select, textarea, [role=button], [role=option], [role=menuitem]";

/** How far a scroller can still carry what is in it; nothing for what is stuck to the window. */
function carries(el: HTMLElement): { up: number; down: number } {
  for (let at: HTMLElement | null = el; at !== null && at !== document.body; at = at.parentElement) {
    const { position, overflowY } = getComputedStyle(at);
    if (position === "fixed" || position === "sticky") break;
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight + 1) {
      return { up: at.scrollHeight - at.clientHeight - at.scrollTop, down: at.scrollTop };
    }
  }
  return { up: 0, down: 0 };
}

/** The controls the stack must mind: the page's, unless a dialog holds it, and those of what is open over it. */
function readControls(layer: HTMLElement | undefined, inUse: Element | null, stack: Element | null): Control[] {
  const modal = layer?.getAttribute("aria-modal") === "true";
  const within = [...(modal ? [] : all(`#${MAIN_CONTENT_ID}`)), ...(layer ? [layer] : []), ...all("[role=menu], [role=listbox]")];
  const sliding = layer ? layoutBox(layer).top - layer.getBoundingClientRect().top : 0;
  return Array.from(new Set(within.flatMap((part) => all(PRESSABLE, part))))
    .filter((el) => !stack?.contains(el))
    .flatMap((el) => {
      const shift = layer?.contains(el) ? sliding : 0;
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const box = { left, right, top: top + shift, bottom: bottom + shift };
      if (!drawn(box) || box.bottom < 0 || box.top > window.innerHeight) return [];
      return [{ ...box, inUse: inUse?.contains(el) ?? false, ...carries(el) }];
    });
}

/** The page as it is now, for a stack this tall. `inUse`: the part of the page last pressed. */
export function readToastScene(height: number, inUse: Element | null = null, stack: Element | null = null): ToastScene {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const main = document.getElementById(MAIN_CONTENT_ID)?.getBoundingClientRect();
  const beside = [...all("[data-drawer] > [role=dialog]"), ...all("[data-copilot-side]")];
  const dialogs = all("[role=dialog], [role=alertdialog]").filter((el) => drawn(layoutBox(el)));
  const over = all("[role=menu], [role=dialog], [role=alertdialog]").filter((el) => !beside.includes(el));
  const bars = all(".z-sticky").filter((el) => {
    const style = getComputedStyle(el);
    return (style.position === "sticky" || style.position === "fixed") && style.bottom !== "auto";
  });
  const top = dialogs.at(-1);
  const head = top?.querySelector<HTMLElement>("[data-drawer-head]");
  const layer = top ? layoutBox(top) : null;
  const shell = (which: string) => document.querySelector(`[${SHELL_BAR_ATTR}="${which}"]`)?.getBoundingClientRect();
  const foot = shell("foot");
  // Safari leaves the window as tall as it was and lays the keyboard over its foot.
  const seen = window.visualViewport;
  const keys = seen && seen.scale <= 1.01 ? seen.offsetTop + seen.height : size.height;
  return {
    window: size,
    content: main && main.width > 0 ? main : { left: 0, top: 0, right: size.width, bottom: size.height },
    beside: beside.map(layoutBox).filter(drawn),
    over: over.map((el) => el.getBoundingClientRect()).filter(drawn),
    bars: bars.map((el) => el.getBoundingClientRect()).filter(drawn),
    controls: readControls(top, inUse, stack),
    layer: layer && { ...layer, headEnd: head ? layoutBox(head).bottom : layer.top },
    free: {
      top: shell("top")?.bottom ?? 0,
      // A sheet stands over the bar at the foot; Pip's panel stops at it.
      bottom: Math.min(keys, foot && foot.height > 0 && (!layer || layer.bottom <= foot.top + 1) ? foot.top : size.height),
    },
    height,
  };
}
