"use client";

// Sort semantics adapted from interior.dev's sortable-table (github.com/ddoemonn/interior
// @3148000, MIT License, Copyright (c) 2026 ozzy; notice in components/interior/LICENSE):
// the asc → desc → original cycle, empty values last, a numeric-aware collator and
// stable ties. Rebuilt as a real `<table>` rather than an ARIA grid of positioned divs,
// because the consoles' rows wrap, hold controls and change height, which upstream's
// fixed-height absolutely-positioned rows cannot.

import { Fragment, isValidElement, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { NewItemsPill } from "@/components/interior/new-items-pill";
import { continuesFrom, useArrivals } from "@/components/live/arrivals";
import { FIELD, ScrollRegion } from "@/components/ui";
import { thisMinute } from "@/lib/serverClock";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say, sayCount } from "@/lib/words/say";

import { useInPanel } from "./panel";
import { SkipPart } from "./skipPart";
import { FLASH_MS, compareDecimal } from "./valueFlash";

export type SortDirection = "asc" | "desc";
export type SortState = { id: string; direction: SortDirection } | null;

/**
 * How a column orders its rows. `decimal` is for money and other decimal STRINGS and
 * compares them exactly (never as floats, hard rule 7); `time` is an ISO instant.
 */
export type SortKind = "text" | "number" | "decimal" | "time";

export type DataColumn<T> = {
  id: string;
  /** Plain text: it is the column's name for a screen reader and for the sort status. */
  header: string;
  /**
   * A control in place of the header text (a select-all checkbox). The `header` string
   * is still rendered, visually hidden, so the column keeps a name.
   */
  renderHeader?: () => ReactNode;
  cell: (row: T) => ReactNode;
  sort?: {
    value: (row: T) => string | number | null | undefined;
    kind?: SortKind;
    /** Which way the first click sorts — newest-first reads better for a time. */
    first?: SortDirection;
  };
  align?: "left" | "right";
  /**
   * Drop the column from the TABLE below this width. A phone draws each row as a card, which
   * has room for every fact, so there the column comes back as a line of the card; where the
   * first column already carries the fact on a phone, say `card: "none"` too.
   */
  hideBelow?: "sm" | "md" | "lg" | "xl" | "2xl";
  /**
   * Keep this column in view while the table scrolls sideways, at this offset from the
   * left edge: `left-0` for the first column, `left-12` for one after a 3rem column. `right-0`
   * for the row's own actions, which would otherwise be the first thing past the edge.
   */
  pin?: "left-0" | "left-12" | "right-0";
  /**
   * How the cell sits in a phone card. `field` (default): the column name on the left and
   * the value on the right. `block`: the value alone at full width, left-aligned, for a
   * cell that is a sentence or a row of actions, which beside a label reads as a ragged
   * right-aligned column. `half`: a field two of which share a line, for a run of short numbers.
   * `corner`: the row's menu, at the card's top right with no column name. `none`: not in the card,
   * because another cell says it there.
   */
  card?: "field" | "block" | "half" | "corner" | "none";
  /**
   * How the column takes width. Default: the browser sizes it to its content. `grow`: it
   * takes the room the other columns leave and its content WRAPS there, so a long name
   * costs the row a line instead of being cut; give it to the one free-text column (a
   * caller, a lead, a headline). `fit`: exactly as wide as its widest value and never
   * wrapped, for short facts (a length, an amount, a time).
   *
   * Prefer `grow` to a `max-w-0 w-full` + `truncate` cell: that pair gives the column a
   * min-content of zero, so the table squeezes it first and a phone number reads
   * "+91 934…" while the column beside it has room to spare.
   */
  width?: "grow" | "fit";
  className?: string;
  /**
   * The raw value this cell shows. When it differs from the previous render for the
   * same row, the cell is marked briefly — a polled value that actually changed.
   */
  flash?: (row: T) => string | null | undefined;
};

const WIDTH: Record<NonNullable<DataColumn<unknown>["width"]>, string> = {
  grow: "w-full break-words sm:min-w-[12rem]",
  fit: "w-px whitespace-nowrap max-sm:w-auto max-sm:whitespace-normal",
};

const HIDE: Record<NonNullable<DataColumn<unknown>["hideBelow"]>, string> = {
  sm: "",
  md: "sm:max-md:hidden",
  lg: "sm:max-lg:hidden",
  xl: "sm:max-xl:hidden",
  "2xl": "sm:max-2xl:hidden",
};

