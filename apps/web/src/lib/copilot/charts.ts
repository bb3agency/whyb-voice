/**
 * Pip's charts (D-934): the `chart` stream frame and a pinned card's spec, as the browser
 * reads them. A spec is DATA — the console's own chart components draw it — and every value
 * is a decimal string, so money is shown exactly as the server computed it and parsed to a
 * number only to size a mark.
 */

import type { HeatmapCell } from "@/components/arc/activity-heatmap";
import type { ChartTable } from "@/components/arc/chart-core";
import { formatDayShort } from "@/lib/istTime";
import { hourWords } from "@/lib/clock";
import { tableCsv } from "@/lib/csvDownload";
import { formatINR } from "@/lib/numberDisplay";

import type { components } from "@/lib/api/schema";

export type ChartSpec = components["schemas"]["ChartSpec"];
export type ChartRealm = "client" | "admin";

/** The chart drawn from the person's own question (D-1317), `chart_spec.DATA_CHART` on the server. */
export const DATA_CHART = "data_query";

/** A value as a person reads it: rupees with the symbol, counts as they are, "-" for none. */
export function displayValue(spec: Pick<ChartSpec, "unit">, value: string): string {
  if (value === "") return "-";
  if (spec.unit === "seconds") return `${value} s`;
  if (spec.unit === "inr") return formatINR(value);
  if (spec.unit === "percent") return `${value}%`;
  return value;
}

/** A number for sizing a bar or a slice; never shown. */
export function plotValue(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const DATES: readonly string[] = ["day", "week", "month"];

/** An x label as a person reads it: IST dates short, months by name, each with its year where that is not
 *  this one, and the rest as they are. */
export function axisLabel(spec: Pick<ChartSpec, "x" | "chart">, label: string): string {
  if (!spec.x || !DATES.includes(spec.x.bucket)) return label;
  const short = formatDayShort(label);
  return spec.chart === DATA_CHART && spec.x.bucket === "month" ? short.replace(/^\d+ /, "") : short;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** A bare figure of a table with its digits grouped as India groups them; any other cell as it came. */
export function tableFigure(cell: string): string {
  if (!DECIMAL.test(cell)) return cell;
  const [whole = "", fraction] = cell.split(".");
  return whole.replace(/(\d)(?=(\d\d)+\d$)/g, "$1,") + (fraction === undefined ? "" : `.${fraction}`);
}

/** Every figure of a `data_query` chart, for "Show as table"; undefined where the marks say it all. */
export function fullTable(spec: ChartSpec): ChartTable | undefined {
  if (spec.rows === undefined || spec.rows.length === 0 || !spec.columns) return undefined;
  return { columns: spec.columns.map((c) => c.label), rows: spec.rows.map((row) => row.map(tableFigure)) };
}

/**
 * How a chart was counted: what stands under its title, and the rest. An answer to the person's own
 * question leads with its days and says a good deal more, which goes under the chart.
 */
export function countedWords(spec: Pick<ChartSpec, "chart" | "counted">): { lead: string; rest: string } {
  const end = spec.chart === DATA_CHART ? spec.counted.indexOf(". ") : -1;
  if (end < 0) return { lead: spec.counted, rest: "" };
  return { lead: spec.counted.slice(0, end + 1), rest: spec.counted.slice(end + 2) };
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hourWords(hour));

/** One square of a weekday-by-hour spec in words; "-" where there was nothing to work a rate out from. */
export function heatWords(spec: ChartSpec, weekday: number, hour: number): string {
  const day = (spec.series ?? []).find((s) => s.key === `d${weekday + 1}`);
  const at = (spec.x?.labels ?? []).indexOf(HOURS[hour] ?? "");
  return displayValue(spec, day?.values[at] ?? (spec.unit === "count" ? "0" : ""));
}

/** The cells of a weekday-by-hour spec: a row per series, keyed `d1` for Monday to `d7`. */
export function heatCells(spec: ChartSpec): HeatmapCell[] {
  const hours = (spec.x?.labels ?? []).map((label) => HOURS.indexOf(label));
  return (spec.series ?? []).flatMap((day) =>
    day.values.map((value, i) => ({
      weekday: Number(day.key.slice(1)) - 1,
      hour: hours[i] ?? -1,
      count: plotValue(value),
    })),
  );
}

/** The spec as CSV, with raw decimal values so a spreadsheet can sum them. */
export function specCsv(spec: ChartSpec): string {
  let columns: string[];
  let rows: string[][];
  if (spec.kind === "table" || (spec.rows?.length ?? 0) > 0) {
    columns = spec.columns.map((c) => c.label);
    // An empty cell is how a spreadsheet says "none", and leaves a column of figures one.
    rows = spec.chart === DATA_CHART ? spec.rows.map((row) => row.map((c) => (c === "-" ? "" : c))) : spec.rows;
  } else if (!spec.x) {
    columns = spec.series.map((s) => s.label);
    rows = [spec.series.map((s) => s.values[0] ?? "0")];
  } else {
    const x = spec.x;
    columns = [x.label, ...spec.series.map((s) => s.label)];
    rows = x.labels.map((label, i) => [label, ...spec.series.map((s) => s.values[i] ?? "0")]);
  }
  return tableCsv(columns, rows);
}

/**
 * The console path that shows the same set, or null. `open.path` is a constant from the
 * server's own screen inventory, relative to the realm root; it is checked to be a plain
 * path before it is joined, so nothing in a frame can become an external address.
 */
export function openHref(spec: ChartSpec, realm: ChartRealm, slug: string): string | null {
  const open = spec.open;
  if (!open || !/^(\/[a-z0-9-]+)*$/.test(open.path)) return null;
  const root = realm === "admin" ? "/admin" : `/c/${encodeURIComponent(slug)}`;
  const query = new URLSearchParams(open.query ?? {}).toString();
  return `${root}${open.path}${query ? `?${query}` : ""}`;
}

/** "Top 10 of 34", or null when nothing was cut. */
export function cutNote(spec: Pick<ChartSpec, "shown" | "of">): string | null {
  return spec.shown != null && spec.of != null && spec.shown < spec.of ? `Top ${spec.shown} of ${spec.of}` : null;
}
