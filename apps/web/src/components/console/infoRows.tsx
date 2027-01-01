"use client";

import { Info } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { say } from "@/lib/words/say";

/**
 * Lines that each answer a question: the whole line opens its answer under it, across the card, so
 * an answer longer than a note over the page has room. Several can stand open.
 */
export function InfoRows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="mt-2.5">
      {children}
    </ul>
  );
}

export function InfoRow({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="border-t border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={say("About {about}", { about: title.charAt(0).toLowerCase() + title.slice(1) })}
        onClick={() => setOpen(!open)}
        className="group press flex min-h-11 w-full items-center justify-between gap-3 rounded-md py-2 text-left text-body text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span className="min-w-0">{title}</span>
        <Info aria-hidden className="size-4.5 shrink-0 text-ink-faint group-hover:text-ink group-aria-expanded:text-ink" />
      </button>
      <div id={id} hidden={!open} className="space-y-2 pb-3.5 text-body text-ink-muted">
        {children}
      </div>
    </li>
  );
}