/* Opaque, so rows scrolled under a pinned column do not show through it, with the row's own tint
   while the pointer is on it. While something is behind it the next column fades out under its edge:
   a line and a shade there read as a fault in the page. Drawn by a pseudo-element: a cell of a table
   with collapsed borders paints no `box-shadow`. High contrast draws no fade, so there it is a line. */
const PINNED =
  "[--ground:var(--surface)] group-hover/row:[--ground:color-mix(in_srgb,var(--text)_4%,var(--surface))] sm:sticky sm:z-raised sm:bg-(--ground)";
const EDGE =
  "after:pointer-events-none after:absolute after:inset-y-px after:hidden after:w-8 after:from-(--ground) after:to-transparent forced-colors:after:border-[CanvasText]";
const EDGE_LEFT = `${EDGE} after:left-full after:bg-linear-to-r forced-colors:after:border-l sm:[[data-past-start]_&]:after:block`;
const EDGE_RIGHT = `${EDGE} after:right-full after:bg-linear-to-l forced-colors:after:border-r sm:[[data-more-end]_&]:after:block`;
const PIN: Record<NonNullable<DataColumn<unknown>["pin"]>, string> = {
  "left-0": `${PINNED} ${EDGE_LEFT} left-0`,
  "left-12": `${PINNED} ${EDGE_LEFT} left-12`,
  "right-0": `${PINNED} ${EDGE_RIGHT} right-0`,
};
/** After the ticks, which stay in view with the name they choose. */
const PIN_AFTER_TICKS = `${PINNED} ${EDGE_LEFT} left-(--ticks)`;
/** The tick column's width: 16px of box and its padding, or the 44px a finger needs. */
const TICKS = "[--ticks:2.5rem] touch:[--ticks:4.25rem]";

/** The pinned cell of a ticked row: the row's own tint, made opaque for the same reason. */
const PIN_CHOSEN = "[--ground:color-mix(in_srgb,var(--brand-soft)_60%,var(--surface))]!";

/*
 * ON A PHONE EACH ROW IS A CARD, in CSS alone: the header row hides, a row is a block, its
 * first cell is the row's title and every other cell carries its column's name beside its
 * value (`data-label`). A table swiped sideways at 375px hid every column but the first;
 * the same DOM keeps one reading order for a screen reader and one set of nodes for tests.
 */
const CARD_TABLE = "max-sm:block";
const CARD_ROW = "max-sm:block max-sm:px-3 max-sm:py-3";
// `max-w-none w-auto`: a desktop title cell may use `max-w-0 w-full` to truncate inside the
// table, and as a block that pair collapses it to nothing.
const CARD_TITLE =
  "max-sm:block max-sm:w-auto max-sm:max-w-none max-sm:p-0 max-sm:pb-1 max-sm:text-left";
// `max-sm:empty:hidden`: a cell that rendered nothing (a row with no actions) would still
// draw its column's name from `data-label`, a label with nothing beside it.
// A cell holding a control (a switch, a select, a button) centres its column name on it: a
// control has no text baseline of its own, so `items-baseline` left the name hanging below. One
// that opens into a choice with its own buttons keeps the name beside the choice, at its top.
const CARD_FIELD =
  "max-sm:has-[button,input,select]:items-center max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:gap-4 max-sm:p-0 max-sm:py-0.5 max-sm:text-right max-sm:before:shrink-0 max-sm:before:text-left max-sm:before:text-[0.75rem] max-sm:before:text-ink-faint max-sm:before:content-[attr(data-label)] max-sm:empty:hidden max-sm:has-[>[data-together]:empty]:hidden max-sm:[&_[data-notice]]:text-left max-sm:has-[select]:has-[button]:items-start max-sm:has-[select]:has-[button]:text-left max-sm:has-[select]:has-[button]:before:pt-2.5";
// `[&>div]:justify-start`: a row of buttons is right-aligned on the desktop row (`justify-end`);
// in a card it starts at the card's left edge with the text above it, never ragged-right.
const CARD_BLOCK =
  "max-sm:block max-sm:p-0 max-sm:pt-1.5 max-sm:text-left max-sm:empty:hidden max-sm:[&>div]:justify-start";

/** Two short facts to a line; every other cell of the card takes the whole of one. */
const HALVES = "max-sm:grid! max-sm:grid-cols-2 max-sm:gap-x-6";

const CARD_CELL: Record<NonNullable<DataColumn<unknown>["card"]>, string> = {
  field: CARD_FIELD,
  block: CARD_BLOCK,
  half: CARD_FIELD,
  corner: "max-sm:absolute max-sm:right-0 max-sm:top-1 max-sm:p-0 max-sm:touch:top-0",
  none: "max-sm:hidden",
};

