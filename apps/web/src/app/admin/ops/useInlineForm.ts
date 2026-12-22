import { useCallback, useEffect, useRef, useState } from "react";

/** The first box to type in, or the first control when a form has none. */
const FIRST = "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [role=radio], button:not(:disabled)";

/**
 * A form that stands closed behind the button that opens it, on the same row.
 *
 * Opening puts the reader in its first box. Closing, by Cancel or by a save, hands focus back to
 * the button that opened it: the form took its own focus with it, and the page would otherwise
 * slide under the reader with nothing left focused. `savedAt` is for the `SavedTick` beside it.
 *
 * `landing` is for a form whose result is somewhere else, or whose opener is closed by the save:
 * after a save that element (with `tabIndex={-1}`) takes focus instead, wherever it is on the page.
 */
export function useInlineForm() {
  const [open, setOpen] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const opener = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const landing = useRef<HTMLElement | null>(null);
  const landed = useRef(false);
  const was = useRef(false);

  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    if (!open) {
      const at = landed.current ? landing.current : null;
      landed.current = false;
      (at ?? opener.current)?.focus();
      return;
    }
    // Under a finger the keyboard would cover half of the form that just opened.
    if (window.matchMedia?.("(pointer: coarse)").matches) form.current?.scrollIntoView?.({ block: "nearest" });
    else form.current?.querySelector<HTMLElement>(FIRST)?.focus();
  }, [open]);

  const show = useCallback(() => {
    setSavedAt(0);
    setOpen(true);
  }, []);
  const cancel = useCallback(() => setOpen(false), []);
  const saved = useCallback(() => {
    landed.current = true;
    setSavedAt(Date.now());
    setOpen(false);
  }, []);
  return { open, show, cancel, saved, savedAt, opener, form, landing };
}
