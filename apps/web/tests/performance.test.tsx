import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import PerformancePage from "@/app/c/[slug]/performance/page";
import { PerformanceFilters } from "@/app/c/[slug]/performance/Filters";
import { clampRange } from "@/app/c/[slug]/performance/PerformanceScreen";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import type { CallGroups, Durations, Heatmap, Stats, Summary, Timeline } from "@/lib/api/analytics";
import type { Me } from "@/lib/api/client";
import { PAGE_READS } from "@/lib/api/earlyScript";
import type { Performance } from "@/lib/api/performance";
import { useClientSession } from "@/lib/api/session";
import { formatDaysOfAxis } from "@/lib/istTime";

import { REPLY_SPEED_FIXTURE, languageSpeed } from "./fixtures/proof";
import { ownWordsRead, problem, renderClientPage, stillLoading } from "./harness";

/**
 * The performance report — the screen an owner uses to decide whether the agent is worth
 * paying for. Every number on it is an argument, so a wrong one is not a cosmetic defect.
 *
 * Ranked by what a wrong render costs:
 *
 * 1. **A rate with nothing to measure rendered as 0%.** The server sends null, never 0,
 *    when there were no calls; "0% answered" tells a client who has not launched yet that
 *    their agent is failing.
 * 2. **A real 0% rendered as "no data".** Calls that happened and never connected are the
 *    bad news this report exists to deliver.
 * 3. **Figures under a failed request.** A refusal, never a zero.
 * 4. **A weekday off by one.** The server numbers weekdays 1 (Monday) to 7; the chart
 *    counts from 0, and a slip would move every call a day.
 * 5. **A median re-derived from the drawing.** The ridgeline is drawn from bins; the
 *    median and 90th percentile it states are the server's.
 */

const ME: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["calls:read", "leads:read"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

const TODAY = todayIST();
const WINDOW = { days: 30, from_date: "2026-09-25", to_date: TODAY, timezone: "Asia/Kolkata" as const };

/** The default range: the last 30 IST days ending today, test calls left out (founder, 8 Nov 2026). */
const Q = `days=30&to=${TODAY}&test_calls=false`;
const PATHS = {
  stats: `/v1/analytics/stats?${Q}`,
  heatmap: `/v1/analytics/heatmap?${Q}&metric=calls`,
  durations: `/v1/analytics/durations?${Q}&group_by=agent&bin_s=30`,
  timeline: `/v1/analytics/timeline?days=90&to=${TODAY}&test_calls=false`,
  performance: `/v1/performance?days=30&to=${TODAY}&test_calls=false`,
  summary: `/v1/analytics/summary?${Q}&bucket=week`,
  groups: `/v1/analytics/call-groups?days=30&to=${TODAY}&test_calls=false&by=caller&min_calls=2&limit=25`,
};

function summary(over: Partial<Summary> = {}): Summary {
  return {
    window: WINDOW,
    bucket: "week",
    rows: [
      { from_date: "2026-10-19", to_date: "2026-10-25", calls: 12, answered: 9, running: 0, leads: 3, spent_inr: "1240.50" },
      { from_date: "2026-10-26", to_date: TODAY, calls: 4, answered: 4, running: 0, leads: 1, spent_inr: "310.00" },
    ],
    calls: 16,
    answered: 13,
    running: 0,
    leads: 4,
    spent_inr: "1550.50",
    spend_withheld: null,
    began_on: null,
    ...over,
  };
}

function groups(over: Partial<CallGroups> = {}): CallGroups {
  return {
    window: WINDOW,
    by: "caller",
    calls: 16,
    groups_total: 2,
    repeat_groups: 2,
    min_calls: 2,
    groups: [
      { key: "l1", label: "Ravi Kumar", lead_id: "0192f0aa-0000-7000-8000-00000000000a", number_tail: "42", calls: 3, answered: 2, latest_at: "2026-10-26T09:30:00Z", latest_call_id: "0192f0aa-0000-7000-8000-0000000000c1", latest_status: "completed", latest_outcome: "call_back_booked", latest_business_outcome_label: null },
      { key: "number", label: null, lead_id: null, number_tail: "07", calls: 2, answered: 0, latest_at: "2026-10-25T05:00:00Z", latest_call_id: "0192f0aa-0000-7000-8000-0000000000c2", latest_status: "no_answer", latest_outcome: "missed", latest_business_outcome_label: null },
    ],
    ...over,
  };
}

type MetricKey = Stats["metrics"][number]["key"];

function stats(values: Partial<Record<MetricKey, [string | null, string | null, string | null]>> = {}): Stats {
  const keys: MetricKey[] = ["calls", "answered", "answer_rate_pct", "leads", "hot_leads", "avg_duration_s", "talk_minutes"];
  return {
    window: WINDOW,
    previous_window: { ...WINDOW, from_date: "2026-08-26", to_date: "2026-09-24" },
    metrics: keys.map((key) => {
      const [value, previous, change_pct] = values[key] ?? ["0", "0", null];
      return { key, value, previous, change_pct, higher_is_better: true };
    }),
  };
}

/** 168 cells, Monday 00:00 first, with 5 calls on Monday 10:00 and 2 on Sunday 18:00. */
function heatmap(): Heatmap {
  const cells = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      cells.push({ weekday, hour, count: weekday === 1 && hour === 10 ? 5 : weekday === 7 && hour === 18 ? 2 : 0 });
    }
  }
  return { metric: "calls", cells, max_count: 5, total: 7, window: WINDOW };
}

