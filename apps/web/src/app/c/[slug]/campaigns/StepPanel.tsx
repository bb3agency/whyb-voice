"use client";

/**
 * One box's editor, slid in from the right beside the flow. Not a dialog: the flow behind stays
 * lit and pressable, so another box is chosen without closing this one, and focus is not held in it.
 */

import { X } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { SHELL_BAR_ATTR } from "@/components/copilot/useSheetFit";
import { useCloseRequest } from "@/lib/closeRequest";
import { pressedInAnotherLayer } from "@/lib/focusTrap";

/** Where the panel stands: the page, or the full-screen flow's own dialog, whose focus trap would
 *  not let Tab out to a panel beside it. Null while that dialog is being drawn. */
export const PanelHost = createContext<HTMLElement | null | undefined>(undefined);

/** Narrower on a small laptop, so that a whole column of the flow still fits beside it. */
const WIDTH_REM = 30;
const WIDTH_SHARE = 0.42;
const WIDTH = `min(${WIDTH_REM}rem, ${WIDTH_SHARE * 100}vw)`;
/** Between the flow's edge and the panel. */
const GAP = 16;

function panelWidth(): number {
  const rem = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
  return Math.min(WIDTH_REM * rem, WIDTH_SHARE * window.innerWidth);
}

/**
 * Holds the flow clear of the panel: what it holds ends where the panel begins, so the last step
 * can still be scrolled to. Measured, because a wide page already stands clear of it.
 */
export function BesidePanel({ open, className, children }: { open: boolean; className?: string; children: ReactNode }) {
  const beside = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const host = useContext(PanelHost);
  useLayoutEffect(() => {
    const element = beside.current;
    if (!open || !element) {
      setRoom(0);
      return undefined;
    }
    const measure = () => {
      const edge = host ? host.getBoundingClientRect().right : window.innerWidth;
      setRoom(Math.max(0, Math.ceil(element.getBoundingClientRect().right - (edge - panelWidth()) + GAP)));
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, host]);
  return (
    <div ref={beside} className={className} style={room > 0 ? { paddingRight: room } : undefined}>
      {children}
    </div>
  );
}

/** Under the shell's top bar, which a notice over the page moves down. */
function useUnderTopBar(): number {
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const bar = document.querySelector(`[${SHELL_BAR_ATTR}="top"]`)?.getBoundingClientRect();
      setTop(Math.max(0, bar?.bottom ?? 0));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return top;
}

/** A menu, a list or a dialog open over the page: the next Escape is for it. */
const LAYERS = '[role="menu"],[role="listbox"],[role="alertdialog"],[aria-modal="true"],[data-radix-popper-content-wrapper]';

function layerOver(panel: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll(LAYERS)).some((layer) => !layer.contains(panel));
}

/** The box a selection is drawn as, which focus returns to. */
export function flowBox(key: string): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-box]")).find((box) => box.dataset.box === key) ?? null;
}

export function StepPanel({
  at,
  label,
  badge,
  title,
  children,
  footer,
  onClose,
}: {
  /** The chosen box's key: another one swaps what the panel holds without closing it. */
  at: string;
  label: string;
  badge: string;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}) {
  const host = useContext(PanelHost);
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const top = useUnderTopBar();
  const close = useRef(onClose);
  close.current = onClose;
  useCloseRequest(true, onClose);

  // Opened from the keyboard, the focus moves in. A mouse leaves it on the box that was pressed, so
  // the next press can choose another. A control that left as it was pressed (a menu's item) leaves
  // focus on nothing, which the panel takes too.
  useEffect(() => {
    body.current?.scrollTo?.({ top: 0 });
    const active = document.activeElement;
    if (panel.current?.contains(active)) return;
    if (!active || active === document.body || active.matches(":focus-visible")) panel.current?.focus({ preventScroll: true });
  }, [at, host]);

  const shown = useRef(at);
  shown.current = at;
  useLayoutEffect(() => {
    const element = panel.current;
    return () => {
      const active = document.activeElement;
      if (active && active !== document.body && !element?.contains(active)) return;
      flowBox(shown.current)?.querySelector<HTMLElement>(":scope > button")?.focus({ preventScroll: true });
    };
  }, [host]);

  useEffect(() => {
    // Read on the way down: a menu is gone from the page by the time the key comes back up.
    let taken = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === "Escape") taken = layerOver(panel.current) || pressedInAnotherLayer(event, panel.current);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !taken && !event.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (host === null) return null;
  return createPortal(
    <aside
      ref={panel}
      aria-label={label}
      tabIndex={-1}
      className={`sheet-enter bottom-0 right-0 z-sticky flex flex-col border-l border-line bg-surface shadow-overlay outline-none ${host ? "absolute" : "fixed"}`}
      style={{ width: WIDTH, top: host ? 0 : top }}
    >
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <span data-place="evening" className="shrink-0 rounded-md bg-(--place-tint) px-2 py-0.5 text-meta font-semibold tabular-nums text-(--place)">
          {badge}
        </span>
        <h2 className="min-w-0 flex-1 text-heading text-ink [overflow-wrap:anywhere]">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="press -mr-2 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:-mr-3 touch:size-11"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      {/* `relative` keeps `sr-only` text inside this scroller. */}
      <div ref={body} className="relative min-h-0 flex-1 scroll-pb-24 overflow-y-auto overscroll-contain p-4">
        {children}
      </div>
      {footer ? <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
    </aside>,
    host ?? document.body,
  );
}
