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
 *
 * A page of settings and things to do is a `SentenceList` of `SentenceRow`s (D-1229): an icon, one
 * sentence, and at most one word at the end. What a value or that word opens stands under its row
 * (`OpenUnder`).
 */

import { ChevronDown, Info, Pencil, type LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";

import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import type { Place } from "@/lib/places";
import { say } from "@/lib/words/say";

/** Where the open editor of a sentence goes; null outside one, and before its place is drawn. */
export const SentenceSlot = createContext<{ slot: HTMLElement | null } | null>(null);

/** What a value or an (i) opens, on the page's colour. */
const OPENED = "space-y-4 rounded-card bg-app p-4 not-has-[>:not([hidden])]:hidden [&_form]:pb-0";

export function SettingLine({
  children,
  className = "",
  before,
  end,
  endBelow = false,
  endInset = "max-sm:pl-12",
}: {
  children: ReactNode;
  className?: string;
  /** On a phone what stands at the end goes under the sentence: two buttons leave the words no room. */
  endBelow?: boolean;
  /** Under the sentence the end starts where the words do: past a 36px mark unless said otherwise. */
  endInset?: string;
  /** Stand beside the sentence, over what it opens: a row's icon, and the word at its end. */
  before?: ReactNode;
  end?: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const line = <div className={`leading-9 text-ink touch:leading-[3.25rem] ${className}`}>{children}</div>;
  return (
    <>
      <SentenceSlot.Provider value={{ slot }}>
        {before || end ? (
          <div className={`flex items-center gap-3 sm:gap-3.5 ${endBelow ? "max-sm:flex-wrap max-sm:gap-y-1.5" : ""}`}>
            {before}
            <div className={`min-w-0 flex-1 ${endBelow ? "max-sm:basis-2/3" : ""}`}>{line}</div>
            {end ? <div className={`shrink-0 ${endBelow ? `max-sm:w-full ${endInset}` : ""}`}>{end}</div> : null}
          </div>
        ) : (
          line
        )}
      </SentenceSlot.Provider>
      {/* Gone while nothing in it is open: what was opened once stays, hidden, with its typing. */}
      <div ref={setSlot} className={`mt-2 basis-full ${OPENED}`} />
    </>
  );
}

/** A card of rows, each one sentence. */
export function SentenceList({
  id,
  label,
  foot,
  bare = false,
  children,
}: {
  id?: string;
  label?: string;
  /** Under the last row: the rest of a long list. */
  foot?: ReactNode;
  /** The rows alone, where the place they stand in is a card already. */
  bare?: boolean;
  children: ReactNode;
}) {
  const rows = (
    <>
      <ul id={id} aria-label={label} className="divide-y divide-line">
        {children}
      </ul>
      {foot}
    </>
  );
  return bare ? <div>{rows}</div> : <Panel className="py-1! empty:hidden">{rows}</Panel>;
}

/** The parts of one row as cards of their own: the row's room is the page's colour, so they stand apart. */
export function RowCards({ children }: { children: ReactNode }) {
  return <div className="-mx-(--panel-x) -my-(--panel-y) space-y-3 rounded-b-[inherit] bg-app p-3 sm:p-4">{children}</div>;
}

/**
 * A card of sentences, with the name a screen reader finds it by: its rows say what it holds.
 * `heading` is "h2" where the card sits straight under the page's title.
 */
export function SentenceCard({
  id,
  title,
  listId,
  foot,
  heading: Heading = "h3",
  children,
}: {
  id?: string;
  title: string;
  heading?: "h2" | "h3";
  listId?: string;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <Heading className="sr-only">{title}</Heading>
      <SentenceList id={listId} label={title} foot={foot}>
        {children}
      </SentenceList>
    </section>
  );
}

/** A card of rows under a name of its own, with what it does behind an (i) and one word at its end. */
export function ListCard({
  title,
  info,
  end,
  heading: Heading = "h3",
  children,
}: {
  title: ReactNode;
  heading?: "h2" | "h3";
  info?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const id = useId();
  return (
    <Panel className="py-1!">
      <section aria-labelledby={id}>
        <SentenceSlot.Provider value={{ slot }}>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 border-b border-line py-2">
            <div className="flex items-center">
              <Heading id={id} className="text-body font-semibold text-ink">
                {title}
              </Heading>
              {info ? <RowInfo about={typeof title === "string" ? title.toLowerCase() : "this"}>{info}</RowInfo> : null}
            </div>
            {end}
          </div>
        </SentenceSlot.Provider>
        <div ref={setSlot} className={`my-2 ${OPENED}`} />
        {children}
      </section>
    </Panel>
  );
}

/**
 * On a phone a value in a row keeps the height of its line, so a sentence of two lines reads as one,
 * and takes a finger's 44px from the room above and below it.
 */
export const TIGHT_ON_TOUCH =
  "touch:leading-9.5! touch:[&_[data-chip]]:relative touch:[&_[data-chip]]:min-h-0! touch:[&_[data-chip]]:px-2 touch:[&_[data-chip]]:after:absolute touch:[&_[data-chip]]:after:-inset-y-2.5 touch:[&_[data-chip]]:after:inset-x-0 touch:[&_[data-chip]]:after:content-['']";

/** One row: its icon on its place's colour, its sentence, and a word or a button at its end. */
export function SentenceRow({
  ref,
  id,
  icon: Icon,
  place,
  plain = false,
  end,
  endBelow,
  children,
}: {
  ref?: Ref<HTMLLIElement>;
  /** For a link that lands on the row. */
  id?: string;
  icon: LucideIcon;
  /** `danger` is no place: the red of what cannot wait. */
  place: Place | "danger";
  /** The sentence holds no value to press, so its lines stand as close as any other text's. */
  plain?: boolean;
  end?: ReactNode;
  endBelow?: boolean;
  children: ReactNode;
}) {
  return (
    <li ref={ref} id={id} className="scroll-mt-24 py-3">
      <SettingLine
        className={plain ? "leading-snug! [overflow-wrap:anywhere]" : TIGHT_ON_TOUCH}
        before={
          <span
            aria-hidden
            data-place={place === "danger" ? undefined : place}
            className={`flex size-9 shrink-0 items-center justify-center rounded-[0.6875rem] ${place === "danger" ? "bg-danger-soft text-danger" : "bg-(--place-tint) text-(--place)"}`}
          >
            <Icon className="size-4.5" />
          </span>
        }
        end={end}
        endBelow={endBelow}
      >
        {children}
      </SettingLine>
    </li>
  );
}

/** A row about one thing: its own mark in place of an icon, what it is, and what can be done with it. */
export function ThingRow({
  ref,
  mark,
  end,
  endBelow,
  endInset,
  className = "",
  children,
}: {
  ref?: Ref<HTMLLIElement>;
  /** 36px square: an `IconTile`, a picture or a dot. */
  mark?: ReactNode;
  end?: ReactNode;
  endBelow?: boolean;
  endInset?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li ref={ref} className={`py-3 ${className}`}>
      <SettingLine className="text-body leading-snug! [overflow-wrap:anywhere]" before={mark} end={end} endBelow={endBelow} endInset={endInset}>
        {children}
      </SettingLine>
    </li>
  );
}

/** What stands at a row's end when it is more than one word. */
export function RowEnds({ children }: { children: ReactNode }) {
  return <span className="-mx-2 flex flex-wrap items-center gap-1 [&>*]:mx-0!">{children}</span>;
}

/** The word at a row's end that opens what the row is about, and closes it again. */
export function RowOpener({
  label,
  about,
  open,
  onPress,
}: {
  label: string;
  /** Heard after the label: a card has several of these. */
  about: string;
  open: boolean;
  onPress: () => void;
}) {
  return (
    <button type="button" aria-expanded={open} onClick={onPress} className={`${TEXT_ACTION} mx-0 -mr-2`}>
      {open ? say("Close") : label}
      <span className="sr-only">: {about}</span>
    </button>
  );
}

/** What a value or a `RowOpener` opens, under its row. Made at the first opening and kept after it, so
 *  closing it loses nothing typed there. */
export function OpenUnder({
  open,
  drawn = false,
  children,
}: {
  open: boolean;
  /** Made before it is opened, where Pip reads what it holds. */
  drawn?: boolean;
  children: ReactNode;
}) {
  const sentence = useContext(SentenceSlot);
  const [made, setMade] = useState(open || drawn);
  if (open && !made) setMade(true);
  if (!made || !sentence?.slot) return null;
  return createPortal(<div hidden={!open}>{children}</div>, sentence.slot);
}

/** A row's (i): what the setting does, under the row and across its width rather than in a note over it. */
export function RowInfo({ about, children }: { about: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Held to the last word before it by the word joiner, as `InfoTip` is. A finger's 44px is taken
          from the room round it, so a sentence on a phone keeps the (i) in its line. */}
      <span className="whitespace-nowrap">
        {"\u2060"}
        <button
          type="button"
          aria-expanded={open}
          aria-label={say("About {about}", { about })}
          onClick={() => setOpen(!open)}
          className="press relative -my-1 ml-1 inline-flex size-6 items-center justify-center rounded-full align-middle text-ink-faint hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand aria-expanded:bg-ink/[0.06] aria-expanded:text-ink touch:after:absolute touch:after:-inset-2.5 touch:after:content-['']"
        >
          <Info aria-hidden className="size-4" />
        </button>
      </span>
      <OpenUnder open={open}>
        <div className="space-y-2 text-body leading-normal text-ink-muted">{children}</div>
      </OpenUnder>
    </>
  );
}

/** Whether a row stands open, which a link that names it (`#who-hears`) also says. */
export function useOpenRow<E extends HTMLElement = HTMLLIElement>(id: string): [boolean, (next: boolean) => void, RefObject<E | null>] {
  const [open, setOpen] = useState(false);
  const row = useRef<E>(null);
  useEffect(() => {
    // The page draws the row after its data, when the browser's own jump has found no target.
    const named = () => {
      if (window.location.hash.slice(1) !== id) return;
      setOpen(true);
      row.current?.scrollIntoView?.({ block: "start" });
    };
    named();
    window.addEventListener("hashchange", named);
    return () => window.removeEventListener("hashchange", named);
  }, [id]);
  return [open, setOpen, row];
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
  verb = "Change",
  mark = "list",
  open,
  saved = false,
  onPress,
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  /** What the value is of: a sentence has up to three of these buttons. */
  name: string;
  /** What pressing it does, where that is not changing it. */
  verb?: "Change" | "Open";
  /** A pencil says a word is typed; the arrow, that there is something to choose or read. */
  mark?: "list" | "edit";
  open: boolean;
  /** It was just saved. */
  saved?: boolean;
  /** Left out for a reader who may not change it. */
  onPress?: () => void;
  children: ReactNode;
}) {
  const value = useId();
  if (!onPress && !open) return <span className="font-semibold">{children}</span>;
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-chip=""
        onClick={onPress}
        aria-expanded={open}
        aria-label={open ? say("Close: {name}", { name }) : verb === "Open" ? say("Open: {name}", { name }) : say("Change: {name}", { name })}
        // The label takes the place of the button's own words, so what is set now is said after it.
        aria-describedby={value}
        className={`press mx-0.5 first:ml-0 inline-flex max-w-full items-center gap-1.5 rounded-[0.5625rem] px-2.5 py-1 align-middle text-body leading-snug font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:min-h-11 ${
          open ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong hover:bg-brand-soft/70"
        }`}
      >
        <span id={value} className="min-w-0 [overflow-wrap:anywhere]">
          {children}
        </span>
        {mark === "edit" && !open ? (
          <Pencil aria-hidden className="h-3 w-3 shrink-0 opacity-70" />
        ) : (
          <ChevronDown aria-hidden className={`h-3 w-3 shrink-0 opacity-70 ${open ? "rotate-180" : ""}`} strokeWidth={3} />
        )}
      </button>
      <span role="status" className="sr-only">
        {saved ? say("Saved") : ""}
      </span>
    </>
  );
}

/** A value in a sentence with a list to pick from: the browser's own list opens on a press, which on a
 *  phone is the phone's. Nothing is saved by it: it narrows what is shown, or fills a form in. */
export function PickChip({
  id,
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  id?: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <span
      data-chip=""
      className="relative mx-0.5 inline-flex max-w-full items-center gap-1.5 rounded-[0.5625rem] bg-brand-soft px-2.5 py-1 align-middle text-body leading-snug font-semibold text-brand-strong has-disabled:opacity-60 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2"
    >
      <span aria-hidden className="min-w-0 [overflow-wrap:anywhere]">
        {options.find((option) => option.value === value)?.label}
      </span>
      <ChevronDown aria-hidden className="h-3 w-3 shrink-0 opacity-70" strokeWidth={3} />
      <select
        id={id}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 touch:-inset-y-2 touch:h-[calc(100%+1rem)]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/** A form written as sentences: words, boxes and values on one line, one box a line on a phone. */
export const FORM_SENTENCE =
  "flex flex-wrap items-start gap-x-2.5 gap-y-2 text-body text-ink max-sm:items-center sm:[&>[data-word]]:leading-10 sm:touch:[&>[data-word]]:leading-11 sm:[&>[data-chip]]:my-1.5";