function durations(): Durations {
  const counts = Array.from({ length: 20 }, (_, i) => (i === 2 ? 6 : i === 4 ? 3 : i === 19 ? 1 : 0));
  return {
    group_by: "agent",
    bin_s: 30,
    bin_edges_s: Array.from({ length: 20 }, (_, i) => i * 30),
    groups: [{ key: "a1", label: "Front desk", calls: 10, counts, median_s: 95, p90_s: 151 }],
    other_calls: 0,
    calls: 10,
    median_s: 95,
    p90_s: 151,
    window: WINDOW,
  };
}

function timeline(): Timeline {
  return { calls: 0, answered: 0, running: 0, leads: 0, days: [], window: { ...WINDOW, days: 90 } };
}

function performance(over: Partial<Performance> = {}): Performance {
  return {
    days: 30,
    funnel: { calls: 51, connected: 39, qualified: 14 },
    connect_rate_pct: 76,
    qualify_rate_pct: 36,
    inbound: 30,
    outbound: 21,
    avg_duration_s: 154,
    outcomes: { missed: 12, answered: 20, call_back_booked: 10, hung_up_early: 9 },
    endings: [
      { key: "answered", pickup: "answered", calls: 20 },
      { key: "missed", pickup: "not_answered", calls: 12 },
      { key: "call_back_booked", pickup: "answered", calls: 10 },
      { key: "hung_up_early", pickup: "answered", calls: 9 },
    ],
    busiest_hours_ist: Array.from({ length: 24 }, () => 0),
    business_outcomes: [],
    ...over,
  };
}

const page = <PerformancePage />;

function routes(over: Record<string, unknown> = {}) {
  return {
    "/v1/me": ME,
    [PATHS.stats]: stats(),
    [PATHS.heatmap]: heatmap(),
    [PATHS.durations]: durations(),
    [PATHS.timeline]: timeline(),
    [PATHS.performance]: performance(),
    [PATHS.summary]: summary(),
    [PATHS.groups]: groups(),
    [REPLY_SPEED_PATH]: REPLY_SPEED,
    ...over,
  };
}

const REPLY_SPEED_PATH = `/v1/analytics/reply-speed?days=30&to=${TODAY}`;
const REPLY_SPEED = REPLY_SPEED_FIXTURE;

/** The test-call switch, behind Filters. */
async function testCallSwitch(): Promise<HTMLInputElement> {
  const filters = await screen.findByRole("button", { name: /^Filters/ });
  if (filters.getAttribute("aria-expanded") === "false") fireEvent.click(filters);
  return screen.getByRole<HTMLInputElement>("switch", { name: "Include test calls" });
}

/** One of the cards, by its name. */
const card = (name: string | RegExp) => screen.findByRole("region", { name });
const words = (node: HTMLElement) => (node.textContent ?? "").replace(/\s+/g, " ");

/** A figure of the stats band: its label's parent holds the value, change and hint. */
async function figure(label: string): Promise<string> {
  const band = await screen.findByRole("region", { name: "This period at a glance" });
  return (within(band).getByText(label).parentElement?.textContent ?? "").replace(/\s+/g, " ");
}