/** A value in two pieces ("10" and "of 14") is one value: in a card, where a cell spreads what it
 *  holds apart, the pieces stay side by side. */
function together(cell: ReactNode): ReactNode {
  return isValidElement(cell) && cell.type === Fragment ? <div data-together className="sm:contents max-sm:min-w-0">{cell}</div> : cell;
}

/** A column of actions needs no name beside them in a card: its buttons say what they do. */
function cardOf(column: { header: string; card?: DataColumn<unknown>["card"] }) {
  return CARD_CELL[column.card ?? (/^actions?$/i.test(column.header) || column.header === say("Actions") ? "block" : "field")];
}

/**
 * The same phone-card layout for a table that cannot be a `DataTable` (one with a
 * disclosure row, or a row header). Put `head` on the `<thead>`, `table`/`body` on the
 * table and body, `row` on each `<tr>`, `title` on the cell that names the row, and on
 * every other cell `field` with `data-label` set to its column's name (or `block` for a
 * sentence or actions). One layout for every table a client reads on a phone.
 */
export const CARD = {
  table: CARD_TABLE,
  head: "max-sm:hidden",
  /** On the head's own `<tr>`: the size and grey of a `DataTable`'s column names. */
  headRow: "border-b border-line text-left text-[0.75rem] text-ink-faint",
  body: CARD_TABLE,
  row: CARD_ROW,
  title: CARD_TITLE,
  field: CARD_FIELD,
  block: CARD_BLOCK,
} as const;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function compareValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  kind: SortKind,
): number {
  if (kind === "number") return Number(a) - Number(b);
  if (kind === "time") return Date.parse(String(a)) - Date.parse(String(b));
  if (kind === "decimal") {
    const exact = compareDecimal(String(a), String(b));
    if (exact !== null) return exact;
  }
  return collator.compare(String(a), String(b));
}

export function sortRows<T>(rows: T[], columns: DataColumn<T>[], sort: SortState): T[] {
  const column = sort ? columns.find((c) => c.id === sort.id) : undefined;
  if (!sort || !column?.sort) return rows;
  const { value, kind = "text" } = column.sort;
  const sign = sort.direction === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, v: value(row) }))
    .sort((x, y) => {
      const xEmpty = x.v === null || x.v === undefined || x.v === "";
      const yEmpty = y.v === null || y.v === undefined || y.v === "";
      // Empty values sit last in both directions: a missing duration is not "shortest".
      if (xEmpty || yEmpty) return xEmpty === yEmpty ? x.index - y.index : xEmpty ? 1 : -1;
      return sign * compareValues(x.v, y.v, kind) || x.index - y.index;
    })
    .map((entry) => entry.row);
}

function nextSort<T>(column: DataColumn<T>, current: SortState): SortState {
  const first = column.sort?.first ?? "asc";
  const second: SortDirection = first === "asc" ? "desc" : "asc";
  if (current?.id !== column.id) return { id: column.id, direction: first };
  if (current.direction === first) return { id: column.id, direction: second };
  return null;
}

/**
 * Marks what changed between two renders of the same rows: a row that arrived, and any cell
 * whose `flash` value moved. Both clear after `FLASH_MS`. Nothing is marked on the first
 * render, so opening a screen is quiet, nor when the rows were replaced rather than
 * continued (another page or filter), so paging is quiet too.
 */
function useChangedKeys<T>(
  rows: T[],
  columns: DataColumn<T>[],
  getRowId: (row: T) => string,
  onArrived?: (rows: T[]) => void,
) {
  const seen = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(() => new Set());
  // In a ref, not an effect cleanup: the rows array is rebuilt on every render, so a
  // cleanup would cancel the clearing timer on the very next render.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arrivedCallback = useRef(onArrived);
  useEffect(() => {
    arrivedCallback.current = onArrived;
  });
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    const ids = rows.map(getRowId);
    const previous = seen.current;
    const previousIds = new Set<string>();
    if (previous) for (const key of previous.keys()) if (!key.includes("\u0000")) previousIds.add(key);
    const continuous = previous !== null && continuesFrom(previousIds, ids);
    const next = new Map<string, string>();
    const marked = new Set<string>();
    const arrived: T[] = [];
    // Rows after the last one that was here were asked for ("Show more"): they did not arrive.
    const lastKnown = ids.findLastIndex((id) => previousIds.has(id));
    rows.forEach((row, index) => {
      const id = ids[index];
      next.set(id, "");
      if (continuous && !previousIds.has(id)) {
        marked.add(id);
        if (index < lastKnown) arrived.push(row);
      }
      for (const column of columns) {
        if (!column.flash) continue;
        const key = `${id}\u0000${column.id}`;
        const value = column.flash(row) ?? "";
        const before = previous?.get(key);
        if (before !== undefined && before !== "" && before !== value) marked.add(key);
        next.set(key, value);
      }
    });
    seen.current = next;
    if (arrived.length > 0) arrivedCallback.current?.(arrived);
    if (marked.size === 0) return;
    setChanged(marked);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setChanged(new Set()), FLASH_MS);
  }, [rows, columns, getRowId]);

  return changed;
}


