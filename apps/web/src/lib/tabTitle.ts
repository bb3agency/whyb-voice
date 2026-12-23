"use client";

import { useEffect } from "react";

const PRODUCT = "WHYB Voice";

/**
 * The browser tab's own name while a console page is open. Every page of a console shares the
 * site's title, so two tabs, and each step of the browser's history, all read "WHYB Voice".
 *
 * `null` where another part of the page names the tab. A screen's name and never a person's or a
 * number: the browser keeps these in its history.
 */
export function useTabTitle(name: string | null): void {
  useEffect(() => {
    if (name === null) return undefined;
    const wanted = `${name} · ${PRODUCT}`;
    const keep = () => {
      if (document.title !== wanted) document.title = wanted;
    };
    keep();
    // The router writes the site's title again when the page's data arrives, after this has run.
    const head = typeof MutationObserver === "undefined" ? null : new MutationObserver(keep);
    head?.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      head?.disconnect();
      document.title = PRODUCT;
    };
  }, [name]);
}
