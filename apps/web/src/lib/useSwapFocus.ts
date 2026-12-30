import { useEffect, useRef } from "react";

import { tabbablesWithin } from "@/lib/focusTrap";
import { isLost } from "@/lib/useArrivalFocus";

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
    if (was.current === open) return;
    was.current = open;
    if (open) tabbablesWithin(form.current)[0]?.focus();
    else if (isLost(document.activeElement)) opener.current?.focus();
  }, [open]);
  return { opener, form };
}
