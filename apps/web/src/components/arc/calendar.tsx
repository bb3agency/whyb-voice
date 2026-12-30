"use client";

/**
 * THE date controls: `Calendar` (the month grid), `DatePicker` (one day) and
 * `DateRangePicker` (a span of days, with presets). Adapted from uiarc's `calendar`,
 * `date-picker` and `date-range-picker` (MIT, see ./LICENSE).
 *
 * What changed from Arc, and why:
 * - Every date is an IST calendar day "YYYY-MM-DD" and "today" is the day it is in India
 *   (`ist-dates.ts`), not the device's day: Arc read the browser clock, which is a day out
 *   for a colleague abroad and for everyone in the small hours under "view as client".
 * - The week starts on Monday and names are en-IN.
 * - Keyboard follows the APG date-picker grid: arrows move a day or a week, Home/End go to
 *   the week's ends, PageUp/PageDown a month (Shift: a year), Enter or Space picks.
 * - Day cells are 44px under a coarse pointer; the slide between months is dropped (a
 *   keyboard user pages months quickly and the slide only delays the grid).
 *
 * The pickers open in the kit popover, which flips and shifts to stay on a phone's screen.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import clsx from "clsx";

import { ScrollRegion } from "@/components/ui";
import { makeRoomBy } from "@/lib/keepInView";
import { say } from "@/lib/words/say";

import { Field, FIELD_PRESS, pressedBox } from "./field";
import { Popover } from "./popover";
import {
  addDays,
  addMonths,
  compareDates,
  endOfMonth,
  formatDateLong,
  formatDateRange,
  formatDateShort,
  formatMonth,
  monthGrid,
  startOfMonth,
  todayIST,
  weekdayIndex,
  weekdayNames,
  type ISODate,
} from "./ist-dates";

export type DateRange = { start: ISODate; end: ISODate };

export type CalendarProps = {
  /** The picked day (single), or the picked span (range); null for none. */
  selected: ISODate | DateRange | null;
  onSelect: (day: ISODate) => void;
  min?: ISODate;
  max?: ISODate;
  isDisabled?: (day: ISODate) => boolean;
  /** Which month opens first. Default: the selection's month, else the nearest to today that can be picked. */
  initialMonth?: ISODate;
  /** While a range's second day is being chosen, the first one, for the hover preview. */
  rangeAnchor?: ISODate | null;
  /** Accessible name of the grid. */
  label?: string;
  previousMonthLabel?: string;
  nextMonthLabel?: string;
  todayLabel?: string;
  /** Move focus into the grid on mount (when it opens in a popover). */
  focusOnMount?: boolean;
};

function within(day: ISODate, min?: ISODate, max?: ISODate): boolean {
  return (!min || day >= min) && (!max || day <= max);
}

