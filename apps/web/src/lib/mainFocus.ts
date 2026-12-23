"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { MAIN_CONTENT_ID } from "@/lib/mainContent";

const nothingHasFocus = () => document.activeElement === null || document.activeElement === document.body;

/**
 * The nearest thing around a control that left which can still take focus: in the page, a menu or
 * a dialog, and not in a part drawn empty (a hidden element refuses focus without a word).
 */
export function nearestStanding(around: HTMLElement[]): HTMLElement | null {
  const near = around.find(
    (at) => at.isConnected && at.closest("main,nav,header,[role=dialog]") && at.checkVisibility?.() !== false,
  );
  return near ?? document.getElementById(MAIN_CONTENT_ID);
}

/** An element and everything that holds it, innermost first. */
export function chainOf(from: Element | null): HTMLElement[] {
  const chain: HTMLElement[] = [];
  for (let at = from as HTMLElement | null; at && at !== document.body; at = at.parentElement) chain.push(at);
  return chain;
}

/** Puts focus on something that is not a control, so the next Tab goes on from there. */
export function rest(on: HTMLElement): void {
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
 *   on from the same place. A control that was only greyed gets focus back when it returns.
 * - A box of several lines reached with Tab is brought into view whole: the browser scrolls only as
 *   far as its caret, so most of the box stayed under the window's edge.
 */
export function MainFocus(): null {
  const path = usePathname();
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
    let around: HTMLElement[] = [];
    let greyed: { control: HTMLElement; restingOn: HTMLElement } | null = null;
    let frame = 0;
    let tabbed = false;

    const pressed = (event: Event) => {
      // Only the keyboard: a box that moves under the mouse puts the caret where nobody pressed.
      tabbed = event instanceof KeyboardEvent && event.key === "Tab";
    };
    const remember = (event: FocusEvent) => {
      if (tabbed && event.target instanceof HTMLTextAreaElement) {
        event.target.style.scrollMarginBlock ||= "1rem";
        event.target.scrollIntoView?.({ block: "nearest" });
      }
      around = chainOf(event.target as Element | null);
      if (greyed && event.target !== greyed.restingOn) greyed = null;
    };
    const check = () => {
      const [control] = around;
      if (greyed && !greyed.control.matches(":disabled") && document.activeElement === greyed.restingOn) {
        const { control: back } = greyed;
        greyed = null;
        if (back.isConnected) back.focus({ preventScroll: true });
        return;
      }
      if (!control || !nothingHasFocus()) return;
      const isGreyed = control.isConnected && control.matches(":disabled");
      if (control.isConnected && !isGreyed) return;
      const next = nearestStanding(around.slice(1));
      if (!next) return;
      greyed = isGreyed ? { control, restingOn: next } : null;
      rest(next);
    };
    const watch = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    });
    document.addEventListener("focusin", remember);
    document.addEventListener("keydown", pressed, true);
    document.addEventListener("pointerdown", pressed, true);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", remember);
      document.removeEventListener("keydown", pressed, true);
      document.removeEventListener("pointerdown", pressed, true);
      watch.disconnect();
    };
  }, []);
  return null;
}
