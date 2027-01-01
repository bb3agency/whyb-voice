"use client";

/**
 * One step's editor, slid in from the right beside the flow. Not a dialog: the flow behind stays lit
 * and pressable, so another step is chosen without closing this one.
 */

import { X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const PANEL_WIDTH = "30rem";

export function StepPanel({ label, badge, title, children, footer, onClose }: { label: string; badge: string; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!mounted) return null;
  return createPortal(
    <aside aria-label={label} className="sheet-enter fixed bottom-0 right-0 top-14 z-sticky flex flex-col border-l border-line bg-surface shadow-overlay" style={{ width: `min(${PANEL_WIDTH}, 100vw)` }}>
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <span data-place="evening" className="shrink-0 rounded-md bg-(--place-tint) px-2 py-0.5 text-meta font-semibold tabular-nums text-(--place)">{badge}</span>
        <h2 className="min-w-0 flex-1 text-heading text-ink [overflow-wrap:anywhere]">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="press -mr-2 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink">
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      {footer ? <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
    </aside>,
    document.body,
  );
}
