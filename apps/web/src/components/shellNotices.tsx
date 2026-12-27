"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { say } from "@/lib/words/say";

/**
 * THE NOTICES AT THE HEAD OF THE PAGE, most urgent first (D-1228). Each decides for itself whether it
 * has anything to say, and is one line (`NoticePill`). Only the first is shown; the others wait behind
 * "2 more" on it, because the page is what somebody came for.
 *
 * It counts what was drawn rather than asking each one: their reasons live in several different reads,
 * and a second copy of those conditions here would drift from the notices themselves.
 */
export function ShellNotices({
  children,
  edge = false,
}: {
  children: ReactNode;
  /** The page has the window to itself and no margin of its own ("Meet your agent"). */
  edge?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [slot, setSlot] = useState<Element | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const notices = box.current;
    if (!notices) return;
    const read = () => {
      setCount(notices.childElementCount);
      setSlot(notices.firstElementChild?.querySelector("[data-more]") ?? null);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(notices, { childList: true });
    return () => watch.disconnect();
  }, []);
  const rest = count - 1;
  return (
    <>
      <div ref={box} className={`${edge ? "px-4 pt-3 lg:px-3" : "mb-4 lg:mb-5"} space-y-2 empty:hidden ${open ? "" : "[&>*:nth-child(n+2)]:hidden"}`}>
        {children}
      </div>
      {rest > 0 && slot
        ? createPortal(
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="shrink-0 rounded-full bg-surface-muted px-2.5 py-0.5 text-meta font-semibold text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-9"
            >
              {open ? (
                say("Fewer")
              ) : (
                <>
                  {/* On a phone the words beside it need the room. */}
                  <span aria-hidden className="sm:hidden">+{rest}</span>
                  <span className="max-sm:sr-only">{say("{rest} more", { rest })}</span>
                </>
              )}{" "}
              <span className="sr-only">{rest === 1 ? "notice" : "notices"}</span>
            </button>,
            slot,
          )
        : null}
    </>
  );
}
