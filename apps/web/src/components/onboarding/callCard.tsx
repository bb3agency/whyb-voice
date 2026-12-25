/* eslint-disable @next/next/no-img-element -- argued in `components/brand.tsx`: no `sharp` in this lockfile. */
import type { ReactNode } from "react";
import { Check } from "lucide-react";

import { initialsOf } from "@/components/ui";

/**
 * The white call card of the home page's hero, with the owner's own business and agent on it. Its
 * bubbles are the hero's too: the caller at the left, the agent at the right.
 */

/** The bubble of our logo: the light in it for an agent, the letters of a business. */
export function CardMark({ of, className = "size-11" }: { of?: string; className?: string }) {
  const shape = `${className} shrink-0 overflow-hidden rounded-[34%] rounded-br-none`;
  if (of === undefined)
    return (
      <span aria-hidden className={`block ${shape}`}>
        <img src="/brand/home/voice-small.webp" alt="" width={400} height={400} className="size-full max-w-none scale-150 object-cover" />
      </span>
    );
  return (
    <span aria-hidden className={`grid ${shape} place-items-center bg-brand-soft text-base font-emphasis text-brand-strong`}>
      {initialsOf(of) || null}
    </span>
  );
}

function Who({ name, status, live }: { name: string; status: ReactNode; live: boolean }) {
  return (
    <div className="min-w-0 grow">
      <p title={name} className="truncate text-base leading-6 font-emphasis text-ink">
        {name}
      </p>
      <p className="flex min-w-0 items-center gap-1.5 text-sm leading-5 text-ink-muted">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${live ? "bg-brand" : "bg-ink-faint/40"}`} />
        <span className="min-w-0 truncate">{status}</span>
      </p>
    </div>
  );
}

export function CallCard({
  mark,
  name,
  status,
  live = false,
  right,
  strip,
  foot,
  children,
}: {
  mark?: string;
  name: string;
  status: ReactNode;
  /** The dot is green: there is something of the owner's here already. */
  live?: boolean;
  right?: ReactNode;
  /** The sound line under the name. */
  strip?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <CardBox>
      <div className="flex items-center gap-3 px-5 pt-5">
        <CardMark of={mark} />
        <Who name={name} status={status} live={live} />
        {right ? <div className="shrink-0 text-sm text-ink-muted tabular-nums">{right}</div> : null}
      </div>
      {strip ? <div className="px-5 pt-4">{strip}</div> : null}
      <div className="flex min-w-0 flex-col gap-2 px-5 pt-4 pb-5">{children}</div>
      {foot ? <div className="border-t border-line px-5 py-3.5">{foot}</div> : null}
    </CardBox>
  );
}

/** The card's white ground alone, for a call in progress. */
export function CardBox({ children }: { children: ReactNode }) {
  return (
    <div
      data-stage-card=""
      className="w-full max-w-[25rem] rounded-3xl bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_48px_-20px_rgb(0_0_0/0.28)]"
    >
      {children}
    </div>
  );
}

/** One line of the card, for a phone on a step where the owner types. */
export function CallLine({ mark, name, status, live = false, strip }: { mark?: string; name: string; status: ReactNode; live?: boolean; strip?: ReactNode }) {
  return (
    <div className="flex w-full items-center gap-3 rounded-2xl bg-surface p-3">
      <CardMark of={mark} className="size-10" />
      <Who name={name} status={status} live={live} />
      {strip ? <div className="w-20 shrink-0 max-[22rem]:hidden">{strip}</div> : null}
    </div>
  );
}

const TURN = "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-base leading-[1.6] text-ink [overflow-wrap:anywhere]";
export const CALLER_SAYS = `${TURN} self-start rounded-bl-sm bg-app`;
export const AGENT_SAYS = `${TURN} self-end rounded-br-sm bg-brand-soft`;
/** Where the agent's words will stand. */
export const NOT_SAID_YET = "max-w-[88%] self-end rounded-2xl rounded-br-sm border border-dashed border-brand/50 px-3.5 py-2.5 text-base leading-6 text-ink-muted";

/** The card's last line: one thing that is true of the call or the agent. */
export function CardFoot({ icon, done = false, title, children }: { icon?: ReactNode; done?: boolean; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden
        className={`grid size-9 shrink-0 place-items-center rounded-full [&>svg]:size-[1.125rem] ${done ? "bg-action text-on-action" : "bg-brand-soft text-brand-strong"}`}
      >
        {done ? <Check className="piece-done relative size-5!" strokeWidth={2.5} /> : icon}
      </span>
      <div className="min-w-0">
        <p className="text-base leading-6 font-emphasis text-ink [overflow-wrap:anywhere]">{title}</p>
        {children ? <div className="text-sm leading-5 text-ink-muted [overflow-wrap:anywhere]">{children}</div> : null}
      </div>
    </div>
  );
}

/** Names at the left, what is known at the right, a dotted line where nothing is yet. */
export function CardRows({ rows }: { rows: readonly string[] }) {
  return (
    <ul className="w-full">
      {rows.map((row) => (
        <li key={row} className="flex items-center justify-between gap-4 border-b border-line py-2.5 text-base leading-6 text-ink-muted last:border-0 last:pb-0">
          <span className="min-w-0 [overflow-wrap:anywhere]">{row}</span>
          <span aria-hidden className="w-16 shrink-0 border-t border-dashed border-ink-faint/60" />
        </li>
      ))}
    </ul>
  );
}
