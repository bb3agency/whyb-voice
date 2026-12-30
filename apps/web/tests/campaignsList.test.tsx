import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import type { CampaignSummary } from "@/lib/api/campaigns";
import type { Me } from "@/lib/api/client";

import {
  FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID,
  LIST_PATH,
  listPage,
  pageFixture,
  progressFixture,
  chooseIn,
} from "./campaignFixtures";
import { problem, renderClientPage } from "./harness";

/**
 * `/c/{slug}/campaigns`. Each assertion guards something the list must not SHOW: a rule
 * name, a Resume the server refuses, a bar over a campaign that has not started, a
 * first-run panel over an account that has campaigns, a button a reader may not press.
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

const READER: Me = { ...ME, permissions: ["leads:read"], role: "viewer" };

const CAMPAIGN: CampaignSummary = {
  id: CAMPAIGN_ID,
  name: "Diwali offer",
  status: "draft",
  classification: "promotional",
  contacts: 120,
  connected: 0,
  launched_at: null,
  created_at: "2026-08-10T06:00:00Z",
  consent_provenance_blocker: null,
  pause_reason: null,
};

const RUNNING: CampaignSummary = {
  ...CAMPAIGN,
  id: "0192f0aa-2222-7000-8000-000000000010",
  name: "Renewal reminders",
  status: "running",
  contacts: 200,
  connected: 50,
  launched_at: "2026-08-11T05:00:00Z",
};

describe("the campaign list", () => {
  it("links every campaign to its own address and keeps rule names out of the DOM", async () => {
    const refused: CampaignSummary = {
      ...CAMPAIGN,
      id: "0192f0aa-2222-7000-8000-000000000009",
      name: "Bought list pilot",
      consent_provenance_blocker: "consent_source_refused",
    };
    const { container } = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN, refused]),
    });
    const link = await screen.findByRole("link", { name: CAMPAIGN.name });
    expect(link.getAttribute("href")).toBe(`/c/acme/campaigns/${CAMPAIGN_ID}?from=list`);
    const list = screen.getByRole("list", { name: "Your campaigns" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(container.textContent).toContain("Cannot be launched");
    expect(container.textContent).not.toContain("consent_source_refused");
    // The row's fix names what it fixes: a bare "Correct" or "Answer" asked no visible question.
    expect(screen.getByRole("link", { name: "Fix list source: Bought list pilot" }).getAttribute("href")).toBe(
      `/c/acme/campaigns/${refused.id}?from=list&tab=checks`,
    );
    expect(container.querySelector("h1")).toBeNull();
    expect(screen.getByRole("link", { name: "New campaign" }).getAttribute("href")).toBe(
      "/c/acme/campaigns/new",
    );
  });

  it("closes the question once a draft is deleted, whatever the list still shows", async () => {
    await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN]),
      [`DELETE /v1/campaigns/${CAMPAIGN_ID}`]: { deleted: true },
    });
    await chooseIn(`More for ${CAMPAIGN.name}`, "Delete");
    const question = await screen.findByRole("dialog", { name: "Delete this draft?" });
    fireEvent.click(within(question).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Draft deleted")).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByText("Delete this draft?")).toBeNull());
  });

  it("offers Resume beside the fix after a credit pause, and shows the server's refusal", async () => {
    const paused: CampaignSummary = { ...RUNNING, status: "paused", pause_reason: "out_of_credit" };
    const rendered = await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([paused]),
      [`POST /v1/campaigns/${paused.id}/resume`]: problem(422, {
        type: "https://whybvoice.com/problems/no_credits",
        title: "Out of credit",
        status: 422,
        detail: "Your balance is used up.",
      }),
    });
    await screen.findByRole("link", { name: RUNNING.name });
    expect(rendered.container.textContent).toContain("Paused: out of credit");
    expect(screen.getByRole("link", { name: `Add credit: ${RUNNING.name}` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Resume ${RUNNING.name}` }));
    expect((await screen.findAllByText(/Your balance is used up\./)).length).toBeGreaterThan(0);
  });

  it("offers Resume after a spending-limit pause; the server answers whether the limit still holds", async () => {
    const paused: CampaignSummary = { ...RUNNING, status: "paused", pause_reason: "spend_cap" };
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([paused]),
      [`POST /v1/campaigns/${paused.id}/resume`]: new Response(null, { status: 204 }),
    });
    await screen.findByRole("link", { name: RUNNING.name });
    expect(screen.getByRole("link", { name: `Raise limit: ${RUNNING.name}` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Resume ${RUNNING.name}` }));
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.method === "POST" && c.path.endsWith(`${paused.id}/resume`))).toBe(true),
    );
  });

  it("holds Resume after a complaint spike until the review is confirmed", async () => {
    const paused: CampaignSummary = { ...RUNNING, status: "paused", pause_reason: "complaint_spike" };
    await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([paused]),
      [`/v1/campaigns/${paused.id}`]: progressFixture({
        id: paused.id,
        status: "paused",
        pause_reason: "complaint_spike",
        complaint_review_required: true,
      }),
    });
    expect(await screen.findByRole("link", { name: `Review: ${RUNNING.name}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resume/ })).toBeNull();
  });

  it("offers Resume once the complaint review is confirmed", async () => {
    const paused: CampaignSummary = { ...RUNNING, status: "paused", pause_reason: "complaint_spike" };
    await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([paused]),
      [`/v1/campaigns/${paused.id}`]: progressFixture({
        id: paused.id,
        status: "paused",
        pause_reason: "complaint_spike",
        complaint_review_required: false,
        complaint_reviewed_at: "2026-11-20T06:00:00Z",
      }),
    });
    expect(await screen.findByRole("button", { name: `Resume ${RUNNING.name}` })).toBeTruthy();
    expect(screen.queryByRole("link", { name: `Review: ${RUNNING.name}` })).toBeNull();
  });

  it("measures a launched campaign's reach and draws no bar for one that has not started", async () => {
    const { container } = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([RUNNING, CAMPAIGN]),
    });
    const bar = await screen.findByRole("progressbar", { name: `${RUNNING.name}: reached` });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(bar.getAttribute("aria-valuemax")).toBe("200");
    expect(bar.getAttribute("aria-valuetext")).toBe("50 of 200 reached");
    expect(container.textContent).toContain("50 / 200");
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    const draftRow = container.querySelector('li[data-status="draft"]');
    expect(draftRow?.textContent).toContain("120 people");
    // Only the running row carries the live mark.
    expect(container.querySelectorAll("[data-live-sheen]")).toHaveLength(1);
    expect(container.querySelector('li[data-status="running"] [data-live-sheen]')).not.toBeNull();
    expect(screen.getByRole("button", { name: `Pause ${RUNNING.name}` })).toBeTruthy();
  });

  it("offers only the statuses the account has, with counts, and asks the server for the one chosen", async () => {
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN, RUNNING]),
      "/v1/campaigns/page?limit=25&offset=0&status=draft": pageFixture([CAMPAIGN]),
    });
    const segments = await screen.findByRole("radiogroup", { name: "Show campaigns by status" });
    await vi.waitFor(() => expect(within(segments).getAllByRole("radio")).toHaveLength(3));
    const names = within(segments)
      .getAllByRole("radio")
      .map((radio) => radio.textContent);
    expect(names).toEqual(["All2", "Running1", "Drafts1"]);
    fireEvent.click(within(segments).getByRole("radio", { name: /Drafts/ }));
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.path.endsWith("status=draft"))).toBe(true),
    );
  });

  it("opens as it was left after one of its campaigns was opened", async () => {
    const table = {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN, RUNNING]),
      "/v1/campaigns/page?limit=25&offset=0&status=draft": pageFixture([CAMPAIGN]),
      "/v1/campaigns/page?limit=25&offset=0&status=draft&q=diw": pageFixture([CAMPAIGN]),
    };
    const first = await renderClientPage(listPage(), table);
    fireEvent.click(await screen.findByRole("button", { name: "Search campaigns by name" }));
    const search = await screen.findByRole("searchbox", { name: "Search campaigns by name" });
    fireEvent.click(await screen.findByRole("radio", { name: /Drafts/ }));
    fireEvent.change(search, { target: { value: "diw" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await vi.waitFor(() => expect(first.calls.some((c) => c.path.endsWith("q=diw"))).toBe(true));
    first.unmount();

    await renderClientPage(listPage(), table);
    expect(((await screen.findByRole("searchbox", { name: "Search campaigns by name" })) as HTMLInputElement).value).toBe("diw");
    expect((await screen.findByRole("radio", { name: /Drafts/ })).getAttribute("aria-checked")).toBe("true");
  });

  it("says nothing matches, not that there are none, when a search hides every campaign", async () => {
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN]),
      "/v1/campaigns/page?limit=25&offset=0&q=zzz": {
        items: [],
        total: 0,
        status_counts: pageFixture([CAMPAIGN]).status_counts,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Search campaigns by name" }));
    const search = await screen.findByRole("searchbox", { name: "Search campaigns by name" });
    fireEvent.change(search, { target: { value: "zzz" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await screen.findByText("No campaign matches.");
    expect(rendered.container.textContent).not.toContain("No campaigns yet");
  });
});

const FINISHED: CampaignSummary = {
  ...RUNNING,
  id: "0192f0aa-2222-7000-8000-000000000011",
  name: "Old reminders",
  status: "completed",
};

describe("archived campaigns (F-10)", () => {
  const SHELVED: CampaignSummary = { ...FINISHED, archived_at: "2026-11-05T10:00:00Z", status: "paused" };

  it("offers an Archived list when there is one, and Restore on its rows", async () => {
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: { ...pageFixture([RUNNING]), archived_total: 1 },
      "/v1/campaigns/page?limit=25&offset=0&archived=true": { ...pageFixture([SHELVED]), archived_total: 1 },
      [`POST /v1/campaigns/${SHELVED.id}/restore`]: { changed: true, status: "paused" },
    });
    await chooseIn("More states", /Archived/);
    const restore = await screen.findByRole("button", { name: "Restore Old reminders" });
    fireEvent.click(restore);
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.method === "POST" && c.path.endsWith("/restore"))).toBe(true),
    );
  });

  it("says why a Restore on a row was refused", async () => {
    await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: { ...pageFixture([RUNNING]), archived_total: 1 },
      "/v1/campaigns/page?limit=25&offset=0&archived=true": { ...pageFixture([SHELVED]), archived_total: 1 },
      [`POST /v1/campaigns/${SHELVED.id}/restore`]: problem(404, {
        title: "Campaign not found",
        detail: "This campaign was deleted meanwhile.",
      }),
    });
    await chooseIn("More states", /Archived/);
    fireEvent.click(await screen.findByRole("button", { name: "Restore Old reminders" }));
    expect(await screen.findAllByText(/This campaign was deleted meanwhile\./)).not.toHaveLength(0);
  });

  it("offers Delete only on an archived campaign the server could delete", async () => {
    const DONE = { ...FINISHED, id: "0192f0aa-2222-7000-8000-000000000012", name: "Done list", archived_at: SHELVED.archived_at };
    await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: { ...pageFixture([RUNNING]), archived_total: 2 },
      "/v1/campaigns/page?limit=25&offset=0&archived=true": { ...pageFixture([SHELVED, DONE]), archived_total: 2 },
    });
    await chooseIn("More states", /Archived/);
    fireEvent.keyDown(await screen.findByRole("button", { name: "More for Done list" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    // Archiving paused it mid-run; `delete_campaign` refuses a paused one with history.
    expect(screen.getByRole("button", { name: "Restore Old reminders" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("button", { name: "More for Old reminders" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Duplicate" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("says Paused after Pause, though the row already offers Resume", async () => {
    let status: CampaignSummary["status"] = "running";
    const { calls } = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: () => pageFixture([{ ...RUNNING, status }]),
      [`POST /v1/campaigns/${RUNNING.id}/pause`]: () => {
        status = "paused";
        return new Response(null, { status: 204 });
      },
    });
    const pause = (await screen.findByRole("button", { name: `Pause ${RUNNING.name}` })) as HTMLButtonElement;
    await vi.waitFor(() => expect(pause.disabled).toBe(false));
    fireEvent.click(pause);
    const resume = await screen.findByRole("button", { name: `Resume ${RUNNING.name}` });
    // The button is its icon alone, so the outcome is said beside it.
    expect(resume.previousElementSibling?.textContent).toBe("Paused");
    // A second press of the same finger does not start the calls again.
    fireEvent.click(resume);
    await act(async () => undefined);
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([`/v1/campaigns/${RUNNING.id}/pause`]);
  });

  it("archives a finished campaign from its row only after a one-line confirm", async () => {
    const rendered = await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([FINISHED]),
      [`/v1/campaigns/${FINISHED.id}`]: progressFixture({ id: FINISHED.id, status: "completed" }),
      [`POST /v1/campaigns/${FINISHED.id}/archive`]: { changed: true, status: "completed", call_backs_called_off: 0 },
      [`POST /v1/campaigns/${FINISHED.id}/restore`]: { changed: true, status: "completed" },
    });
    await chooseIn("More for Old reminders", "Archive");
    expect(rendered.calls.some((c) => c.path.endsWith("/archive"))).toBe(false);
    expect(await screen.findByText("Its calls and results are kept. You can restore it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.method === "POST" && c.path.endsWith("/archive"))).toBe(true),
    );
    // Archiving can be taken back, so the toast that says it offers that.
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.method === "POST" && c.path.endsWith("/restore"))).toBe(true),
    );
  });
});

describe("putting away a campaign that will not go on", () => {
  it.each([
    ["one stopped half-way", { status: "paused" }, true],
    ["a draft whose repeat ran, which is never deleted", { status: "draft" }, true],
    ["one that is calling", { status: "running" }, false],
    ["a draft that never called", { status: "draft", launched_at: null }, false],
  ] as const)("%s", async (_what, over, offered) => {
    await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([{ ...FINISHED, launched_at: "2026-10-14T04:30:00Z", ...over }]),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More for Old reminders" }));
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Archive" }) !== null).toBe(offered);
  });
});

describe("archiving a campaign that promised call-backs (D-1218)", () => {
  it("says how many are called off, before and after, and that Undo does not bring them back", async () => {
    await renderClientPage(<ToastProvider>{listPage()}</ToastProvider>, {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([FINISHED]),
      [`/v1/campaigns/${FINISHED.id}`]: progressFixture({ id: FINISHED.id, status: "completed", call_backs_waiting: 3 }),
      [`POST /v1/campaigns/${FINISHED.id}/archive`]: { changed: true, status: "completed", call_backs_called_off: 3 },
    });
    await chooseIn("More for Old reminders", "Archive");
    expect(
      await screen.findByText("The 3 call-backs it promised are called off. Restore does not bring them back."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(await screen.findByText("Campaign archived. 3 call-backs called off.")).toBeTruthy();
    expect(screen.getByText("Undo brings the campaign back, not the call-backs.")).toBeTruthy();
  });
});

describe("the first visit", () => {
  it("shows the three steps and one way to start, and no toolbar over nothing", async () => {
    const { container } = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([]),
    });
    await screen.findByRole("heading", { name: "No campaigns yet" });
    // One link by that name on the page: the toolbar's own waits for a first campaign.
    expect(screen.getByRole("link", { name: "New campaign" }).getAttribute("href")).toBe(
      "/c/acme/campaigns/new",
    );
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(container.querySelectorAll("ol li")).toHaveLength(3);
    expect(container.textContent).not.toContain("No campaign matches");
  });

  it("offers no start to a reader who may not run campaigns", async () => {
    await renderClientPage(listPage(), {
      "/v1/me": READER,
      [LIST_PATH]: pageFixture([]),
    });
    await screen.findByRole("heading", { name: "No campaigns yet" });
    expect(screen.queryByRole("link", { name: "New campaign" })).toBeNull();
  });
});

describe("a page that loses its rows", () => {
  it("steps back to the last page that has campaigns instead of saying none match", async () => {
    // Twenty-six running campaigns; the one on page 2 finishes while it is open.
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...RUNNING,
      id: `0192f0aa-2222-7000-8000-${String(100 + i).padStart(12, "0")}`,
      name: `Campaign ${i + 1}`,
    }));
    const last = { ...RUNNING, id: "0192f0aa-2222-7000-8000-000000000999", name: "The last one" };
    const counts = { ...pageFixture([]).status_counts, running: 26 };
    const first = "/v1/campaigns/page?limit=25&offset=0&status=running";
    const second = "/v1/campaigns/page?limit=25&offset=25&status=running";
    window.history.replaceState(null, "", "/c/acme/campaigns?status=running");
    const table: Record<string, unknown> = {
      "/v1/me": ME,
      [first]: { items: many, total: 26, status_counts: counts, archived_total: 0 },
      [second]: { items: [last], total: 26, status_counts: counts, archived_total: 0 },
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      await renderClientPage(listPage(), table, "acme", client);
      fireEvent.click(await screen.findByRole("button", { name: "Page 2" }));
      expect(await screen.findByRole("link", { name: "The last one" })).toBeTruthy();

      const after = { ...counts, running: 25, completed: 1 };
      table[second] = { items: [], total: 25, status_counts: after, archived_total: 0 };
      table[first] = { items: many, total: 25, status_counts: after, archived_total: 0 };
      await act(async () => {
        await client.refetchQueries({ queryKey: ["campaigns"] });
      });

      expect(await screen.findByRole("link", { name: "Campaign 1" })).toBeTruthy();
      expect(screen.queryByText("No campaign matches.")).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("makes one copy when Duplicate is pressed twice at once", async () => {
    const { calls } = await renderClientPage(listPage(), {
      "/v1/me": ME,
      [LIST_PATH]: pageFixture([CAMPAIGN]),
      [`POST /v1/campaigns/${CAMPAIGN_ID}/duplicate`]: { id: "0192f0aa-2222-7000-8000-000000000099" },
    });
    const duplicate = await chooseIn(`More for ${CAMPAIGN.name}`, "Duplicate");
    fireEvent.click(duplicate);
    const copies = () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/duplicate"));
    await vi.waitFor(() => expect(copies().length).toBeGreaterThan(0));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(copies()).toHaveLength(1);
  });
});
