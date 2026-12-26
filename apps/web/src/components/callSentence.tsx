"use client";

/**
 * A CALL SETTING AS PART OF A SENTENCE (founder, 26 Dec 2026, D-1227): "Asks [3 times] after
 * [20 seconds]". Ten rows of names, values and Change buttons read as a control panel; the same ten
 * settings read as what the agent does when each value stands in the sentence it belongs to.
 *
 * `SettingLine` is one sentence. A setting drawn inside it (`EditableSetting` in
 * `callHandlingRows`) is a pressable value, and its editor opens under the sentence, across its whole
 * width. The same setting outside one is the row it always was, which the operator's console and the
 * account's defaults use.
 */

import { ChevronDown, type LucideIcon } from "lucide-react";
import { createContext, useState, type ReactNode, type Ref } from "react";

import type { Place } from "@/lib/places";

/** Where the open editor of a sentence goes; null outside one, and before its place is drawn. */
export const SentenceSlot = createContext<{ slot: HTMLElement | null } | null>(null);

export function SettingLine({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <SentenceSlot.Provider value={{ slot }}>
        <div className={`leading-9 text-ink touch:leading-[3.25rem] ${className}`}>{children}</div>
      </SentenceSlot.Provider>
      <div ref={setSlot} className="mt-2 basis-full space-y-4 rounded-card bg-app p-4 empty:hidden [&_form]:pb-0" />
    </>
  );
}

/** One moment of a call: its icon, when it is, and the sentences of what the agent does then. */
export function CallMoment({
  icon: Icon,
  place,
  title,
  children,
}: {
  icon: LucideIcon;
  place: Place;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3.5 py-4">
      <span
        aria-hidden
        data-place={place}
        className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[0.75rem] bg-(--place-tint) text-(--place) sm:size-10"
      >
        <Icon className="size-[1.1875rem]" />
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="text-meta font-normal text-ink-muted">{title}</h4>
        {children}
      </div>
    </li>
  );
}

/** A value in a sentence. Pressed, it opens what it is set with; for a reader it is only words. */
export function ValueChip({
  ref,
  name,
  open,
  saved,
  onPress,
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  /** What the value is of: a sentence has up to three of these buttons. */
  name: string;
  open: boolean;
  /** It was just saved. */
  saved: boolean;
  /** Left out for a reader who may not change it. */
  onPress?: () => void;
  children: ReactNode;
}) {
  if (!onPress && !open) return <span className="font-semibold">{children}</span>;
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={onPress}
        aria-expanded={open}
        aria-label={`${open ? "Close" : "Change"}: ${name}`}
        className={`press mx-0.5 first:ml-0 inline-flex max-w-full items-center gap-1.5 rounded-[0.5625rem] px-2.5 py-1 align-middle text-body leading-snug font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:min-h-11 ${
          open ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong hover:bg-brand-soft/70"
        }`}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        <ChevronDown aria-hidden className={`h-3 w-3 shrink-0 opacity-70 ${open ? "rotate-180" : ""}`} strokeWidth={3} />
      </button>
      <span role="status" className="sr-only">
        {saved ? "Saved" : ""}
      </span>
    </>
  );
}
