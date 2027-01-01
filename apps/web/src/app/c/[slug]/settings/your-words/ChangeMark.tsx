"use client";

import { Pencil } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { say } from "@/lib/words/say";

/** The pencil that opens what a word is changed with, and closes it again. What is set now is said after
 *  the button's name. Drawn as its words alone for a reader who may not change it. */
export function ChangeMark({
  ref,
  name,
  open,
  saved,
  onPress,
  describedBy,
  className = "",
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  name: string;
  open: boolean;
  /** It was just saved. */
  saved: boolean;
  onPress: () => void;
  /** Where the word itself stands, when it is not the button's own. */
  describedBy: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-label={open ? say("Close: {name}", { name }) : say("Change: {name}", { name })}
        aria-describedby={describedBy}
        onClick={onPress}
        className={`press inline-flex min-w-0 items-center gap-1.5 rounded-sm text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:min-h-11 ${className}`}
      >
        {children}
        <Pencil aria-hidden className="size-3.5 shrink-0 text-brand-strong dark:text-brand-bright" />
      </button>
      <span role="status" className="sr-only">
        {saved ? say("Saved") : ""}
      </span>
    </>
  );
}
