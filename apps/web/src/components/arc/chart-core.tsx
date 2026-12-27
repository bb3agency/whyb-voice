"use client";

/**
 * The pieces every kit chart is made of: the series palette, scales and ticks, the frame
 * that owns loading / empty / error, the legend, the hover tooltip, and the data table.
 *
 * Plain SVG and no chart library, because the charts this console draws are small (a
 * week of calls, a month of spend) and a library would bring its own colours, number
 * formats and accessibility model to override. Every chart renders the same data twice:
 * once as marks for the eye (`aria-hidden`), once as a real `<table>` — visually hidden
 * by default and shown on request — so a screen reader reads numbers, not shapes.
 *
 * Numbers in charts are display magnitudes. Money arrives as decimal strings (hard rule 7):
 * a screen passes `Number(wire)` for the bar's height only and the exact text through
 * `display` (from `formatINR`), so what a person reads is never a float.
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import clsx from "clsx";
import { Table2 } from "lucide-react";

import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { SECONDARY_BUTTON_SM, ScrollRegion, Skeleton, formatCount } from "@/components/ui";
import { say } from "@/lib/words/say";

/** The categorical slots, in their fixed order (globals.css `--series-*`). */
export const SERIES = [
  "var(--series-1)",
  "var(--series-2)",
  "var(--series-3)",
  "var(--series-4)",
  "var(--series-5)",
  "var(--series-6)",
] as const;

/** Colour follows the series' position in the caller's list, never its rank in the data. */
export function seriesColor(index: number): string {
  return SERIES[index] ?? "var(--chart-neutral)";
}

/** 12,345 → "12K", 1,23,456 → "1.2L": compact Indian grouping for axis ticks. */
const COMPACT = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
export function formatCompact(value: number): string {
  return Math.abs(value) < 1000 ? formatCount(Math.round(value * 100) / 100) : COMPACT.format(value);
}

/** "24 Oct" for an instant, in IST. */
const IST_SHORT_DAY = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});
export function istShortDay(instant: string | Date): string {
  const at = typeof instant === "string" ? new Date(instant) : instant;
  return Number.isNaN(at.getTime()) ? "—" : IST_SHORT_DAY.format(at);
}