describe("the performance report", () => {
  it("cuts a picked range to the last 366 days, which is all the figures cover", () => {
    // The reads cap at 366 days while the header named the whole picked range.
    expect(clampRange({ start: "2025-03-01", end: "2026-10-26" })).toEqual({
      start: "2025-10-26",
      end: "2026-10-26",
    });
    const short = { start: "2026-10-01", end: "2026-10-26" };
    expect(clampRange(short)).toBe(short);
  });

  it("offers to clear the dates only once some were chosen", async () => {
    const today = Object.fromEntries(Object.entries(routes()).map(([path, answer]) => [path.replace("days=30", "days=1"), answer]));
    await renderClientPage(page, { ...today, ...routes() });
    const dates = await screen.findByRole("button", { name: /^Dates/ });
    expect(screen.queryByRole("button", { name: "Show the last 30 days" })).toBeNull();
    fireEvent.click(dates);
    fireEvent.click(await screen.findByRole("button", { name: "Today" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show the last 30 days" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show the last 30 days" })).toBeNull());
  });

  it("counts the new day's calls on a page left open overnight", async () => {
    const answers = routes({ "/v1/agents": [], "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] } });
    const tomorrow = Object.fromEntries(Object.entries(answers).map(([path, answer]) => [path.replace(TODAY, addDays(TODAY, 1)), answer]));
    const { calls } = await renderClientPage(page, { ...answers, ...tomorrow });
    const filters = await screen.findByRole("button", { name: "Filters" });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 24 * 60 * 60_000 });
    try {
      await act(async () => fireEvent.click(filters));
      await waitFor(() => expect(calls.some((call) => call.path === PATHS.stats.replace(TODAY, addDays(TODAY, 1)))).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });

  it("says there is nothing to measure rather than reporting 0%", async () => {
    await renderClientPage(page, routes({ [PATHS.stats]: stats({ answer_rate_pct: [null, null, null] }) }));
    const rate = await figure("Answer rate");
    expect(rate).toContain("—");
    expect(rate, "a null rate must never render as a percentage").not.toContain("0%");
  });

  it("says test calls were left out where there is no other call, with the way to count them", async () => {
    await renderClientPage(page, routes({ [PATHS.stats]: stats({ calls: ["0", "0", null] }) }));
    expect(await screen.findByRole("button", { name: "Count them" })).toBeTruthy();
  });

  it("reports a real 0% as 0%, because that is bad news the owner has to see", async () => {
    await renderClientPage(
      page,
      routes({ [PATHS.stats]: stats({ calls: ["12", "0", null], answer_rate_pct: ["0.0", null, null] }) }),
    );
    expect(await figure("Answer rate")).toContain("0%");
  });

  it("shows a refusal instead of figures when the figures fail", async () => {
    const { container } = await renderClientPage(
      page,
      routes({ [PATHS.stats]: problem(503, { title: "Service unavailable", detail: "We could not read your call history." }) }),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "This period at a glance" })).toBeNull();
    expect(container.textContent).not.toContain("Answer rate");
  });

  it("puts the server's Monday on the chart's Monday", async () => {
    await renderClientPage(page, routes());
    const table = await screen.findByRole("table", { name: "Busy hours" });
    const ten = within(table).getByRole("rowheader", { name: "10am" }).closest("tr") as HTMLElement;
    const six = within(table).getByRole("rowheader", { name: "6pm" }).closest("tr") as HTMLElement;
    // Column 0 is the hour; Monday is column 1, Sunday column 7.
    expect(ten.children[1]?.textContent).toBe("5");
    expect(six.children[7]?.textContent).toBe("2");
  });

  it("states the server's median and 90th percentile, not ones re-derived from the bins", async () => {
    await renderClientPage(page, routes());
    const table = await screen.findByRole("table", { name: "Call length" });
    const row = within(table).getByRole("rowheader", { name: "Front desk" }).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("1:35");
    expect(row.textContent).toContain("2:31");
    expect(row.textContent).toContain("10");
  });

  it("says the usual length of every call, and how long 9 in 10 take, as the server measured them", async () => {
    const two = durations();
    await renderClientPage(
      page,
      routes({
        [PATHS.durations]: {
          ...two,
          groups: [two.groups[0], { ...two.groups[0], key: "a2", label: "Recall", median_s: 300, p90_s: 400 }],
          calls: 20,
          median_s: 120,
          p90_s: 372,
        },
      }),
    );
    const length = await card("Call length");
    expect(await within(length).findByText("2:00")).toBeTruthy();
    expect(within(length).getByText("A usual call. 9 in 10 end within 6:12")).toBeTruthy();
  });

  it("counts calls, the answered ones and the people interested on three tiles", async () => {
    await renderClientPage(page, routes({ "/v1/own-words": ownWordsRead({ person: "NRI guest", people: "NRI guests" }) }));
    const tiles = await card("Calls, answered and interested");
    await within(tiles).findByText("21 we made, 30 came in");
    expect(words(tiles)).toContain("51calls");
    // The glance over them says the same rate to one decimal.
    expect(within(tiles).getByText("76.5% of the calls")).toBeTruthy();
    // The business's own word keeps its capitals inside a sentence (D-1334).
    expect(words(tiles)).toMatch(/14NRI guests interested/);
    // People are not a part of the calls, so their tile has no bar.
    expect(tiles.querySelectorAll('[data-place="festival"] .overflow-hidden')).toHaveLength(2);
  });

  it("splits every call into picked up or not, and the parts add up to the tiles", async () => {
    await renderClientPage(page, routes());
    const ended = await card("How calls ended");
    await within(ended).findByText("Nobody picked up");
    expect(words(ended)).toContain("Nobody picked up 12");
    expect(words(ended)).toMatch(/Answered 39 ?Nothing more to do 20 ?Call-back booked 10 ?Hung up early 9$/);
  });

  it("leaves test calls out until the owner includes them (founder, 8 Nov 2026)", async () => {
    const including = `days=30&to=${TODAY}&test_calls=true`;
    const { calls } = await renderClientPage(
      page,
      routes({
        [`/v1/analytics/stats?${including}`]: stats(),
        [`/v1/analytics/heatmap?${including}&metric=calls`]: heatmap(),
        [`/v1/analytics/durations?${including}&group_by=agent&bin_s=30`]: durations(),
        [`/v1/analytics/timeline?days=90&to=${TODAY}&test_calls=true`]: timeline(),
        [`/v1/performance?days=30&to=${TODAY}&test_calls=true`]: performance(),
        [`/v1/analytics/summary?${including}&bucket=week`]: summary(),
        [`/v1/analytics/call-groups?${including}&by=caller&min_calls=2&limit=25`]: groups(),
      }),
    );
    const toggle = await testCallSwitch();
    expect(toggle.checked).toBe(false);
    await act(async () => fireEvent.click(toggle));
    await waitFor(() => expect(calls.some((call) => call.path === `/v1/analytics/stats?${including}`)).toBe(true));
    // The funnel and outcomes count them too.
    await waitFor(() =>
      expect(calls.some((call) => call.path === `/v1/performance?days=30&to=${TODAY}&test_calls=true`)).toBe(true),
    );
    // …and so does the list of people (L3-16): one switch, every panel.
    await waitFor(() =>
      expect(
        calls.some((call) => call.path === `/v1/analytics/call-groups?${including}&by=caller&min_calls=2&limit=25`),
      ).toBe(true),
    );
  });

  it("draws no figure of the choice before while the new one is on its way", async () => {
    const including = `days=30&to=${TODAY}&test_calls=true`;
    await renderClientPage(
      page,
      routes({
        [`/v1/analytics/stats?${including}`]: stats(),
        [`/v1/analytics/heatmap?${including}&metric=calls`]: heatmap(),
        [`/v1/analytics/durations?${including}&group_by=agent&bin_s=30`]: durations(),
        [`/v1/analytics/timeline?days=90&to=${TODAY}&test_calls=true`]: timeline(),
        [`/v1/performance?days=30&to=${TODAY}&test_calls=true`]: stillLoading(),
        [`/v1/analytics/summary?${including}&bucket=week`]: summary(),
        [`/v1/analytics/call-groups?${including}&by=caller&min_calls=2&limit=25`]: groups(),
      }),
    );
    expect(await screen.findByText("Nobody picked up")).toBeTruthy();
    const toggle = await testCallSwitch();
    await act(async () => fireEvent.click(toggle));
    await waitFor(() => expect(screen.queryByText("Nobody picked up")).toBeNull());
    expect(screen.queryByText("21 we made, 30 came in")).toBeNull();
  });

  it("still names what the figures are narrowed to when the lists did not load", async () => {
    function Narrowed() {
      return <PerformanceFilters session={useClientSession()} value={{ agentId: "gone", lineId: "gone" }} onChange={() => undefined} />;
    }
    await renderClientPage(<Narrowed />, {
      "/v1/me": ME,
      "/v1/agents": problem(503),
      "/v1/campaigns": [],
      "/v1/inbound-lines": { lines: [] },
    });
    await screen.findByText(/Your agents, lines and campaigns did not load/);
    const shown = (name: string) => (screen.getByRole("combobox", { name }) as HTMLSelectElement).selectedOptions[0]?.textContent;
    expect(shown("Agent")).toBe("The agent you chose");
    expect(shown("Campaign or line")).toBe("The campaign or line you chose");
  });

  it("opens on the choices it was left with, after a person or a call was opened from it", async () => {
    const including = `days=30&to=${TODAY}&test_calls=true`;
    const answers = routes({
      [`/v1/analytics/stats?${including}`]: stats(),
      [`/v1/analytics/heatmap?${including}&metric=calls`]: heatmap(),
      [`/v1/analytics/durations?${including}&group_by=agent&bin_s=30`]: durations(),
      [`/v1/analytics/timeline?days=90&to=${TODAY}&test_calls=true`]: timeline(),
      [`/v1/performance?days=30&to=${TODAY}&test_calls=true`]: performance(),
      [`/v1/analytics/summary?${including}&bucket=week`]: summary(),
      [`/v1/analytics/call-groups?${including}&by=caller&min_calls=2&limit=25`]: groups(),
    });
    const left = await renderClientPage(page, answers);
    fireEvent.click(await testCallSwitch());
    left.unmount();
    await renderClientPage(page, answers);
    // Said while the filters are closed too.
    expect(await screen.findByRole("button", { name: "Filters, 1 on" })).toBeTruthy();
    expect((await testCallSwitch()).checked).toBe(true);
  });

  it("explains a missing permission instead of answering with an error", async () => {
    const { container } = await renderClientPage(page, {
      "/v1/me": { ...ME, permissions: ["leads:read"] },
      [PATHS.stats]: problem(403, { title: "Forbidden" }),
      [PATHS.heatmap]: problem(403, { title: "Forbidden" }),
      [PATHS.durations]: problem(403, { title: "Forbidden" }),
      [PATHS.timeline]: problem(403, { title: "Forbidden" }),
      [PATHS.performance]: problem(403, { title: "Forbidden" }),
      [PATHS.summary]: problem(403, { title: "Forbidden" }),
      [PATHS.groups]: problem(403, { title: "Forbidden" }),
      [REPLY_SPEED_PATH]: problem(403, { title: "Forbidden" }),
      "/v1/analytics/last-hour": problem(403, { title: "Forbidden" }),
      "/v1/analytics/quality-weeks?weeks=8": problem(403, { title: "Forbidden" }),
    });
    await screen.findByText(/access to call records/);
    expect(screen.queryByRole("alert"), "a permission is not a fault").toBeNull();
    expect(container.textContent).not.toContain("Answer rate");
  });
});

