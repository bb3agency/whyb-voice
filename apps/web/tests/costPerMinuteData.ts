import type { CostPerMinute, CostPeriod, MinuteCost, PartCost } from "@/lib/api/costPerMinute";

/** The cost per minute page's answer, shared by its own tests and the accessibility sweep. */

export function part(name: PartCost["part"], over: Partial<PartCost> = {}): PartCost {
  return {
    part: name,
    inr_per_min: "0.5000",
    before_inr_per_min: "0.5000",
    change_pct: "0.0",
    same: true,
    because: null,
    ...over,
  };
}

export function minute(over: Partial<MinuteCost> = {}): MinuteCost {
  return {
    calls: 69,
    minutes: "70.5",
    inr_per_min: "3.7787",
    before_inr_per_min: "4.0607",
    change_pct: "-6.9",
    same: false,
    because: "use",
    moved: "voice",
    parts: [
      part("voice", { inr_per_min: "1.7600", before_inr_per_min: "1.9200", change_pct: "-8.3", same: false, because: "use" }),
      part("service", { inr_per_min: "1.5300", before_inr_per_min: "1.5000", change_pct: "2.0" }),
      part("thinking", { inr_per_min: "0.4700", before_inr_per_min: "0.4000", change_pct: "17.5", same: false, because: "price" }),
      part("hearing", { inr_per_min: "0.0187", before_inr_per_min: "0.0000", change_pct: null, same: false }),
      part("after", { inr_per_min: "0.0000", before_inr_per_min: "0.0000", change_pct: null, same: false }),
    ],
    sells_inr_per_min: null,
    keeps_inr_per_min: null,
    unpriced_calls: 0,
    ...over,
  };
}

export const NONE: MinuteCost = minute({
  calls: 0,
  minutes: "0",
  inr_per_min: null,
  before_inr_per_min: null,
  change_pct: null,
  because: null,
  moved: null,
  parts: (["voice", "service", "thinking", "hearing", "after"] as const).map((name) =>
    part(name, { inr_per_min: null, before_inr_per_min: null, change_pct: null, same: false }),
  ),
});

const pad = (n: number) => String(n).padStart(2, "0");

/** Twelve months to December 2026, the first nine with no calls. */
export function months(last: Partial<CostPeriod> = {}): CostPeriod[] {
  return Array.from({ length: 12 }, (_, i) => {
    const end = new Date(Date.UTC(2026, i + 1, 0)).getUTCDate();
    const all = i < 9 ? NONE : minute(i === 11 ? {} : { inr_per_min: i === 10 ? "4.0607" : "4.2200", change_pct: null, because: null, moved: null });
    return {
      start: `2026-${pad(i + 1)}-01`,
      end: `2026-${pad(i + 1)}-${end}`,
      running: i === 11,
      all,
      clear: i < 9 ? NONE : minute({ sells_inr_per_min: "4.5000", keeps_inr_per_min: "0.7213" }),
      studio: i < 9 ? NONE : minute({ inr_per_min: "6.2500", sells_inr_per_min: "6.0000", keeps_inr_per_min: "-0.2500", change_pct: "12.0", because: "price", moved: "thinking" }),
      fixed_inr: "200.0000",
      ...(i === 11 ? last : {}),
    };
  });
}

export function costPerMinute(over: Partial<CostPerMinute> = {}): CostPerMinute {
  return {
    unit: "month",
    periods: months(),
    rise: {
      voice: "studio",
      part: "voice",
      inr_per_min: "2.0800",
      usual_inr_per_min: "1.7600",
      rise_pct: "18.2",
      because: "use",
      start: "2026-12-22",
      end: "2026-12-28",
    },
    computed_at: "2026-12-29T06:04:00Z",
    rise_pct: 10,
    rise_min_minutes: 30,
    ...over,
  };
}
