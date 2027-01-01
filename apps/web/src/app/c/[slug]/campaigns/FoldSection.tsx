"use client";

/**
 * A FOLDABLE SECTION: a white card whose head stands on the section's own colour, with a chevron,
 * its icon on white, its name and its one-line description. Pressing the head folds the card to
 * it. Each section has its own colour so the eye finds it again (founder, 15 Nov 2026); the name and
 * icon go with it, so colour is never the only signal. The colour fills the head, as it does the
 * open row of the menu, and is not a stripe down the card's side.
 *
 * `FoldGroup` adds Collapse all / Expand all for every section inside it. A command is a
 * counter rather than a boolean so pressing the same one twice still reaches sections a
 * person has opened or closed by hand since.
 *
 * Each section remembers whether it was last folded, per page and per browser (founder,
 * 16 Nov 2026), until its own pill or Collapse all / Expand all changes it. Browser storage
 * is right for this: it is one person's view, not shared data, and losing it only reopens
 * the section.
 *
 * `FoldGroup rows` draws the sections as rows of one card, folded until opened (founder, 26 Dec
 * 2026: "everything simple and minimal in terms of displayed textual content"). A folded row says
 * what the section holds now (`value`) in place of what it is for; its colour stands behind its
 * icon, and fills the head once it is open. What it is for waits behind the (i) of the open row.
 */

import {
  Activity,
  AudioLines,
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  Info,
  PhoneCall,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { InfoTip } from "@/components/console/infoTip";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { keepInView } from "@/lib/keepInView";
import type { Place } from "@/lib/places";
import { say } from "@/lib/words/say";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

type Command = { open: boolean; seq: number };
const FoldCommand = createContext<Command | null>(null);

/** Set inside `FoldGroup rows`: each row says whether it is open, for the one button over them. */
const FoldRows = createContext<((id: string, open: boolean | null) => void) | null>(null);

const FoldHidden = createContext(false);

/**
 * Takes the sections inside it off the page and keeps them as they are, half-typed words included.
 * Open all does not count them or move them while they are away.
 */
export function HideFolds({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return <FoldHidden.Provider value={hidden}>{children}</FoldHidden.Provider>;
}

/** True inside `HideFolds hidden`, for what a section shows in place of its row. */
export const useFoldHidden = () => useContext(FoldHidden);

/** A folded row whose read failed: the reason and Try again are inside. */
export const NOT_LOADED = () => say("Did not load");

const OPEN_SECTION_EVENT = "whyb:open-section";

/** Opens the folded section with this element id: something is about to be shown inside it. */
export function openFold(id: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_SECTION_EVENT, { detail: id }));
}

/** What a person does to move the page themselves. */
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
/** Longer than the sections over it take to load. */
const LANDING_MS = 4000;

/**
 * Brings a section a link names to the top, and keeps it there while the ones over it fill in and
 * push it down, until the page is moved by hand. Returns what stops it.
 */
function landOn(section: HTMLElement | null): () => void {
  if (!section) return () => {};
  const until = performance.now() + LANDING_MS;
  let landed: number | null = null;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    MOVES.forEach((move) => window.removeEventListener(move, stop, true));
  };
  const put = () => {
    // Nothing to scroll to while its tab is not the open one.
    if (section.getClientRects().length > 0 && section.getBoundingClientRect().top !== landed) {
      section.scrollIntoView?.({ block: "start" });
      landed = section.getBoundingClientRect().top;
    }
    if (performance.now() < until) frame = requestAnimationFrame(put);
    else stop();
  };
  MOVES.forEach((move) => window.addEventListener(move, stop, { capture: true, passive: true }));
  section.scrollIntoView?.({ block: "start" });
  frame = requestAnimationFrame(put);
  return stop;
}

function readFold(key: string): boolean | null {
  try {
    const value = window.localStorage.getItem(key);
    return value === "open" ? true : value === "closed" ? false : null;
  } catch {
    return null;
  }
}

function writeFold(key: string, open: boolean): void {
  try {
    window.localStorage.setItem(key, open ? "open" : "closed");
  } catch {
    // No storage (a private window): the section still folds, it just is not remembered.
  }
}

export type FoldTone =
  | "task"
  | "materials"
  | "message"
  | "generate"
  | "script"
  | "agent"
  | "test"
  | "compliance"
  | "add"
  | "people"
  | "settings"
  | "progress"
  | "results"
  | "details";

