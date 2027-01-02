import { addDays, weekdayIndex, type ISODate } from "@/components/arc/ist-dates";
import type { Appointment, SpanDay } from "@/lib/api/appointments";
import { clockAsInstant } from "@/lib/clock";
import { formatISTInput } from "@/lib/istTime";

/** Minutes after midnight, India time. */
export const minuteOf = (at: string): number => {
  const [h = "0", m = "0"] = formatISTInput(at).slice(11).split(":");
  return Number(h) * 60 + Number(m);
};

/** "16:30". */
export const clockOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** "4:30 pm". */
export const timeWords = (minute: number): string => clockAsInstant(clockOf(minute));

/** Monday to Sunday of the week `day` is in. */
export const weekOf = (day: ISODate): ISODate[] => {
  const monday = addDays(day, -weekdayIndex(day));
  return Array.from({ length: 7 }, (_, at) => addDays(monday, at));
};

export type Look = "arrived" | "coming" | "needs" | "waiting" | "cancelled";

/** One look for each thing a desk does about a booking; the list's own chips say the rest. */
export function lookOf(item: Appointment): Look {
  if (item.state === "cancelled") return "cancelled";
  if (item.needs_you || item.late) return "needs";
  if (item.state === "arrived") return "arrived";
  return item.state === "coming" ? "coming" : "waiting";
}

export const LOOKS: Record<Look, { block: string; bar: string }> = {
  arrived: { block: "bg-brand/12 text-brand-strong", bar: "bg-brand" },
  coming: { block: "bg-(--place-tint) text-(--place)", bar: "bg-(--place)" },
  needs: { block: "bg-warn-soft text-warn", bar: "bg-chart-warn" },
  waiting: { block: "bg-ink/[0.055] text-ink", bar: "bg-ink-faint" },
  cancelled: { block: "border border-dashed border-line bg-surface text-ink-muted line-through", bar: "bg-transparent" },
};

export interface Placed {
  item: Appointment;
  from: number;
  to: number;
  /** Which of `lanes` side by side it stands in. */
  lane: number;
  lanes: number;
}

/** The shortest a booking is drawn, so that its name can be read and pressed. */
const LEAST_MINUTES = 20;

export const lengthOf = (item: Pick<Appointment, "starts_at" | "ends_at">): number =>
  Math.max(LEAST_MINUTES, Math.round((Date.parse(item.ends_at) - Date.parse(item.starts_at)) / 60_000));

/** One day's bookings. Those that share any minute stand side by side, each group as wide as it needs. */
export function placed(items: readonly Appointment[]): Placed[] {
  const sorted = items
    .map((item) => {
      const from = minuteOf(item.starts_at);
      return { item, from, to: Math.min(24 * 60, from + lengthOf(item)) };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const out: Placed[] = [];
  let group: Omit<Placed, "lanes">[] = [];
  let until = -1;
  const close = () => {
    const lanes = Math.max(0, ...group.map((one) => one.lane)) + 1;
    out.push(...group.map((one) => ({ ...one, lanes })));
    group = [];
  };
  for (const one of sorted) {
    if (one.from >= until) close();
    const taken = new Set(group.filter((other) => other.to > one.from).map((other) => other.lane));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    group.push({ ...one, lane });
    until = Math.max(until, one.to);
  }
  close();
  return out;
}

/** The whole hours the grid is drawn between: every opening of these days, and every booking. */
export function hoursShown(days: readonly SpanDay[], items: readonly Appointment[]): [number, number] {
  const starts = [...days.flatMap((day) => day.sittings.map((one) => one.opens)), ...items.map((item) => minuteOf(item.starts_at))];
  const ends = [
    ...days.flatMap((day) => day.sittings.map((one) => one.closes)),
    ...items.map((item) => Math.min(24 * 60, minuteOf(item.starts_at) + lengthOf(item))),
  ];
  // A week closed throughout, with nobody booked, still has hours to press.
  if (starts.length === 0) return [0, 24];
  return [Math.floor(Math.min(...starts) / 60), Math.ceil(Math.max(...ends) / 60)];
}

/** The parts of a day nobody is there, between `first` and `last` hours. */
export function shutParts(day: SpanDay, [first, last]: readonly [number, number]): { from: number; to: number }[] {
  // Nothing was said of this day, so nothing is greyed.
  if (!day.closed && day.sittings.length === 0) return [];
  const out: { from: number; to: number }[] = [];
  let at = first * 60;
  for (const one of day.sittings) {
    if (one.opens > at) out.push({ from: at, to: one.opens });
    at = Math.max(at, one.closes);
  }
  if (at < last * 60) out.push({ from: at, to: last * 60 });
  return out;
}