describe("how fast the agent answered (D-944)", () => {
  it("leads with the usual wait of the dates chosen, splits it by language, and never shows a zero for an unmeasured week", async () => {
    await renderClientPage(page, routes());
    const speed = await card("Reply speed");
    expect(await within(speed).findByText("1.4 seconds")).toBeTruthy();
    expect(within(speed).getByText("9 calls timed")).toBeTruthy();
    expect(within(speed).getByText("Too few calls to say how long the slowest waited.")).toBeTruthy();
    expect(words(speed)).toContain("Telugu: 1.3 s");
    expect(words(speed)).toContain("Hindi: 1.7 s");
    expect(words(speed)).not.toMatch(/\b0\.0 s/);
    // The week's own counts are of other calls than the tiles', so they are not said here.
    expect(words(speed)).not.toMatch(/12|75%|1:24/);
    const table = within(speed).getByRole("table", { name: "Reply speed, week by week" });
    expect(within(table).getAllByRole("row").at(-1)?.textContent).toMatch(/0——$/);
  });

  it("draws a week with no timed call as a gap, and says each week by its days inside the dates", async () => {
    const from = addDays(TODAY, -29);
    const monday = (weeksBack: number) => addDays(TODAY, -((new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7) - 7 * weeksBack);
    const timed = (start: string, ms: number) => ({ ...languageSpeed("all", { calls_measured: 3, reply_typical_ms: ms }), week_start: start });
    await renderClientPage(
      page,
      routes({
        [REPLY_SPEED_PATH]: {
          ...REPLY_SPEED,
          whole: [languageSpeed("all", { calls: 30, calls_measured: 30, reply_typical_ms: 1600, reply_slow_ms: 8700 })],
          weeks: [timed(monday(4), 2100), { ...languageSpeed("all"), week_start: monday(3) }, timed(monday(2), 1500), timed(monday(1), 2200), { ...languageSpeed("all"), week_start: monday(0) }],
        },
      }),
    );
    const speed = await card("Reply speed");
    expect(await within(speed).findByText("8.7 seconds")).toBeTruthy();
    expect(speed.querySelectorAll("svg circle[r='5']")).toHaveLength(3);
    expect([...speed.querySelectorAll("svg line[stroke-dasharray]")]).toHaveLength(1);
    const rows = within(speed).getAllByRole("rowheader").map((cell) => cell.textContent);
    expect(rows).toHaveLength(5);
    const first = monday(4) < from ? from : monday(4);
    expect(rows[4]).toBe(formatDaysOfAxis(first, addDays(monday(4), 6)));
    expect(rows[0]).toBe(formatDaysOfAxis(monday(0), TODAY));
  });

  it("says no call was timed where there is no figure", async () => {
    await renderClientPage(
      page,
      routes({ [REPLY_SPEED_PATH]: { ...REPLY_SPEED, weeks: REPLY_SPEED.weeks.slice(0, 3), whole: [languageSpeed("all")] } }),
    );
    expect(await screen.findByText("No call was timed in these dates.")).toBeTruthy();
  });
});

describe("the period table and who called (D-893 L7)", () => {
  it("shows the server's weeks with spend, newest first, and asks again by month", async () => {
    const monthPath = `/v1/analytics/summary?${Q}&bucket=month`;
    const { calls } = await renderClientPage(
      page,
      routes({ [monthPath]: summary({ bucket: "month", rows: [] }) }),
    );
    const list = await screen.findByRole("list", { name: "Week by week, newest first" });
    const rows = within(list).getAllByRole("listitem");
    expect(words(rows[0]!)).toMatch(/4 calls 4 answered 1 newly interested ₹310 spent$/);
    expect(words(rows[1]!)).toMatch(/^19 – 25 Oct 12 calls 9 answered 3 newly interested ₹1,240.5 spent$/);
    expect(screen.getByText(/16 calls, 13 answered, 4 newly interested, ₹1,550.5 spent/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show as table: Week by week" }));
    const table = screen.getByRole("table", { name: "Calls, answered and newly interested by week, newest first" });
    expect(within(table).getAllByRole("row")[1]!.textContent).toContain("₹310");
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Month" })));
    await waitFor(() => expect(calls.some((call) => call.path === monthPath)).toBe(true));
    expect(await card("Month by month")).toBeTruthy();
  });

  it("draws every bar on one scale, the answered calls inside all of them", async () => {
    await renderClientPage(page, routes());
    const list = await screen.findByRole("list", { name: "Week by week, newest first" });
    const widths = within(list).getAllByRole("listitem").map((row) => [...row.querySelectorAll<HTMLElement>("[style*=width]")].map((bar) => bar.style.width));
    expect(widths[1]).toEqual(["100%", "75%"]);
    expect(parseFloat(widths[0]![0]!)).toBeCloseTo(33.33, 1);
    expect(widths[0]![1]).toBe("100%");
  });

  it("keeps a year of days short until all of them are asked for", async () => {
    const byDay = `/v1/analytics/summary?${Q}&bucket=day`;
    const rows = Array.from({ length: 366 }, (_, i) => ({ ...summary().rows[0]!, from_date: addDays(TODAY, i - 365), to_date: addDays(TODAY, i - 365) }));
    await renderClientPage(page, routes({ [byDay]: summary({ bucket: "day", rows }) }));
    await act(async () => fireEvent.click(await screen.findByRole("radio", { name: "Day" })));
    const list = await screen.findByRole("list", { name: "Day by day, newest first" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Show all 366" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(366);
  });

  it("says spend is for people who can see billing when the server withholds it", async () => {
    const { container } = await renderClientPage(
      page,
      routes({
        [PATHS.summary]: summary({
          spent_inr: null,
          spend_withheld: "no_billing_access",
          rows: summary().rows.map((row) => ({ ...row, spent_inr: null })),
        }),
      }),
    );
    await screen.findByText("Spend is shown to people who can see billing.");
    expect(container.textContent).not.toContain("₹1,240.5");
  });

  it("counts people with repeat calls and links every row: the lead, else the latest call", async () => {
    await renderClientPage(page, routes());
    const people = await card("Called more than once");
    expect(await within(people).findByText("2 people")).toBeTruthy();
    expect(within(people).getByText("with more than one of the 16 calls")).toBeTruthy();
    const list = within(people).getByRole("list", { name: "Called more than once, most calls first" });
    const rows = within(list).getAllByRole("listitem");
    expect(words(rows[0]!)).toMatch(/Ravi Kumar Call-back booked, 26 Oct.* 3 calls 2 answered$/);
    // Every row opens something, so no row reads as a link beside one that is not.
    const opens = (root: HTMLElement) => within(root).getAllByRole("link").map((link) => link.getAttribute("href"));
    const both = ["/c/acme/leads/0192f0aa-0000-7000-8000-00000000000a", "/c/acme/calls/0192f0aa-0000-7000-8000-0000000000c2"];
    expect(opens(list)).toEqual(both);
    fireEvent.click(within(people).getByRole("button", { name: "See everyone" }));
    const table = within(people).getByRole("table", { name: "Calls by person, most calls first" });
    expect(opens(table)).toEqual(both);
    expect(within(table).getByRole("link", { name: "Number ending 07" })).toBeTruthy();
    expect(table.textContent).not.toMatch(/No lead yet|callers? called/);
  });

  it("keeps an operator's view-as session on the row links", async () => {
    window.history.replaceState(null, "", "/c/acme/performance?view=admin");
    await renderClientPage(page, routes());
    const table = await screen.findByRole("list", { name: "Called more than once, most calls first" });
    const hrefs = within(table)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/c/acme/leads/0192f0aa-0000-7000-8000-00000000000a?view=admin",
      "/c/acme/calls/0192f0aa-0000-7000-8000-0000000000c2?view=admin",
    ]);
  });

  it("names a person from the campaign list and says how their last call went, not a flag", async () => {
    const listed = groups({
      groups: [
        { ...groups().groups[1], label: "Lakshmi Devi", number_tail: "59", latest_status: "completed", latest_outcome: "needs_you", latest_business_outcome_label: "Wants a site visit" },
        { ...groups().groups[1], number_tail: "71", latest_call_id: "0192f0aa-0000-7000-8000-0000000000c3" },
      ],
    });
    await renderClientPage(page, routes({ [PATHS.groups]: listed }));
    fireEvent.click(await screen.findByRole("button", { name: "See everyone" }));
    const table = screen.getByRole("table", { name: "Calls by person, most calls first" });
    const [, lakshmi, unknown] = within(table).getAllByRole("row");
    expect(within(lakshmi).getByRole("link", { name: "Lakshmi Devi · ends 59" })).toBeTruthy();
    // "Needs you" asks for a person; the call itself ended with the business's own outcome.
    expect(lakshmi.textContent).toContain("Wants a site visit");
    expect(lakshmi.textContent).not.toContain("Needs you");
    expect(unknown.textContent).toContain("Missed");
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Person",
      "Calls",
      "Answered",
      "Latest call",
      "How it went",
    ]);
  });

  it("never prints a server key where the owner reads an outcome", async () => {
    const byOutcome = `/v1/analytics/durations?${Q}&group_by=outcome&bin_s=30`;
    const keyed = durations();
    await renderClientPage(
      page,
      routes({
        [PATHS.performance]: performance({
          funnel: { calls: 11, connected: 8, qualified: 1 },
          endings: [
            { key: "needs_you", pickup: "answered", calls: 4 },
            { key: "no_answer", pickup: "not_answered", calls: 3 },
            { key: "hung_up_early", pickup: "answered", calls: 2 },
            { key: "call_back_booked", pickup: "answered", calls: 1 },
            { key: "completed", pickup: "answered", calls: 1 },
          ],
        }),
        [byOutcome]: {
          ...keyed,
          group_by: "outcome",
          groups: ["needs_you", "hung_up_early", "answered", "unread"].map((key) => ({ ...keyed.groups[0], key, label: key })),
        },
      }),
    );
    const ended = await card("How calls ended");
    await within(ended).findByText("Call-back booked");
    expect(ended.textContent).toContain("No answer");
    const length = await card("Call length");
    await act(async () => fireEvent.click(within(length).getByRole("radio", { name: "Outcome" })));
    await screen.findByRole("rowheader", { name: "Hung up early" });
    const table = screen.getByRole("table", { name: "Call length" });
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual([
      "Needs you",
      "Hung up early",
      // Not "Answered", which on this page counts every call somebody picked up.
      "Nothing more to do",
      "Not recorded",
    ]);
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Outcome",
      "Usual length",
      "9 in 10 end within",
      "Calls",
    ]);
    for (const shown of [ended, table, length]) {
      expect(shown.textContent).not.toMatch(/[a-z]+_[a-z_]+|\bunread\b|\bcompleted\b/);
    }
  });

  it("says nobody called twice rather than showing an empty table", async () => {
    await renderClientPage(
      page,
      routes({ [PATHS.groups]: groups({ repeat_groups: 0, groups_total: 0, groups: [] }) }),
    );
    expect(await screen.findByText("Nobody had more than one call in this period.")).toBeTruthy();
    expect(screen.queryByText(/0 people/)).toBeNull();
    expect(screen.queryByRole("button", { name: "See everyone" })).toBeNull();
    // The way to see everybody else stays.
    expect(screen.getByRole("switch", { name: "Only people with more than one call" })).toBeTruthy();
  });
});

