import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ImprovePage from "@/app/c/[slug]/improve/page";
import { CompareCard } from "@/components/improve/account/CompareCard";
import { ContactHealthCard } from "@/components/improve/account/ContactHealthCard";
import { CostPerResultCard } from "@/components/improve/account/CostPerResultCard";
import { FollowUpsCard } from "@/components/improve/account/FollowUpsCard";
import { KnowledgeGapsCard } from "@/components/improve/account/KnowledgeGapsCard";
import { MistakePatternsCard } from "@/components/improve/account/MistakePatternsCard";
import { NumberHealthCard } from "@/components/improve/account/NumberHealthCard";
import { PipFixesCard, fixesSaid } from "@/components/improve/account/PipFixesCard";
import { WeeklySummaryCard } from "@/components/improve/account/WeeklySummaryCard";
import type { AccountImprove } from "@/lib/api/accountImprove";
import type { Me } from "@/lib/api/client";
import { clientNavigation } from "@/lib/clientNav";

import { expectNoA11yViolations } from "./a11y";
import {
  CALLER_QUESTION,
  EMPTY_ACCOUNT_IMPROVE,
  FULL_ACCOUNT_IMPROVE,
  WEEKLY_SUMMARY,
} from "./fixtures/accountImprove";
import { FIXTURE_CAMPAIGN_ID, campaignPage, detailRoutes, progressFixture } from "./campaignFixtures";
import { problem, renderClientPage, stillLoading, type Routes } from "./harness";
import { everyRowOpen } from "./rows";

