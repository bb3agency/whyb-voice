"use client";

import { useEffect, useState, type RefObject } from "react";
import { say } from "@/lib/words/say";

const STOPS =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';

/** What Tab stops at inside `root`, in order. */
function stopsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(STOPS)].filter(
    (element) => element.tabIndex >= 0 && element.dataset.slot !== "skip-part" && (element.checkVisibility?.() ?? true),
  );
}

/** What a part calls itself: its heading, or the name of the list it holds. */
function nameOf(part: HTMLElement): string {
  const heading = part.querySelector("h1, h2, h3, h4")?.textContent?.trim();
  return heading || (part.querySelector('[role="region"][aria-label]')?.getAttribute("aria-label") ?? "");
}

/** A part with fewer stops than this is passed as fast as a way past it would be. */
const MANY = 8;

/**
 * The keyboard's way past a long part of a page: "Skip Opening hours", seen only while it has the
 * focus, as the page's own skip link is. It goes to the first control after the part, so nothing is
 * out of reach. Drawn before the part and never inside it, where it would count as a first child.
 */
export function SkipPart({ part, name }: { part: RefObject<HTMLElement | null>; name?: string }) {
  const [label, setLabel] = useState<string | null>(null);

  // Folds, pages and answers that arrive change how much there is to pass, and with it the height.
  useEffect(() => {
    const element = part.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const long = stopsIn(element).length >= MANY;
      setLabel(long ? (name ?? nameOf(element)) : null);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [part, name]);

  if (label === null) return null;
  const pass = () => {
    const element = part.current;
    if (!element) return;
    const place = element.closest('[role="dialog"]') ?? document;
    const after = stopsIn(place).find(
      (stop) =>
        !element.contains(stop) && Boolean(element.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
    (after ?? stopsIn(element).at(-1))?.focus();
  };
  return (
    <button
      type="button"
      data-slot="skip-part"
      onClick={pass}
      className="sr-only focus:not-sr-only focus:absolute focus:z-sticky focus:max-w-80 focus:truncate focus:rounded-md focus:border focus:border-line focus:bg-surface focus:px-3 focus:py-1.5 focus:text-meta focus:font-semibold focus:text-ink focus:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      {label === "" ? say("Skip this part") : say("Skip {label}", { label })}
    </button>
  );
}
