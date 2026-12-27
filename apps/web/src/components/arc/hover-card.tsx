"use client";

/**
 * A preview that appears while a pointer rests on (or keyboard focus sits on) a row's
 * link — a lead's last call and status, a call's outcome — so a desktop user can scan a
 * table without opening each record.
 *
 * Adapted from uiarc's `hover-card` (MIT, see ./LICENSE), on `@radix-ui/react-popover`
 * anchored to the trigger rather than Radix's own HoverCard package, which is not installed.
 *
 * Desktop only, and never the only route to anything: on a device that cannot hover
 * (`(hover: hover) and (pointer: fine)` false) it renders the trigger alone, and the link
 * still opens the record. The card does not take focus when it opens, so Tab moves on from
 * the link as if the card were not there; Escape closes it.
 */

import { useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import clsx from "clsx";

import { useMediaQuery } from "@/lib/useMediaQuery";

import { FLOATING_PANEL } from "./popover";

export type HoverCardProps = {
  /** The row's link (one element). It keeps its own click and keyboard behaviour. */
  trigger: ReactElement;
  /** The preview. Read-only facts; actions belong on the row or the record. */
  children: ReactNode;
  /** The card's accessible name: "Preview of Priya Reddy". */
  label: string;
  openDelay?: number;
  closeDelay?: number;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  className?: string;
};

const CAN_HOVER = "(hover: hover) and (pointer: fine)";

export function HoverCard({
  trigger,
  children,
  label,
  openDelay = 500,
  closeDelay = 150,
  side = "bottom",
  align = "start",
  className,
}: HoverCardProps) {
  const canHover = useMediaQuery(CAN_HOVER);
  const [open, setOpen] = useState(false);
  // Radix's parts are here once a pointer or the keyboard has come to the link, and stay for the card's way
  // out: closed, they were half of what a list of a hundred rows drew.
  const [reached, setReached] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  /** Where the pointer was when the row came under it; null once it has moved. */
  const restingAt = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!canHover) return trigger;

  const schedule = (next: boolean, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), delay);
  };
  const show = () => schedule(true, openDelay);
  const hide = () => schedule(false, closeDelay);

  return (
    <>
      <span
        ref={anchor}
        className="inline-flex min-w-0"
        // Only a pointer that moves on the row asks for its card. One left still while the page
        // moved under it (a dialog closed, the list scrolled) also sends `pointerenter`.
        onPointerEnter={(event) => {
          setReached(true);
          restingAt.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const at = restingAt.current;
          if (at === null || (at.x === event.clientX && at.y === event.clientY)) return;
          restingAt.current = null;
          show();
        }}
        onPointerLeave={hide}
        onFocus={() => {
          setReached(true);
          show();
        }}
        onBlur={hide}
      >
        {trigger}
      </span>
      {reached ? (
        <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
          <PopoverPrimitive.Anchor virtualRef={anchor as RefObject<HTMLSpanElement>} />
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content
              aria-label={label}
              side={side}
              align={align}
              sideOffset={6}
              collisionPadding={8}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onPointerEnter={() => window.clearTimeout(timer.current)}
              onPointerLeave={hide}
              className={clsx(FLOATING_PANEL, "w-72 max-w-[calc(100vw-1rem)] p-3 text-meta text-ink", className)}
            >
              {children}
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
      ) : null}
    </>
  );
}
