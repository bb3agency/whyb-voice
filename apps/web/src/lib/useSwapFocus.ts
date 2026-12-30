import { useEffect, useRef } from "react";

import { tabbablesWithin } from "@/lib/tabbables";
import { isLost } from "@/lib/useArrivalFocus";

/** How long a form may still be reading what it offers before its first box is there. */
const WAIT_MS = 10_000;

/**
 * For a button that gives its place to a small form and gets it back. The pressed button leaves
 * the page as the form opens, and `MainFocus` can only rest the keyboard on the part around it,
 * before everything else in that part. So opening goes to the form's first box, and closing goes
 * back to the button, unless the person has already gone on to another control.
 *
 * A form that opens under its button, with the button still there, needs none of this.
 */
export function useSwapFocus<Form extends HTMLElement = HTMLFormElement>(open: boolean) {
  const opener = useRef<HTMLButtonElement>(null);
  const form = useRef<Form>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return undefined;
    was.current = open;
    if (!open) {
      if (isLost(document.activeElement)) opener.current?.focus();
      return undefined;
    }
    const land = () => {
      const first = tabbablesWithin(form.current)[0];
      first?.focus();
      return first !== undefined;
    };
    if (land()) return undefined;
    const until = Date.now() + WAIT_MS;
    const timer = window.setInterval(() => {
      if (!isLost(document.activeElement) || Date.now() > until || land()) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [open]);
  return { opener, form };
}
