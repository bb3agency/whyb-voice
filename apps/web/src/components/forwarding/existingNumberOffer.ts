"use client";

import { useCallback, useEffect, useState } from "react";

const KEY = (slug: string) => `whyb:existing-number-prompt:${slug}`;

/** Remember on this device that the client chose "Not now". Storage may be unavailable. */
export function dismissExistingNumberOffer(slug: string): void {
  try {
    window.localStorage.setItem(KEY(slug), "dismissed");
  } catch {
    // Private mode or blocked storage: the offer simply shows again next time.
  }
}

function dismissed(slug: string): boolean {
  try {
    return window.localStorage.getItem(KEY(slug)) === "dismissed";
  } catch {
    return false;
  }
}

/**
 * The offer to keep the number callers already know (D-746), inside the box of incoming calls.
 * "Not now" hides it on this device; the flow is always in Settings > Phone numbers.
 */
export function useExistingNumberOffer(slug: string): { shown: boolean; dismiss: () => void } {
  // Read after mount: storage does not exist during the server render.
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(!dismissed(slug)), [slug]);
  const dismiss = useCallback(() => {
    dismissExistingNumberOffer(slug);
    setShown(false);
  }, [slug]);
  return { shown, dismiss };
}