/**
 * A removed row fades out over 150 ms when the change continued the rows on screen, and
 * goes at once when they were replaced (another page) or motion is reduced.
 */
const ROW_EXIT = {
  leave: (animate: boolean) => ({
    opacity: 0,
    transition: animate ? { duration: 0.15, ease: [0.23, 1, 0.32, 1] as const } : { duration: 0 },
  }),
};

export type DataTableProps<T> = {
  rows: T[];
  columns: DataColumn<T>[];
  getRowId: (row: T) => string;
  /** The table's caption, read by assistive technology (visually hidden). */
  label: string;
  sort?: SortState;
  defaultSort?: SortState;
  onSortChange?: (sort: SortState) => void;
  /**
   * When the rows are only part of the set (a page, or the loaded part of a log), say so:
   * sorting reorders only what is here, and the note beside an active sort states that.
   */
  partialNote?: string;
  rowClassName?: (row: T) => string;
  /**
   * What a row's cells are drawn from besides the row itself (an edit on its way): the row is drawn
   * again when one of these changes. Anything else a cell reads must change `columns`.
   */
  rowState?: (row: T) => readonly unknown[];
  className?: string;
  /**
   * A sentence for screen readers when rows ARRIVE live, or null to say nothing. Only for
   * arrivals worth interrupting for (a new hot lead), never for every refetch.
   */
  announceArrivals?: (rows: T[]) => string | null;
  /**
   * Row selection for bulk actions: a checkbox column first, with a select-all header that
   * reads "some" when part of the rows are chosen. The caller owns the set (it survives
   * paging and filtering only if the caller wants it to) and renders its own bulk bar.
   */
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (next: Set<string>) => void;
    /** A row that nothing in the bulk bar can act on gets no tick box, and "select all" passes over it. */
    canSelect?: (row: T) => boolean;
    /** Names one row's checkbox: "Select Priya Reddy". */
    rowLabel: (row: T) => string;
    /** Names the header checkbox. */
    allLabel?: string;
  };
  /** Shown in place of the rows when there are none (an `EmptyState`, a sentence). */
  empty?: ReactNode;
  /**
   * Show at most this many rows; the rest scroll inside the table under a header that stays
   * put. Measured from the rows as drawn, so a two-line row counts as one row.
   */
  maxRows?: number;
};

const CHECKBOX =
  "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";

const SORTED: Record<SortKind, Record<SortDirection, string>> = {
  text: { get asc() { return say("A to Z"); }, get desc() { return say("Z to A"); } },
  number: { get asc() { return say("lowest first"); }, get desc() { return say("highest first"); } },
  decimal: { get asc() { return say("lowest first"); }, get desc() { return say("highest first"); } },
  time: { get asc() { return say("oldest first"); }, get desc() { return say("newest first"); } },
};

/** A phone's cards have no headings to press, so the order is chosen from a list above them. */
function PhoneSort<T>({ columns, sort, onChange }: { columns: DataColumn<T>[]; sort: SortState; onChange: (next: SortState) => void }) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 text-meta text-ink-muted">
      {say("Sort")}
      <select
        className={`${FIELD} mt-0! min-w-0 flex-1`}
        value={sort ? `${sort.id} ${sort.direction}` : ""}
        onChange={(event) => {
          const [id, direction] = event.target.value.split(" ");
          onChange(id ? { id, direction: direction === "desc" ? "desc" : "asc" } : null);
        }}
      >
        <option value="">{say("As listed")}</option>
        {columns.flatMap((column) => {
          if (!column.sort) return [];
          const first = column.sort.first ?? "asc";
          const says = SORTED[column.sort.kind ?? "text"];
          return ([first, first === "asc" ? "desc" : "asc"] as const).map((direction) => (
            <option key={`${column.id} ${direction}`} value={`${column.id} ${direction}`}>
              {column.header}, {says[direction]}
            </option>
          ));
        })}
      </select>
    </label>
  );
}

