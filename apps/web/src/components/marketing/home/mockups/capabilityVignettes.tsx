import type { ReactNode } from "react";

import { Tag } from "./kit";

/**
 * One small piece of real UI per capability, so each card in "What it does" SHOWS the job
 * rather than decorating it with an icon. Each vignette is drawn from the console screen
 * named in its comment; people and times are illustrative, and the trades are mixed (an
 * appliance shop, a dental clinic, a coaching centre) so the bento reads as any business.
 */

/** A row in a small list: the same rhythm in every vignette. */
function Line({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Answering — "Call logs": calls across a whole day, the late one included. The times are
 * the point (the agent answers at every hour unless told otherwise,
 * `apps/api/agents/business_hours.py`), so they lead each row.
 */
export function AnsweringVignette() {
  const calls = [
    { time: "7:02 am", summary: "Is the 1.5-ton AC in stock?" },
    { time: "2:15 pm", summary: "Asked if Saturday is open" },
    { time: "11:47 pm", summary: "Fridge not cooling — repair booked for morning", late: true },
  ] as const;
  return (
    <span className="flex flex-col gap-1.5">
      {calls.map(({ time, summary, ...rest }, i) => (
        <Line key={time} className={`mk-rise mk-s${i + 1} ${"late" in rest ? "ring-1 ring-brand/30" : ""}`}>
          <span className="w-16 shrink-0 font-mono text-[12px] font-semibold text-ink">{time}</span>
          <span className="min-w-0 flex-1 break-words text-ink">{summary}</span>
          <span className="hidden shrink-0 lg:block">
            <Tag tone="emerald">Answered</Tag>
          </span>
        </Line>
      ))}
      <span className="mt-1 text-[12px] text-ink-muted">Captured after hours, counted on your dashboard</span>
    </span>
  );
}

/**
 * Your answers — facts on the knowledge screen, live on the agent ("In use",
 * `knowledge/WhatItKnows.tsx`). There is no review state to show for what the business
 * adds (D-658).
 */
export function AnswersVignette() {
  return (
    <span className="flex flex-col gap-1.5">
      <Line className="mk-rise mk-s1 items-start">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold text-ink">Are you open on Sundays?</span>
          <span className="text-ink-muted">Sundays 10am to 2pm.</span>
        </span>
        <Tag tone="emerald">In use</Tag>
      </Line>
      <Line className="mk-rise mk-s2 items-start">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold text-ink">Do you fit the AC as well?</span>
          <span className="text-ink-muted">Yes — delivery and fitting within two days.</span>
        </span>
        <Tag tone="emerald">In use</Tag>
      </Line>
    </span>
  );
}
