"use client";

// Adapted from interior.dev (github.com/ddoemonn/interior @3148000), MIT License,
// Copyright (c) 2026 ozzy. Full notice: ./LICENSE.

import Link from "next/link";
import { useCallback, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { useDraftHold } from "@/components/draftHold";
import { ScrollRegion } from "@/components/ui";
import { useOpenInView } from "@/lib/useOpenInView";
import { UnsavedRegistry } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

export type TabItem = {
  value: string;
  label: string;
  disabled?: boolean;
  /** `variant="pills"` only: the classes of this tab when selected (its fill and text). */
  accent?: string;
  /** `variant="pills"` only: what stands after the words, such as how many wait there. */
  after?: ReactNode;
};

/** One box of a row of places: a tab here, a link over the pages of one menu entry (`PlaceTabs`). */
export const PLACE_TAB =
  "flex h-9 shrink-0 items-center rounded-lg border border-line bg-surface px-4 text-body text-ink-muted outline-none max-sm:px-3 max-sm:group-data-snug/row:px-[9px] transition-colors duration-(--duration-fast) hover:border-ink-faint hover:text-ink focus-visible:ring-2 focus-visible:ring-brand touch:h-11";
/** The open one, in its place's own colour (`data-place` on what is round it). */
export const PLACE_TAB_ON = "border-transparent! bg-(--place-tint)! font-semibold text-ink!";

export type TabsActivation = "automatic" | "manual";
export type UseTabsOptions = {
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  activation?: TabsActivation;
  /** Asked before the open tab changes; it runs what it is given, now or never. */
  hold?: (go: () => void) => void;
};

export function useTabs({
  items,
  value: controlled,
  defaultValue,
  onValueChange,
  activation = "automatic",
  hold = (go) => go(),
}: UseTabsOptions) {
  const base = useId();
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const direction = useRef(1);

  const [internal, setInternal] = useState(
    () => defaultValue ?? items.find((i) => !i.disabled)?.value ?? items[0]?.value ?? "",
  );

  const value = controlled ?? internal;

  const emit = useRef(onValueChange);
  emit.current = onValueChange;
  const held = useRef(hold);
  held.current = hold;

  const select = useCallback(
    (next: string) => {
      if (next === value) return;
      held.current(() => {
        const from = items.findIndex((i) => i.value === value);
        const to = items.findIndex((i) => i.value === next);
        direction.current = to < from ? -1 : 1;
        if (controlled === undefined) setInternal(next);
        emit.current?.(next);
      });
    },
    [controlled, items, value],
  );

  const focusAt = useCallback(
    (i: number) => {
      const item = items[i];
      if (!item) return;
      nodes.current.get(item.value)?.focus();
    },
    [items],
  );

  const nextEnabled = useCallback(
    (from: number, dir: number) => {
      const n = items.length;
      let i = from < 0 ? 0 : from;
      for (let k = 0; k < n; k += 1) {
        i = (i + dir + n) % n;
        if (!items[i].disabled) return i;
      }
      return from;
    },
    [items],
  );

  const endStop = useCallback(
    (dir: number) => {
      const n = items.length;
      if (dir > 0) {
        for (let i = 0; i < n; i += 1) if (!items[i].disabled) return i;
      } else {
        for (let i = n - 1; i >= 0; i -= 1) if (!items[i].disabled) return i;
      }
      return 0;
    },
    [items],
  );

  const getTabProps = useCallback(
    (item: TabItem, index: number) => ({
      id: `${base}-tab-${item.value}`,
      role: "tab" as const,
      type: "button" as const,
      "aria-selected": item.value === value,
      // Only the selected tab names its panel: both consumers render the selected panel
      // alone, and an `aria-controls` pointing at an element that does not exist is a
      // dangling idref.
      "aria-controls": item.value === value ? `${base}-panel-${item.value}` : undefined,
      "aria-disabled": item.disabled ? (true as const) : undefined,
      tabIndex: item.value === value ? 0 : -1,
      ref: (node: HTMLButtonElement | null) => {
        if (node) nodes.current.set(item.value, node);
        else nodes.current.delete(item.value);
      },
      onClick: () => {
        if (!item.disabled) select(item.value);
      },
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const to = nextEnabled(index, e.key === "ArrowRight" ? 1 : -1);
          focusAt(to);
          if (activation === "automatic") select(items[to].value);
          return;
        }
        if (e.key === "Home" || e.key === "End") {
          e.preventDefault();
          const to = endStop(e.key === "Home" ? 1 : -1);
          focusAt(to);
          if (activation === "automatic") select(items[to].value);
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (!item.disabled) select(item.value);
        }
      },
    }),
    [activation, base, endStop, focusAt, items, nextEnabled, select, value],
  );

  const getPanelProps = useCallback(
    (panelValue: string) => ({
      id: `${base}-panel-${panelValue}`,
      role: "tabpanel" as const,
      "aria-labelledby": `${base}-tab-${panelValue}`,
      tabIndex: 0,
    }),
    [base],
  );

  const tabListProps = {
    role: "tablist" as const,
    "aria-orientation": "horizontal" as const,
  };

  return {
    value,
    select,
    direction: direction.current,
    tabListProps,
    getTabProps,
    getPanelProps,
  };
}