/** The header checkbox: checked, unchecked, or the mixed state when only some rows are chosen. */
function SelectAll({ checked, mixed, label, onChange }: { checked: boolean; mixed: boolean; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <label className="inline-flex cursor-pointer items-center align-middle touch:min-h-11 touch:min-w-11 touch:justify-center">
      <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={onChange} className={CHECKBOX} />
    </label>
  );
}

const ticksArePinned = <T,>(columns: DataColumn<T>[], ticks: boolean) => ticks && columns[0]?.pin === "left-0";
const pinOf = <T,>(column: DataColumn<T>, index: number, pinnedTicks: boolean) =>
  column.pin ? (index === 0 && pinnedTicks ? PIN_AFTER_TICKS : PIN[column.pin]) : "";

type RowProps<T> = {
  id: string;
  row: T;
  columns: DataColumn<T>[];
  arriving: boolean;
  /** The ids of the columns whose value just changed, joined. */
  flashing: string;
  className: string;
  state: readonly unknown[] | undefined;
  /** The table has tick boxes; this row has one when it has a label for it. */
  ticks: boolean;
  chosen: boolean;
  tickLabel: string | undefined;
  tickStop: boolean;
  onTick: (id: string) => void;
  onTickKey: (event: KeyboardEvent<HTMLInputElement>, id: string) => void;
  onReached: (id: string) => void;
  /** What a cell that says how long ago goes by. */
  minute: number;
};

function sameRow(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
  return Object.keys(after).every((key) => {
    const [was, is] = [before[key], after[key]];
    return Object.is(was, is) || (key === "state" && Array.isArray(was) && Array.isArray(is) && is.every((each, i) => Object.is(each, was[i])));
  });
}

/**
 * One row, drawn again only when something it is handed changes. That is worth having while `columns` is the
 * same array between draws (made outside the component, or by `useMemo`): then typing in a search box, ticking
 * a row or opening a filter leaves the other rows alone.
 */
const Row = memo(function Row<T>({
  id,
  row,
  columns,
  arriving,
  flashing,
  className,
  ticks,
  chosen,
  tickLabel,
  tickStop,
  onTick,
  onTickKey,
  onReached,
}: RowProps<T>) {
  const pinnedTicks = ticksArePinned(columns, ticks);
  const cornered = columns.some((column) => column.card === "corner");
  const halves = columns.some((column) => column.card === "half");
  const flashed = flashing === "" ? [] : flashing.split("\u0000");
  return (
    <motion.tr
      variants={ROW_EXIT}
      exit="leave"
      onFocus={ticks ? () => onReached(id) : undefined}
      className={`relative transition-colors duration-(--duration-fast) ease-out group/row ${CARD_ROW} ${halves ? HALVES : ""} ${
        arriving ? "live-arrive" : ""
      } ${chosen ? "bg-brand-soft/60" : "hover:bg-ink/[0.04]"} ${className}`}
    >
      {ticks ? (
        <td
          className={`${pinnedTicks ? `${PINNED} sm:left-0 ${chosen ? PIN_CHOSEN : ""}` : "relative z-raised"} w-10 px-3 py-3 align-middle max-sm:absolute max-sm:right-3 max-sm:top-3 max-sm:w-auto max-sm:p-0 max-sm:touch:right-0 max-sm:touch:top-0`}
        >
          {tickLabel === undefined ? null : (
            <label className="inline-flex cursor-pointer items-center align-middle touch:min-h-11 touch:min-w-11 touch:justify-center">
              <input
                type="checkbox"
                data-tick
                tabIndex={tickStop ? 0 : -1}
                onKeyDown={(event) => onTickKey(event, id)}
                aria-label={tickLabel}
                checked={chosen}
                onChange={() => onTick(id)}
                className={CHECKBOX}
              />
            </label>
          )}
        </td>
      ) : null}
      {columns.map((column, index) => {
        // The first cell names its row, so a screen reader says whose figure or button the next ones are.
        const Cell = index === 0 ? "th" : "td";
        return (
          <Cell
            key={column.id}
            scope={index === 0 ? "row" : undefined}
            data-label={column.header}
            data-hide={column.hideBelow}
            className={`px-3 py-3 align-middle ${column.align === "right" ? "text-right" : index === 0 ? "text-left" : ""} ${
              index === 0 && !column.className?.includes("font-") ? "font-normal" : ""
            } ${
              index === 0 && column.card !== "none"
                ? // Clear of the tick box, which stands in the card's top corner.
                  `${CARD_TITLE} ${ticks && cornered ? "max-sm:pr-22" : ticks || cornered ? "max-sm:pr-10" : ""}`
                : `${cardOf(column)} ${ticks && column.card === "corner" ? "max-sm:right-8 max-sm:touch:right-11" : ""}`
            } ${column.hideBelow ? HIDE[column.hideBelow] : ""} ${column.width ? WIDTH[column.width] : ""} ${pinOf(column, index, pinnedTicks)} ${column.card === "half" ? "" : halves ? "max-sm:col-span-2" : ""} ${
              column.pin && chosen ? PIN_CHOSEN : ""
            } ${column.className ?? ""}`}
          >
            {column.flash ? (
              <span
                className={`-mx-1 inline-block max-w-full rounded-[4px] px-1 align-middle ${
                  flashed.includes(column.id) ? "value-flash" : ""
                }`}
              >
                {column.cell(row)}
              </span>
            ) : (
              together(column.cell(row))
            )}
          </Cell>
        );
      })}
    </motion.tr>
  );
}, sameRow) as <T>(props: RowProps<T>) => ReactNode;

