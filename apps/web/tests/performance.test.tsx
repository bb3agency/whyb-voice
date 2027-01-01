import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import PerformancePage from "@/app/c/[slug]/performance/page";
import { PerformanceFilters } from "@/app/c/[slug]/performance/Filters";
import { clampRange } from "@/app/c/[slug]/performance/PerformanceScreen";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import type { CallGroups, Durations, Heatmap, Stats, Summary, Timeline } from "@/lib/api/analytics";
import type { Me } from "@/lib/api/client";
import type { Performance } from "@/lib/api/performance";
import { useClientSession } from "@/lib/api/session";

import { REPLY_SPEED_FIXTURE, languageSpeed } from "./fixtures/proof";
import { ownWordsRead, problem, renderClientPage, stillLoading } from "./harness";
import { everyRowOpen } from "./rows";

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
    outcomes: { appointment_booked: 14, no_answer: 8, enquiry: 29 },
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

everyRowOpen();

/** The test-call switch, behind Filters. */
async function testCallSwitch(): Promise<HTMLInputElement> {
  const filters = await screen.findByRole("button", { name: /^Filters/ });
  if (filters.getAttribute("aria-expanded") === "false") fireEvent.click(filters);
  return screen.getByRole<HTMLInputElement>("switch", { name: "Include test calls" });
}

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

  it("draws the funnel and the outcomes for the chosen range", async () => {
    await renderClientPage(page, routes());
    const funnel = await screen.findByRole("table", { name: "Calls to leads" });
    expect(funnel.textContent).toContain("51");
    expect(funnel.textContent).toContain("14");
    const outcomes = await screen.findByRole("table", { name: "How calls ended" });
    expect(outcomes.textContent).toContain("Appointment booked");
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
    // …and so does "Who was on the call" (L3-16): one switch, every panel.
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
    expect((await screen.findByRole("table", { name: "How calls ended" })).textContent).toContain("Appointment booked");
    const toggle = await testCallSwitch();
    await act(async () => fireEvent.click(toggle));
    await waitFor(() => expect(screen.queryByRole("table", { name: "How calls ended" })).toBeNull());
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
    const { container } = await renderClientPage(page, routes());
    expect(await screen.findByRole("heading", { name: "Reply speed" })).toBeTruthy();
    expect((await screen.findByText("9 calls timed")).parentElement?.textContent).toContain("1.4 s");
    expect(screen.getAllByText("1.4 s").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Too few calls").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("Telugu: 1.3 s");
    expect(container.textContent).toContain("Hindi: 1.7 s");
    // One mark for nothing to measure, in the figures and in the table.
    expect(screen.queryByText("Not measured")).toBeNull();
    expect(screen.getByText("Too few calls").parentElement?.textContent).toContain("—");
    expect(container.textContent).not.toMatch(/\b0\.0 s\b/);
  });

  it("shows an empty state when there were no calls in the dates", async () => {
    await renderClientPage(
      page,
      routes({ [REPLY_SPEED_PATH]: { ...REPLY_SPEED, weeks: REPLY_SPEED.weeks.slice(0, 3), whole: [languageSpeed("all")] } }),
    );
    expect(await screen.findByText("No calls in these dates.")).toBeTruthy();
  });
});

describe("the period table and who called (D-893 L7)", () => {
  it("shows the server's weeks with spend, newest first, and asks again by month", async () => {
    const monthPath = `/v1/analytics/summary?${Q}&bucket=month`;
    const { calls } = await renderClientPage(
      page,
      routes({ [monthPath]: summary({ bucket: "month", rows: [] }) }),
    );
    const table = await screen.findByRole("table", { name: /by week, newest first/ });
    const rows = within(table).getAllByRole("row");
    // The header, then the newest week first.
    expect(rows[1].textContent).toContain("₹310");
    expect(table.textContent).toContain("₹1,240.5");
    expect(screen.getByText(/16 calls, 13 answered, 4 new leads, ₹1,550.5 spent/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: "Month" })));
    await waitFor(() => expect(calls.some((call) => call.path === monthPath)).toBe(true));
  });

  it("keeps the capitals of a business's own word inside a sentence (D-1334)", async () => {
    await renderClientPage(page, routes({ "/v1/own-words": ownWordsRead({ person: "NRI guest", people: "NRI guests" }) }));
    expect(await screen.findByText(/16 calls, 13 answered, 4 interested NRI guests/)).toBeTruthy();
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
    await screen.findByText("16 calls. 2 people had more than one call.");
    const table = screen.getByRole("table", { name: "Calls by person, most calls first" });
    const people = within(table).getAllByRole("row").slice(1);
    // Every row opens something, so no row reads as a link beside one that is not.
    expect(people.map((row) => within(row).queryByRole("link")?.getAttribute("href"))).toEqual([
      "/c/acme/leads/0192f0aa-0000-7000-8000-00000000000a",
      "/c/acme/calls/0192f0aa-0000-7000-8000-0000000000c2",
    ]);
    expect(within(table).getByRole("link", { name: "Number ending 07" })).toBeTruthy();
    expect(table.textContent).not.toMatch(/No lead yet|callers? called/);
  });

  it("keeps an operator's view-as session on the row links", async () => {
    window.history.replaceState(null, "", "/c/acme/performance?view=admin");
    await renderClientPage(page, routes());
    const table = await screen.findByRole("table", { name: "Calls by person, most calls first" });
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
    const table = await screen.findByRole("table", { name: "Calls by person, most calls first" });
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
        [PATHS.performance]: performance({ outcomes: { needs_you: 4, hung_up_early: 2, call_back_booked: 1, no_answer: 3, completed: 1 } }),
        [byOutcome]: {
          ...keyed,
          group_by: "outcome",
          groups: ["needs_you", "hung_up_early", "answered", "unread"].map((key) => ({ ...keyed.groups[0], key, label: key })),
        },
      }),
    );
    const ended = await screen.findByRole("table", { name: "How calls ended" });
    expect(ended.textContent).toContain("Call-back booked");
    expect(ended.textContent).toContain("No answer");
    const length = screen.getByRole("heading", { name: "Call length" }).closest("section") as HTMLElement;
    await act(async () => fireEvent.click(within(length).getByRole("radio", { name: "Outcome" })));
    await screen.findByRole("rowheader", { name: "Hung up early" });
    const table = screen.getByRole("table", { name: "Call length" });
    expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual([
      "Needs you",
      "Hung up early",
      "Answered",
      "Not recorded",
    ]);
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Outcome",
      "Typical length",
      "Most calls under",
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
    // Once: the line that counts the calls says it, and no empty table stands under it.
    expect((await screen.findByText(/Nobody had more than one call in this period\./)).textContent).toMatch(/^\d+ calls?\. Nobody/);
    expect(screen.queryByText(/0 people/)).toBeNull();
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
    expect(await screen.findByText("9 calls across 1 agent.")).toBeTruthy();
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
    expect(screen.getByRole("heading", { name: /^Calls to / })).toBeTruthy();
    const asked = () => calls.filter((call) => call.path === "/v1/business-copy").length;
    const settled = asked();
    await act(() => new Promise((done) => setTimeout(done, 600)));
    expect(asked() - settled).toBeLessThanOrEqual(1);
    expect(screen.getByRole("heading", { name: /^Calls to / })).toBeTruthy();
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
    // The two rows the filter does not reach say so.
    expect(screen.getAllByText("Not filtered")).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove: Incoming" })));
    expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
    expect(screen.queryByText("Not filtered")).toBeNull();
  });
});
