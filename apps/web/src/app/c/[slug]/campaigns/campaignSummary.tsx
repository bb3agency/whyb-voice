"use client";

import { formatCount, formatIST, formatPhone } from "@/components/ui";
import type { CampaignProgress, CostEstimate } from "@/lib/api/campaigns";
import { formatINR, formatWholeINR } from "@/lib/numberDisplay";

import { whenWords } from "./callingWindow";
import { describeRepeat } from "./scheduleCopy";

/** What a campaign will do and may cost, in sentences: the receipt before Start and the settings read these. */

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "2 Dec": a business holiday, a calendar day in India, read the same in any zone. */
export function holidayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
}

/** "Skips your holidays: 2 Dec, 25 Dec", or null when none are coming. */
export function holidaysWords(days: readonly string[]): string | null {
  return days.length > 0 ? `Skips your holidays: ${days.map(holidayWords).join(", ")}` : null;
}

/** Where a receipt line takes the owner: the tab (and section) that changes it. */
export type ReceiptTarget = "agent" | "people" | "settings";

export interface ReceiptLine {
  key: "agent" | "people" | "when" | "at_once" | "tries" | "starts";
  label: string;
  value: string;
  /** The fact alone, for the box beside a campaign: its icon and the row it opens say the rest. */
  short: string;
  target: ReceiptTarget;
  /** Red only where this line is why Start is refused. */
  problem: boolean;
}

/** The facts a receipt reads, all from the campaign's progress (`GET /v1/campaigns/{id}`). */
export type ReceiptInput = Pick<
  CampaignProgress,
  | "agent_name"
  | "number_e164"
  | "to_call"
  | "left_out"
  | "switched_off"
  | "recently_called_waiting"
  | "calling_hours"
  | "calling_days"
  | "business_hours"
  | "holidays_ahead"
  | "effective_concurrency"
  | "retry_policy"
  | "scheduled_start_at"
  | "recurrence"
>;

/**
 * "BEFORE IT DIALS" (W6.1): what Start will do, one line per fact, each going to the tab that
 * changes it.
 */
export function receiptLines(p: ReceiptInput, startRefused: boolean): ReceiptLine[] {
  const toCall = p.to_call ?? 0;
  const skips = [
    (p.left_out ?? 0) > 0 ? `${formatCount(p.left_out)} left out` : null,
    (p.switched_off ?? 0) > 0 ? `${formatCount(p.switched_off)} switched off` : null,
    (p.recently_called_waiting ?? 0) > 0 ? `${formatCount(p.recently_called_waiting)} called lately, later` : null,
  ].filter((s): s is string => s !== null);
  const holidays = holidaysWords(p.holidays_ahead ?? []);
  const tries = p.retry_policy.max_attempts;
  const starts = p.recurrence
    ? capitalised(describeRepeat(p.recurrence))
    : p.scheduled_start_at
      ? `${formatIST(p.scheduled_start_at)} IST`
      : "When you press Start";
  return [
    {
      key: "agent",
      label: "Who calls",
      // Unbreakable spaces: a number read across two lines is misread.
      value: `${p.agent_name}, from ${p.number_e164 ? formatPhone(p.number_e164).replaceAll(" ", "\u00a0") : "its own number"}`,
      short: p.agent_name,
      target: "agent",
      problem: false,
    },
    {
      key: "people",
      label: "People",
      value: `${plural(toCall, "person", "people")} to call${skips.length ? ` · ${skips.join(" · ")}` : ""}`,
      short: [plural(toCall, "person", "people"), ...skips].join(", "),
      target: "people",
      problem: startRefused && toCall === 0,
    },
    {
      key: "when",
      label: "When",
      value: holidays ? `Between ${whenWords(p, " and ")} · ${holidays}` : `Between ${whenWords(p, " and ")}`,
      short: holidays ? `${hoursLine(p)}. ${holidays}` : hoursLine(p),
      target: "settings",
      problem: false,
    },
    {
      key: "at_once",
      label: "Calls at once",
      value: `Up to ${p.effective_concurrency}`,
      short: p.effective_concurrency === 1 ? "1 call at once" : `Up to ${p.effective_concurrency} calls at once`,
      target: "settings",
      problem: false,
    },
    {
      key: "tries",
      label: "Tries per person",
      value: tries === 1 ? "1 try" : `Up to ${tries} tries`,
      short: tries === 1 ? "1 try each" : `${tries} tries each`,
      target: "settings",
      problem: false,
    },
    { key: "starts", label: "Starts", value: starts, short: starts, target: "settings", problem: false },
  ];
}

type Hours = Pick<ReceiptInput, "calling_hours" | "calling_days" | "business_hours">;

/** "9am to 7pm, Mon to Sat". Every time in the console is India's, so the zone is left to the (i). */
function hoursLine(p: Hours): string {
  return whenWords(p).replace(" IST", "");
}

/** When it calls and how often it tries, on one line: "9am to 7pm, 3 tries". */
export function settingsLine(p: Hours & Pick<ReceiptInput, "retry_policy">): string {
  const hours = hoursLine(p).split(",")[0];
  return `${hours}, ${plural(p.retry_policy.max_attempts, "try", "tries")}`;
}

/**
 * The estimate as an amount, or null where there is none to give (`estimateWords` says why). A
 * played message has a known length, so its figure is the most it can come to and not a guess.
 */
export function estimateAmount(estimate: CostEstimate | undefined, plays = false): string | null {
  if (plays) return estimate?.high_inr ? `Up to ${formatINR(estimate.high_inr)}` : null;
  return estimate?.low_inr && estimate.high_inr ? `${formatWholeINR(estimate.low_inr)} to ${formatWholeINR(estimate.high_inr)}` : null;
}

/** The estimate as one line, or the reason there is none. Null when it is not the viewer's to see. */
export function estimateWords(estimate: CostEstimate | undefined, plays = false): string | null {
  if (!estimate) return null;
  if (estimate.unknown === "no_billing_access") return null;
  const most = plays ? estimateAmount(estimate, true) : null;
  if (most) return `${most} for this list`;
  if (estimate.low_inr && estimate.high_inr) {
    return `About ${formatINR(estimate.low_inr)} to ${formatINR(estimate.high_inr)} for this list`;
  }
  switch (estimate.unknown) {
    case "no_people":
      return "Add people to see what it may cost";
    case "no_message":
      return "Add a message first";
    case "too_few_calls":
      return "Cost: not known yet. We need more of your calls to estimate it.";
    case "no_credit":
      return "Cost: not known. Top up to see your rate.";
    default:
      return null;
  }
}