export function Calendar({
  selected,
  onSelect,
  min,
  max,
  isDisabled,
  initialMonth,
  rangeAnchor = null,
  label = say("Choose a date"),
  previousMonthLabel = say("Previous month"),
  nextMonthLabel = say("Next month"),
  todayLabel = say("today"),
  focusOnMount = false,
}: CalendarProps) {
  const today = useMemo(() => todayIST(), []);
  const selectedStart = selected === null ? null : typeof selected === "string" ? selected : selected.start;
  const [focus, setFocus] = useState<ISODate>(
    () => initialMonth ?? selectedStart ?? (min && today < min ? min : max && today > max ? max : today),
  );
  const [hover, setHover] = useState<ISODate | null>(null);
  const grid = useMemo(() => monthGrid(focus), [focus]);
  const names = useMemo(() => weekdayNames(), []);
  const cells = useRef(new Map<ISODate, HTMLButtonElement>());
  const moved = useRef(focusOnMount);

  // Keyboard moves focus with the roving day; a click or a re-render does not steal it.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    cells.current.get(focus)?.focus();
  }, [focus]);

  const disabled = (day: ISODate) => !within(day, min, max) || Boolean(isDisabled?.(day));
  const go = (day: ISODate) => {
    const held = min && day < min ? min : max && day > max ? max : day;
    moved.current = true;
    setFocus(held);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, day: ISODate) => {
    const moves: Record<string, () => ISODate> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      Home: () => addDays(day, -weekdayIndex(day)),
      End: () => addDays(day, 6 - weekdayIndex(day)),
      PageUp: () => addMonths(day, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(day, event.shiftKey ? 12 : 1),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      go(move());
    }
  };

  const range =
    selected !== null && typeof selected !== "string"
      ? selected
      : rangeAnchor && hover
        ? { start: compareDates(rangeAnchor, hover) <= 0 ? rangeAnchor : hover, end: compareDates(rangeAnchor, hover) <= 0 ? hover : rangeAnchor }
        : null;
  const monthStart = startOfMonth(focus);
  const canBack = !min || addDays(monthStart, -1) >= min;
  const canForward = !max || addMonths(monthStart, 1) <= max;
  const navButton =
    "grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:text-ink-faint disabled:hover:bg-transparent touch:h-11 touch:w-11";

  return (
    <div className="w-full min-w-0 select-none">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" className={navButton} aria-label={previousMonthLabel} disabled={!canBack} onClick={() => setFocus(addMonths(focus, -1))}>
          <ChevronLeft aria-hidden className="h-4 w-4" />
        </button>
        <p aria-live="polite" className="text-body font-semibold text-ink">
          {formatMonth(focus)}
        </p>
        <button type="button" className={navButton} aria-label={nextMonthLabel} disabled={!canForward} onClick={() => setFocus(addMonths(focus, 1))}>
          <ChevronRight aria-hidden className="h-4 w-4" />
        </button>
      </div>
      <table role="grid" aria-label={`${label}, ${formatMonth(focus)}`} className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            {names.map((name) => (
              <th key={name} scope="col" abbr={name} className="pb-1 text-center text-[0.75rem] text-ink-faint">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody onMouseLeave={() => setHover(null)}>
          {grid.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const outside = day.slice(0, 7) !== focus.slice(0, 7);
                const off = disabled(day);
                const isToday = day === today;
                const single = typeof selected === "string" && selected === day;
                const edge = range !== null && (day === range.start || day === range.end);
                const inside = range !== null && day > range.start && day < range.end;
                const picked = single || edge || day === rangeAnchor;
                return (
                  <td key={day} role="gridcell" aria-selected={picked || inside || undefined} className={clsx(
                      "p-0 text-center",
                      inside && "bg-brand-soft",
                      // Half a cell of colour behind each end, so the chosen days are one band.
                      range !== null && range.start !== range.end && day === range.start && "bg-linear-to-r from-transparent from-50% to-brand-soft to-50%",
                      range !== null && range.start !== range.end && day === range.end && "bg-linear-to-l from-transparent from-50% to-brand-soft to-50%",
                    )}
                  >
                    <button
                      ref={(node) => {
                        if (node) cells.current.set(day, node);
                        else cells.current.delete(day);
                      }}
                      type="button"
                      tabIndex={day === focus ? 0 : -1}
                      aria-label={`${formatDateLong(day)}${isToday ? `, ${todayLabel}` : ""}`}
                      aria-current={isToday ? "date" : undefined}
                      aria-disabled={off || undefined}
                      onClick={() => {
                        if (off) return;
                        setFocus(day);
                        onSelect(day);
                      }}
                      onMouseEnter={() => setHover(day)}
                      onKeyDown={(event) => {
                        if ((event.key === "Enter" || event.key === " ") && off) event.preventDefault();
                        else onKeyDown(event, day);
                      }}
                      className={clsx(
                        "relative mx-auto grid h-9 w-full max-w-10 touch:max-w-12 place-items-center rounded-md text-body tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11",
                        picked
                          ? "bg-brand-strong font-semibold text-white"
                          : inside
                            ? "text-ink"
                            : off
                              ? "cursor-not-allowed text-ink-faint/60 line-through decoration-ink-faint/40"
                              : outside
                                ? "text-ink-faint hover:bg-ink/[0.05]"
                                : "text-ink hover:bg-ink/[0.05]",
                        isToday && !picked && "font-semibold underline decoration-brand decoration-2 underline-offset-4",
                      )}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The box and the label over it, so a calendar that opens upward covers neither. */
const BOX_AND_LABEL = "inset-x-0 bottom-0 -top-6";
const BOX_ALONE = "inset-0";

/** Inside the field's right end, so a date with something to clear is as wide as one without. */
const CLEAR =
  "absolute inset-y-0 right-0.5 my-auto grid h-8 w-8 place-items-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11 touch:w-11";

export type DatePickerProps = {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
  value: ISODate | null;
  onChange: (value: ISODate | null) => void;
  min?: ISODate;
  max?: ISODate;
  isDisabled?: (day: ISODate) => boolean;
  placeholder?: string;
  /** How the picked day is written, where "Today" says more than its date. */
  face?: (value: ISODate) => string;
  /** Offer a clear button (the date is optional). */
  clearable?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  className?: string;
};

export function DatePicker({
  label,
  hideLabel,
  hint,
  error,
  value,
  onChange,
  min,
  max,
  isDisabled,
  placeholder = say("Choose a date"),
  face = formatDateShort,
  clearable = false,
  clearLabel = say("Clear the date"),
  disabled = false,
  className,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      {(control) => (
        <div className={clsx("relative max-w-64 [.grid>*>&]:max-w-none", !hideLabel && "mt-1")}>
          <Popover
            label={label}
            open={open}
            onOpenChange={setOpen}
            align="start"
            anchorClassName={hideLabel ? BOX_ALONE : BOX_AND_LABEL}
            className="w-[min(20rem,calc(100vw-1rem))]"
            trigger={
              <button type="button" {...pressedBox(control).box} disabled={disabled} className={clsx(FIELD_PRESS, clearable && value && "pr-9 touch:pr-12")}>
                <CalendarDays aria-hidden className="h-4 w-4 shrink-0 text-ink-faint" />
                <span id={pressedBox(control).valueId} className={clsx("min-w-0 flex-1 truncate", !value && "text-ink-muted")}>
                  {value ? face(value) : placeholder}
                </span>
              </button>
            }
          >
            <Calendar
              label={label}
              selected={value}
              min={min}
              max={max}
              isDisabled={isDisabled}
              focusOnMount
              onSelect={(day) => {
                onChange(day);
                setOpen(false);
              }}
            />
          </Popover>
          {clearable && value && !disabled ? (
            <button
              type="button"
              aria-label={clearLabel}
              onClick={() => onChange(null)}
              className={CLEAR}
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

export type DateRangePreset = { label: string; range: () => DateRange };

/** The everyday spans, all ending today in India. */
export function defaultRangePresets(): DateRangePreset[] {
  return [
    { label: say("Today"), range: () => ({ start: todayIST(), end: todayIST() }) },
    { label: say("Yesterday"), range: () => ({ start: addDays(todayIST(), -1), end: addDays(todayIST(), -1) }) },
    { label: say("Last 7 days"), range: () => ({ start: addDays(todayIST(), -6), end: todayIST() }) },
    { label: say("Last 30 days"), range: () => ({ start: addDays(todayIST(), -29), end: todayIST() }) },
    { label: say("This month"), range: () => ({ start: startOfMonth(todayIST()), end: todayIST() }) },
    {
      label: say("Last month"),
      range: () => {
        const start = addMonths(startOfMonth(todayIST()), -1);
        return { start, end: endOfMonth(start) };
      },
    },
  ];
}

export type DateRangePickerProps = {
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
  value: DateRange | null;
  onChange: (value: DateRange | null) => void;
  min?: ISODate;
  max?: ISODate;
  presets?: DateRangePreset[];
  presetsLabel?: string;
  placeholder?: string;
  /** Said until the first day is chosen. */
  pickStartHint?: string;
  /** Said while the second day is being chosen. */
  pickEndHint?: string;
  /** False where the dates shown are already the ones clearing leads to. */
  clearable?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  className?: string;
};

/** On a phone: the quick ranges, six weeks at touch size, the line under them and the gap to the field. */
const PHONE_RANGE_HEIGHT = 470;

export function DateRangePicker({
  label,
  hideLabel,
  hint,
  error,
  value,
  onChange,
  min,
  max,
  presets = defaultRangePresets(),
  presetsLabel = say("Quick ranges"),
  placeholder = say("Choose dates"),
  pickStartHint = say("Choose the first day."),
  pickEndHint = say("Now choose the last day."),
  clearable = true,
  clearLabel = say("Clear the dates"),
  disabled = false,
  className,
}: DateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<ISODate | null>(null);
  const press = useRef<HTMLButtonElement>(null);

  const choose = (day: ISODate) => {
    if (anchor === null) {
      setAnchor(day);
      return;
    }
    const [start, end] = compareDates(anchor, day) <= 0 ? [anchor, day] : [day, anchor];
    setAnchor(null);
    onChange({ start, end });
    setOpen(false);
  };

  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      {(control) => (
        <div className={clsx("relative sm:max-w-80 [.grid>*>&]:max-w-none", !hideLabel && "mt-1")}>
          <Popover
            label={label}
            open={open}
            onOpenChange={(next) => {
              // Else the month's last week lies past the panel's edge, with nothing to say so.
              if (next && window.innerWidth < 640) makeRoomBy(press.current, PHONE_RANGE_HEIGHT);
              setOpen(next);
              if (!next) setAnchor(null);
            }}
            align="start"
            anchorClassName={hideLabel ? BOX_ALONE : BOX_AND_LABEL}
            className="w-[min(32rem,calc(100vw-1rem))]"
            trigger={
              <button ref={press} type="button" {...pressedBox(control).box} disabled={disabled} className={clsx(FIELD_PRESS, value && clearable && "pr-9 touch:pr-12")}>
                <CalendarDays aria-hidden className="h-4 w-4 shrink-0 text-ink-faint" />
                <span id={pressedBox(control).valueId} className={clsx("line-clamp-2 min-w-0 flex-1", !value && "text-ink-muted")}>
                  {value ? formatDateRange(value.start, value.end) : placeholder}
                </span>
              </button>
            }
          >
            <div className="flex flex-col gap-3 sm:flex-row">
              {/* On a phone one row that slides: two rows of them pushed the month's last week out of
                  the window. */}
              <ScrollRegion
                label={presetsLabel}
                edgeCue={false}
                className="max-sm:-mx-3 max-sm:px-3 max-sm:[scrollbar-width:none] sm:w-36 sm:shrink-0 sm:overflow-visible"
              >
                <div className="flex gap-1.5 max-sm:w-max max-sm:py-0.5 sm:flex-col">
                  {presets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setAnchor(null);
                        onChange(preset.range());
                        setOpen(false);
                      }}
                      className="press shrink-0 rounded-md border border-line px-2.5 py-1.5 text-left text-meta text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 sm:border-0"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </ScrollRegion>
              <div className="min-w-0 flex-1">
                <Calendar
                  label={label}
                  selected={anchor ? null : value}
                  rangeAnchor={anchor}
                  min={min}
                  max={max}
                  focusOnMount
                  onSelect={choose}
                />
                <p role="status" className="mt-2 text-meta text-ink-muted">
                  {anchor ? pickEndHint : pickStartHint}
                </p>
              </div>
            </div>
          </Popover>
          {value && clearable && !disabled ? (
            <button
              type="button"
              aria-label={clearLabel}
              onClick={() => onChange(null)}
              className={CLEAR}
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      )}
    </Field>
  );
}
