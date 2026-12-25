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
 */

import {
  Activity,
  BarChart3,
  Bot,
  ChevronDown,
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
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";

type Command = { open: boolean; seq: number };
const FoldCommand = createContext<Command | null>(null);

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
  className = "",
}: {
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
            Collapse all
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            onClick={(e) => {
              keepInView(e.currentTarget);
              press(true);
            }}
          >
            Expand all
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
  hint,
  info,
  defaultOpen = true,
  id,
  icon,
  reveal = 0,
  children,
}: {
  /** Each new value opens the section ("Show me" landing on something inside a folded one). */
  reveal?: number;
  title: string;
  tone: FoldTone;
  /** One line under the name, inside the card. */
  hint?: ReactNode;
  /** More about the section, behind an (i). */
  info?: ReactNode;
  /** A short status beside the name, such as "2 checks to answer". */
  aside?: ReactNode;
  defaultOpen?: boolean;
  /** The card's element id, for a link or a scroll to land on. */
  id?: string;
  /** The section's own sign, where the colour's says something else. */
  icon?: LucideIcon;
  children: ReactNode;
}) {
  const [open, setOpenState] = useState(defaultOpen);
  const command = useContext(FoldCommand);
  const bodyId = useId();
  const storageKey = `whyb:fold:${usePathname()}:${id ?? title}`;
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      writeFold(storageKey, next);
    },
    [storageKey],
  );
  // Read after mount, not in useState: the server render has no storage to read.
  // A link that names this section (`#line-test-call`, from the agent's Try it) opens it over
  // a remembered fold. The page drew it only after its data loaded, so the browser's own
  // jump found no target: scroll to it here.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const named = id != null && window.location.hash.slice(1) === id;
    const saved = readFold(storageKey);
    if (named) {
      setOpenState(true);
      sectionRef.current?.scrollIntoView?.({ block: "start" });
    } else if (saved != null) setOpenState(saved);
  }, [storageKey, id]);
  useEffect(() => {
    if (reveal > 0) setOpen(true);
  }, [reveal, setOpen]);
  const lastCommand = useRef<Command | null>(command);
  useEffect(() => {
    if (command && command !== lastCommand.current) setOpen(command.open);
    lastCommand.current = command;
  }, [command, setOpen]);
  const look = TONE[tone];
  const Icon = icon ?? look.icon;
  // On a phone the status goes under the name: beside it, even a short name broke over two lines.
  const stacked = aside != null;
  return (
    <section
      ref={sectionRef}
      id={id}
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
