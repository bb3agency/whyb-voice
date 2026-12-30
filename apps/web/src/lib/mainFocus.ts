"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { MAIN_CONTENT_ID } from "@/lib/mainContent";
import { tabbablesWithin } from "@/lib/tabbables";

const nothingHasFocus = () => document.activeElement === null || document.activeElement === document.body;

/**
 * What to give focus back to. A dialog opened from a menu item (a row's ⋯ → "Remove") was
 * opened from an element the menu removes as it closes, so focus came back to `<body>`;
 * the menu's own button, which names it through `aria-controls`, is where the person was.
 */
export function openerOf(active: Element | null): HTMLElement | null {
  const menu = active?.closest('[role="menu"]');
  if (menu?.id) {
    const button = Array.from(document.querySelectorAll<HTMLElement>("[aria-controls]")).find(
      (element) => element.getAttribute("aria-controls") === menu.id,
    );
    if (button) return button;
  }
  return active as HTMLElement | null;
}

/** A control and everything that holds it, innermost first, each with what stood just before it. */
export type Place = { at: HTMLElement; before: Element | null; path: string }[];

export function placeOf(from: Element | null): Place {
  const place: Place = [];
  for (let at = from as HTMLElement | null; at && at !== document.body; at = at.parentElement) {
    place.push({ at, before: at.previousElementSibling, path: window.location.pathname });
  }
  return place;
}

/** Where the control that left stood: in the thing focus rests on, after `after`. */
let gap: { on: HTMLElement; after: Element } | null = null;

/**
 * Rests focus on the nearest thing around a control that left which can still take it: in the page,
 * a menu or a dialog, and not in a part drawn empty (a hidden element refuses focus without a word).
 * Never on the control itself, which may still be there but greyed or hidden.
 */
export function restNear(place: Place): HTMLElement | null {
  const near = place.findIndex(
    ({ at }, i) => i > 0 && at.isConnected && at.closest("main,nav,header,[role=dialog]") && at.checkVisibility?.() !== false,
  );
  const on = place[near]?.at ?? document.getElementById(MAIN_CONTENT_ID);
  if (!on) return null;
  rest(on);
  const left = place[near - 1];
  // Not on another page, whose first Tab starts at its top.
  if (left?.before && on.contains(left.before) && left.path === window.location.pathname) gap = { on, after: left.before };
  return on;
}

/**
 * Tab from a resting place goes on from where the control stood, as a browser does by itself when
 * nothing takes the focus: somebody who deletes the fortieth of a hundred rows goes on to the
 * forty-first, and not to the first. True when it moved the focus.
 */
