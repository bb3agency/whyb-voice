"use client";

import type { CostKind, CostPeriod, CostUnit } from "@/lib/api/costPerMinute";

import { barName, periodName, rupees } from "./costWords";

/**
 * One bar for each week or month, and the one pressed is the one the page is about.
 *
 * Buttons rather than the kit's `BarChart`: that chart answers a pointer and cannot be pressed, and
 * here choosing an older month is the point. Each says its period and cost to a screen reader. Some
 * names are left out on a phone, where twelve do not fit.
 */
export function CostBars({
  unit,
  periods,
  kind,
  picked,
  onPick,
}: {
  unit: CostUnit;
  periods: CostPeriod[];
  kind: CostKind;
  picked: number;
  onPick: (index: number) => void;
}) {
  const costs = periods.map((period) => Number(period[kind].inr_per_min ?? 0));
  const peak = Math.max(...costs, 0);
  return (
    <ul aria-label="What a minute cost in each period" data-place="green" className="flex items-end gap-1 sm:gap-2">
      {periods.map((period, index) => {
        const cost = period[kind].inr_per_min;
        const chosen = index === picked;
        const named = periods.length <= 6 || (periods.length - 1 - index) % (unit === "week" ? 3 : 2) === 0;
        return (
          <li key={period.start} className="min-w-0 flex-1">
            <button
              type="button"
              aria-pressed={chosen}
              aria-label={`${periodName(unit, period)}: ${cost === null ? "no calls" : `${rupees(cost)} a minute`}`}
              onClick={() => onPick(index)}
              className="group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-lg px-0.5 pt-1 pb-1.5 hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span
                className={`h-5 text-meta whitespace-nowrap tabular-nums ${chosen ? "font-semibold text-ink" : "text-ink-muted max-sm:invisible"}`}
              >
                {cost === null ? "" : rupees(cost)}
              </span>
              <span className="flex h-36 w-full items-end justify-center">
                <span
                  aria-hidden
                  className={`w-full max-w-9 rounded-t-[4px] forced-color-adjust-none ${chosen ? "bg-(--place)" : "bg-(--place)/35 group-hover:bg-(--place)/55"}`}
                  style={{ height: peak > 0 ? `${((costs[index] ?? 0) / peak) * 100}%` : 0 }}
                />
              </span>
              <span className="h-px w-full bg-line" aria-hidden />
              <span
                className={`text-meta whitespace-nowrap ${chosen ? "font-semibold text-ink" : `text-ink-muted ${named ? "" : "max-md:invisible"}`}`}
              >
                {barName(unit, period)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
