import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ImprovePage from "@/app/c/[slug]/improve/page";
import { namesWords } from "@/components/improve/account/shared";
import type { AccountImprove, NeedsYou } from "@/lib/api/accountImprove";
import type { Me } from "@/lib/api/client";
import { PAGE_READS } from "@/lib/api/earlyScript";
import { clientNavigation } from "@/lib/clientNav";

import { expectNoA11yViolations } from "./a11y";
import {
  CALLER_QUESTION,
  EMPTY_ACCOUNT_IMPROVE,
  FIX_DETAIL,
  FULL_ACCOUNT_IMPROVE,
  NEEDS_YOU,
  WEEKLY_SUMMARY,
} from "./fixtures/accountImprove";
import { FIXTURE_CAMPAIGN_ID, campaignPage, detailRoutes, progressFixture } from "./campaignFixtures";
import { problem, renderClientPage, stillLoading, type ApiCall, type Routes } from "./harness";

/**
 * The account's Improve page (D-1417): what needs the owner, what Pip fixed with the calls before and
 * since, what works best only when the calls say so, and what was checked.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "leads:read", "leads:dispatch", "calls:place", "kb:write", "billing:read", "calls:read", "org:manage"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const IMPROVE = "/v1/improve";
const NEEDS = "/v1/improve/needs-you";
const WEEKS = "/v1/improve/weekly-summaries?limit=2";
const QUESTIONS = "/v1/teach/questions";
const FIX = "/v1/improve/fixes/moved_on_unconfirmed";

const nobody: NeedsYou = { cards: [], shown: 3 };
const only = (...kinds: NeedsYou["cards"][number]["kind"][]): NeedsYou => ({
  shown: 3,
  cards: NEEDS_YOU.cards.filter((card) => kinds.includes(card.kind)),
});

function page(over: Partial<AccountImprove> = {}, extra: Routes = {}) {
  return renderClientPage(<ImprovePage params={Promise.resolve({ slug: "acme" })} />, {
    "/v1/me": OWNER,
    [IMPROVE]: { ...EMPTY_ACCOUNT_IMPROVE, ...over },
    [NEEDS]: nobody,
    [WEEKS]: [],
    [QUESTIONS]: { items: [], open_count: 0 },
    ...extra,
  });
}

const sent = (calls: ApiCall[]): unknown => JSON.parse(String(calls.find((call) => call.method === "POST")?.body ?? "null"));
const needsYou = async () => within(await screen.findByRole("region", { name: "Needs you" }));
const chip = (name: RegExp) => screen.findByRole("button", { name });
async function opened(name: RegExp) {
  fireEvent.click(await chip(name));
  return within(await screen.findByRole("dialog"));
}

describe("the sidebar", () => {
  it("has Improve once, as a tab of Performance", () => {
    const groups = clientNavigation("acme");
    const holding = groups.filter((group) => group.items.some((item) => item.href === "/c/acme/improve"));
    expect(holding.map((group) => group.heading)).toEqual(["Performance"]);
  });
});

describe("Needs you", () => {
  it("says nothing needs them, in one line", async () => {
    await page();
    expect(await screen.findByText("Nothing needs you now.")).toBeTruthy();
  });

  it("shows the first few cards, and the rest behind how many more there are", async () => {
    await page({}, { [NEEDS]: NEEDS_YOU });
    const needs = await needsYou();
    expect((await needs.findAllByRole("heading", { level: 3 })).map((h) => h.textContent)).toEqual([
      "3 leads are ready",
      "Asked on 6 calls",
      "2 call-backs promised",
    ]);
    fireEvent.click(needs.getByRole("button", { name: "3 more" }));
    expect(needs.getAllByRole("heading", { level: 3 })).toHaveLength(6);
  });

  it("gives each card the one button that does what it says", async () => {
    await page({}, { [NEEDS]: { ...NEEDS_YOU, shown: 6 } });
    const needs = await needsYou();
    expect((await needs.findByRole("link", { name: /^Call them/ })).getAttribute("href")).toBe("/c/acme/leads?status=hot&waiting=true");
    expect(needs.getByText("Ramesh, Lakshmi and Kiran")).toBeTruthy();
    expect(needs.getByRole("link", { name: /^See them/ }).getAttribute("href")).toBe("/c/acme/callbacks");
    expect(needs.getByText(/^Next one at /)).toBeTruthy();
    expect(needs.getByRole("link", { name: "Check it: Renewals" }).getAttribute("href")).toBe("/c/acme/campaigns/camp-other?tab=script");
    expect(needs.getByRole("button", { name: "Turn on Pip" })).toBeTruthy();
    expect(needs.getByText("+91 80000 00001: 10 of 100 last week, 150 of 300 before")).toBeTruthy();
    expect(needs.getByRole("link", { name: /^Open your numbers/ }).getAttribute("href")).toBe("/c/acme/phone-number");
  });

  it("offers to see them, not to call them, to a role that places no calls", async () => {
    const viewer = { ...OWNER, permissions: ["leads:read"] };
    await page({}, { "/v1/me": viewer, [NEEDS]: only("ready") });
    expect((await needsYou()).queryByRole("link", { name: /^Call them/ })).toBeNull();
    expect(await screen.findByRole("link", { name: /^See them/ })).toBeTruthy();
  });

  it("calls a stage the business named by its own name, never a goal reached", async () => {
    const [ready] = NEEDS_YOU.cards;
    await page({}, { [NEEDS]: { shown: 3, cards: [{ ...ready!, people: 1, stage: "App installed", names: ["Ramesh"] }] } });
    expect(await screen.findByRole("heading", { name: "1 lead at App installed" })).toBeTruthy();
    expect(screen.queryByText(/reached the goal/)).toBeNull();
  });

  it("says a promised call-back is late once its time has passed", async () => {
    const late = NEEDS_YOU.cards.find((card) => card.kind === "callbacks")!;
    await page({}, { [NEEDS]: { shown: 3, cards: [{ ...late, people: 1, now: true }] } });
    expect(await screen.findByText(/^Due since /)).toBeTruthy();
  });

  it("answers the question right there, and closes once it is saved", async () => {
    let open = [CALLER_QUESTION];
    const { calls } = await page(
      {},
      {
        [NEEDS]: only("question"),
        [QUESTIONS]: () => ({ items: open, open_count: open.length }),
        "POST /v1/teach/questions/delivery/answer": () => {
          open = [];
          return { key: "delivery", facts_added: 1, dismissed_at: null };
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Answer: Do you deliver to Guntur?" }));
    const box = within(await screen.findByRole("dialog", { name: "Answer once for everyone" }));
    fireEvent.change(await box.findByRole("textbox"), { target: { value: "Yes, within two days." } });
    fireEvent.click(box.getByRole("button", { name: "Save answer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(calls)).toEqual({ answer: "Yes, within two days." });
  });

  it("says its own read failed, and the rest of the page stands", async () => {
    await page(FULL_ACCOUNT_IMPROVE, { [NEEDS]: problem(500, { title: "Something went wrong" }) });
    expect((await screen.findByRole("alert")).textContent).toContain("What needs you did not load.");
    expect(await screen.findByRole("region", { name: "Pip fixed these for you" })).toBeTruthy();
  });
});

describe("the names on a card", () => {
  it("names the ones it has and counts the rest", () => {
    expect(namesWords(["Ramesh"], 1)).toBe("Ramesh");
    expect(namesWords(["Ramesh", "Lakshmi"], 2)).toBe("Ramesh and Lakshmi");
    expect(namesWords(["Ramesh", "Lakshmi"], 6)).toBe("Ramesh, Lakshmi and 4 more");
  });
});

describe("Pip fixed these for you", () => {
  const fixes = async () => within(await screen.findByRole("region", { name: "Pip fixed these for you" }));

  it("says each in counted calls, and ticks only the one that held", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const cards = (await fixes()).getAllByRole("listitem").map((card) => card.textContent);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toContain("12 of 30");
    expect(cards[0]).toContain("0 of 18");
    expect(cards[1]).toContain("1 of 18");
    expect(cards[1]).toContain("Heard again. Pip is working on it.");
    expect(cards[2]).toContain("No calls yet to check it on");
    expect(cards.join("")).not.toContain("%");
  });

  it("keeps what Pip changed with no mistake behind it, each opening where it is put back", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const section = await fixes();
    fireEvent.click(section.getByRole("button", { name: "See all 5" }));
    expect(section.getByText("10am to 1pm")).toBeTruthy();
    expect(section.getByRole("link", { name: /Set the best calling hours/ }).getAttribute("href")).toBe("/c/acme/campaigns/camp-best?tab=improve");
    expect(section.getByRole("link", { name: /Added the call notices/ }).getAttribute("href")).toBe("/c/acme/inbound/line-1#line-script");
  });

  it("is not there when Pip changed nothing", async () => {
    await page({ compare: FULL_ACCOUNT_IMPROVE.compare });
    expect(await screen.findByRole("region", { name: "What works best" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Pip fixed these for you" })).toBeNull();
  });

  async function openFix(detail = FIX_DETAIL, extra: Routes = {}) {
    const view = await page(FULL_ACCOUNT_IMPROVE, { [FIX]: detail, ...extra });
    fireEvent.click(await screen.findByRole("button", { name: "Open: Moved on too fast" }));
    return { ...view, sheet: within(await screen.findByRole("dialog", { name: "Moved on too fast" })) };
  }

  it("opens on what it used to say, what it says now, where, and its calls", async () => {
    const { sheet } = await openFix();
    expect((await sheet.findByText("Great. Now open the app and sign in.")).tagName).toBe("DEL");
    expect(sheet.getByText("Take your time. Tell me once the icon is on your screen.")).toBeTruthy();
    expect(sheet.getByText("January health camp, Step 2 · Sign in")).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Hear the 2 calls" }));
    expect(sheet.getByRole("link", { name: /Ramesh/ }).getAttribute("href")).toBe("/c/acme/calls/call-1");
    expect(sheet.getByRole("link", { name: /A caller/ })).toBeTruthy();
  });

  it("puts back only that fix, and says which others go with it", async () => {
    const [place] = FIX_DETAIL.places;
    const shared = { ...FIX_DETAIL, places: [{ ...place!, put_back: { expects: "version-9", also: ["Used hard words"] } }] };
    const { sheet, calls } = await openFix(shared, {
      [`POST ${FIX}/put-back`]: { place: "campaign", place_id: "camp-best" },
    });
    fireEvent.click(await sheet.findByRole("button", { name: "Put it back" }));
    const ask = within(await screen.findByRole("dialog", { name: "Put it back in January health camp?" }));
    expect(ask.getByText(/Everything changed since stays/)).toBeTruthy();
    expect(ask.getByText("This goes back too: Used hard words.")).toBeTruthy();
    fireEvent.click(ask.getByRole("button", { name: "Put it back" }));
    await waitFor(() => expect(sent(calls)).toEqual({ place: "campaign", place_id: "camp-best", expects: "version-9" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers the earlier versions where it cannot be put back on its own, and no lines it does not know", async () => {
    const [place] = FIX_DETAIL.places;
    const { sheet } = await openFix({ ...FIX_DETAIL, places: [{ ...place!, lines: [], put_back: null }] });
    expect((await sheet.findByRole("link", { name: "Open its earlier versions" })).getAttribute("href")).toBe("/c/acme/campaigns/camp-best?tab=script");
    expect(sheet.queryByText("It used to say")).toBeNull();
    expect(sheet.queryByRole("button", { name: "Put it back" })).toBeNull();
  });

  it("offers no put-back to a role that may not", async () => {
    const [place] = FIX_DETAIL.places;
    const { sheet } = await openFix({ ...FIX_DETAIL, places: [{ ...place!, may_put_back: false }] });
    expect(await sheet.findByText("It used to say")).toBeTruthy();
    expect(sheet.queryByRole("button", { name: "Put it back" })).toBeNull();
  });
});

describe("What works best", () => {
  it("names the best in counts and carries its opening line over", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const best = within(await screen.findByRole("region", { name: "What works best" }));
    expect(best.getByText("20 of 40 calls reached the goal. Renewals: 3 of 30. ₹10 each.")).toBeTruthy();
    fireEvent.click(best.getByRole("button", { name: "Use its opening line" }));
    const sheet = within(await screen.findByRole("dialog", { name: "What January health camp does differently" }));
    expect(sheet.getByText("10am to 1pm")).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Use its opening line" })).toBeTruthy();
    expect(sheet.getByRole("link", { name: "Change the calling hours on Renewals" })).toBeTruthy();
  });

  it("names none while the calls do not say which", async () => {
    await page({ ...FULL_ACCOUNT_IMPROVE, compare: { ...FULL_ACCOUNT_IMPROVE.compare, best_id: null, best_state: "too_few", differences: [] } });
    const sheet = await opened(/^Best campaign, waiting for more calls/);
    expect(screen.queryByRole("region", { name: "What works best" })).toBeNull();
    expect(sheet.getByText("The best one is named once two have 20 answered calls each.")).toBeTruthy();
  });

  it("leaves rupees out for a role that may not see money", async () => {
    const compare = {
      ...FULL_ACCOUNT_IMPROVE.compare,
      total_spend_inr: null,
      total_cost_per_goal_inr: null,
      holders: FULL_ACCOUNT_IMPROVE.compare.holders.map((h) => ({ ...h, spend_inr: null, cost_per_goal_inr: null })),
    };
    const { container } = await page({ ...FULL_ACCOUNT_IMPROVE, compare });
    expect(await screen.findByText("20 of 40 calls reached the goal. Renewals: 3 of 30.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Cost per result/ })).toBeNull();
    expect(container.textContent).not.toContain("₹");
  });
});

describe("what was checked", () => {
  const clean: Partial<AccountImprove> = {
    numbers: { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [{ ...FULL_ACCOUNT_IMPROVE.numbers.numbers[0]!, recent_answered: 50, dropped: false }] },
    mistakes: { checked: true, items: [] },
    contacts: { ...EMPTY_ACCOUNT_IMPROVE.contacts, on_lists: 40 },
  };

  it("ticks only what was checked and is fine", async () => {
    await page(clean, { [WEEKS]: [WEEKLY_SUMMARY] });
    const fine = within(await screen.findByRole("region", { name: "Checked and fine" }));
    await waitFor(() => expect(fine.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "1 number, fine",
      "Contact lists, fine",
      "Last week, fine",
      "Mistakes, fine",
      "Questions, fine",
    ]));
  });

  it("says what is waiting or found beside them, and is then not called fine", async () => {
    await page(FULL_ACCOUNT_IMPROVE, { [WEEKS]: [WEEKLY_SUMMARY], [QUESTIONS]: { items: [CALLER_QUESTION], open_count: 1 } });
    const checked = within(await screen.findByRole("region", { name: "Also checked" }));
    await waitFor(() => expect(checked.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "2 numbers, something to read",
      "Contact lists, something to read",
      "Last week, fine",
      "1 mistake, something to read",
      "1 question, something to read",
      "All campaigns and lines",
      "Cost per result",
    ]));
  });

  it("is not fine while a number has too few calls to compare", async () => {
    const [, few] = FULL_ACCOUNT_IMPROVE.numbers.numbers;
    await page({ numbers: { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [few!] } });
    const sheet = await opened(/^1 number, waiting for more calls/);
    expect(sheet.getByText("Last week 5 of 12, the four weeks before 16 of 40")).toBeTruthy();
    expect(sheet.getByText("Compared after 30 calls in a week and 60 in the four before")).toBeTruthy();
  });

  it("says nothing of questions and mistakes while no call was read", async () => {
    await page({ contacts: clean.contacts! });
    expect(await chip(/^Contact lists, fine/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(Questions|Mistakes)/ })).toBeNull();
  });

  it("keeps the mistakes being worked on, with who has each", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const sheet = await opened(/^1 mistake/);
    expect(sheet.getByText("7 calls on 3 campaigns and lines. Pip is working on it.")).toBeTruthy();
    expect(sheet.getByRole("link", { name: /Asha's settings/ }).getAttribute("href")).toBe("/c/acme/agents/agent-1");
    expect(sheet.getByRole("link", { name: /Company training/ }).getAttribute("href")).toBe("/c/acme/knowledge?tab=training");
  });

  it("keeps every campaign's and line's own counts, and leaves out what has none", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const sheet = await opened(/^All campaigns and lines/);
    const [best, , desk] = within(sheet.getByRole("list")).getAllByRole("listitem");
    for (const count of ["40 of 80", "20 of 40", "12 of 40", "4 of 40"]) expect(best!.textContent).toContain(count);
    expect(desk!.textContent).toContain("Reached the goal0 of 25");
    expect(desk!.textContent).not.toMatch(/Picked up|steps still to come|—/);
    expect(within(best!).getByRole("link").getAttribute("href")).toBe("/c/acme/campaigns/camp-best?tab=improve");
  });

  it("keeps what each result cost, cheapest first", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const sheet = await opened(/^Cost per result/);
    const rows = within(sheet.getByRole("list", { name: "Cost per result" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "January health camp₹10 each for 20",
      "Renewals₹50 each for 3",
      "Front desk₹40 spent, no goal yet",
    ]);
  });

  it("still says what was spent while no call has reached the goal", async () => {
    const holders = FULL_ACCOUNT_IMPROVE.compare.holders.map((h) => ({ ...h, goals: 0, cost_per_goal_inr: null }));
    const none = { ...FULL_ACCOUNT_IMPROVE.compare, holders, best_id: null, best_state: "too_close" as const, total_goals: 0, total_cost_per_goal_inr: null };
    await page({ ...FULL_ACCOUNT_IMPROVE, compare: { ...none, total_spend_inr: "390.00" } });
    const sheet = await opened(/^Cost per result/);
    expect(sheet.getByText(/spent, no goal reached yet, last 30 days/).textContent).toContain("₹390");
  });

  it("keeps the contact lists' counts out of everybody on them", async () => {
    await page(FULL_ACCOUNT_IMPROVE);
    const sheet = await opened(/^Contact lists/);
    for (const count of ["3 of 120", "5 of 120", "2 of 120"]) expect(sheet.getByText(count)).toBeTruthy();
  });
});

describe("the weekly note", () => {
  const earlier = { ...WEEKLY_SUMMARY, id: "sum-0", week_start: "2026-11-09", paragraph: "A quieter week.", last_week: false };

  it("is last week's, with the past ones behind a button", async () => {
    await page({ compare: FULL_ACCOUNT_IMPROVE.compare }, {
      [WEEKS]: [WEEKLY_SUMMARY, earlier],
      "/v1/improve/weekly-summaries?limit=26": [WEEKLY_SUMMARY, earlier],
    });
    const sheet = await opened(/^Last week, fine/);
    expect(sheet.getByText(WEEKLY_SUMMARY.paragraph)).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Past weeks" }));
    expect(within(await sheet.findByRole("list", { name: "Past weeks" })).getByText("A quieter week.")).toBeTruthy();
  });

  it("is never called last week when the newest one is older", async () => {
    await page({ compare: FULL_ACCOUNT_IMPROVE.compare }, { [WEEKS]: [earlier] });
    expect(await chip(/^Past weeks/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Last week/ })).toBeNull();
  });
});

describe("the page", () => {
  it("passes axe with every section, and with a fix open", async () => {
    const { calls, container } = await page(FULL_ACCOUNT_IMPROVE, {
      [NEEDS]: NEEDS_YOU,
      [WEEKS]: [WEEKLY_SUMMARY],
      [QUESTIONS]: { items: [CALLER_QUESTION], open_count: 1 },
      [FIX]: FIX_DETAIL,
    });
    expect(await chip(/^Last week/)).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Needs you",
      "Pip fixed these for you",
      "What works best",
      "Also checked",
    ]);
    expect(calls.filter((call) => call.path === IMPROVE)).toHaveLength(1);
    await expectNoA11yViolations(container, "ImprovePage");
    fireEvent.click(screen.getByRole("button", { name: "Open: Moved on too fast" }));
    expect(await screen.findByText("It used to say")).toBeTruthy();
    await expectNoA11yViolations(document.body, "ImprovePage, a fix open");
  });

  it("says when it starts for an account with no calls", async () => {
    await page();
    expect(await screen.findByText("What Pip fixes and what works best show here after your first calls.")).toBeTruthy();
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("says it is reading, never that there is nothing", async () => {
    await page({}, { [IMPROVE]: stillLoading(), [NEEDS]: stillLoading() });
    expect(await screen.findByText("Looking for what needs you")).toBeTruthy();
    expect(screen.queryByText("Nothing needs you now.")).toBeNull();
  });

  it("says the shared read failed once, keeps what needs them, and offers Try again", async () => {
    await page({}, { [IMPROVE]: problem(500, { title: "Something went wrong" }), [NEEDS]: only("ready") });
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain("Your fixes and figures did not load.");
    expect(within(alerts[0]!).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "3 leads are ready" })).toBeTruthy();
  });

  it("is refused to a role that may not read how campaigns do", async () => {
    await page({}, { "/v1/me": { ...OWNER, permissions: [] } });
    expect(await screen.findByText("Your role cannot see how your campaigns are doing.")).toBeTruthy();
  });
});

describe("the links down", () => {
  it("open a campaign on its Improve tab", async () => {
    window.history.pushState({}, "", `/c/acme/campaigns/${FIXTURE_CAMPAIGN_ID}?tab=improve`);
    await renderClientPage(campaignPage(), {
      "/v1/me": OWNER,
      ...detailRoutes(),
      [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}`]: progressFixture(),
      [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/launch-check`]: { ready: true, blockers: [] },
    });
    const tab = await screen.findByRole("tab", { name: "Improve" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });
});

describe("what the page asks for before its code is there", () => {
  it("is what the page then asks for itself, each of them", async () => {
    const { calls } = await page(FULL_ACCOUNT_IMPROVE);
    await waitFor(() => expect(PAGE_READS["/improve"]!.filter((path) => !calls.some((call) => call.path === path))).toEqual([]));
  });
});
