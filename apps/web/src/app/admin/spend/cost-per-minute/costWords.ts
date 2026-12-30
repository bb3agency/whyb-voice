import type { CostKind, CostPeriod, CostRise, CostUnit, MinuteCost, PartCost } from "@/lib/api/costPerMinute";
import { formatDayShort } from "@/lib/istTime";
import { formatINRExact, roundDecimalString } from "@/lib/numberDisplay";

/** The words of the cost per minute page: what each part, period and change is called. */

export const PART_NAME: Record<PartCost["part"], string> = {
  voice: "Voice",
  service: "Phone line and call service",
  thinking: "Thinking",
  hearing: "Hearing the caller",
  after: "After the call",
};

export const KIND_NAME: Record<CostKind, string> = { all: "All calls", clear: "Clear", studio: "Studio" };

/** To the nearest paisa: `formatINRExact` alone cuts the server's third digit off. */
export const rupees = (value: string | null | undefined): string =>
  formatINRExact(value === null || value === undefined ? value : roundDecimalString(value, 2));

/** A day from the server ("2026-12-29") has no time, so it is read and written in one zone. */
const written = (day: string, how: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...how }).format(new Date(`${day}T00:00:00Z`));

/** "December 2026", or "28 Dec to 3 Jan", each day with its year where that is not this one. */
export function periodName(unit: CostUnit, period: Pick<CostPeriod, "start" | "end">): string {
  if (unit === "month") return written(period.start, { month: "long", year: "numeric" });
  return `${shortDay(period.start)} to ${shortDay(period.end)}`;
}

export const shortDay = formatDayShort;

/** Under a bar, where there is room for one word. */
export const barName = (unit: CostUnit, period: Pick<CostPeriod, "start">): string =>
  unit === "month" ? written(period.start, { month: "short" }) : written(period.start, { day: "numeric", month: "short" });

/** What a period is judged beside: the month before it, or the four weeks before it together. */
export function beforeName(unit: CostUnit, before: CostPeriod | undefined): string {
  if (unit === "week") return "the 4 weeks before";
  return before ? written(before.start, { month: "long" }) : "the month before";
}

/** "8% less", "Same", or nothing where there is nothing to compare with. */
export function changeWords(change: Pick<MinuteCost, "change_pct" | "same">): string | null {
  if (change.change_pct === null) return null;
  if (change.same) return "Same";
  const less = change.change_pct.startsWith("-");
  return `${change.change_pct.replace(/^-/, "").replace(/\.0$/, "")}% ${less ? "less" : "more"}`;
}

export const costsMore = (change: Pick<MinuteCost, "change_pct" | "same">): boolean =>
  change.change_pct !== null && !change.same && !change.change_pct.startsWith("-");

/** Why a part moved, in one sentence. Nothing where the ledger cannot tell. */
export function partReason(part: PartCost): string | null {
  const more = costsMore(part);
  if (part.because === "price") return more ? "The price we pay went up." : "The price we pay went down.";
  if (part.because !== "use") return null;
  if (part.part === "voice") return more ? "Agents spoke more in each minute." : "Agents spoke less in each minute.";
  return more ? "Each minute used more of the model." : "Each minute used less of the model.";
}

/** Why the whole minute moved. */
export function minuteReason(cost: MinuteCost): string | null {
  if (cost.because === "mix") return costsMore(cost) ? "More of the calls were on Studio." : "Fewer of the calls were on Studio.";
  const moved = cost.parts.find((part) => part.part === cost.moved);
  if (!moved) return null;
  return `Mostly ${PART_NAME[moved.part].toLowerCase()}. ${partReason(moved) ?? ""}`.trim();
}

/** What the strip over the page says when something costs more than usual. */
export function riseWords(rise: CostRise): { title: string; reason: string | null } {
  const what = rise.part === null ? "a minute" : PART_NAME[rise.part].toLowerCase();
  const reason =
    rise.because === "price"
      ? "The price we pay went up."
      : rise.because === "use"
        ? rise.part === "voice"
          ? "The price is the same: agents spoke more in each minute."
          : "The price is the same: each minute used more."
        : null;
  return {
    title: `On ${KIND_NAME[rise.voice]}, ${what} costs ${rise.rise_pct.replace(/\.0$/, "")}% more than usual`,
    reason,
  };
}
