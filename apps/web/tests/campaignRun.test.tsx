import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { campaignRun, firstRoundLine, runSentence } from "@/app/c/[slug]/campaigns/campaignProgress";
import type { Me } from "@/lib/api/client";

import {
  FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID,
  campaignPage,
  contactsFixture,
  detailRoutes,
  openTab,
  progressFixture,
} from "./campaignFixtures";
import { renderClientPage } from "./harness";

/**
 * A launched campaign's progress as steps (founder, 15 Oct 2026: the steps stay on screen
 * while the campaign runs). The steps are read from the progress response alone, so the
 * premises here are counts the server sends and the step each one must land on.
 */

const LAUNCHED = { status: "running", launched_at: "2026-10-14T04:30:00Z" } as const;

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:dispatch", "calls:place", "billing:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

describe("where a campaign is in its run", () => {
  it("is calling everyone once while anyone has never been tried", () => {
    const run = campaignRun(
      progressFixture({
        ...LAUNCHED,
        contacts: { pending: 60, dialing: 2, connected: 30, failed: 6, dnc_blocked: 2 },
        total: 100,
        retries_waiting: 10,
      }),
    );
    expect(run.steps[run.current].id).toBe("first");
    expect(run.hold).toBeUndefined();
    // 2 on do-not-call are not callable; 50 never tried; the rest are called.
    expect(run.callable).toBe(98);
    expect(run.notCalled).toBe(50);
    expect(run.called).toBe(48);
    expect(run.steps.slice(0, run.current).map((s) => s.id)).toEqual(["list", "checks"]);
  });

  it("moves on to retrying once everyone has had a first try", () => {
    const run = campaignRun(
      progressFixture({ ...LAUNCHED, contacts: { pending: 8, connected: 80, failed: 12 }, total: 100, retries_waiting: 8 }),
    );
    expect(run.steps[run.current].id).toBe("retry");
    expect(run.called).toBe(100);
  });

  it("says when everyone had been called once, and who is still to be tried", () => {
    const progress = progressFixture({
      ...LAUNCHED,
      first_round_at: "2026-10-14T12:45:00Z",
      contacts: { pending: 8, connected: 80, failed: 12 },
      total: 100,
      retries_waiting: 8,
    });
    const run = campaignRun(progress);
    expect(run.steps.find((s) => s.id === "first")?.meta).toMatch(/^Everyone called by 14 Oct/);
    expect(firstRoundLine(progress, run)).toMatch(/^Everyone was called once by 14 Oct.* 8 people to call again, up to 3 calls each\.$/);
    // Nothing is left to call, or people were added since: the line would be untrue.
    const over = { ...progress, status: "completed" as const };
    expect(firstRoundLine(over, campaignRun(over))).toBeUndefined();
    const added = { ...progress, contacts: { ...progress.contacts, pending: 20 }, total: 112 };
    expect(firstRoundLine(added, campaignRun(added))).toBeUndefined();
    expect(campaignRun(added).steps.find((s) => s.id === "first")?.meta).toBe("100 of 112");
  });

  it("keeps the people it tried as called once it is stopped", () => {
    const progress = progressFixture({
      ...LAUNCHED,
      status: "cancelled",
      contacts: { pending: 1, given_up: 2, connected: 1, failed: 1 },
      total: 5,
      retries_waiting: 0,
    });
    const run = campaignRun(progress);
    expect([run.called, run.notCalled]).toEqual([4, 1]);
    expect(runSentence(progress, run)).toBe("Stopped. 1 person was never called.");
  });

  it("has no retry step for a campaign that tries each person once", () => {
    const run = campaignRun(
      progressFixture({ ...LAUNCHED, retry_policy: { max_attempts: 1, gaps_minutes: [], spread: false } }),
    );
    expect(run.steps.map((s) => s.id)).not.toContain("retry");
  });

  it("holds on a business holiday, and does not say more calls go out shortly", () => {
    const progress = progressFixture({ ...LAUNCHED, contacts: { pending: 5 }, total: 5, holiday_today: true });
    const run = campaignRun(progress);
    expect(run.hold).toBe("paused");
    expect(runSentence(progress, run)).toBe("Holiday today. Calls go on after it.");
  });

  it("does not say nobody is being called while calls are on after Stop", () => {
    const stopped = progressFixture({ ...LAUNCHED, status: "paused", contacts: { pending: 2, dialing: 2 }, total: 4 });
    expect(runSentence(stopped, campaignRun(stopped))).toBe("Paused. 2 calls are still on.");
    const quiet = progressFixture({ ...LAUNCHED, status: "paused", contacts: { pending: 4 }, total: 4 });
    expect(runSentence(quiet, campaignRun(quiet))).toBe("Paused. Nobody is being called.");
  });

  it("holds a paused or blocked campaign on its step instead of spinning", () => {
    const paused = campaignRun(
      progressFixture({ ...LAUNCHED, status: "paused", pause_reason: "out_of_credit", contacts: { pending: 5 }, total: 5 }),
    );
    expect(paused.hold).toBe("paused");
    const blocked = campaignRun(
      progressFixture({
        ...LAUNCHED,
        contacts: { pending: 5 },
        total: 5,
        not_calling: [{ rule: "agent_not_published", reason: "The agent is not live." }],
      }),
    );
    expect(blocked.hold).toBe("paused");
  });

  it("ends stopped for good, or with every step done", () => {
    const stopped = campaignRun(progressFixture({ ...LAUNCHED, status: "cancelled", contacts: { pending: 4, connected: 1 }, total: 5 }));
    expect(stopped.hold).toBe("stopped");
    expect(stopped.steps[stopped.current].label).toBe("Stopped");
    const done = campaignRun(progressFixture({ ...LAUNCHED, status: "completed", contacts: { connected: 5 }, total: 5 }));
    expect(done.current).toBe(done.steps.length);
  });
});

const ON_A_CALL = `/v1/campaigns/${CAMPAIGN_ID}/contacts?limit=10&offset=0&outcome=calling`;

describe("a running campaign's page", () => {
  it("shows its progress, with the steps, ahead of its results in the progress tab", async () => {
    const { container } = await renderClientPage(campaignPage(), {
      "/v1/me": ME,
      ...detailRoutes(),
      [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({
        ...LAUNCHED,
        contacts: { pending: 60, dialing: 2, connected: 38 },
        total: 100,
      }),
      [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: { ready: true, blockers: [] },
      [ON_A_CALL]: contactsFixture(),
    });
    await openTab("Progress");
    const steps = await screen.findByRole("list", { name: "Where this campaign is" });
    const current = within(steps).getAllByRole("listitem").find((li) => li.getAttribute("aria-current") === "step");
    expect(current?.textContent).toContain("Calling everyone once");
    const headings = Array.from(container.querySelectorAll("h2")).map((h) => h.textContent);
    expect(headings.indexOf("Right now")).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf("Right now")).toBeLessThan(headings.indexOf("How it went"));
    expect(container.textContent).toContain("of 100 called");
  });
});
