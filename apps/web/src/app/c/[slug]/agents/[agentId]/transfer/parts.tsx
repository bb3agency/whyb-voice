import { Check, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { NOTICE_BAR, NOTICE_BASE } from "@/components/ui";

/** A card's square icon: red for what cannot wait, green for the rest. */
export function CardIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: "danger" | "brand" }) {
  return (
    <span
      aria-hidden
      className={`flex size-9.5 shrink-0 items-center justify-center rounded-[0.6875rem] ${tone === "danger" ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand-strong dark:text-brand-bright"}`}
    >
      <Icon className="size-5" />
    </span>
  );
}

/** A card's name, one line under it, and what stands at its end. */
export function CardHead({
  id,
  title,
  line,
  icon,
  end,
}: {
  /** Its card is named by it. */
  id: string;
  title: ReactNode;
  line?: ReactNode;
  icon?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {icon}
        <div className="min-w-0">
          <h2 id={id} className="text-[1.0625rem] leading-6 font-semibold text-ink [overflow-wrap:anywhere]">
            {title}
          </h2>
          {line ? <p className="text-meta leading-5 text-ink-muted">{line}</p> : null}
        </div>
      </div>
      {end ? <div className="shrink-0">{end}</div> : null}
    </div>
  );
}

/** Something the owner has to do here. */
export function Warning({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="status" className={`${NOTICE_BASE} ${NOTICE_BAR.warn} text-body!`}>
      {children}
    </p>
  );
}

/** The square of a tick, drawn by the state of the `peer` box before it. */
export function TickMark({ tone = "brand", quiet = false, className = "" }: { tone?: "danger" | "brand"; quiet?: boolean; className?: string }) {
  const on = quiet
    ? "peer-checked:border-ink-muted peer-checked:bg-ink-muted"
    : tone === "danger"
      ? "peer-checked:border-danger peer-checked:bg-danger"
      : "peer-checked:border-brand-strong peer-checked:bg-brand-strong";
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-[0.4375rem] border-[1.5px] border-ink-faint bg-surface text-surface transition-colors duration-(--duration-fast) peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 peer-disabled:opacity-60 [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100 ${on} ${className}`}
    >
      <Check className="size-4" strokeWidth={2.75} />
    </span>
  );
}