describe("who was on the call", () => {
  it("counts one agent as one agent", async () => {
    const byAgent = PATHS.groups.replace("by=caller&min_calls=2", "by=agent&min_calls=1");
    await renderClientPage(
      page,
      routes({
        [byAgent]: groups({ by: "agent", calls: 9, groups_total: 1, groups: [{ ...groups().groups[0]!, key: "a1", label: "Reception" }] }),
      }),
    );
    const by = await screen.findByRole("radiogroup", { name: "Count by" });
    fireEvent.click(within(by).getByRole("radio", { name: "Agent" }));
    const byAgents = await card("Calls by agent");
    expect(await within(byAgents).findByText("1 agent")).toBeTruthy();
    expect(within(byAgents).getByText("across 9 calls")).toBeTruthy();
  });

  it("does not call everyone repeat callers once the switch is off", async () => {
    const everyone = PATHS.groups.replace("min_calls=2", "min_calls=1");
    await renderClientPage(page, routes({ [everyone]: groups({ min_calls: 1, groups_total: 11 }) }));
    await act(async () => fireEvent.click(await screen.findByRole("switch", { name: "Only people with more than one call" })));
    const all = await card("Everyone on a call");
    expect(await within(all).findByText("11 people")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Called more than once" })).toBeNull();
  });
});

describe("a refresh of the figures that fails", () => {
  it("keeps the stats band and the reply speed on screen under their notices", async () => {
    const table: Record<string, unknown> = routes();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await renderClientPage(page, table, "acme", client);
    expect(await screen.findByRole("region", { name: "This period at a glance" })).toBeTruthy();
    expect(await screen.findByText("9 calls timed")).toBeTruthy();

    table[PATHS.stats] = problem(503, { title: "Service unavailable" });
    table[REPLY_SPEED_PATH] = problem(503, { title: "Service unavailable" });
    await act(async () => {
      await client.refetchQueries();
    });

    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole("region", { name: "This period at a glance" })).toBeTruthy();
    expect(screen.getByText("9 calls timed")).toBeTruthy();
  });
});

