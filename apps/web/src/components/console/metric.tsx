"use client";

import type { ReactNode } from "react";

import type { NoticeTone } from "@/components/ui";
import type { Place } from "@/lib/places";

import { StatusPill } from "./statusPill";
import { FlashValue } from "./valueFlash";

const VALUE_TONES = {
  default: "text-ink",
  warn: "text-warn",
  danger: "text-danger",
} as const;

/**
 * One figure with its label and a one-line hint — the unit of a KPI strip.
 *
 * No icon medallion: the label says what the number is, and a row of identical pastel
 * icons adds nothing a reader uses. When the screen polls, pass the raw wire value as
 * `flashValue` and the figure marks itself only when that value actually changes.
 * A tone is never the only signal: the hint says what the colour means (WCAG 1.4.1).
 *
 * This is the kit's metric card too: uiarc's `metric-card` was reviewed against it and
 * lost (number-only values, en-US grouping, colour by sign). What it had worth keeping is
 * here as `delta` and `trend`. A delta's colour comes from `delta.good`, not from its
 * sign, because fewer failed calls is a fall that is good news.
 */
export type MetricDelta = {
  /** The change as the screen words it: "+12%", "−₹420.00", "3 more than last week". */
  text: string;
  direction: "up" | "down" | "flat";
  /** Whether this change is good news; omitted means neither. */
  good?: boolean;
  /** Spoken after the change: "vs last week". */
  context?: string;
};

const DELTA_TONE = { good: "text-brand-strong", bad: "text-danger", neutral: "text-ink-muted" } as const;
const ARROW = { up: "↑", down: "↓", flat: "→" } as const;

/** No narrower than the word is drawn: Nilo's widest digit is 0.634em, its separators about 0.3. */
function widthInEm(word: string): string {
  const narrow = word.replace(/[^.,:−-]/g, "").length;
  return ((word.length - narrow) * 0.64 + narrow * 0.4).toFixed(1);
}

export function Metric({
  label,
  value,
  flashValue,
  hint,
  tone = "default",
  status,
  delta,
  trend,
  place,
  className = "",
}: {
  label: string;
  value: ReactNode;
  flashValue?: string | null;
  hint?: ReactNode;
  tone?: keyof typeof VALUE_TONES;
  /**
   * The figure's health in a word or two beside it ("Running low", "Healthy"): the
   * state a skimming reader takes from the tile before the number, as a dot and a word
   * rather than a tinted card, so it reads without colour.
   */
  status?: { tone: NoticeTone; label: string };
  delta?: MetricDelta;
  /** A `Sparkline` (or any small figure) beside the value. */
  trend?: ReactNode;
  /** Stands the figure on this part's colour, to tell the figures of a row apart. It says nothing about
   *  how the figure went: that is `tone` and `delta`. */
  place?: Place;
  className?: string;
}) {
  // A figure that is plain text marks itself when it changes without the caller passing
  // anything (D-774: every figure on a live screen updates in place). `flashValue` still
  // wins when the shown text is formatted from a wire value that can move without it.
  const compared =
    flashValue !== undefined
      ? flashValue
      : typeof value === "string" || typeof value === "number"
        ? String(value)
        : undefined;
  // One word of digits ("−₹12,74,808.93") is never broken: half a figure on the next line reads
  // as another figure. It steps down in size to fit the tile instead.
  const oneWord = typeof value === "string" && value !== "" && !/\s/.test(value) && /\d/.test(value);
  const shown = oneWord ? (
    <span
      className="whitespace-nowrap"
      style={{ fontSize: `min(1em, calc(100cqi / ${widthInEm(value)}))` }}
    >
      {value}
    </span>
  ) : (
    value
  );
  return (
    // Two rows, which `MetricRow` shares between its tiles: a label on two lines moves every figure
    // of the row down together, not its own alone.
    <div data-place={place} className={`grid min-w-0 content-start ${place ? "rounded-xl bg-(--place-tint) px-3.5 py-3" : ""} ${className}`}>
      <p className="text-meta text-ink-muted">{label}</p>
      <div className="@container min-w-0">
        <div className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
          <div className="flex max-w-full items-end gap-x-3">
            <p className={`text-title tabular-nums [overflow-wrap:anywhere] sm:text-figure ${place && tone === "default" ? "text-(--place)" : VALUE_TONES[tone]}`}>
              {compared === undefined ? shown : <FlashValue value={compared}>{shown}</FlashValue>}
            </p>
            {/* In the figure's own line and pulled up into it, giving way where the tile is narrow, so a
                tile with a small chart stands level with its neighbours without one. */}
            {trend ? <div className="-mt-2 mb-1.5 w-24 min-w-0 shrink-[999] [&>svg]:w-full">{trend}</div> : null}
          </div>
          {status ? <StatusPill tone={status.tone} className="mb-1.5">{status.label}</StatusPill> : null}
        </div>
        {delta ? (
          <p
            className={`mt-0.5 text-(length:--field-note) leading-(--field-note-line) tabular-nums ${
              DELTA_TONE[delta.good === undefined ? "neutral" : delta.good ? "good" : "bad"]
            }`}
          >
            <span aria-hidden>{ARROW[delta.direction]} </span>
            {delta.text}
            {delta.context ? <span className="text-ink-muted"> {delta.context}</span> : null}
          </p>
        ) : null}
        {hint && <div className="mt-1 text-(length:--field-note) leading-(--field-note-line) text-ink-muted">{hint}</div>}
      </div>
    </div>
  );
}

/**
 * Figures across the top of a page, separated from what follows by one hairline, in both
 * consoles. Pass `label` when the strip is a region of its own (a dashboard's "Today at a
 * glance"); it then renders as a named section.
 */
export function MetricRow({
  children,
  label,
  className = "",
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  const cls = `grid grid-cols-2 gap-x-6 gap-y-6 border-b border-line pb-8 *:row-span-2 *:grid-rows-subgrid *:gap-y-0 md:grid-cols-4 ${className}`;
  return label ? (
    <section data-slot="metric-row" aria-label={label} className={cls}>
      {children}
    </section>
  ) : (
    <div data-slot="metric-row" className={cls}>{children}</div>
  );
}