/** One colour (`app/places.css`) and icon per section, so that no two that stand together share one. */
const TONE: Record<FoldTone, { place: Place; icon: LucideIcon }> = {
  task: { place: "sunrise", icon: Target },
  materials: { place: "sea", icon: FileText },
  generate: { place: "festival", icon: Sparkles },
  script: { place: "evening", icon: ScrollText },
  // Where the script stands, so in its colour.
  message: { place: "evening", icon: AudioLines },
  agent: { place: "garden", icon: Bot },
  test: { place: "rose", icon: PhoneCall },
  compliance: { place: "festival", icon: ShieldCheck },
  add: { place: "garden", icon: UserPlus },
  people: { place: "sea", icon: Users },
  settings: { place: "green", icon: SlidersHorizontal },
  // A running campaign's page.
  progress: { place: "green", icon: Activity },
  results: { place: "evening", icon: BarChart3 },
  details: { place: "festival", icon: Info },
};

export function FoldGroup({
  header,
  actions,
  children,
  rows = false,
  className = "",
}: {
  /** One card of rows, folded at first, with one Open all / Close all level with the tabs over it. */
  rows?: boolean;
  /** Shown left of the buttons, such as the step's own heading. */
  header?: ReactNode;
  /** More buttons beside Collapse all / Expand all, such as Start campaign. */
  actions?: ReactNode;
  children: ReactNode;
  /** Spacing between the sections. */
  className?: string;
}) {
  const [command, setCommand] = useState<Command | null>(null);
  const press = (open: boolean) => setCommand((c) => ({ open, seq: (c?.seq ?? 0) + 1 }));
  const [states, setStates] = useState<Readonly<Record<string, boolean>>>({});
  const report = useCallback((id: string, open: boolean | null) => {
    setStates((now) => {
      if (open === null) return Object.fromEntries(Object.entries(now).filter(([key]) => key !== id));
      return now[id] === open ? now : { ...now, [id]: open };
    });
  }, []);
  if (rows) {
    const each = Object.values(states);
    const allOpen = each.length > 0 && each.every(Boolean);
    const Icon = allOpen ? ChevronsDownUp : ChevronsUpDown;
    return (
      <FoldCommand.Provider value={command}>
        <FoldRows.Provider value={report}>
          {/* Level with the tabs, whose row leaves it room; under the rows on a phone, where the tabs
              take the width. A finger's button is 10px taller, so it starts that much higher to end
              where the tabs do. One section has nothing to open or close together. */}
          <div className="relative flex flex-col">
            {each.length > 1 ? (
              <button
                type="button"
                className={`${SECONDARY_BUTTON_SM} max-sm:order-last max-sm:mt-3 max-sm:self-end sm:absolute sm:right-0 sm:-top-12 touch:sm:-top-14.5`}
                onClick={(e) => {
                  keepInView(e.currentTarget);
                  press(!allOpen);
                }}
              >
                <Icon aria-hidden className="h-3.5 w-3.5" />
                {allOpen ? say("Close all") : say("Open all")}
              </button>
            ) : null}
            <div className={`fold-rows min-w-0 ${className}`}>{children}</div>
          </div>
        </FoldRows.Provider>
      </FoldCommand.Provider>
    );
  }
  return (
    <FoldCommand.Provider value={command}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {header ? <div className="min-w-0">{header}</div> : <span />}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {actions}
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={(e) => {
              keepInView(e.currentTarget);
              press(false);
            }}
          >
            {say("Collapse all")}
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={(e) => {
              keepInView(e.currentTarget);
              press(true);
            }}
          >
            {say("Expand all")}
          </button>
        </div>
      </div>
      <div className={`mt-3 ${className}`}>{children}</div>
    </FoldCommand.Provider>
  );
}

