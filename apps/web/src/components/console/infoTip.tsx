"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Info } from "lucide-react";

import { Popover, type PopoverAlign } from "@/components/arc/popover";
import { say } from "@/lib/words/say";

/** Which side of the ⓘ its note lines up with, for every tip in one place: a page's own line sits at
 *  the page's left edge, where a centred note stands out past it. */
export const TipAlign = createContext<PopoverAlign>("center");

/**
 * THE ⓘ — where help prose goes when the line it explains stays on screen.
 *
 * A click (or tap, or Enter) opens it and it stays open until dismissed, which is the
 * "toggletip" shape rather than a hover tooltip: a hover-only tip is unreachable on a
 * phone and by keyboard, and it is the reader on a phone this console is built for
 * (UX-DOCTRINE §8.6). Focus moves into the panel so a screen reader reads it; Escape or
 * a press outside closes it. For a desktop-only label on an icon button, the kit's
 * `Tooltip` is the control instead.
 *
 * Never for a compliance sentence, an error or a refusal: those stay visible
 * (UX-DOCTRINE §3, §8.7). This is for explanation a reader can do without.
 */
export function InfoTip({
  label,
  children,
  align,
  afterWords = false,
  className = "",
}: {
  /** What the tip is about — the button reads "About <label>". */
  label: string;
  children: ReactNode;
  align?: PopoverAlign;
  /** It ends a title or a name that can wrap: written straight after the words, in the same line,
   *  it stays beside the last of them. */
  afterWords?: boolean;
  className?: string;
}) {
  const usual = useContext(TipAlign);
  const tip = (
    <Popover
      toRead
      label={label}
      align={align ?? usual}
      className="w-72"
      trigger={
        // `touch:-my-2.5` keeps the 44px touch target while the button takes only 24px of
        // its line, so an ⓘ at the end of a sentence does not open a gap above it.
        <button
          type="button"
          data-slot="info-tip"
          aria-label={say("About {label}", { label })}
          className={`press inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle text-ink-faint hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand data-[state=open]:bg-ink/[0.06] data-[state=open]:text-ink touch:-my-2.5 touch:h-11 touch:w-11 ${afterWords ? "-my-1 ml-1" : className}`}
        >
          <Info aria-hidden className="h-4 w-4" />
        </button>
      }
    >
      <div className="space-y-2 text-[0.8125rem] text-ink-muted">{children}</div>
    </Popover>
  );
  if (!afterWords) return tip;
  // A line can break before a button whatever character stands there, so the button's own width is
  // held as padding on a word joiner, which cannot leave the word before it. The button lies in it.
  // Padding BEFORE the joiner: after it, the line did not wrap for it and the page scrolled sideways.
  // Text set so large that a word fills the line leaves no room for that: there the button may go under.
  return (
    <>
      <span aria-hidden className={`pl-7 touch:pl-12 max-[18rem]:pl-0! ${className}`}>
        {"\u2060"}
      </span>
      <span className={`-ml-7 touch:-ml-12 max-[18rem]:ml-0! ${className}`}>{tip}</span>
    </>
  );
}
