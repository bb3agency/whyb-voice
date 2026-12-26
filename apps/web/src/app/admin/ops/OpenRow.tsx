"use client";

import { useId, type ReactNode, type Ref } from "react";
import { ChevronDown } from "lucide-react";

/** One white card of rows. Its foot, where it has one, is the last child of its own (`RowsFoot`). */
export const ROW_LIST = "divide-y divide-line rounded-card border border-line bg-surface";

/** One row of such a card: 14.5 tall on a computer, as a `FoldSection` row, and as tall as its words on a phone. */
export const ROW_LINE = "flex min-h-14.5 items-center gap-x-3 px-(--panel-x) py-2.5";

/** What stands in the row beside its arrow or its menu: one line on a computer, wrapping under the name on a phone. */
export const ROW_WORDS = "flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap";

/** The name. The rows of one list share its width, so that what follows it stands in a column. */
export const ROW_NAME = "min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere] max-sm:basis-full sm:shrink-0";

/** The day, the count or whatever else ends the line, one under another. */
export const ROW_END = "shrink-0 text-body tabular-nums text-ink-muted sm:text-right";

/**
 * A row of a list that opens in place: the whole of it can be pressed, and what it holds is drawn under
 * it. For one of many records (an alarm, a problem). A part of the page is a `FoldSection`, which
 * remembers being open; a record that is gone tomorrow has nothing to remember.
 */
export function OpenRow({
  mark,
  title,
  nameClass = "sm:w-60",
  open,
  onToggle,
  buttonRef,
  children,
  body,
}: {
  mark?: ReactNode;
  title: string;
  /** The width of the names of this list. */
  nameClass?: string;
  open: boolean;
  onToggle: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  /** What the folded row says beside its name. */
  children?: ReactNode;
  body: ReactNode;
}) {
  const bodyId = useId();
  return (
    <li>
      <div className={`relative ${ROW_LINE}`}>
        {mark}
        <div className={ROW_WORDS}>
          <h3 className={`${ROW_NAME} ${nameClass}`}>
            <button
              ref={buttonRef}
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="rounded-sm text-left after:absolute after:inset-0 after:transition-colors after:duration-(--duration-fast) after:content-[''] hover:after:bg-ink/[0.03] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
            >
              {title}
            </button>
          </h3>
          {children}
        </div>
        <ChevronDown
          aria-hidden
          className={`pointer-events-none size-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </div>
      <div id={bodyId} hidden={!open} className="px-(--panel-x) pb-(--panel-y)">
        {open ? body : null}
      </div>
    </li>
  );
}

/**
 * A choice or a search pulled up onto the row of tabs over the page, against a `PageStack` that is
 * `relative`. Below 1280px the tabs need that row for themselves, so it stands under them.
 */
export const BESIDE_TABS = "xl:absolute xl:right-0 xl:-top-13";

/** The quiet line under a card of rows: what the whole list is, and how it is sorted. */
export function RowsFoot({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-0.5 text-meta text-ink-muted">
      {children}
    </div>
  );
}

/** How a list of rows is sorted, for a list whose rows have no headings to press. */
export function SortRows<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Readonly<Record<T, string>>;
  onChange: (value: T) => void;
  className: string;
}) {
  return (
    <label className="min-w-0">
      <span className="sr-only">Sort</span>
      <select value={value} onChange={(event) => onChange(event.target.value as T)} className={className}>
        {(Object.keys(options) as T[]).map((each) => (
          <option key={each} value={each}>
            {options[each]}
          </option>
        ))}
      </select>
    </label>
  );
}
