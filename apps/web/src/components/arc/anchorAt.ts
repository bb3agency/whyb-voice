"use client";

import { useLayoutEffect, type Ref, type RefObject } from "react";

/**
 * Stands where a Radix part takes its trigger or anchor (`asChild`) and hands it the element at `at`
 * instead of drawing one.
 *
 * Radix's menu and popover are a dozen components each, closed as well as open, and a list has one of each
 * on every row: a hundred rows of closed menus were half of everything drawn. So the trigger is drawn
 * alone, and the parts are added beside it when somebody reaches for it. Wrapping it then would replace the
 * very button being pressed, which loses the press and the focus.
 */
export function AnchorAt({ at, ref }: { at: RefObject<HTMLElement | null>; ref?: Ref<HTMLElement> }): null {
  useLayoutEffect(() => {
    if (typeof ref === "function") {
      const cleanup = ref(at.current);
      return () => {
        if (typeof cleanup === "function") cleanup();
        else ref(null);
      };
    }
    if (ref) {
      ref.current = at.current;
      return () => {
        ref.current = null;
      };
    }
    return undefined;
  }, [at, ref]);
  return null;
}
