"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { MAIN_CONTENT_ID } from "@/lib/mainContent";

const nothingHasFocus = () => document.activeElement === null || document.activeElement === document.body;

function rest(on: HTMLElement): void {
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

    const remember = (event: FocusEvent) => {
      around = [];
      for (let at = event.target as HTMLElement | null; at && at !== document.body; at = at.parentElement) around.push(at);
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
      // Not the shell itself: it holds everything and scrolls nothing.
      const near = around.slice(1).find((at) => at.isConnected && at.closest("main,nav,header,[role=dialog]"));
      const next = near ?? document.getElementById(MAIN_CONTENT_ID);
      if (!next) return;
      greyed = isGreyed ? { control, restingOn: next } : null;
      rest(next);
    };
    const watch = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    });
    document.addEventListener("focusin", remember);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", remember);
      watch.disconnect();
    };
  }, []);
  return null;
}