/** Round tick values from 0 to at least `max`: 0 / 5 / 10, never 0 / 3.7 / 7.4. */
export function niceTicks(max: number, count = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/**
 * The room left of a plot for its scale, whose words start on the chart's own left edge (so on
 * the heading's, in a panel). Digits run about 7px each at the scale's 12px, and the least room
 * fits "100", so charts of small counts share one plot edge.
 */
export function scaleRoom(max: number, formatTick: (value: number) => string): number {
  return Math.max(34, ...niceTicks(max).map((t) => Array.from(formatTick(t)).length * 7 + 8));
}

/** The rendered width of a container, following it as the layout changes. */
export function useMeasuredWidth(ref: RefObject<HTMLElement | null>, fallback = 560): number {
  const [width, setWidth] = useState(fallback);
  const observer = useRef<ResizeObserver | null>(null);
  const observed = useRef<HTMLElement | null>(null);
  // Checked after every render rather than once on mount: a chart first renders its loading,
  // error or empty state, where the plot (and so the measured node) does not exist yet, and
  // a mount-only effect would never see the node that appears when the data lands.
  useEffect(() => {
    const node = ref.current;
    if (node === observed.current) return;
    observer.current?.disconnect();
    observer.current = null;
    observed.current = node;
    if (!node || typeof ResizeObserver === "undefined") return;
    const next = new ResizeObserver(([entry]) => {
      const measured = Math.round(entry.contentRect.width);
      if (measured > 0) setWidth(measured);
    });
    next.observe(node);
    observer.current = next;
  });
  useEffect(
    () => () => {
      observer.current?.disconnect();
      // Forgotten too, so effects that run again on the same node (Strict Mode) observe it again.
      observed.current = null;
    },
    [],
  );
  return width;
}

export type LegendItem = { label: string; color: string; shape?: "dot" | "line" };

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={clsx("flex flex-wrap gap-x-4 gap-y-1 text-meta text-ink-muted", className)}>
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            data-legend={item.shape === "line" ? "line" : "block"}
            className={item.shape === "line" ? "h-0.5 w-3 rounded-full" : "h-2 w-2 rounded-full"}
            style={{ background: item.color }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** The table every chart renders beside its marks. */
export type ChartTable = {
  /** What one row is: "Day", "Hour", "Agent". */
  columns: string[];
  rows: (string | number)[][];
};

export type ChartStateProps = {
  loading?: boolean;
  /** Plain words: "We could not load your calls." Rendered instead of the marks. */
  error?: ReactNode;
  /** Shown when there is no data, in the screen's own terms: "No calls this week yet." */
  empty?: ReactNode;
  /** Label for the loading state, read by screen readers. */
  loadingLabel?: string;
  /**
   * The chart IS its panel: the title is a heading of this level, "Show as table" stands on its
   * row and the legend comes next, above the marks it names. Put the chart straight into a
   * `Panel`, not into a `Section panel`, whose title would be a second one.
   */
  heading?: 2 | 3;
  /** With `heading`: the reasoning behind an ⓘ beside the title, as `Section`'s `info`. */
  info?: ReactNode;
  /** With `heading`: a switch or a quiet link on the heading's row, before "Show as table". */
  action?: ReactNode;
  /**
   * With `heading`: the legend stands on the heading's row and the table button is its picture
   * alone, for a chart among other panels. On a phone the legend takes the line below.
   */
  compact?: boolean;
};

export type ChartFrameProps = ChartStateProps & {
  /** Names the chart: its caption, and the accessible name of its table. */
  title: string;
  /** Hide the visible title when the card around the chart already says it. */
  hideTitle?: boolean;
  /** One line under the title: the unit or the period ("Calls per day, IST"). */
  description?: ReactNode;
  legend?: LegendItem[];
  table: ChartTable;
  isEmpty: boolean;
  /** Height of the plot, px; the loading skeleton takes the same room. */
  height: number;
  /** False where the chart prints every figure in words of its own: the table is then only read aloud. */
  tableButton?: boolean;
  showTableLabel?: string;
  hideTableLabel?: string;
  className?: string;
  children: ReactNode;
};

/**
 * Title, states, plot, legend and table, in one order every chart shares. The plot is
 * `aria-hidden`; the `<table>` carries the data for assistive tech and is visually hidden
 * until "Show as table" reveals it, which is also the relief for a series whose marks are
 * hard to tell apart.
 */
export function ChartFrame({
  title,
  hideTitle = false,
  description,
  legend,
  table,
  isEmpty,
  height,
  loading,
  error,
  empty = say("Nothing to show yet."),
  loadingLabel,
  tableButton = true,
  showTableLabel = say("Show as table"),
  hideTableLabel = say("Hide table"),
  heading,
  info,
  action,
  compact = false,
  className,
  children,
}: ChartFrameProps) {
  const [tableShown, setTableShown] = useState(false);
  const titleId = useId();
  const plotState = loading ? "loading" : error ? "error" : isEmpty ? "empty" : "ready";
  const Heading = heading === 3 ? "h3" : "h2";
  const oneRow = compact && heading !== undefined;
  const key = legend && legend.length > 1 && plotState === "ready" ? <Legend items={legend} /> : null;
  return (
    <figure aria-labelledby={titleId} className={clsx("min-w-0 space-y-3", className)}>
      <div className={clsx("flex flex-wrap justify-between gap-x-4 gap-y-1", oneRow ? "items-center" : "items-start")}>
        {heading ? (
          <figcaption className="flex min-w-0 flex-1 basis-40 flex-wrap items-baseline gap-x-3">
            <span className="min-w-0 text-heading [overflow-wrap:anywhere]">
              <Heading id={titleId} className="inline text-heading text-ink">
                {title}
              </Heading>
              {info ? (
                <InfoTip label={title} afterWords>
                  {info}
                </InfoTip>
              ) : null}
            </span>
            {description ? <span className="text-meta text-ink-muted">{description}</span> : null}
          </figcaption>
        ) : (
          <div className="min-w-0">
            <figcaption id={titleId} className={hideTitle ? "sr-only" : "text-body font-semibold text-ink"}>
              {title}
            </figcaption>
            {description ? <p className="text-meta text-ink-muted">{description}</p> : null}
          </div>
        )}
        {oneRow && key ? <div className="order-last basis-full sm:order-none sm:basis-auto">{key}</div> : null}
        {(heading && action) || (tableButton && plotState === "ready") ? (
          <div className="flex max-w-full flex-wrap items-center gap-x-4 gap-y-1">
            {heading ? action : null}
            {tableButton && plotState === "ready" ? (
              <button
                type="button"
                data-chart-toggle={oneRow ? undefined : ""}
                aria-label={`${tableShown ? hideTableLabel : showTableLabel}: ${title}`}
                title={oneRow ? (tableShown ? hideTableLabel : showTableLabel) : undefined}
                aria-expanded={tableShown}
                onClick={() => setTableShown((shown) => !shown)}
                // The negative margins put its words, not its padding, on the chart's edges, and
                // keep a 44px touch target without pushing it below the line it sits on.
                className={
                  oneRow
                    ? `${SECONDARY_BUTTON_SM} size-8.5 min-h-0! shrink-0 px-0! aria-expanded:bg-ink/[0.06] touch:size-11`
                    : clsx(TEXT_ACTION_SM, "-mx-2 shrink-0 touch:-my-2.5", heading ? "-my-1" : "-my-1.5")
                }
              >
                <Table2 aria-hidden className={oneRow ? "h-4 w-4" : "h-3.5 w-3.5"} />
                {oneRow ? null : tableShown ? hideTableLabel : showTableLabel}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {plotState === "loading" ? (
        <div style={{ minHeight: height }}>
          <Skeleton rows={Math.max(2, Math.round(height / 48))} label={loadingLabel ?? say("Loading {title}", { title })} />
        </div>
      ) : plotState === "error" ? (
        // A sentence gets the failure rule; a caller's own notice brings its own.
        typeof error === "string" ? (
          <p role="alert" className="border-l-2 border-danger py-1 pl-3 text-body text-ink">
            {error}
          </p>
        ) : (
          error
        )
      ) : plotState === "empty" && heading ? (
        // In a panel of its own the sentence stands where the plot would begin, as in every other panel.
        <p className="text-body text-ink-muted">{empty}</p>
      ) : plotState === "empty" ? (
        // As tall as its sentence: a tall empty box says no more than a short one.
        <div className="rounded-card border border-dashed border-line px-4 py-6 text-center text-body text-ink-muted">
          {empty}
        </div>
      ) : (
        <>
          {heading && !oneRow ? key : null}
          <div aria-hidden className="relative">
            {children}
          </div>
          {heading ? null : key}
          <DataTable title={title} table={table} visible={tableShown} />
        </>
      )}
    </figure>
  );
}

/** The first column names the row and stays in sight; figures end their column, as in every other table. */
const ROW_NAME = "sticky left-0 bg-surface py-1.5 pr-4 text-left";
const FIGURE = "py-1.5 pl-4 text-right";
/** A week across: the seven days and the hour fit a phone's width. */
const MANY = 7;

function DataTable({ title, table, visible }: { title: string; table: ChartTable; visible: boolean }) {
  const near = table.columns.length > MANY;
  const name = clsx(ROW_NAME, near && "max-sm:pr-1.5");
  const figure = clsx(FIGURE, near && "max-sm:pl-1.5");
  const body = (
      <table className="w-full text-meta">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr className="border-b border-line">
            {table.columns.map((column, i) => (
              <th key={column} scope="col" className={clsx(i === 0 ? name : figure, "font-semibold text-ink-muted")}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {row.map((cell, j) =>
                j === 0 ? (
                  <th key={j} scope="row" className={clsx(name, "font-normal text-ink")}>
                    {cell}
                  </th>
                ) : (
                  <td key={j} className={clsx(figure, "tabular-nums text-ink")}>
                    {typeof cell === "number" ? formatCount(cell) : cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
  );
  // Shown, it can be wider than a phone, so it scrolls in a keyboard-reachable region;
  // hidden, it is still read by a screen reader.
  return visible ? (
    <ScrollRegion label={title} className="max-w-full">
      {body}
    </ScrollRegion>
  ) : (
    <div data-chart-table="hidden" className="sr-only">{body}</div>
  );
}

/**
 * The hover/focus readout over a plot. Positioned in the plot's own pixel space and kept
 * inside it: it flips to the left of the pointer past the midline so it never runs off
 * a phone screen.
 */
export function ChartTooltip({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  /** The plot's width, to decide which side of the pointer the readout sits on. */
  width: number;
  children: ReactNode;
}) {
  const flip = x > width / 2;
  return (
    <div
      className="pointer-events-none absolute z-raised max-w-56 rounded-md border border-line bg-surface px-2.5 py-1.5 text-meta text-ink shadow-raised"
      style={{
        left: x,
        top: y,
        transform: `translate(${flip ? "calc(-100% - 10px)" : "10px"}, -50%)`,
      }}
    >
      {children}
    </div>
  );
}

/** Ref + measured width for a responsive plot container. */
export function usePlotWidth(fallback?: number) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useMeasuredWidth(ref, fallback);
  return { ref, width };
}
