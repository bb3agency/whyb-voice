"use client";

/**
 * The bar above a list (calls, leads, campaigns, admin tables): search, the filters, the
 * list's own tools, and — under them — which filters are on, how many rows that leaves, and
 * one way to clear them all.
 *
 * Adapted from uiarc's `filter-toolbar` (MIT, see ./LICENSE) as a LAYOUT with slots rather
 * than a filter engine: each screen keeps its own filter state and controls (`FilterChip`,
 * a select, the leads facet panel) and passes them in, so filtering logic stays where the
 * query is built. What this owns is the shape the leads toolbar already proved on a phone:
 * the filters fold behind one "Filters · n" button below `sm`, search stays visible, and
 * every chip of an active filter can be removed on its own.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import clsx from "clsx";

import { SECONDARY_BUTTON, formatCount } from "@/components/ui";
import { say } from "@/lib/words/say";

export type ActiveFilter = {
  id: string;
  /** "Status: Hot", "Agent: Reception". */
  label: string;
  onRemove: () => void;
};

export type FilterToolbarProps = {
  /** The search control (the kit's `SearchField`). Always visible. */
  search?: ReactNode;
  /** The filter controls. Folded behind one button on a phone. */
  filters?: ReactNode;
  /** The list's own tools on the right: columns, export, a view switch. */
  tools?: ReactNode;
  /** Every filter now narrowing the list, each removable. */
  active?: ActiveFilter[];
  onClearAll?: () => void;
  /** Rows shown and rows matching, and what a row is ("lead"). `total` undefined while unknown. */
  count?: { shown: number; total?: number; noun: string; nounPlural?: string };
  filtersLabel?: string;
  clearAllLabel?: string;
  /** Names the list of filters in use. */
  activeLabel?: string;
  removeLabel?: (filter: ActiveFilter) => string;
  className?: string;
};

function countSentence({ shown, total, noun, nounPlural }: NonNullable<FilterToolbarProps["count"]>): string {
  const plural = nounPlural ?? `${noun}s`;
  if (total === undefined || total === shown) return `${formatCount(shown)} ${shown === 1 ? noun : plural}`;
  return say("{shown} of {total} {noun}", { shown: formatCount(shown), total: formatCount(total), noun: total === 1 ? noun : plural });
}

