"use client";

import { useEffect } from "react";

/** A link to a folded part of the page opens it. Chrome does this by itself; Safari does not. */
export function OpenFromHash() {
  useEffect(() => {
    const open = () => {
      const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
      const fold = target?.closest("details") ?? target?.querySelector("details");
      if (!target || !fold || fold.open) return;
      fold.open = true;
      target.scrollIntoView();
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
