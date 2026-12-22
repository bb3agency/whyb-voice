"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { TEXT_ACTION_SM } from "@/components/console/section";

/** Strips that stand in full on a wide screen, where each is one line; from the next one on, only the
 *  first does. A phone, where one takes three lines, shows one from the start. */
const SHOWN_IN_FULL = 2;

/**
 * THE STRIPS OVER THE BAR, most urgent first. Each decides for itself whether it has anything to
 * say, and several at once left a phone hardly any page, so the first stays and the rest
 * wait behind one button: past two of them, and on a phone past one.
 *
 * It counts what was drawn rather than asking each strip: their reasons live in five different
 * reads, and a second copy of those conditions here would drift from the strips themselves.
 */
export function ShellNotices({ place, children }: { place: "frame" | "page"; children: ReactNode }) {
  // A phone on its side has no height to spare for a strip that stays: there they stand at the
  // head of the page and scroll away with it. One of the two places draws them, never both.
  const short = useShortWindow();
  return short === (place === "page") ? <Strips page={short}>{children}</Strips> : null;
}

const SHORT = "(max-height: 500px)";

function useShortWindow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(SHORT);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(SHORT).matches,
    () => false,
  );
}

function Strips({ page, children }: { page: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const strips = box.current;
    if (!strips) return;
    const read = () => setCount(strips.childElementCount);
    read();
    const watch = new MutationObserver(read);
    watch.observe(strips, { childList: true });
    return () => watch.disconnect();
  }, []);
  const many = count > 1;
  const phoneOnly = count <= SHOWN_IN_FULL;
  const rest = count - 1;
  return (
    // On the page they go edge to edge, over the page's own padding.
    <div className={!page ? "contents" : count > 0 ? "-mx-4 -mt-4 mb-4 lg:-mx-8 lg:-mt-8 lg:mb-8" : undefined}>
      <div ref={box} className={`shrink-0 ${!many || open ? "" : phoneOnly ? "max-sm:[&>*:nth-child(n+2)]:hidden" : "[&>*:nth-child(n+2)]:hidden"}`}>
        {children}
      </div>
      {many ? (
        <div className={`shrink-0 border-b border-line bg-surface px-4 py-1 lg:px-[18px] ${phoneOnly ? "sm:hidden" : ""}`}>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${TEXT_ACTION_SM} -mx-2`}>
            {open ? "Show fewer notices" : rest === 1 ? "1 more notice" : `${rest} more notices`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
