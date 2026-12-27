"use client";

/**
 * THE LINE OVER A LIST OF ONE-LINE ROWS (Calls, Leads): the quick filters with their counts at the left,
 * search and every other filter behind a button each at the right. The buttons open something under the
 * line rather than over it, so the list is read while it is narrowed.
 */

import { useEffect, type ReactNode, type Ref } from "react";
import { MoreHorizontal, LoaderCircle, Search, SlidersHorizontal } from "lucide-react";

import { Menu, type MenuItem } from "@/components/arc/menu";
import { SegmentedControl, type SegmentedOption } from "@/components/interior/segmented-control";
import { SECONDARY_BUTTON, SECONDARY_BUTTON_SM } from "@/components/ui";
import { say } from "@/lib/words/say";

const PILLS =
  "min-w-0 [&_[role=radio]]:h-8.5 [&_[role=radio]]:rounded-lg [&_[role=radio]]:px-3 max-sm:[&_[role=radio]]:px-2.5 [&_[role=radio]]:text-body [&_[role=radio]_span]:text-[length:inherit] [&_[role=radio]_span]:text-inherit";
const ICON_BUTTON = `${SECONDARY_BUTTON_SM} relative size-8.5 min-h-0! shrink-0 px-0! aria-expanded:bg-ink/[0.06] touch:size-11`;

/** A row's ⋯ (`RowMenu`) as a button of its own, level with the call button beside it. */
export const ROW_MENU = "size-8.5 rounded-lg border border-(--button-line) bg-surface mr-0! touch:size-11";

/**
 * One choice of several, the ones used daily in sight and the rest under More with their own words. The
 * chosen one is always in sight, so a narrowed list never looks like the whole.
 */
export function QuickFilters({
  label,
  moreLabel,
  options,
  inSight,
  value,
  onValueChange,
}: {
  label: string;
  /** Names the More menu: "More ways a call ended". */
  moreLabel: string;
  options: SegmentedOption[];
  /** Values shown as they are; every other one waits under More until it is chosen. */
  inSight: ReadonlySet<string>;
  value: string;
  onValueChange: (next: string) => void;
}) {
  const shown = options.filter((option) => inSight.has(option.value) || option.value === value);
  const rest = options.filter((option) => !shown.includes(option));
  return (
    <div className="flex min-w-0 flex-1 items-start gap-2 max-sm:items-center">
      <SegmentedControl labels label={label} options={shown} value={value} onValueChange={onValueChange} className={PILLS} />
      {rest.length > 0 ? (
        <Menu
          label={moreLabel}
          align="start"
          items={rest.map((option) => ({
            id: option.value,
            label: option.label,
            hint: option.count,
            onSelect: () => onValueChange(option.value),
          }))}
          trigger={
            <button
              type="button"
              aria-label={moreLabel}
              className="press inline-flex h-8.5 shrink-0 items-center rounded-lg border border-line bg-surface px-3 text-body text-ink-muted max-sm:px-2.5 hover:border-ink-faint hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11"
            >
              {say("More")}
            </button>
          }
        />
      ) : null}
    </div>
  );
}

/** Opens the search boxes under the line; "/" does too. */
export function SearchButton({ label, open, panelId, onOpen, onToggle }: { label: string; open: boolean; panelId: string; onOpen: () => void; onToggle: () => void }) {
  useEffect(() => {
    if (open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      onOpen();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onOpen]);
  return (
    <button type="button" aria-label={label} title={label} aria-expanded={open} aria-controls={panelId} onClick={onToggle} className={ICON_BUTTON}>
      <Search aria-hidden className="size-4" />
    </button>
  );
}

/** Opens every other filter under the line. `count` is how many of them narrow the list now, so a closed
 *  panel never hides that the list is not whole. */
export function FiltersButton({
  open,
  panelId,
  count,
  onToggle,
  buttonRef,
}: {
  open: boolean;
  panelId: string;
  count: number;
  onToggle: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      title={say("Filters")}
      aria-label={count > 0 ? say("Filters, {count} on", { count }) : say("Filters")}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className={ICON_BUTTON}
    >
      <SlidersHorizontal aria-hidden className="size-4" />
      {count > 0 ? (
        <span aria-hidden className="absolute -right-1.5 -top-1.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-action px-1 text-[0.6875rem] font-semibold tabular-nums text-on-action">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** The ⋯ beside a page's name: what the page can do besides its one button, each in its own words. */
export function PageMenu({ label, items, busy = false }: { label: string; items: MenuItem[]; busy?: boolean }) {
  return (
    <Menu
      label={label}
      items={items}
      trigger={
        <button type="button" aria-label={label} title={label} aria-busy={busy || undefined} className={`${SECONDARY_BUTTON} w-9 gap-0! px-0! touch:w-11`}>
          {busy ? <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" /> : <MoreHorizontal aria-hidden className="size-4" />}
          {/* Holds the height of the button beside it, which has words. */}
          <span aria-hidden className="w-0">&#8203;</span>
        </button>
      }
    />
  );
}

const EDGES =
  "border-0! rounded-none! p-0! [--cell-x:0px] [&_:is(th,td):first-child]:sm:pl-(--panel-x) [&_:is(th,td):last-child]:sm:pr-(--panel-x)";
/**
 * On a `DataTable` inside a `ListCard`: the card is the frame, the lines run from edge to edge, and each
 * cell says what it is, so the column names are left to a screen reader.
 */
export const LIST_TABLE = `${EDGES} [&_thead_th]:py-0 [&_thead_th]:bg-none!`;
/** The same with its column names, for rows that are being ticked. */
export const LIST_TABLE_NAMED = EDGES;

/** The card the line and its rows stand in: no inner padding, so the rows run from edge to edge. A plain
 *  box: the list inside it has the name a screen reader goes by. */
export function ListCard({ children }: { children: ReactNode }) {
  return <div className="overflow-clip rounded-card border border-line bg-surface">{children}</div>;
}

/** On a `Panel` that fills a `ListCard` in place of rows (nobody here yet): the card is its frame. */
export const IN_CARD = "rounded-none! border-0!";