function tabFromGap(back: boolean): boolean {
  if (!gap || document.activeElement !== gap.on || !gap.after.isConnected) return false;
  const { on, after } = gap;
  const stops = tabbablesWithin(on.closest<HTMLElement>("[role=dialog]") ?? document.body).filter((at) => at.tabIndex >= 0);
  const next = stops.findIndex(
    (at) => !after.contains(at) && (after.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  const target = back ? stops[(next === -1 ? stops.length : next) - 1] : stops[next];
  if (!target) return false;
  target.focus();
  return true;
}

const BACK_WITHIN_MS = 3000;
/** Longer than the focus waits: a list of a hundred rows on a slow phone line. */
const PLACE_WITHIN_MS = 6000;

/** What a person does to move the page or to go on in it. */
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Puts focus on something that is not a control, so the next Tab goes on from there. */
export function rest(on: HTMLElement): void {
  gap = null;
  if (!on.hasAttribute("tabindex")) on.tabIndex = -1;
  on.setAttribute("data-focus-rest", "");
  on.focus({ preventScroll: true });
}

/**
 * Keeps the keyboard inside the page in the two consoles, where `<main>` is what scrolls and
 * the document does not: with focus on nothing, Page Down, Space and End do nothing at all.
 *
 * - A page that opens takes focus on `<main>`, unless something in it already has it. A link of
 *   the menu gives focus up too, as following a link does on any website.
 * - When what had focus leaves (a row that was removed, a button swapped for its answer) or is
 *   greyed, focus rests on the nearest thing around it that is still there, so the next Tab goes
 *   on from the same place (`tabFromGap`). A control that was only greyed gets focus back when it returns.
 * - Back from a page opened with the keyboard returns to the link that opened it, not to the top of
 *   a list of a hundred rows.
 * - Back, and the line that leads back over a page's name, open a page where it was left: a browser
 *   does that only for the document itself, and somebody working down a hundred leads started at the
 *   top after each one.
 * - Any other page opens at its top. The router scrolls the document, so the page's own scroll stayed as
 *   far down as the list it was opened from, and grew further as the new page filled in above it.
 * - A box of several lines reached with Tab is brought into view whole: the browser scrolls only as
 *   far as its caret, so most of the box stayed under the window's edge.
 */
export function MainFocus(): null {
  const path = usePathname();
  const opened = useRef(new Map<string, string>());
  const wentBack = useRef(false);
  const places = useRef(new Map<string, number>());
  const returning = useRef<{ path: string; top: number } | null>(null);

  useEffect(() => {
    // A press on a link from the keyboard is a click without a count.
    const follow = (event: MouseEvent) => {
      const link = event.detail === 0 && event.target instanceof Element ? event.target.closest("main a[href]") : null;
      if (link) opened.current.set(window.location.pathname, link.getAttribute("href") ?? "");
      else opened.current.delete(window.location.pathname);
      const way = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[data-way-back]") : null;
      if (way) returnTo(new URL(way.href, window.location.href).pathname);
    };
    const returnTo = (to: string) => {
      returning.current = { path: to, top: places.current.get(to) ?? 0 };
    };
    const back = () => {
      wentBack.current = true;
      // Read now: the page being left scrolls once more as it goes, and is counted to the new address.
      returnTo(window.location.pathname);
    };
    const scrolled = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.id === MAIN_CONTENT_ID) {
        places.current.set(window.location.pathname, event.target.scrollTop);
      }
    };
    document.addEventListener("click", follow, true);
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("click", follow, true);
      document.removeEventListener("scroll", scrolled, { capture: true });
      window.removeEventListener("popstate", back);
    };
  }, []);

  const shown = useRef(path);
  useEffect(() => {
    const place = returning.current;
    returning.current = null;
    const opens = shown.current !== path;
    shown.current = path;
    if (place?.path !== path) {
      // A link to a part of the page goes to that part (`scrollToHash`).
      const main = document.getElementById(MAIN_CONTENT_ID);
      if (opens && main && !window.location.hash) main.scrollTop = 0;
      return undefined;
    }
    // The list is drawn first empty, then with its rows: tried until it reaches down to the place, or
    // somebody moves the page themselves.
    let frame = 0;
    const until = performance.now() + PLACE_WITHIN_MS;
    const stop = () => {
      cancelAnimationFrame(frame);
      MOVES.forEach((move) => window.removeEventListener(move, stop, true));
    };
    const put = () => {
      const main = document.getElementById(MAIN_CONTENT_ID);
      if (main && main.scrollHeight - main.clientHeight >= place.top) {
        main.scrollTop = place.top;
        stop();
      } else if (performance.now() < until) frame = requestAnimationFrame(put);
      else stop();
    };
    MOVES.forEach((move) => window.addEventListener(move, stop, { capture: true, passive: true }));
    frame = requestAnimationFrame(put);
    return stop;
  }, [path]);

  useEffect(() => {
    const target = wentBack.current ? opened.current.get(path) : undefined;
    wentBack.current = false;
    if (target === undefined) return undefined;
    // The list may be read again first, so the link is looked for until it is there or somebody moves on.
    let frame = 0;
    const until = performance.now() + BACK_WITHIN_MS;
    const look = () => {
      const active = document.activeElement;
      const untouched = nothingHasFocus() || active?.id === MAIN_CONTENT_ID || active?.hasAttribute("data-focus-rest");
      if (!untouched) return;
      const link = Array.from(document.querySelectorAll<HTMLElement>("main a[href]")).find(
        (at) => at.getAttribute("href") === target && at.checkVisibility?.() !== false,
      );
      if (link) link.focus();
      else if (performance.now() < until) frame = requestAnimationFrame(look);
    };
    // After the frame that puts the focus on the page itself.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(look);
    });
    return () => cancelAnimationFrame(frame);
  }, [path]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (nothingHasFocus() || active?.closest("nav a")) {
        document.getElementById(MAIN_CONTENT_ID)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [path]);

  useEffect(() => {
    let around: Place = [];
    let greyed: { control: HTMLElement; restingOn: HTMLElement } | null = null;
    let frame = 0;
    let tabbed = false;

    const pressed = (event: Event) => {
      // Only the keyboard: a box that moves under the mouse puts the caret where nobody pressed.
      tabbed = event instanceof KeyboardEvent && event.key === "Tab";
      if (event instanceof KeyboardEvent && tabbed && !event.altKey && !event.ctrlKey && !event.metaKey && tabFromGap(event.shiftKey)) {
        event.preventDefault();
      }
    };
    const remember = (event: FocusEvent) => {
      if (tabbed && event.target instanceof HTMLTextAreaElement) {
        event.target.style.scrollMarginBlock ||= "1rem";
        event.target.scrollIntoView?.({ block: "nearest" });
      }
      // From a menu, its button: the menu is gone once an item is picked, and the button may go with it.
      around = placeOf(openerOf(event.target as Element | null));
      if (greyed && event.target !== greyed.restingOn) greyed = null;
    };
    const check = () => {
      const control = around[0]?.at;
      if (greyed && !greyed.control.matches(":disabled") && document.activeElement === greyed.restingOn) {
        const { control: back } = greyed;
        greyed = null;
        if (back.isConnected) back.focus({ preventScroll: true });
        return;
      }
      // The browser takes the focus from a greyed control only as it next draws, which changes nothing
      // this watches: greyed counts as lost at once.
      if (!control || !(nothingHasFocus() || (document.activeElement === control && control.matches(":disabled")))) return;
      const isGreyed = control.isConnected && control.matches(":disabled");
      // A row hidden while its removal is on the way drops the focus as one taken away does.
      const isHidden = control.checkVisibility?.() === false;
      if (control.isConnected && !isGreyed && !isHidden) return;
      const next = restNear(around);
      greyed = next && isGreyed ? { control, restingOn: next } : null;
    };
    const watch = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    });
    // On the way down: React stops a focus on the way up while the part it fell on is not woken yet, and
    // the page's first focus falls on the server's waiting shape.
    document.addEventListener("focusin", remember, true);
    document.addEventListener("keydown", pressed, true);
    document.addEventListener("pointerdown", pressed, true);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", remember, true);
      document.removeEventListener("keydown", pressed, true);
      document.removeEventListener("pointerdown", pressed, true);
      watch.disconnect();
    };
  }, []);
  return null;
}