/**
 * THE CONSOLE'S DATA TABLE. Sortable headers (`aria-sort`, a polite status naming the
 * order), rows that can carry a single link stretched over the row (UX-DOCTRINE §4: one
 * target per row — give the link `after:absolute after:inset-0` and any other control in
 * the row `relative z-raised`), columns that drop out at narrow widths, and cells that mark
 * themselves when a poll changes their value.
 *
 * Sorting is CLIENT-SIDE over the rows it is given. Where those rows are a page of a
 * server list, pass `partialNote` so the reader is told the order is not the server's.
 */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  label,
  sort: controlled,
  defaultSort = null,
  onSortChange,
  partialNote,
  rowClassName,
  rowState,
  className = "",
  announceArrivals,
  selection,
  empty,
  maxRows,
}: DataTableProps<T>) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [cap, setCap] = useState<number | null>(null);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!maxRows || !table) return;
    const measure = () => {
      const body = table.tBodies[0];
      const last = body?.rows[maxRows - 1];
      if (!body || body.rows.length <= maxRows || !last) {
        setCap(null);
        return;
      }
      // No layout (a test, a hidden tab) measures 0: show every row rather than none.
      const height = last.offsetTop + last.offsetHeight;
      setCap(height > 0 ? height : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, [maxRows, rows.length]);
  const [internal, setInternal] = useState<SortState>(defaultSort);
  const sort = controlled !== undefined ? controlled : internal;
  const ordered = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const reduced = useReducedMotion() === true;
  const ids = useMemo(() => rows.map(getRowId), [rows, getRowId]);
  const { arrived, continuous } = useArrivals(ids);

  // Arrivals while the top of the table is scrolled out of view: say so quietly instead of
  // moving the reader (UX: never steal the scroll position).
  const top = useRef<HTMLDivElement>(null);
  const topInView = useRef(true);
  const [unseen, setUnseen] = useState(0);
  // Mounted from the first arrival a reader did not see, and kept: the control and its
  // polite count exist only on a table that has had something to offer.
  const [offered, setOffered] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const element = top.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      topInView.current = entry.isIntersecting;
      if (entry.isIntersecting) setUnseen(0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const changed = useChangedKeys(rows, columns, getRowId, (list) => {
    if (!topInView.current) {
      setOffered(true);
      setUnseen((count) => count + list.length);
    }
    const sentence = announceArrivals?.(list);
    if (sentence) setAnnouncement(sentence);
  });
  const showArrivals = () => {
    top.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    setUnseen(0);
  };

  const setSort = (next: SortState) => {
    if (controlled === undefined) setInternal(next);
    onSortChange?.(next);
  };
  const sortedColumn = sort ? columns.find((c) => c.id === sort.id) : undefined;
  const canSelect = selection?.canSelect;
  const choosable = canSelect ? rows.filter(canSelect).map(getRowId) : ids;
  const chosenHere = selection ? choosable.filter((id) => selection.selected.has(id)).length : 0;
  const toggleAll = () => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (chosenHere === choosable.length) for (const id of choosable) next.delete(id);
    else for (const id of choosable) next.add(id);
    selection.onChange(next);
  };
  // Held for the rows, which are handed the same two functions while the table is on the page.
  const now = useRef({ selection, tickIds: [] as string[] });
  const toggleRow = useCallback((id: string) => {
    const ticking = now.current.selection;
    if (!ticking) return;
    const next = new Set(ticking.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    ticking.onChange(next);
  }, []);
  const span = columns.length + (selection ? 1 : 0);
  const pinnedTicks = ticksArePinned(columns, selection !== undefined);
  const selectAll = selection ? (
    <SelectAll
      checked={choosable.length > 0 && chosenHere === choosable.length}
      mixed={chosenHere > 0 && chosenHere < choosable.length}
      label={selection.allLabel ?? say("Select all rows")}
      onChange={toggleAll}
    />
  ) : null;

  const pinned = columns.some((column) => column.pin);
  const frame = useRef<HTMLDivElement>(null);
  const inPanel = useInPanel();

  // The ticks are one stop for Tab, moved with the arrows. The stop follows the row that has the
  // focus, so Shift+Tab from a row's first control reaches its own tick.
  const [tickRow, setTickRow] = useState<string | null>(null);
  const tickIds = selection ? ordered.filter((row) => !canSelect || canSelect(row)).map(getRowId) : [];
  const tickStop = tickRow !== null && tickIds.includes(tickRow) ? tickRow : tickIds[0];
  useLayoutEffect(() => {
    now.current = { selection, tickIds };
  });
  const moveTick = useCallback((event: KeyboardEvent<HTMLInputElement>, id: string) => {
    const all = now.current.tickIds;
    const at = all.indexOf(id);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const ticks = tableRef.current?.querySelectorAll<HTMLInputElement>("tbody [data-tick]");
    ticks?.[Math.min(Math.max(to, 0), all.length - 1)]?.focus();
  }, []);
  const minute = thisMinute();
  useEffect(() => {
    const element = frame.current;
    const scroller = tableRef.current?.parentElement;
    if (!pinned || !element || !scroller) return;
    const mark = () => {
      element.toggleAttribute("data-past-start", scroller.scrollLeft > 1);
      element.toggleAttribute("data-more-end", scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
    };
    // What Tab brings into view stops clear of the pinned cells, not under them.
    const cells = [...(tableRef.current?.querySelectorAll<HTMLElement>("thead th") ?? [])].filter(
      (cell) => getComputedStyle(cell).position === "sticky",
    );
    const room = (side: "left" | "right") =>
      cells.filter((cell) => getComputedStyle(cell)[side] !== "auto").reduce((sum, cell) => sum + cell.offsetWidth, 0);
    scroller.style.scrollPaddingInline = `${room("left")}px ${room("right")}px`;
    mark();
    scroller.addEventListener("scroll", mark, { passive: true });
    window.addEventListener("resize", mark);
    return () => {
      scroller.removeEventListener("scroll", mark);
      window.removeEventListener("resize", mark);
    };
  }, [pinned, rows, columns]);

  const phone = useMediaQuery("(max-width: 639.98px)");
  const sortable = columns.some((column) => column.sort);

  return (
    <>
    {inPanel ? null : <SkipPart part={frame} name={label} />}
    <div ref={frame} data-slot="table" className={className}>
      <div ref={top} aria-hidden className="h-0" />
      {phone && rows.length > 1 && (sortable || selection) ? (
        <div className="flex items-center justify-between gap-3 mx-3 border-b border-line py-3">
          {sortable ? <PhoneSort columns={columns} sort={sort} onChange={setSort} /> : null}
          {selection ? (
            // Its box stands over the cards' own.
            <span className="ml-auto flex shrink-0 items-center gap-2 text-meta text-ink-muted touch:-my-2 touch:-mr-3 touch:gap-0">
              <span aria-hidden>{say("Select all")}</span>
              {selectAll}
            </span>
          ) : null}
        </div>
      ) : null}
      {/* The console's one "new above" control (`NewItemsPill`, also the assistant's
          activity log), in a zero-height sticky strip so it floats over the rows while the
          page scrolls and pushes nothing. */}
      {offered && (
        <div className="sticky top-0 z-sticky h-0">
          <NewItemsPill
            count={unseen}
            onJump={showArrivals}
            label={(count, over) => (over ? say("{count}+ new rows", { count }) : sayCount(count, "{count} new row", "{count} new rows", { count }))}
          />
        </div>
      )}
      {/* `relative`: absolutely positioned descendants (visually hidden header text, a
          row's stretched link) must take this scroller as their containing block, or they
          escape its clipping and widen the page. */}
      <ScrollRegion
        label={label}
        className={`scroll-shadow-x relative ${(selection?.selected.size ?? 0) > 0 ? "[&_:is(a,button,input,select)]:scroll-mb-20" : ""} ${cap !== null ? "overflow-y-auto overscroll-contain" : ""}`}
        style={cap !== null ? { maxHeight: cap } : undefined}
      >
        <table ref={tableRef} className={`w-full border-collapse text-left text-sm ${CARD_TABLE} ${pinnedTicks ? TICKS : ""}`}>
          <caption className="sr-only">{label}</caption>
          <thead className={`max-sm:hidden ${cap !== null ? "sticky top-0 z-raised bg-surface" : ""}`}>
            <tr className="border-b border-line">
              {selection ? (
                <th scope="col" className={`w-10 px-3 py-2 ${pinnedTicks ? `${PINNED} left-0` : ""}`}>
                  {phone ? null : selectAll}
                </th>
              ) : null}
              {columns.map((column, index) => {
                const active = sort?.id === column.id ? sort.direction : null;
                const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <th
                    key={column.id}
                    scope="col"
                    data-hide={column.hideBelow}
                    aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : undefined}
                    className={`whitespace-nowrap px-3 py-2 text-[0.75rem] text-ink-faint ${
                      column.align === "right" ? "text-right" : ""
                    } ${column.hideBelow ? HIDE[column.hideBelow] : ""} ${pinOf(column, index, pinnedTicks)}`}
                  >
                    {column.renderHeader ? (
                      <>
                        <span className="sr-only">{column.header}</span>
                        {column.renderHeader()}
                      </>
                    ) : column.sort ? (
                      // `align-top`, not the baseline: a right-aligned header puts its icon
                      // first (`flex-row-reverse`), an inline-flex box takes its baseline from
                      // that icon's bottom edge, and the header text then sat off the line of
                      // its unsortable neighbours.
                      <button
                        type="button"
                        onClick={() => setSort(nextSort(column, sort))}
                        className={`group inline-flex items-center gap-1 rounded-sm align-top hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 ${
                          active ? "text-ink" : ""
                        } ${column.align === "right" ? "flex-row-reverse" : ""}`}
                      >
                        {column.header}
                        <Icon
                          aria-hidden
                          className={`h-3 w-3 shrink-0 ${active ? "opacity-100" : "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60"}`}
                        />
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className={`divide-y divide-line ${CARD_TABLE}`}>
            {/* `initial={false}`: the rows present when the table first renders do not
                enter. Arrivals enter by class (`live-enter`, CSS, off the main thread);
                Motion is here only for the exit, which CSS cannot do. */}
            {ordered.length === 0 && empty ? (
              <tr>
                <td colSpan={span} className="px-3 py-6 max-sm:block">
                  {empty}
                </td>
              </tr>
            ) : null}
            <AnimatePresence initial={false} custom={continuous && !reduced} presenceAffectsLayout={false}>
            {ordered.map((row) => {
              const id = getRowId(row);
              const tickable = selection !== undefined && (!canSelect || canSelect(row));
              return (
                <Row<T>
                  key={id}
                  id={id}
                  row={row}
                  columns={columns}
                  arriving={arrived.has(id) || changed.has(id)}
                  flashing={changed.size === 0 ? "" : columns.filter((column) => changed.has(`${id}\u0000${column.id}`)).map((column) => column.id).join("\u0000")}
                  className={rowClassName?.(row) ?? ""}
                  state={rowState?.(row)}
                  ticks={selection !== undefined}
                  chosen={selection?.selected.has(id) ?? false}
                  tickLabel={tickable ? selection.rowLabel(row) : undefined}
                  tickStop={tickable && id === tickStop}
                  onTick={toggleRow}
                  onTickKey={moveTick}
                  onReached={setTickRow}
                  minute={minute}
                />
              );
            })}
            </AnimatePresence>
          </tbody>
        </table>
      </ScrollRegion>
      {/* The partial note is part of the announcement, not only the visible line: a
          screen-reader user told "sorted by length, descending" over a page of a log would
          otherwise believe they had the longest call of all of them. */}
      <p aria-live="polite" className="sr-only">
        {sort && sortedColumn
          ? `${
              sort.direction === "asc"
                ? say("Sorted by {column}, ascending.", { column: sortedColumn.header })
                : say("Sorted by {column}, descending.", { column: sortedColumn.header })
            }${partialNote ? ` ${partialNote}` : ""}`
          : ""}
      </p>
      {/* Its own region: an arrival worth announcing must not replace the sort status. */}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {sort && partialNote && (
        <p aria-hidden className="px-3 pb-1 pt-2 text-[0.75rem] text-ink-faint">
          {partialNote}
        </p>
      )}
    </div>
    </>
  );
}