describe("the business's own words that cannot be read", () => {
  it("draws the panels in the general words, and asks a few times, never without end", async () => {
    const { calls } = await renderClientPage(page, routes({ "/v1/business-copy": problem(503) }));
    expect(await screen.findByRole("region", { name: "This period at a glance" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "How calls ended" })).toBeTruthy();
    const asked = () => calls.filter((call) => call.path === "/v1/business-copy").length;
    const settled = asked();
    await act(() => new Promise((done) => setTimeout(done, 600)));
    expect(asked() - settled).toBeLessThanOrEqual(1);
    expect(screen.getByRole("heading", { name: "How calls ended" })).toBeTruthy();
  });
});

describe("a list that did not load", () => {
  it("names itself, beside its way back", async () => {
    await renderClientPage(page, routes({ [PATHS.summary]: problem(503), [PATHS.groups]: problem(503) }));
    for (const what of ["Your totals did not load.", "The list of who called did not load."]) {
      const notice = (await screen.findByText(what)).closest("[role=alert]") as HTMLElement;
      expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
    }
  });
});

describe("what the page is narrowed to", () => {
  it("stays in sight over closed filters, each with its way out", async () => {
    const answers = routes({ "/v1/agents": [], "/v1/campaigns": [], "/v1/inbound-lines": { lines: [] } });
    // The same figures for the narrowed reads.
    const narrowed = Object.fromEntries(
      Object.entries(answers).map(([path, answer]) => [path.replace("test_calls=false", "test_calls=false&direction=inbound"), answer]),
    );
    const { calls } = await renderClientPage(page, { ...narrowed, ...answers });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Which way" }), { target: { value: "inbound" } });
    });
    fireEvent.click(screen.getByRole("button", { name: "Filters, 1 on" }));
    expect(screen.queryByRole("combobox", { name: "Which way" })).toBeNull();
    await waitFor(() => expect(calls.some((call) => call.path.includes("direction=inbound"))).toBe(true));
    // Every card the filter does not reach says so, and the ones it does say nothing.
    const marked = screen.getAllByText("Not filtered").map((mark) => mark.closest("section")?.getAttribute("aria-label"));
    expect(marked).toEqual(["How calls ended", "Reply speed", "Goals and mistakes"]);
    expect(within(await card("Calls, answered and interested")).getByText("Every call, not filtered")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove: Incoming" })));
    expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
    expect(screen.queryByText("Not filtered")).toBeNull();
    expect(screen.queryByText("Every call, not filtered")).toBeNull();
  });
});

