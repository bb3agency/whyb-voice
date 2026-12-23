"use client";

/**
 * A hover/focus label for an ICON-ONLY control on a pointer device, on
 * `@radix-ui/react-tooltip` (adapted from uiarc's `tooltip`, MIT, see ./LICENSE).
 *
 * A tooltip repeats the control's accessible name for sighted mouse users; it never holds
 * information found nowhere else, because a phone cannot hover. Help text a reader needs
 * goes in an `InfoTip` (a tap-to-open toggletip) or on the screen.
 *
 * Grouped delay comes from `TooltipProvider` (mounted once in `app/providers.tsx`): the
 * first tip waits 400ms, and moving to a neighbour within 300ms opens it at once, which is
 * what makes a toolbar of icons feel quick without tips flashing as the pointer crosses it.
 */

import { createContext, useContext, useState, type ReactElement, type ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

const Provided = createContext(false);

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={300}>
      <Provided.Provider value>{children}</Provided.Provider>
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({
  content,
  children,
  side = "top",
  at = "rest",
  off = false,
  opensOnPress = false,
}: {
  /** Short: the control's name, or its name and shortcut. */
  content: ReactNode;
  /** One focusable element, usually an icon `<button>` with its own `aria-label`. */
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
  /** `once` for a column of bare icons, where the tip is the only name a mouse user gets. */
  at?: "rest" | "once";
  /** The name is on the screen just now, so there is no tip; the control stays mounted. */
  off?: boolean;
  /** Pressing opens it too, for a control that does nothing but say why: a phone cannot hover. */
  opensOnPress?: boolean;
}) {
  const provided = useContext(Provided);
  const [open, setOpen] = useState(false);
  const tip = (
    <TooltipPrimitive.Root
      open={open && !off}
      onOpenChange={setOpen}
      delayDuration={at === "once" ? 0 : undefined}
    >
      <TooltipPrimitive.Trigger
        asChild
        onClick={
          opensOnPress
            ? (event) => {
                // Radix closes a tip when its control is pressed.
                event.preventDefault();
                setOpen(true);
              }
            : undefined
        }
      >
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="popover-enter z-popover max-w-64 rounded-md bg-ink px-2 py-1 text-[0.75rem] leading-4 [:root:has([data-look=whyb])_&]:text-meta text-surface shadow-raised"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
  // A screen rendered outside the app providers (a unit test) still gets a working tip.
  return provided ? tip : <TooltipProvider>{tip}</TooltipProvider>;
}