export type TabsProps = {
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  activation?: TabsActivation;
  /** `selected` is false for a panel kept mounted under another tab (`keepMounted`). */
  renderPanel?: (value: string, selected: boolean) => ReactNode;
  /**
   * Tabs whose panel stays mounted, hidden, while another tab shows: work in flight there
   * (a streamed answer) is not cancelled by a look at another tab.
   */
  keepMounted?: readonly string[];
  label?: string;
  panelClassName?: string;
  className?: string;
  /** On the row of tabs itself: room at its end for a button the panel puts there. */
  listClassName?: string;
  /**
   * `underline` (the default) is the console's quiet row. `pills` gives each tab its own
   * colour and fills the open one, for a screen whose tabs are its main navigation
   * (founder, 16 Nov 2026, the campaign page: "easier to identify which tab I am on").
   */
  variant?: "underline" | "pills";
  /** `pills` only: pages of the same menu entry, as links among the tabs. `at` is how many tabs stand before them. */
  links?: { at: number; items: { href: string; label: string }[] };
  /** Between the row and the open panel, whichever tab is open. Kept as it is while the tab changes. */
  lead?: ReactNode;
};

/**
 * PLAIN UNDERLINE TABS (REDESIGN-2): a row of words on a hairline, the selected one in the
 * selected green with a brand underline. No card around them, no filled strip, no sliding plateau: the
 * founder asked for almost no motion, and a tab switch is a state change the underline
 * already shows. The panel takes its spacing from the caller (`panelClassName`), so a tab
 * row, a form and a list on one screen share one left edge.
 *
 * The behaviour (roving focus, arrow keys, ids) is `useTabs`, unchanged.
 */
export function Tabs({
  items,
  value,
  defaultValue,
  onValueChange,
  activation = "automatic",
  renderPanel,
  keepMounted = [],
  label = say("Tabs"),
  panelClassName = "",
  className = "",
  listClassName = "",
  variant = "underline",
  links,
  lead,
}: TabsProps) {
  const { registry, hold, question } = useDraftHold();
  const tabs = useTabs({ items, value, defaultValue, onValueChange, activation, hold });
  const listRef = useRef<HTMLDivElement>(null);
  useOpenInView(listRef, tabs.value);

  return (
    <div className={`w-full ${className}`}>
      {/* On a phone the row scrolls sideways inside a ScrollRegion (focusable and named,
          per tests/responsive.test.ts), so many tabs never widen the page at 360px. */}
      <ScrollRegion
        label={label}
        edgeCue="fade"
        // Pills are drawn boxes: a line under them is one more edge than the row needs.
        className={`${variant === "pills" ? "" : "border-b border-line"} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${listClassName}`}
      >
        {/* The links are no tabs, so they stand outside the list that says "tab 2 of 3" and take their
            place in the row by `order`. */}
        <div className={links ? "flex w-max gap-2 max-sm:group-data-snug/row:gap-1.5" : "contents"}>
        {links?.items.map((link) => (
          <Link key={link.href} href={link.href} className={PLACE_TAB} style={{ order: links.at }}>
            {link.label}
          </Link>
        ))}
        <div
          ref={listRef}
          {...tabs.tabListProps}
          aria-label={label}
          className={links ? "contents" : variant === "pills" ? "flex w-max gap-2 max-sm:group-data-snug/row:gap-1.5" : "flex w-max gap-6"}
        >
          {items.map((item, index) => {
            const selected = item.value === tabs.value;
            const tabProps = tabs.getTabProps(item, index);
            if (variant === "pills") {
              return (
                <button
                  key={item.value}
                  {...tabProps}
                  style={links ? { order: index < links.at ? index : index + 1 } : undefined}
                  className={`flex h-9 shrink-0 items-center rounded-lg border px-4 text-body outline-none max-sm:px-3 max-sm:group-data-snug/row:px-[9px] transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-brand touch:h-11 ${
                    item.disabled
                      ? "cursor-default border-line text-ink-faint"
                      : selected
                        ? `border-transparent font-semibold ${item.accent ?? "bg-brand-soft text-brand-strong"}`
                        : "border-line bg-surface text-ink-muted hover:border-ink-faint hover:text-ink"
                  }`}
                >
                  {item.label}
                  {item.after}
                </button>
              );
            }
            return (
              <button
                key={item.value}
                {...tabProps}
                className={`-mb-px flex h-10 shrink-0 items-center justify-center border-b-2 text-body outline-none transition-colors duration-(--duration-fast) focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-brand touch:h-11 touch:min-w-11 ${
                  item.disabled
                    ? "cursor-default border-transparent text-ink-faint forced-colors:border-[color:Canvas]"
                    : selected
                      ? "border-brand-strong font-emphasis text-ink [:root[data-look=whyb]_&]:text-brand-strong"
                      : "border-transparent text-ink-muted forced-colors:border-[color:Canvas] hover:text-ink"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        </div>
      </ScrollRegion>
      {lead}

      {renderPanel
        ? items
            .filter((item) => item.value === tabs.value || keepMounted.includes(item.value))
            .map((item) => {
              const selected = item.value === tabs.value;
              return (
                <div
                  key={item.value}
                  {...tabs.getPanelProps(item.value)}
                  hidden={!selected}
                  className={`text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand ${panelClassName}`}
                >
                  {/* A panel that stays mounted keeps what is typed in it, so it is not asked about. */}
                  {keepMounted.includes(item.value) ? (
                    renderPanel(item.value, selected)
                  ) : (
                    <UnsavedRegistry.Provider value={registry}>{renderPanel(item.value, selected)}</UnsavedRegistry.Provider>
                  )}
                </div>
              );
            })
        : null}
      {question}
    </div>
  );
}