describe("goals and mistakes", () => {
  const WEEKS = "/v1/analytics/quality-weeks?weeks=8";
  const week = (from_date: string, to_date: string, over: object = {}) => ({
    from_date, to_date, calls_read: 0, judged: 0, goal_reached: 0, calls_not_known: 0, calls_with_mistakes: 0, ...over,
  });
  const read = (goal_set: boolean, over: object = {}) => ({
    goal_set,
    gap_agents: [],
    weeks: [week("2026-10-19", "2026-10-25", { calls_read: 8, calls_not_known: 2, calls_with_mistakes: 6, ...over }), week("2026-10-26", "2026-10-28", { calls_read: 2, calls_with_mistakes: 2 })],
  });

  it("says which weeks it counts, which are not the page's dates, and adds them up", async () => {
    await renderClientPage(page, routes({ [WEEKS]: read(true, { judged: 5, goal_reached: 3 }) }));
    const goals = await card("Goals and mistakes");
    expect(await within(goals).findByText("The last 2 weeks, 19 Oct – 28 Oct 2026")).toBeTruthy();
    expect(within(goals).getAllByRole("listitem").map(words)).toEqual([
      "10calls read",
      "3 of 5reached the goal",
      "2could not answer something",
      "8had a mistake",
    ]);
    expect(within(goals).getByRole("link", { name: "See what to fix" }).getAttribute("href")).toBe("/c/acme/improve");
    fireEvent.click(within(goals).getByRole("button", { name: "Show as table: Goals and mistakes" }));
    expect(within(goals).getAllByRole("row")[2]!.textContent).toContain("3 of 5 (60%)");
  });

  it("says no goal is set only when none is", async () => {
    await renderClientPage(page, routes({ [WEEKS]: read(false) }));
    expect(await screen.findByText("No goal set")).toBeTruthy();
  });

  it("does not say so of a campaign whose goal no call has answered yet", async () => {
    await renderClientPage(page, routes({ [WEEKS]: read(true) }));
    expect(await screen.findByText("Not clear yet")).toBeTruthy();
    expect(screen.queryByText("No goal set")).toBeNull();
  });

  it("offers Improve only to a person it opens for", async () => {
    await renderClientPage(page, routes({ "/v1/me": { ...ME, permissions: ["calls:read"] }, [WEEKS]: read(true) }));
    await screen.findByText("Not clear yet");
    expect(screen.queryByRole("link", { name: "See what to fix" })).toBeNull();
  });
});

describe("what the page asks for before its code is there", () => {
  it("is what the page then asks for itself, but for the count on Improve's tab", async () => {
    const { calls } = await renderClientPage(page, routes());
    const early = PAGE_READS["/performance"]!.filter((path) => path !== "/v1/improve/needs-you");
    await waitFor(() => expect(early.filter((path) => !calls.some((call) => call.path === path))).toEqual([]));
  });
});
