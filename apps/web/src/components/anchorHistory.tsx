"use client";

import { useEffect } from "react";

/**
 * Lets Back return over a plain link to a part of the page (`<a href="#step-pledge">`). The browser makes
 * that history entry itself, and Next's router leaves an entry it did not write alone: coming back to one
 * from another page changed the address and kept the other page on the screen. Written once through the
 * router's own `replaceState`, the entry is one it knows.
 */
export function AnchorHistory(): null {
  useEffect(() => {
    const adopt = () => {
      if (window.history.state === null) window.history.replaceState(null, "", window.location.href);
    };
    window.addEventListener("hashchange", adopt);
    return () => window.removeEventListener("hashchange", adopt);
  }, []);
  return null;
}