/**
 * The account Improve page (founder, 24-25 Nov 2026): each card's empty, too-few and data
 * states, its one-press action where it has one, and the page under axe.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "leads:read", "leads:dispatch", "calls:place", "kb:write", "billing:read", "calls:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

everyRowOpen();

const IMPROVE = "/v1/improve";
const LATEST = "/v1/improve/weekly-summaries?limit=2";

function account(over: Partial<AccountImprove> = {}): AccountImprove {
  return { ...EMPTY_ACCOUNT_IMPROVE, ...over };
}

async function render(ui: React.ReactElement, data: AccountImprove, extra: Routes = {}) {
  return await renderClientPage(ui, { "/v1/me": OWNER, [IMPROVE]: data, ...extra });
}

describe("the sidebar", () => {
  it("has Improve once, as a tab of Performance", () => {
    const groups = clientNavigation("acme");
    const holding = groups.filter((group) => group.items.some((item) => item.href === "/c/acme/improve"));
    expect(holding.map((group) => group.heading)).toEqual(["Performance"]);
  });
});

describe("Number health", () => {
  it("says no calls yet", async () => {
    await render(<NumberHealthCard slug="acme" />, account());
    expect(await screen.findByText("No calls placed from your numbers yet.")).toBeTruthy();
  });

  it("says too few calls to judge", async () => {
    const few = { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [FULL_ACCOUNT_IMPROVE.numbers.numbers[1]!] };
    await render(<NumberHealthCard slug="acme" />, account({ numbers: few }));
    expect(await screen.findByText(/Too few calls to judge yet: each number needs 30 calls/)).toBeTruthy();
    expect(screen.queryByText("May be labelled spam")).toBeNull();
  });

  it("does not call a number with no weeks before to compare steady", async () => {
    // A new number: a full last week, too few calls before it. Nothing to have dropped
    // against, so it is too few to judge, never "no number has dropped".
    const fresh = { ...FULL_ACCOUNT_IMPROVE.numbers.numbers[0]!, baseline_placed: 10, baseline_rate: null, dropped: false };
    await render(<NumberHealthCard slug="acme" />, account({ numbers: { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [fresh] } }));
    expect(
      await screen.findByText(/Too few calls to judge yet: each number needs 30 calls in its last week and 60 in the four weeks before/),
    ).toBeTruthy();
    expect(screen.queryByText("No number has dropped against its own weeks before.")).toBeNull();
  });

  it("counts a number's one call last week as one call", async () => {
    const quiet = { ...FULL_ACCOUNT_IMPROVE.numbers.numbers[0]!, recent_placed: 1, recent_rate: null, dropped: false };
    await render(<NumberHealthCard slug="acme" />, account({ numbers: { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [quiet] } }));
    expect(await screen.findByText("1 call last week")).toBeTruthy();
  });

  it("leaves a week with no calls out of the line, which is not a week nobody answered", async () => {
    const base = FULL_ACCOUNT_IMPROVE.numbers.numbers[0]!;
    const gap = { ...base, weeks: base.weeks.map((week, at) => (at === 1 ? { ...week, placed: 0, answered: 0 } : at === 3 ? { ...week, placed: 100, answered: 40 } : week)) };
    await render(<NumberHealthCard slug="acme" />, account({ numbers: { ...FULL_ACCOUNT_IMPROVE.numbers, numbers: [gap] } }));
    const line = await screen.findByRole("img", { name: /by week: from 50% to 40%/ });
    expect(line.querySelector("path")?.getAttribute("d")?.match(/[ML]/g)).toHaveLength(3);
  });

  it("flags the number that dropped and links to the phone numbers", async () => {
    const { container } = await render(<NumberHealthCard slug="acme" />, account({ numbers: FULL_ACCOUNT_IMPROVE.numbers }));
    const rows = within(await screen.findByRole("list", { name: "Your calling numbers" })).getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Last week 10%");
    expect(rows[0]!.textContent).toContain("before 50%");
    expect(within(rows[0]!).getByText("May be labelled spam")).toBeTruthy();
    expect(screen.getByText("One number is being answered far less than before.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Phone numbers" }).getAttribute("href")).toBe("/c/acme/phone-number");
    await expectNoA11yViolations(container, "NumberHealthCard");
  });
});

describe("Your week", () => {
  it("says when the first summary comes", async () => {
    await render(<WeeklySummaryCard />, account(), { [LATEST]: [] });
    expect(await screen.findByText("The first one comes the Monday after a week with calls.")).toBeTruthy();
  });

  it("shows the latest paragraph with its figures, and past weeks on request", async () => {
    const earlier = { ...WEEKLY_SUMMARY, id: "sum-0", week_start: "2026-11-09", paragraph: "A quieter week." };
    const { container } = await render(<WeeklySummaryCard />, account(), {
      [LATEST]: [WEEKLY_SUMMARY, earlier],
      "/v1/improve/weekly-summaries?limit=26": [WEEKLY_SUMMARY, earlier],
    });
    expect(await screen.findByText(WEEKLY_SUMMARY.paragraph)).toBeTruthy();
    // The whole percentage the paragraph quotes, with the outgoing calls it is out of.
    expect(screen.getByText("50% of 80")).toBeTruthy();
    // The rate is of outgoing calls placed (`weekly_summary.week_figures`), while Calls counts
    // incoming too: unlabelled, it read as the share of all the week's calls answered.
    expect(screen.getByText("Outgoing answered")).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
    await expectNoA11yViolations(container, "WeeklySummaryCard");
    fireEvent.click(screen.getByRole("button", { name: "Past weeks" }));
    const past = await screen.findByRole("list", { name: "Past weeks" });
    expect(within(past).getByText("A quieter week.")).toBeTruthy();
  });
});

describe("Past weeks", () => {
  it("is not offered while there is only this week", async () => {
    await render(<WeeklySummaryCard />, account(), { [LATEST]: [WEEKLY_SUMMARY] });
    expect(await screen.findByText(WEEKLY_SUMMARY.paragraph)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Past weeks" })).toBeNull();
  });
});

describe("Compare campaigns", () => {
  it("says no campaign has calls yet", async () => {
    await render(<CompareCard slug="acme" />, account());
    expect(await screen.findByText("No campaign or line has calls in the last 30 days.")).toBeTruthy();
  });

  it("says too few calls to name a best one", async () => {
    const compare = {
      ...FULL_ACCOUNT_IMPROVE.compare,
      best_id: null,
      best_state: "too_few" as const,
      differences: [],
    };
    await render(<CompareCard slug="acme" />, account({ compare }));
    expect(await screen.findByText(/Too few calls to name a best one yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Use what works/ })).toBeNull();
  });

  it("names no best when the goal rates are too close to call", async () => {
    const compare = {
      ...FULL_ACCOUNT_IMPROVE.compare,
      best_id: null,
      best_state: "too_close" as const,
      best_chance: 0.71,
      differences: [],
    };
    await render(<CompareCard slug="acme" />, account({ compare }));
    expect(await screen.findByText(/None stands out yet/)).toBeTruthy();
    expect(screen.queryByText(/Too few calls/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Use what works/ })).toBeNull();
  });

  it("shows a difference and a fix the server has learned since the page was loaded", async () => {
    // What an open page meets after a release: words this build has no name for.
    const compare: typeof FULL_ACCOUNT_IMPROVE.compare = JSON.parse(
      JSON.stringify(FULL_ACCOUNT_IMPROVE.compare).replace('"opening_length"', '"first_question"'),
    );
    await render(<CompareCard slug="acme" />, account({ compare }));
    expect(await screen.findByText("First question:")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Use what works: first question/ })).toBeTruthy();
  });

  it("names the best, links each row down to its Improve, and asks Pip for what works", async () => {
    const { calls, container } = await render(<CompareCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }), {
      "POST /v1/campaigns/camp-other/script/proposal": stillLoading(),
    });
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("link", { name: "Rytu Khata installs" }).getAttribute("href")).toBe(
      "/c/acme/campaigns/camp-best?tab=improve",
    );
    expect(within(table).getByRole("link", { name: "Front desk" }).getAttribute("href")).toBe(
      "/c/acme/inbound/line-1#line-improve",
    );
    expect(screen.getByText(/reaching its goal on 50% of/)).toBeTruthy();
    expect(screen.getByText(/8 words; the others 30 words/)).toBeTruthy();
    expect(screen.getByText(/10am to 1pm; the others all day/)).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "Hung up in 20 s" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Change the calling hours on Renewals" })).toBeTruthy();
    await expectNoA11yViolations(container, "CompareCard");

    fireEvent.click(screen.getByRole("button", { name: "Use what works: opening line" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Use what works: opening line" }).getAttribute("aria-busy")).toBe("true"),
    );
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/campaigns/camp-other/script/proposal");
    expect(String(JSON.parse(sent?.body ?? "{}").instruction)).toContain("about 8 words");
  });

  it("sends a line's draft to the line's own route", async () => {
    const { calls } = await render(<CompareCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }), {
      "POST /v1/inbound-lines/line-1/proposal": stillLoading(),
    });
    fireEvent.change(await screen.findByLabelText("Use what works on"), { target: { value: "line-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Use what works: opening line" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/inbound-lines/line-1/proposal")).toBe(true));
    expect(screen.queryByRole("link", { name: /Change the calling hours/ })).toBeNull();
  });

  it("links to the page the draft is reviewed on, which is not this one", async () => {
    await render(<CompareCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }), {
      "POST /v1/inbound-lines/line-1/proposal": {},
      "POST /v1/campaigns/camp-other/script/proposal": {},
      "/v1/campaigns/camp-other/workspace": { proposal: { id: "d1", status: "ready" } },
      "/v1/inbound-lines/line-1": { proposal: { id: "d2", status: "ready" } },
    });
    const use = (await screen.findByRole("button", { name: "Use what works: opening line" })) as HTMLButtonElement;
    await waitFor(() => expect(use.disabled).toBe(false));
    fireEvent.click(use);
    const review = async () => (await screen.findByRole("link", { name: "Review it in Script" })).getAttribute("href");
    expect(await review()).toBe("/c/acme/campaigns/camp-other?tab=script");
    fireEvent.change(screen.getByLabelText("Use what works on"), { target: { value: "line-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Use what works: opening line" }));
    expect(await review()).toBe("/c/acme/inbound/line-1#line-script");
  });
});

describe("a draft Pip is still writing", () => {
  it("cannot be asked for a second time", async () => {
    await render(<CompareCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }), {
      "POST /v1/campaigns/camp-other/script/proposal": {},
      "/v1/campaigns/camp-other/workspace": { proposal: { id: "d1", status: "drafting" } },
    });
    const name = "Use what works: opening line";
    const use = await screen.findByRole("button", { name });
    await waitFor(() => expect((use as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(use);
    expect(await screen.findByText(/Pip is writing it/)).toBeTruthy();
    expect((screen.getByText(/Pip is writing it/).parentElement?.querySelector("button") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a draft Pip could not write", () => {
  const press = async (workspace: unknown) => {
    await render(<CompareCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }), {
      "POST /v1/campaigns/camp-other/script/proposal": {},
      "/v1/campaigns/camp-other/workspace": workspace,
    });
    const use = (await screen.findByRole("button", { name: "Use what works: opening line" })) as HTMLButtonElement;
    await waitFor(() => expect(use.disabled).toBe(false));
    fireEvent.click(use);
    return use;
  };

  it("says so, offers nothing to review and can be asked again", async () => {
    const use = await press({ proposal: { id: "d1", status: "failed" } });
    expect(await screen.findByText(/Pip could not write it/)).toBeTruthy();
    expect(screen.queryByText(/Pip is done/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Review it in Script" })).toBeNull();
    expect(use.disabled).toBe(false);
  });

  it("claims nothing when the script cannot be read, and still leads there", async () => {
    await press(problem(503));
    expect(await screen.findByRole("link", { name: "Review it in Script" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Pip is writing it/)).toBeNull());
    expect(screen.queryByText(/Pip is done/)).toBeNull();
  });
});

describe("Shared mistakes", () => {
  it("needs two campaigns or lines with calls", async () => {
    await render(<MistakePatternsCard slug="acme" />, account());
    expect(await screen.findByText("This needs calls on two or more campaigns or lines.")).toBeTruthy();
  });

  it("says none repeat", async () => {
    await render(<MistakePatternsCard slug="acme" />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }));
    expect(await screen.findByText(/No mistake shows on more than one campaign or line/)).toBeTruthy();
  });

  it("flags a shared mistake as the agent's or training's and links to both", async () => {
    const { container } = await render(
      <MistakePatternsCard slug="acme" />,
      account({ compare: FULL_ACCOUNT_IMPROVE.compare, patterns: FULL_ACCOUNT_IMPROVE.patterns }),
    );
    const row = within(await screen.findByRole("list", { name: "Shared mistakes" })).getByRole("listitem");
    expect(row.textContent).toContain("7 calls on 3 campaigns and lines");
    expect(row.textContent).toContain("Likely the agent or company training, not one script.");
    expect(within(row).getByRole("link", { name: /Asha's settings/ }).getAttribute("href")).toBe("/c/acme/agents/agent-1");
    expect(within(row).getByRole("link", { name: /Company training/ }).getAttribute("href")).toBe(
      "/c/acme/knowledge?tab=training",
    );
    await expectNoA11yViolations(container, "MistakePatternsCard");
  });
});

describe("Open questions", () => {
  it("says every question had an answer", async () => {
    await render(<KnowledgeGapsCard slug="acme" />, account(), { "/v1/teach/questions": { items: [], open_count: 0 } });
    expect(await screen.findByText("Your agents had an answer for everything callers asked.")).toBeTruthy();
  });

  it("lists callers' questions across agents and opens the teach flow on one", async () => {
    const setup = { ...CALLER_QUESTION, key: "hours", question: "When are you open?", why: "setup" as const, callers: 0 };
    const { container } = await render(<KnowledgeGapsCard slug="acme" />, account(), {
      "/v1/teach/questions": { items: [CALLER_QUESTION, setup], open_count: 2 },
    });
    const rows = within(await screen.findByRole("list", { name: "Open questions" })).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain("Asked on 6 calls to 2 agents");
    expect(within(rows[0]!).getByRole("link", { name: /Teach an answer/ }).getAttribute("href")).toBe(
      "/c/acme/knowledge?question=delivery",
    );
    expect(screen.getByRole("link", { name: "Knowledge" })).toBeTruthy();
    await expectNoA11yViolations(container, "KnowledgeGapsCard");
  });
});

describe("Counts that open other pages", () => {
  it("says no one is waiting, and the lists look clean", async () => {
    await render(
      <>
        <FollowUpsCard slug="acme" />
        <ContactHealthCard slug="acme" />
      </>,
      account(),
    );
    expect(await screen.findByText("Nobody has reached the goal, and no call-back is promised.")).toBeTruthy();
    expect(screen.getByText("Your contact lists look clean.")).toBeTruthy();
  });

  it("offers no way to a list with nobody on it", async () => {
    await render(<FollowUpsCard slug="acme" />, account({ follow_ups: { ...FULL_ACCOUNT_IMPROVE.follow_ups, hot_leads: 0, callbacks_due: 2 } }));
    const list = within(await screen.findByRole("list", { name: "People waiting on you" }));
    expect(list.getByText("0 reached the goal")).toBeTruthy();
    expect(list.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/c/acme/callbacks"]);
  });

  it("counts people waiting and contact problems, linking to the filtered pages", async () => {
    const { container } = await render(
      <>
        <FollowUpsCard slug="acme" />
        <ContactHealthCard slug="acme" />
      </>,
      account({ follow_ups: FULL_ACCOUNT_IMPROVE.follow_ups, contacts: FULL_ACCOUNT_IMPROVE.contacts }),
    );
    const waiting = within(await screen.findByRole("list", { name: "People waiting on you" })).getAllByRole("link");
    expect(waiting[0]!.getAttribute("href")).toBe("/c/acme/leads?status=hot&test_calls=false");
    expect(waiting[0]!.textContent).toContain("4");
    expect(waiting[1]!.getAttribute("href")).toBe("/c/acme/callbacks");
    expect(screen.getByText("Called by two or more campaigns in 7 days.")).toBeTruthy();
    // No press that would do nothing: there is no setting to leave people out yet.
    expect(screen.queryByRole("button", { name: /Leave them out/ })).toBeNull();
    await expectNoA11yViolations(container, "FollowUpsCard+ContactHealthCard");
  });
});

describe("Cost per result", () => {
  it("is refused, not dashed, for a role without billing", async () => {
    const compare = {
      ...FULL_ACCOUNT_IMPROVE.compare,
      total_spend_inr: null,
      total_cost_per_goal_inr: null,
      holders: FULL_ACCOUNT_IMPROVE.compare.holders.map((h) => ({ ...h, spend_inr: null, cost_per_goal_inr: null })),
    };
    await render(<CostPerResultCard />, account({ compare }));
    expect(await screen.findByText("Only people who can see billing see what results cost.")).toBeTruthy();
  });

  it("says nothing was spent", async () => {
    await render(<CostPerResultCard />, account());
    expect(await screen.findByText("Nothing spent on calls in the last 30 days.")).toBeTruthy();
  });

  it("ranks the cheapest goal first, in rupees under the display rule", async () => {
    const { container } = await render(<CostPerResultCard />, account({ compare: FULL_ACCOUNT_IMPROVE.compare }));
    const rows = within(await screen.findByRole("list", { name: "Cost per result" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Rytu Khata installs"),
      expect.stringContaining("Renewals"),
      expect.stringContaining("no goal yet"),
    ]);
    expect(rows[0]!.textContent).toContain("₹10");
    // The display rule rounds rupees for reading (`numberDisplay.formatINR`).
    expect(screen.getByText("₹17")).toBeTruthy();
    await expectNoA11yViolations(container, "CostPerResultCard");
  });
});

describe("Pip's fixes", () => {
  it("says nothing changed on its own", async () => {
    await render(<PipFixesCard slug="acme" />, account());
    expect(await screen.findByText("No changes made on their own in the last 30 days.")).toBeTruthy();
  });

  it("does not call the newest twenty all of them", () => {
    expect([0, 3, 20].map((fixes) => fixesSaid(fixes, 30))).toEqual([
      "None needed lately",
      "3 in the last 30 days",
      "20 or more in the last 30 days",
    ]);
  });
  it("lists each change with a link to its holder's versions", async () => {
    const { container } = await render(<PipFixesCard slug="acme" />, account({ fixes: FULL_ACCOUNT_IMPROVE.fixes }));
    const rows = within(await screen.findByRole("list", { name: "Pip's fixes" })).getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Repaired lines the script checks found");
    expect(rows[1]!.textContent).toContain("Set the calling hours to 10am to 1pm");
    expect(within(rows[0]!).getByRole("link").getAttribute("href")).toBe("/c/acme/campaigns/camp-other?tab=script");
    expect(within(rows[2]!).getByRole("link").getAttribute("href")).toBe("/c/acme/inbound/line-1#line-script");
    // Narrowed hours are a setting, not a script version: they are put back on the campaign's
    // Improve tab, so the row opens that rather than Versions, where they are not.
    const hours = within(rows[1]!).getByRole("link");
    expect(hours.textContent).toBe("Calling hours");
    expect(hours.getAttribute("href")).toBe("/c/acme/campaigns/camp-best?tab=improve");
    await expectNoA11yViolations(container, "PipFixesCard");
  });
});

describe("the page", () => {
  it("draws every section from one read and passes axe", async () => {
    const { calls, container } = await renderClientPage(<ImprovePage params={Promise.resolve({ slug: "acme" })} />, {
      "/v1/me": OWNER,
      [IMPROVE]: FULL_ACCOUNT_IMPROVE,
      [LATEST]: [WEEKLY_SUMMARY],
      "/v1/teach/questions": { items: [CALLER_QUESTION], open_count: 1 },
    });
    expect(await screen.findByText(WEEKLY_SUMMARY.paragraph)).toBeTruthy();
    for (const title of [
      "Compare campaigns",
      "Number health",
      "Shared mistakes",
      "Open questions",
      "Cost per result",
      "People waiting on you",
      "Contact lists",
      "Pip's fixes",
    ]) {
      expect(await screen.findByRole("heading", { level: 2, name: title })).toBeTruthy();
    }
    expect(calls.filter((c) => c.method === "GET" && c.path === IMPROVE)).toHaveLength(1);
    await expectNoA11yViolations(container, "ImprovePage");
  });
});

describe("the page when the shared read fails", () => {
  it("says it once, keeps the cards with reads of their own, and offers Try again", async () => {
    await renderClientPage(<ImprovePage params={Promise.resolve({ slug: "acme" })} />, {
      "/v1/me": OWNER,
      [IMPROVE]: problem(500, { title: "Something went wrong" }),
      [LATEST]: [WEEKLY_SUMMARY],
      "/v1/teach/questions": { items: [CALLER_QUESTION], open_count: 1 },
    });
    expect(await screen.findByText(WEEKLY_SUMMARY.paragraph)).toBeTruthy();
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.textContent).toContain("Your campaign figures did not load.");
    expect(within(alerts[0]!).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Compare campaigns" })).toBeNull();
    expect(await screen.findByRole("heading", { name: "Open questions" })).toBeTruthy();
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