export function FilterToolbar({
  search,
  filters,
  tools,
  active = [],
  onClearAll,
  count,
  filtersLabel = say("Filters"),
  clearAllLabel = say("Clear all"),
  activeLabel = say("Filters in use"),
  removeLabel = (filter) => say("Remove filter {label}", { label: filter.label }),
  className,
}: FilterToolbarProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const summary = active.length > 0 || count;

  return (
    <div className={clsx("space-y-2", className)}>
      {/* From the top: chips that run to a second line leave the search level with the first. */}
      <div className="flex flex-wrap items-start gap-2">
        {search ? <div className="w-full min-w-0 sm:w-auto sm:flex-none">{search}</div> : null}
        {filters ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((was) => !was)}
            className={clsx(SECONDARY_BUTTON, "shrink-0 aria-expanded:bg-ink/[0.06] sm:hidden")}
          >
            <SlidersHorizontal aria-hidden className="h-4 w-4" />
            {filtersLabel}
            {active.length > 0 ? <span className="tabular-nums text-ink-muted">· {active.length}</span> : null}
          </button>
        ) : null}
        {filters ? (
          <div
            id={panelId}
            className={clsx(open ? "flex" : "hidden", "w-full min-w-0 flex-wrap items-center gap-2 sm:flex sm:w-auto sm:flex-1 sm:pt-0.75 touch:pt-0")}
          >
            {filters}
          </div>
        ) : null}
        {/* On a phone the tools flow on after "Filters" instead of wrapping as a block to a
            right-aligned row of their own. */}
        {tools ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:contents sm:ml-auto sm:min-h-9">{tools}</div>
        ) : null}
      </div>

      {summary ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta text-ink-muted">
          {count ? (
            <p role="status" className="tabular-nums">
              {countSentence(count)}
            </p>
          ) : null}
          {active.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-1.5" aria-label={activeLabel}>
              {active.map((filter) => (
                <li key={filter.id}>
                  <button
                    type="button"
                    onClick={filter.onRemove}
                    aria-label={removeLabel(filter)}
                    className="press inline-flex min-h-7 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-meta font-emphasis text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
                  >
                    {filter.label}
                    <X aria-hidden className="-mr-0.5 h-3.5 w-3.5 text-ink-faint" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {active.length > 1 && onClearAll ? (
            <button
              type="button"
              onClick={onClearAll}
              className="press button-words -mx-1.5 inline-flex min-h-7 items-center rounded-md px-1.5 text-meta font-emphasis text-brand-strong hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
            >
              {clearAllLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A choice in the filter row, as tall and as small as the `FilterChip`s it stands among.
 *
 * The browser's own select lies unseen over the words it shows. A select under 16px makes an iPhone
 * zoom the page when it is touched (globals.css raises every one), which beside 12px chips read as a
 * different kind of control; this way the select keeps its 16px and the row its one size.
 */
export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <span className="press relative inline-flex min-h-7.5 max-w-full items-center gap-1 rounded-full border border-line bg-surface pl-3 pr-2 text-xs text-ink-muted hover:bg-ink/[0.05] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 touch:min-h-11 dark:hover:bg-white/5">
      <span aria-hidden className="truncate">
        {options.find((option) => option.value === value)?.label}
      </span>
      <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

export type SelectionBarProps = {
  /** How many rows are chosen. Renders nothing at 0. */
  count: number;
  /** What a row is: "lead". */
  noun: string;
  nounPlural?: string;
  /** The bulk actions (kit `ActionButton`s, each with its own feedback). */
  children: ReactNode;
  onClear: () => void;
  clearLabel?: string;
};

/**
 * What a `DataTable` selection can do: "3 leads selected", the bulk actions, and a way out.
 * It sticks to the bottom of the scrolling page so the actions stay in reach of a thumb
 * while the reader keeps choosing rows.
 */
export function SelectionBar({
  count,
  noun,
  nounPlural,
  children,
  onClear,
  clearLabel = say("Clear selection"),
}: SelectionBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const shown = count > 0;
  // A row reached with Tab is brought clear of the bar. By hand and not with `scroll-padding` on the
  // page: a table scrolls sideways in an area of its own, and a browser that finds the focus in view
  // there does not ask how much of the page behind it the bar covers.
  useEffect(() => {
    const page = shown ? bar.current?.closest("main") : null;
    if (!page) return undefined;
    const clear = ({ target }: FocusEvent) =>
      requestAnimationFrame(() => {
        if (!bar.current || !(target instanceof HTMLElement) || bar.current.contains(target)) return;
        // A press lands where the pointer is; moving the page under it would miss.
        if (!target.matches(":focus-visible")) return;
        const at = (target.closest("tr, li") ?? target).getBoundingClientRect();
        const over = bar.current.getBoundingClientRect();
        if (at.top < over.bottom && at.bottom > over.top) page.scrollTop += at.bottom - over.top + 8;
      });
    page.addEventListener("focusin", clear);
    return () => page.removeEventListener("focusin", clear);
  }, [shown]);
  if (!shown) return null;
  const words = say("{count} {noun} selected", { count: formatCount(count), noun: count === 1 ? noun : (nounPlural ?? `${noun}s`) });
  return (
    <div
      ref={bar}
      role="region"
      aria-label={words}
      className="sticky bottom-0 z-sticky flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] shadow-raised sm:rounded-card sm:border sm:pb-2"
    >
      {/* On a phone its words break beside the cross, which otherwise took a line of its own. */}
      <p role="status" className="mr-auto max-sm:min-w-0 max-sm:flex-1 text-meta font-semibold tabular-nums text-ink">
        {words}
      </p>
      <div className="contents max-sm:order-last max-sm:flex max-sm:w-full max-sm:flex-wrap max-sm:gap-2 max-sm:[&>select]:min-w-0 max-sm:[&>select]:flex-1">{children}</div>
      <button
        type="button"
        onClick={onClear}
        className="press button-words inline-flex min-h-8 items-center rounded-md px-2 justify-center text-meta font-emphasis text-ink-muted hover:bg-ink/[0.05] max-sm:-mr-2 max-sm:w-8 max-sm:px-0 max-sm:touch:w-11 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
      >
        <X aria-hidden className="h-4 w-4 sm:hidden" />
        <span className="max-sm:sr-only">{clearLabel}</span>
      </button>
    </div>
  );
}
