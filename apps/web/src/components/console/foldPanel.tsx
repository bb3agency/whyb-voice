"use client";

/**
 * PANELS THAT FOLD, for a converted page that is many sections long (Knowledge, a line).
 *
 * Not campaigns' `FoldSection`: that one gives every section its own colour and edge, stays as
 * the founder has it, and must not change when this does. The two keep the same memory (the
 * same storage key), so a page that moves from one to the other opens as its reader left it.
 */

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { keepInView } from "@/lib/keepInView";

// A counter, not a boolean: the same button pressed twice still reaches panels changed by hand since.
type Command = { open: boolean; seq: number };
type Folds = { command: Command | null; report: (panel: string, open: boolean | null) => void };
const FoldCommand = createContext<Folds | null>(null);

const storageKeyOf = (pathname: string | null, name: string) => `whyb:fold:${pathname}:${name}`;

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
    // No storage (a private window): the panel still folds, it just is not remembered.
  }
}

/** One button over the `FoldPanel`s inside it: "Expand all" while any of them is closed, else "Collapse all". */
export function FoldPanels({ header, children }: { header?: ReactNode; children: ReactNode }) {
  const [command, setCommand] = useState<Command | null>(null);
  const [panels, setPanels] = useState<Record<string, boolean>>({});
  const anyClosed = Object.values(panels).some((open) => !open);
  const report = useCallback((panel: string, open: boolean | null) => {
    setPanels((was) => {
      const next = { ...was };
      if (open === null) delete next[panel];
      else next[panel] = open;
      return next;
    });
  }, []);
  const folds = useMemo(() => ({ command, report }), [command, report]);
  const press = (button: HTMLElement, open: boolean) => {
    keepInView(button);
    setCommand((was) => ({ open, seq: (was?.seq ?? 0) + 1 }));
  };
  return (
    <FoldCommand.Provider value={folds}>
      <div className="flex min-w-0 flex-col gap-(--panel-gap,1.25rem)">
        {/* Beside the heading on a wide window, not at the far end of an empty line. */}
        <div className="flex flex-wrap items-center justify-between gap-3 2xl:justify-start 2xl:gap-x-6">
          <div className="min-w-0">{header}</div>
          <button type="button" className={SECONDARY_BUTTON_SM} onClick={(e) => press(e.currentTarget, anyClosed)}>
            {anyClosed ? "Expand all" : "Collapse all"}
          </button>
        </div>
        {children}
      </div>
    </FoldCommand.Provider>
  );
}

export function FoldPanel({
  title,
  aside,
  hint,
  info,
  id,
  defaultOpen = true,
  reveal = 0,
  onOpenChange,
  headingLevel = 2,
  children,
}: {
  title: string;
  /** 3 beside `Section`s whose own headings are level 3 (a tab of the agent page). */
  headingLevel?: 2 | 3;
  /** A short count or state at the row's end: "12 answers", a `StatusPill`. */
  aside?: ReactNode;
  /** One line beside the title. */
  hint?: ReactNode;
  /** More about it, behind an ⓘ. */
  info?: ReactNode;
  /** For a link to land on; a link that names it opens it. */
  id?: string;
  defaultOpen?: boolean;
  /** Each new value opens the panel ("Show me" landing on something inside a folded one). */
  reveal?: number;
  /** Told whether it is open, however that came about, so a costly list is read only once seen. */
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const [open, setOpenState] = useState(defaultOpen);
  const folds = useContext(FoldCommand);
  const command = folds?.command ?? null;
  const report = folds?.report;
  const bodyId = useId();
  const box = useRef<HTMLDivElement>(null);
  const storageKey = storageKeyOf(usePathname(), id ?? title);
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      writeFold(storageKey, next);
    },
    [storageKey],
  );
  // After mount, not in useState: the server has no storage to read. The panel is drawn only
  // once its data is in, so the browser's own jump to `#id` found nothing; do it here.
  useEffect(() => {
    const landed = () => {
      if (id === undefined || window.location.hash.slice(1) !== id) return false;
      setOpenState(true);
      box.current?.scrollIntoView?.({ block: "start" });
      return true;
    };
    if (!landed()) {
      const saved = readFold(storageKey);
      if (saved !== null) setOpenState(saved);
    }
    // A link on the same page changes the hash without mounting anything.
    window.addEventListener("hashchange", landed);
    return () => window.removeEventListener("hashchange", landed);
  }, [storageKey, id]);
  useEffect(() => {
    if (reveal > 0) setOpen(true);
  }, [reveal, setOpen]);
  const told = useRef(onOpenChange);
  told.current = onOpenChange;
  useEffect(() => told.current?.(open), [open]);
  useEffect(() => report?.(bodyId, open), [report, bodyId, open]);
  useEffect(() => () => report?.(bodyId, null), [report, bodyId]);
  const lastCommand = useRef(command);
  useEffect(() => {
    if (command && command !== lastCommand.current) setOpen(command.open);
    lastCommand.current = command;
  }, [command, setOpen]);

  const press = (name: HTMLElement) => {
    keepInView(name);
    setOpen(!open);
  };

  return (
    <div ref={box} id={id} className="scroll-mt-6">
      <Panel as="section">
        {/* The button holds only the name; its ::after covers the row, so a press anywhere on it
            folds, while a link in the hint and the ⓘ stay their own controls above it. */}
        <div className="relative flex items-baseline gap-x-3 gap-y-0.5 max-sm:flex-wrap">
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 max-sm:contents">
            <div className="min-w-0 text-heading max-sm:flex-1 max-[18rem]:min-w-min">
              <Heading className="inline">
                {/* A `button` is laid out as one box however it is styled, so after a name of two
                    lines the ⓘ fell to a third. This one is words, which wrap with it. */}
                <span
                  role="button"
                  tabIndex={0}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  id={`${bodyId}-name`}
                  onClick={(event) => press(event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    if (!event.repeat) press(event.currentTarget);
                  }}
                  className="cursor-pointer text-heading text-ink [overflow-wrap:anywhere] after:absolute after:-inset-1.5 after:rounded-md after:content-[''] after:transition-colors after:duration-(--duration-fast) hover:after:bg-ink/[0.05] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand touch:after:-inset-y-2.5"
                >
                  {title}
                </span>
              </Heading>
              {info ? (
                <span className="relative">
                  <InfoTip label={title.toLowerCase()} afterWords>
                    {info}
                  </InfoTip>
                </span>
              ) : null}
            </div>
            {hint ? (
              // On a phone it takes the whole width under the name, not the corner a count leaves it.
              <span className="pointer-events-none text-meta text-ink-muted max-sm:order-1 max-sm:w-full [&_a]:pointer-events-auto [&_a]:relative">
                {hint}
              </span>
            ) : null}
          </div>
          {aside ? <span className="shrink-0 text-meta tabular-nums text-ink-muted">{aside}</span> : null}
          <ChevronDown
            aria-hidden
            className={`pointer-events-none mt-1 size-4 shrink-0 self-start text-ink-muted motion-safe:transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>
        {/* Hidden, not unmounted, so a half-filled form survives a fold. A group with the panel's name,
            because panels of one kind hold the same buttons ("Save", "Add a detail"). */}
        <div id={bodyId} role="group" aria-labelledby={`${bodyId}-name`} hidden={!open} className="mt-3">
          {children}
        </div>
      </Panel>
    </div>
  );
}