export function FoldSection({
  title,
  tone,
  aside,
  asideOnPhone = true,
  hint,
  info,
  value,
  done = false,
  action,
  actionWhileShut = false,
  defaultOpen,
  id,
  icon,
  reveal = 0,
  found = false,
  children,
}: {
  /** Each new value opens the section ("Show me" landing on something inside a folded one). */
  reveal?: number;
  /** A search found something inside: open while it lasts, then as the person had left it. */
  found?: boolean;
  title: string;
  tone: FoldTone;
  /** One line under the name, inside the card. */
  hint?: ReactNode;
  /** More about the section, behind an (i). */
  info?: ReactNode;
  /** A short status beside the name, such as "2 checks to answer". */
  aside?: ReactNode;
  /** In rows, on a phone: false keeps the value and leaves out the status, where the value says it. */
  asideOnPhone?: boolean;
  /** In rows: what the section holds now, on its one line. */
  value?: ReactNode;
  /** In rows: nothing is left to do in it. */
  done?: boolean;
  /** In rows: the section's one button, in reach while it is folded. */
  action?: ReactNode;
  /** The open section holds that button itself, so the head's is for the folded row alone. */
  actionWhileShut?: boolean;
  /** Open where nobody has folded it yet; a row starts folded unless this says otherwise. */
  defaultOpen?: boolean;
  /** The card's element id, for a link or a scroll to land on. */
  id?: string;
  /** The section's own sign, where the colour's says something else. */
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const report = useContext(FoldRows);
  const row = report !== null;
  const hidden = useFoldHidden();
  const [open, setOpenState] = useState(defaultOpen ?? !row);
  const command = useContext(FoldCommand);
  const bodyId = useId();
  const storageKey = `whyb:fold:${usePathname()}:${id ?? title}`;
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      if (!found) writeFold(storageKey, next);
    },
    [storageKey, found],
  );
  // Read after mount, not in useState: the server render has no storage to read.
  // A link that names this section (`#line-test-call`, from the agent's Try it) opens it over
  // a remembered fold. The page drew it only after its data loaded, so the browser's own
  // jump found no target: scroll to it here.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const openNamed = () => {
      if (id == null || window.location.hash.slice(1) !== id) return false;
      setOpenState(true);
      stopLanding = landOn(sectionRef.current);
      return true;
    };
    let stopLanding = () => {};
    const saved = readFold(storageKey);
    if (!openNamed() && saved != null) setOpenState(saved);
    // The same link pressed on the page itself changes only the address's end.
    window.addEventListener("hashchange", openNamed);
    return () => {
      stopLanding();
      window.removeEventListener("hashchange", openNamed);
    };
  }, [storageKey, id]);
  const wasFound = useRef(false);
  useEffect(() => {
    if (found) setOpenState(true);
    else if (wasFound.current) setOpenState(readFold(storageKey) ?? defaultOpen ?? !row);
    wasFound.current = found;
  }, [found, storageKey, defaultOpen, row]);
  useEffect(() => {
    if (reveal > 0) setOpen(true);
  }, [reveal, setOpen]);
  useEffect(() => {
    if (id == null) return;
    const show = (event: Event) => {
      if ((event as CustomEvent<string>).detail === id) setOpen(true);
    };
    window.addEventListener(OPEN_SECTION_EVENT, show);
    return () => window.removeEventListener(OPEN_SECTION_EVENT, show);
  }, [id, setOpen]);
  useEffect(() => {
    report?.(bodyId, hidden ? null : open);
  }, [report, bodyId, open, hidden]);
  useEffect(() => () => report?.(bodyId, null), [report, bodyId]);
  const lastCommand = useRef<Command | null>(command);
  useEffect(() => {
    if (command && command !== lastCommand.current && !hidden) setOpen(command.open);
    lastCommand.current = command;
  }, [command, setOpen, hidden]);
  const look = TONE[tone];
  const Icon = icon ?? look.icon;
  // A phone has no room for both: what waits is said and not what is set, but a failed read is.
  const phoneAside = asideOnPhone && value !== NOT_LOADED();
  const about = useMemo(
    () =>
      hint && info ? (
        <>
          <p>{hint}</p>
          <div>{info}</div>
        </>
      ) : (
        (info ?? hint)
      ),
    [hint, info],
  );
  if (row) {
    // On a phone what waits stands beside the name while both fit, and under it when they do not
    // (large text, a long state), so neither is cut inside a word.
    const waits = aside != null && phoneAside && !(open && about);
    return (
      <section ref={sectionRef} id={id} hidden={hidden} data-fold-row className="scroll-mt-24 border-line bg-surface">
        <div
          data-place={look.place}
          className={`relative flex min-h-14.5 items-center gap-x-3 rounded-[inherit] px-(--panel-x) py-2.5 ${open ? "rounded-b-none bg-(--place-tint)" : ""}`}
        >
          {/* A long name takes a second line where the row is short, and never the place of the arrow
              or of a state (`data-chip`), which is said whole. */}
          <div className={waits ? "contents max-sm:flex max-sm:min-w-0 max-sm:flex-1 max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1" : "contents"}>
          <h2 className={`min-w-33 shrink sm:min-w-36.5 ${waits ? "max-sm:grow max-sm:basis-33" : ""}`}>
            {/* As in the card below: the button holds the name alone and its ::after is the whole row. */}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={(e) => {
                keepInView(e.currentTarget);
                setOpen(!open);
              }}
              className="flex items-center gap-3 rounded-sm text-left after:absolute after:inset-0 after:rounded-[inherit] after:transition-colors after:duration-(--duration-fast) after:content-[''] hover:after:bg-ink/[0.03] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand touch:min-h-11"
            >
              <span
                aria-hidden
                className={`inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] text-(--place) ${open ? "bg-surface" : "bg-(--place-tint)"}`}
              >
                <Icon className="h-4.25 w-4.25" />
              </span>
              <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</span>
            </button>
          </h2>
          <div className={`pointer-events-none min-w-0 flex-1 truncate text-body text-ink-muted sm:has-[[data-chip]]:min-w-min ${waits ? "max-sm:hidden" : aside && phoneAside ? "max-sm:invisible" : ""}`}>{value}</div>
          {/* An open row on a phone has its (i) as well, and under 390px the arrow no longer fitted; what
              waits is on screen under it by then. */}
          {aside ? (
            <span
              data-place="festival"
              className={`pointer-events-none sm:shrink-0 rounded-[7px] bg-(--place-tint) px-2 py-0.5 text-meta font-semibold text-(--place) [overflow-wrap:break-word] ${waits ? "max-sm:ml-auto max-sm:max-w-full" : "max-sm:hidden"}`}
            >
              {aside}
            </span>
          ) : null}
          </div>
          {action && !(open && actionWhileShut) ? (
            <span className="relative shrink-0">{action}</span>
          ) : null}
          {about && open ? (
            <span className="relative flex shrink-0">
              <InfoTip label={title.toLowerCase()} align="end">
                {about}
              </InfoTip>
            </span>
          ) : null}
          {done ? (
            // On a phone the open row's (i) takes its place: what is done is on screen under it.
            <Check role="img" aria-label={say("Done")} className={`pointer-events-none h-4 w-4 shrink-0 text-brand ${open && about ? "max-sm:hidden" : ""}`} />
          ) : null}
          <ChevronDown
            aria-hidden
            className={`pointer-events-none h-4 w-4 shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>
        {/* Hands the card's lower corners on to what fills it to its edge (`RowCards`). */}
        <div id={bodyId} hidden={!open} className="rounded-b-[inherit] px-(--panel-x) py-(--panel-y)">
          {children}
        </div>
      </section>
    );
  }
  // On a phone the status goes under the name: beside it, even a short name broke over two lines.
  const stacked = aside != null;
  return (
    <section
      ref={sectionRef}
      id={id}
      hidden={hidden}
      className="scroll-mt-24 rounded-card border border-line bg-surface"
    >
      {/* The button holds only the name, and its ::after stretches over the whole row so
          pressing anywhere on it folds. The hint sits beside the button rather than inside it:
          inside, it became part of the button's name and any link in it (a job's "Open line")
          was a control nested in a control. The hint lets presses through to the row; its
          links and the (i) sit above the stretched target. */}
      {/* On a phone the hint takes the full width under the row, whatever stands beside the name. */}
      <div
        data-place={look.place}
        className={`relative flex items-start gap-x-2 bg-(--place-tint) pr-4 max-sm:flex-wrap max-sm:pb-3 sm:pr-5 ${open ? "rounded-t-[11px]" : "rounded-[11px]"}`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 py-2.5 pl-(--panel-x) max-sm:contents">
          <h2
            className={`min-w-0 max-sm:flex-1 max-sm:pl-4 max-sm:pt-3 ${stacked ? (info ? "max-sm:basis-[calc(100%-3.5rem)]" : "max-sm:basis-full") : ""}`}
          >
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={(e) => {
                keepInView(e.currentTarget);
                setOpen(!open);
              }}
              className="flex min-w-0 items-center gap-3 rounded-sm text-left after:absolute after:inset-0 after:rounded-[11px] after:transition-colors after:duration-(--duration-fast) after:content-[''] hover:after:bg-ink/[0.05] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand touch:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${open ? "" : "-rotate-90"}`}
              />
              <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface text-(--place)">
                <Icon className="h-4 w-4" />
              </span>
              <span className="text-heading text-ink">{title}</span>
            </button>
          </h2>
          {hint ? (
            <span className="pointer-events-none text-meta text-ink-muted max-sm:order-last max-sm:basis-full max-sm:pl-21 [&_a]:pointer-events-auto [&_a]:relative">
              {hint}
            </span>
          ) : null}
        </div>
        {info ? (
          <span className="relative mt-2.5 flex h-7 shrink-0 items-center touch:h-11">
            <InfoTip label={title.toLowerCase()} align="end">
              {info}
            </InfoTip>
          </span>
        ) : null}
        {aside ? (
          <span className={`${stacked ? "max-sm:mt-0 max-sm:ml-21 max-sm:h-auto!" : ""} mt-2.5 flex h-7 shrink-0 items-center touch:h-11`}>
            <span className="rounded-[7px] bg-surface px-2 py-0.5 text-meta font-semibold text-ink">{aside}</span>
          </span>
        ) : null}
      </div>
      {/* Hidden rather than unmounted, so a half-filled form survives a fold. */}
      <div id={bodyId} hidden={!open} className="px-(--panel-x) py-(--panel-y)">
        {children}
      </div>
    </section>
  );
}
