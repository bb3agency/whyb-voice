import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Me } from "@/lib/api/client";
import { showFinding } from "@/lib/api/scriptChecks";

import {
  FIXTURE_AGENT_ID as AGENT_ID,
  FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID,
  campaignPage,
  detailRoutes,
  progressFixture,
  sortedFixture,
} from "./campaignFixtures";
import { renderClientPage, type Routes } from "./harness";

/**
 * The campaign page in tabs (redesign plan §3): which tabs a draft and a launched campaign
 * show, the old `?tab=` values that must keep opening the right place, the one count of
 * checks left, and every jump to a section switching to its tab first (defect C13-a).
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:dispatch", "calls:place", "billing:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const LAUNCHED = { status: "running" as const, launched_at: "2026-10-14T04:30:00Z", total: 2, contacts: { pending: 2 } };

/** One check the owner answers; the tick is the start window's and people are the People tab's. */
const BLOCKED = {
  ready: false,
  blockers: [
    { rule: "outbound_pledge_missing", reason: "Accept the promise." },
    { rule: "consent_provenance_missing", reason: "Confirm that this is not cold calling." },
    { rule: "no_contacts", reason: "Add people." },
  ],
};

function routes(progress: unknown, extra: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    ...detailRoutes(),
    "/v1/campaigns/numbers": [],
    "/v1/campaigns/templates": [],
    [`/v1/campaigns/${CAMPAIGN_ID}`]: progress,
    [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: { ready: true, blockers: [] },
    ...extra,
  };
}

const at = (query: string) => window.history.replaceState(null, "", `/c/acme/campaigns/${CAMPAIGN_ID}${query}`);
const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const selected = () => screen.getAllByRole("tab").find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;

describe("the campaign page's tabs", () => {
  it.each([
    ["finished", { status: "completed" as const }, true],
    ["stopped for good", { status: "cancelled" as const }, true],
    ["stopped by a person", { status: "paused" as const, pause_reason: "person" as const }, true],
    ["waiting for whoever fills in its form", { status: "running" as const, waiting_for_people: true }, true],
    ["still calling", { status: "running" as const }, false],
    ["held until there is credit", { status: "paused" as const, pause_reason: "out_of_credit" as const }, false],
  ])("shows its people sorted on Progress or not: %s", async (_state, over, shown) => {
    at("?tab=progress");
    await renderClientPage(campaignPage(), {
      ...routes(progressFixture({ ...LAUNCHED, contacts: { connected: 2 }, ...over })),
      [`/v1/campaigns/${CAMPAIGN_ID}/sorted`]: sortedFixture({ called: 2, groups: { interested: { count: 2 } } }),
    });
    await screen.findByRole("heading", { name: "How it went" });
    if (shown) expect(await screen.findByRole("heading", { name: "Your 2 people are sorted" })).toBeTruthy();
    else expect(screen.queryByRole("heading", { name: /sorted$/ })).toBeNull();
    at("");
  });

  it("opens the tab of a section linked from the page itself, as from outside it", async () => {
    at("#campaign-alerts");
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED)));
    await waitFor(() => expect(selected()).toBe("Settings"));
    at("#campaign-endings");
    act(() => void window.dispatchEvent(new HashChangeEvent("hashchange")));
    await waitFor(() => expect(selected()).toBe("Script"));
    at("");
  });

  it("gives a draft Script, People, Settings and Checks, opening on Script", async () => {
    await renderClientPage(campaignPage(), routes(progressFixture()));
    await screen.findByRole("tab", { name: "Script" });
    expect(tabNames()).toEqual(["Script", "People", "Settings", "Checks"]);
    expect(selected()).toBe("Script");
  });

  it("gives a launched campaign Progress first and Improve last, with no Checks", async () => {
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED)));
    await screen.findByRole("tab", { name: "Progress" });
    expect(tabNames()).toEqual(["Progress", "Leads", "Undecided", "Calls", "Script", "People", "Settings", "Improve"]);
    expect(selected()).toBe("Progress");
  });

  it("still opens an old ?tab=setup link on the script", async () => {
    at("?tab=setup");
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED)));
    await waitFor(() => expect(selected()).toBe("Script"));
  });

  it("opens an old ?tab=questions link on Improve, with the questions first", async () => {
    at("?tab=questions");
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED)));
    await waitFor(() => expect(selected()).toBe("Improve"));
    expect(await screen.findByRole("heading", { name: "Questions to answer" })).toBeTruthy();
  });

  it("keeps ?tab=improve, the account Improve page's link, working", async () => {
    at("?tab=improve");
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED)));
    await waitFor(() => expect(selected()).toBe("Improve"));
  });

  it("writes the open tab into the address, so a reload opens the same one", async () => {
    await renderClientPage(campaignPage(), routes(progressFixture()));
    fireEvent.click(await screen.findByRole("tab", { name: "People" }));
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("people");
  });

  it("opens the tab an alert link's section is on", async () => {
    at("#campaign-alerts");
    await renderClientPage(campaignPage(), routes(progressFixture()));
    await waitFor(() => expect(selected()).toBe("Settings"));
  });
});

