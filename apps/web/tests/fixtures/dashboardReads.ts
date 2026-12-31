import { addDays, addMonths, daysBetween, formatDateRange, startOfMonth, todayIST } from "@/components/arc/ist-dates";
import type { CallResults, Forecast, Summary, SummaryBucket, SummaryRow } from "@/lib/api/analytics";
import type { CostPerResult } from "@/lib/api/proof";

import { COST_PER_RESULT } from "./proof";

/** What the dashboard asks for on the dates it opens on, the last 30 days (D-1407). */
export const TODAY = todayIST();
export const FIRST_DAY = addDays(TODAY, -29);
export const DATES = formatDateRange(FIRST_DAY, TODAY);

const window = (from: string, to: string) => ({ from_date: from, to_date: to, days: daysBetween(from, to), timezone: "Asia/Kolkata" as const });

export const statsRoute = (days = 30, to = TODAY) => `/v1/analytics/stats?days=${days}&to=${to}&test_calls=false`;
export const chartRoute = (days = 30, to = TODAY, bucket: SummaryBucket = "day") =>
  `/v1/analytics/summary?days=${days}&to=${to}&test_calls=false&bucket=${bucket}`;
export const resultsRoute = (days = 30, to = TODAY) => `/v1/analytics/call-results?days=${days}&to=${to}`;
export const costRoute = (days = 30, to = TODAY) => `/v1/analytics/cost-per-result?days=${days}&to=${to}`;
export const MONTHS_ROUTE = chartRoute(daysBetween(addMonths(startOfMonth(TODAY), -11), TODAY), TODAY, "month");
export const FORECAST_ROUTE = "/v1/analytics/forecast";

export function summaryRow(from: string, to: string, over: Partial<SummaryRow> = {}): SummaryRow {
  return { from_date: from, to_date: to, calls: 0, answered: 0, running: 0, leads: 0, spent_inr: "0.00", ...over };
}

export function summaryOf(rows: SummaryRow[], bucket: SummaryBucket, over: Partial<Summary> = {}): Summary {
  const sum = (key: "calls" | "answered" | "running" | "leads") => rows.reduce((total, row) => total + row[key], 0);
  return {
    window: window(rows[0]?.from_date ?? FIRST_DAY, rows.at(-1)?.to_date ?? TODAY),
    bucket,
    rows,
    calls: sum("calls"),
    answered: sum("answered"),
    running: sum("running"),
    leads: sum("leads"),
    spent_inr: "0.00",
    spend_withheld: null,
    began_on: null,
    ...over,
  };
}

export const NO_CALL_RESULTS: CallResults = {
  window: window(FIRST_DAY, TODAY),
  calls: 0,
  spoke: 0,
  missed: 0,
  outcome_split: {},
  sentiment_split: {},
  after_hours: 0,
  after_hours_basis: "default_window",
};

export const NO_FORECAST: Forecast = {
  month: startOfMonth(addDays(addMonths(startOfMonth(TODAY), 1), 1)),
  window: null,
  weeks: 0,
  sure_pct: 80,
  calls: null,
  calls_withheld: "too_few_weeks",
  leads: null,
  leads_withheld: "too_few_weeks",
  spent_inr: null,
  spend_withheld: "too_few_weeks",
};

/** The usual week's figures under the dates asked for: one window. */
export const COST_ON_DATES: CostPerResult = {
  ...COST_PER_RESULT,
  windows: [{ ...COST_PER_RESULT.windows[0]!, days: 30, from_date: FIRST_DAY, to_date: TODAY }],
};

/** Every read over dates the dashboard makes, answered for an account nothing has happened on. */
export const QUIET_DATES = {
  [chartRoute()]: summaryOf([], "day"),
  [MONTHS_ROUTE]: summaryOf([], "month"),
  [resultsRoute()]: NO_CALL_RESULTS,
  [FORECAST_ROUTE]: NO_FORECAST,
  [costRoute()]: COST_ON_DATES,
};