describe("a link to a job's own notes or endings", () => {
  const endings = {
    "/v1/call-outcomes": {
      max_outcomes: 8,
      jobs: [
        {
          kind: "campaign",
          id: CAMPAIGN_ID,
          name: "Payment reminders",
          agent_id: AGENT_ID,
          agent_name: "Asha",
          starting: false,
          draft: "done",
          digest: "o1",
          outcomes: [{ key: "pays", label: "Will pay today", meaning: "", counts_when: "", not_when: "", lead_status: "hot" }],
        },
      ],
    },
  };

  it.each([
    [`campaign-notes-${CAMPAIGN_ID}`, "Notes"],
    ["campaign-endings", "Endings"],
  ])("opens #%s on the Script tab, unfolded", async (id, title) => {
    window.localStorage.clear();
    at(`#${id}`);
    await renderClientPage(campaignPage(), routes(progressFixture(LAUNCHED), endings));
    await waitFor(() => expect(selected()).toBe("Script"));
    const row = await waitFor(() => {
      const found = document.getElementById(id);
      expect(found).not.toBeNull();
      return found!;
    });
    const fold = within(row).getByRole("button", { name: title });
    await waitFor(() => expect(fold.getAttribute("aria-expanded")).toBe("true"));
  });
});

describe("checks left, said once", () => {
  it("counts the same on the Checks tab and its card", async () => {
    await renderClientPage(
      campaignPage(),
      routes(progressFixture(), { [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: BLOCKED }),
    );
    const tab = await screen.findByRole("tab", { name: "Checks 1" });
    expect(screen.getByText("1 to answer")).toBeTruthy();
    expect(tab.getAttribute("aria-selected")).toBe("false");
    fireEvent.click(tab);
    await waitFor(() => expect(selected()).toBe("Checks 1"));
  });
});

describe("going to a section on another tab", () => {
  it("switches to Script when Show me asks for a script line from another tab", async () => {
    await renderClientPage(campaignPage(), routes(progressFixture()));
    fireEvent.click(await screen.findByRole("tab", { name: "Checks" }));
    expect(selected()).toBe("Checks");
    act(() => showFinding({ stage_id: null, path: "opening_line" }));
    await waitFor(() => expect(selected()).toBe("Script"));
  });

  it("takes Start's list of what is left to the tab of the first thing to fix", async () => {
    await renderClientPage(
      campaignPage(),
      routes(progressFixture({ total: 2 }), { [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: BLOCKED }),
    );
    await screen.findByRole("tab", { name: "Checks 1" });
    fireEvent.click(screen.getAllByRole("button", { name: "Start campaign" })[0]!);
    await screen.findByRole("dialog");
    await waitFor(() => expect(selected()).toBe("Checks 1"));
  });
});

describe("the way back", () => {
  it("leads back to the campaign's agent", async () => {
    await renderClientPage(campaignPage(), routes(progressFixture()));
    const back = await screen.findByRole("link", { name: /Agents › Outbound follow-up/ });
    expect(back.getAttribute("href")).toBe(`/c/acme/agents/${AGENT_ID}`);
  });

  it("leads back to the list when the list opened it", async () => {
    at("?from=list");
    await renderClientPage(campaignPage(), routes(progressFixture()));
    const back = await screen.findByRole("link", { name: /All campaigns/ });
    expect(back.getAttribute("href")).toBe("/c/acme/campaigns");
  });
});
