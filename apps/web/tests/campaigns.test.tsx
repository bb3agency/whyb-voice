import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import EditCampaignPage from "@/app/c/[slug]/campaigns/[campaignId]/edit/page";
import { nameFromGoal } from "@/app/c/[slug]/campaigns/campaignForm";
import type { Agent } from "@/lib/api/agents";
import type { CallOutcomes } from "@/lib/api/callOutcomes";
import type { LaunchCheck } from "@/lib/api/campaigns";
import type { Me } from "@/lib/api/client";
import { useCopilotSurfaceHolder, type SurfaceHolder } from "@/lib/copilot/registry";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";

import { NOT_COLD_CALLING, TO_CONFIRM,
  FIXTURE_AGENT_ID as AGENT_ID,
  FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID,
  campaignPage,
  contactsFixture,
  contactsPath,
  detailRoutes,
  dltRegistrationRoute,
  newCampaignPage,
  openTab,
  progressFixture,
  resultsFixture,
  workspaceFixture,
  openRows,
} from "./campaignFixtures";
import { noContent, problem, renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * The campaign screens at their own addresses (D-773): the list, the create page and one
 * campaign. Mostly negative assertions, because each bug here is something SHOWN that
 * should not have been: an assertion nobody made in the consent record, a zero over a
 * campaign we could not read, a control the server refuses, a rule name in the DOM.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:dispatch", "calls:place", "billing:read", "kb:write"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};


const AGENT: Agent = {
  id: AGENT_ID,
  name: "Outbound follow-up",
  direction: "outbound",
  status: "live",
  // `te-IN`, not `te`: the column now carries a CHECK and `AgentOut` a union, so a
  // fixture holding a tag the server cannot store no longer compiles.
  language_primary: "te-IN",
  reply_languages: ["te-IN"],
  // Hard rule 5: an agent ALWAYS carries a non-null disclosure line, and an outbound
  // campaign agent is the case the rule exists for. This fixture omitted it entirely —
  // `as unknown as Agent` is why nobody noticed.
  disclosure_line:
    "Namaskaram, this is an AI assistant calling for Sri Clinic.",
  // D-163 split the bundled line into two notices with two switches. The fixture keeps
  // both ON, which is what a new agent is born with, and carries the server-composed
  // `opening_line` rather than joining the two sentences here — the screens read that
  // field, so a fixture that computed it would be testing its own arithmetic.
  ai_disclosure_line:
    "Namaskaram, this is an AI assistant calling for Sri Clinic.",
  ai_disclosure_enabled: true,
  recording_notice_line: "This call is being recorded.",
  caller_memory_notice_line: "I keep a short note of what you ask about.",
  caller_memory_enabled: false,
  caller_memory_available: true,
  caller_memory_paused: false,
  caller_has_screen: false,
  purpose: "sales",
  recording_notice_enabled: true,
  opening_line:
    "Namaskaram, this is an AI assistant calling for Sri Clinic. This call is being recorded.",
  script_opening_line: "",
  first_words: "Namaskaram, this is an AI assistant calling for Sri Clinic. This call is being recorded.",
  truthful_answer_rule:
    "Whatever these settings say, the agent always answers honestly when a caller asks.",
  engine: "pipecat",
  published: true,
  // D-440 widened `AgentOut`: an agent knows when it was retired (NULL until it is) and
  // how many lines it answers in parallel, which is the one honest per-agent deployment
  // fact the API carries. Both are REQUIRED on the wire, so a fixture without them is not
  // an agent this server can send.
  archived_at: null,
  inbound_number_count: 1,
  extraction_fields: [],
  // D-454: inheriting all the way up, which is what this fixture always meant.
};

const BLOCKED: LaunchCheck = {
  ready: false,
  blockers: [{ rule: "no_contacts", reason: "The campaign has no contacts." }],
};

/** The account's own lines: two calls at once, the paid default. */
const CALL_LINES = { call_lines: 2, in_progress: 0, on_trial: false };

/** The reads the create page is built from. */
function newRoutes(extra: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    "/v1/agents": [AGENT],
    "/v1/campaigns/numbers": [],
    "/v1/campaigns/templates": [],
    "/v1/call-outcomes": OUTCOMES,
    "/v1/call-lines": CALL_LINES,
    ...dltRegistrationRoute(),
    ...extra,
  };
}

/** An earlier campaign's own endings: the two that move a lead up are offered as goals. */
const OUTCOMES: CallOutcomes = {
  max_outcomes: 8, full: false,
  jobs: [
    {
      kind: "campaign",
      id: "c-earlier",
      name: "Diwali offer",
      agent_id: AGENT_ID,
      agent_name: "Outbound follow-up",
      starting: false,
      digest: "o1",
      draft: "done",
      outcomes: [
        { key: "booked_visit", label: "Booked a visit", meaning: "", counts_when: "", not_when: "", lead_status: "hot" },
        { key: "wants_price", label: "Wants the price list", meaning: "", counts_when: "", not_when: "", lead_status: "interested" },
        { key: "not_now", label: "Not now", meaning: "", counts_when: "", not_when: "", lead_status: "contacted" },
      ],
    },
  ],
};

/** One campaign's page, with `progress` and the launch check answered as given. */
function detail(progress: unknown, extra: Routes = {}): Routes {
  return {
    "/v1/me": ME,
    "/v1/agents": [AGENT],
    ...detailRoutes(),
    [`/v1/campaigns/${CAMPAIGN_ID}`]: progress,
    [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: BLOCKED,
    ...extra,
  };
}

const PURPOSE_FIELD = "Why are you calling them?";
const GOAL_FIELD = "What should a good call end with?";

const UNCONFIRMED = {
  ready: false,
  blockers: [{ rule: "consent_provenance_missing", reason: "Confirm that this is not cold calling." }],
};
const TICK = /This is not cold calling/;

describe("the tick before a campaign starts (founder, 30 Dec 2026)", () => {
  const draft = progressFixture({ not_cold_calling: TO_CONFIRM, total: 2, contacts: { pending: 2 } });
  const waiting = { [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: UNCONFIRMED };
  const posted = (calls: readonly { method: string; path: string }[]) =>
    calls.filter((c) => c.method === "POST").map((c) => c.path);

  it("is asked in the start window, unticked, and nothing starts without it", async () => {
    const { calls } = await renderClientPage(campaignPage(), detail(draft, waiting));
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0] as HTMLElement);
    const window_ = await screen.findByRole("dialog", { name: "Start this campaign?" });
    const tick = within(window_).getByRole("checkbox", { name: TICK }) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    expect(window_.textContent).toContain("It is not a bought list.");
    fireEvent.click(within(window_).getByRole("button", { name: "Start campaign" }));
    expect(await within(window_).findByText("Tick the box first.")).toBeTruthy();
    expect(posted(calls)).toEqual([]);
  });

  it("keeps the tick, in the words that were read, and then starts", async () => {
    const { calls } = await renderClientPage(
      campaignPage(),
      detail(draft, {
        ...waiting,
        [`POST /v1/campaigns/${CAMPAIGN_ID}/not-cold-calling`]: null,
        [`POST /v1/campaigns/${CAMPAIGN_ID}/launch`]: { status: "running", dialable: 2, dnc_scrubbed: 0 },
      }),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0] as HTMLElement);
    const window_ = await screen.findByRole("dialog", { name: "Start this campaign?" });
    fireEvent.click(within(window_).getByRole("checkbox", { name: TICK }));
    fireEvent.click(within(window_).getByRole("button", { name: "Start campaign" }));
    await vi.waitFor(() =>
      expect(posted(calls)).toEqual([
        `/v1/campaigns/${CAMPAIGN_ID}/not-cold-calling`,
        `/v1/campaigns/${CAMPAIGN_ID}/launch`,
      ]),
    );
    expect(JSON.parse(calls.find((c) => c.path.endsWith("/not-cold-calling"))?.body ?? "{}")).toEqual({
      confirmed: true,
      statement_version: 1,
    });
  });

  it("asks no question about the list among the checks", async () => {
    const { container } = await renderClientPage(campaignPage(), detail(draft, waiting));
    await openTab("Checks");
    expect(await screen.findByText("Everything checks out.")).toBeTruthy();
    expect(container.textContent).not.toContain("Where did this list come from?");
    expect(screen.getByRole("checkbox", { name: TICK })).toBeTruthy();
  });

  it("asks it of a stopped campaign that people were added to", async () => {
    const stopped = progressFixture({ status: "paused", launched_at: "2026-08-11T06:00:00Z", not_cold_calling: { ...NOT_COLD_CALLING, needed: true } });
    await renderClientPage(campaignPage(), detail(stopped));
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0] as HTMLElement);
    expect(within(await screen.findByRole("dialog")).getByRole("checkbox", { name: TICK })).toBeTruthy();
  });

  it("says on a started campaign who confirmed it and when", async () => {
    await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "running", launched_at: "2026-08-11T06:00:00Z", not_cold_calling: NOT_COLD_CALLING })),
    );
    await openTab("Settings");
    expect(await screen.findByText("Not cold calling")).toBeTruthy();
    expect(screen.getByText(/^Confirmed by Asha, 10 Aug/)).toBeTruthy();
  });

  it("lets a running campaign held by an old tick be confirmed where it says so", async () => {
    const { calls } = await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "running",
          launched_at: "2026-08-11T06:00:00Z",
          not_cold_calling: { ...NOT_COLD_CALLING, needed: true },
          not_calling: [{ rule: "consent_too_old", reason: "Confirmed more than 365 days ago." }],
        }),
        { [`POST /v1/campaigns/${CAMPAIGN_ID}/not-cold-calling`]: null },
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: TICK }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await vi.waitFor(() => expect(posted(calls)).toEqual([`/v1/campaigns/${CAMPAIGN_ID}/not-cold-calling`]));
  });
});

describe("the kind of call on Edit", () => {
  it("asks before leaving only once something is changed", async () => {
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({ [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture() }),
    );
    const name = await screen.findByLabelText("Name");
    expect(hasOpenDrafts()).toBe(false);
    fireEvent.change(name, { target: { value: "Pongal offer" } });
    expect(hasOpenDrafts()).toBe(true);
    fireEvent.change(name, { target: { value: "Diwali offer" } });
    expect(hasOpenDrafts()).toBe(false);
  });

  it("offers Service only while WHYB Voice's telemarketer registration is not live, and never Transactional", async () => {
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({ [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ classification: "service" }) }),
    );
    expect(await screen.findByRole("radio", { name: /Service/ })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Promotional/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Transactional/ })).toBeNull();
  });

  it("offers Promotional once the telemarketer registration is live", async () => {
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ classification: "service" }),
        ...dltRegistrationRoute(true),
      }),
    );
    expect(await screen.findByRole("radio", { name: /Promotional/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Service/ })).toBeTruthy();
  });
});

describe("a campaign whose progress could not be read", () => {
  it("reports the failure and invents no counts", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(
        problem(503, {
          title: "Upstream unavailable",
          detail: "We could not read this campaign just now.",
          retryable: true,
        }),
      ),
    );
    await screen.findByRole("alert");
    expect(container.textContent).toContain("We could not read this campaign just now.");
    expect(container.textContent).not.toContain("Picked up");
    expect(screen.queryByRole("button", { name: "Launch campaign" })).toBeNull();
    expect(container.textContent).not.toContain("Everything checks out.");
  });

  it("shows a skeleton rather than a zero while the request is in flight", async () => {
    const { container } = await renderClientPage(campaignPage(), detail(stillLoading()));
    expect(container.querySelector("[data-loading-shape]")).not.toBeNull();
    expect(container.textContent).not.toContain("0 people");
  });
});

describe("choosing which agent makes the calls (D-440)", () => {
  const agentIn = (over: Partial<Agent>): Agent => ({ ...AGENT, ...over });

  it("never offers an archived agent", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ id: CAMPAIGN_ID, status: "draft" }), {
        "/v1/agents": [
          agentIn({ id: "a-live", name: "Follow-ups" }),
          agentIn({
            id: "a-old",
            name: "Retired dialler",
            status: "archived",
            archived_at: "2026-07-02T09:30:00Z",
            published: false,
          }),
        ],
      }),
    );
    await openRows();
    const agents = await screen.findByRole("group", { name: "Which agent makes these calls" });
    const options = within(agents)
      .getAllByRole("radio")
      .map((radio) => radio.closest("label")?.textContent ?? "")
      .join(" | ");
    expect(options).toContain("Follow-ups");
    expect(options).not.toContain("Retired dialler");
    expect(container.textContent).not.toContain("Retired dialler");
  });

  it("marks an agent that cannot dial yet", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ id: CAMPAIGN_ID, status: "draft", agent_id: "a-draft" }), {
        "/v1/agents": [agentIn({ id: "a-draft", name: "Half built", status: "draft", published: false })],
      }),
    );
    await openRows();
    const agents = await screen.findByRole("group", { name: "Which agent makes these calls" });
    expect(within(agents).getByRole("radio", { name: /Half built/ }).closest("label")?.textContent).toContain(
      "Not calling yet",
    );
    // Said kindly, with the way to fix it: the campaign can still be built.
    expect(container.textContent).toContain("Build it now.");
    expect(screen.getByRole("link", { name: "Open Half built" })).toBeTruthy();
  });

  it("does not claim there is no agent when /v1/agents failed", async () => {
    const { container } = await renderClientPage(
      newCampaignPage(),
      newRoutes({
        "/v1/agents": problem(503, {
          title: "Upstream unavailable",
          detail: "We could not read that just now.",
          retryable: true,
        }),
      }),
    );
    await screen.findByRole("alert");
    expect(container.textContent).not.toContain("No agent is set up yet");
  });

  it("says so when the server really answered with no agents", async () => {
    await renderClientPage(newCampaignPage(), newRoutes({ "/v1/agents": [] }));
    await screen.findByText(/No agent is set up yet/);
  });
});

describe("the number picker", () => {
  it("offers every number of the account that can make calls on Edit, whichever agent answers it", async () => {
    const base = {
      series: "standard",
      dlt_status: "unregistered",
      supplied_by_us: true,
      answerable: true,
      direction: "both" as const,
      inr_per_month: null,
      activated: true,
      releasable: false,
    };
    const { container } = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture(),
        "/v1/campaigns/numbers": [
          { ...base, id: "n-ok", e164: "+918041000001", agent_id: AGENT_ID, places_calls: true },
          {
            ...base,
            id: "n-in",
            e164: "+918041000002",
            agent_id: AGENT_ID,
            places_calls: false,
            direction: "inbound" as const,
          },
          { ...base, id: "n-other", e164: "+918041000003", agent_id: "someone-else", places_calls: true },
        ],
      }),
    );
    const picker = (await screen.findByRole("combobox", { name: /^Calling from/ })) as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => o.value)).toEqual(["", "n-ok", "n-other"]);
    expect(container.textContent).toContain("Any of your numbers. Every agent can call from them.");
  });
});

describe("the calling number once a start is planned", () => {
  it("says how to change it, and not that the checks passed", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "scheduled", scheduled_start_at: "2027-01-01T05:00:00Z", total: 3, to_call: 3 })),
    );
    await openTab("Settings");
    if (!screen.queryByRole("combobox", { name: /^Calling from/ })) fireEvent.click(await screen.findByRole("button", { name: /^Call settings/ }));
    expect(await screen.findByText("Cancel the planned start to change this.")).toBeTruthy();
    expect(container.textContent).not.toContain("the checks passed on this number");
  });
});

describe("creating a campaign", () => {
  it("makes one draft with the first agent that can call, and nothing else", async () => {
    const rendered = await renderClientPage(
      newCampaignPage(),
      newRoutes({ "POST /v1/campaigns": { id: CAMPAIGN_ID, status: "draft" } }),
    );
    const created = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "POST" && c.path === "/v1/campaigns");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(created).toMatchObject({ agent_id: AGENT_ID, classification: "service" });
    expect(created.name).toMatch(/^New campaign, /);
    expect(rendered.calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("passes over an agent that only answers calls while another can ring people", async () => {
    const rendered = await renderClientPage(
      newCampaignPage(),
      newRoutes({
        "/v1/agents": [
          { ...AGENT, id: "a-reception", name: "Reception", direction: "inbound" },
          { ...AGENT, id: "a-caller", name: "Follow-ups", direction: "outbound" },
        ],
        "POST /v1/campaigns": { id: CAMPAIGN_ID, status: "draft" },
      }),
    );
    await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "POST" && c.path === "/v1/campaigns");
      expect(JSON.parse(call?.body ?? "{}")).toMatchObject({ agent_id: "a-caller" });
    });
  });

  it("shows the server's refusal when the draft is refused, with a way to try again", async () => {
    await renderClientPage(
      newCampaignPage(),
      newRoutes({
        "POST /v1/campaigns": problem(409, {
          title: "Campaigns are locked",
          detail: "Campaigns open once your account is verified.",
          retryable: false,
        }),
      }),
    );
    await screen.findByText("Campaigns open once your account is verified.");
  });
});

describe("calls at once on the create page", () => {
  it("leaves the calls at once to the server, which starts a campaign at the most", async () => {
    const rendered = await renderClientPage(
      newCampaignPage(),
      newRoutes({
        "POST /v1/campaigns": { id: CAMPAIGN_ID, status: "draft" },
      }),
    );
    const created = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "POST" && c.path === "/v1/campaigns");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(created).not.toHaveProperty("concurrency");
  });

  it("offers the campaign's own bound on Edit and says so when the account's lines could not be read", async () => {
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture(),
        "/v1/call-lines": problem(503, { title: "Unavailable", retryable: true }),
      }),
    );
    expect(await screen.findByText("We could not check your account's limit. It still applies.")).toBeTruthy();
  });
});

describe("the call settings", () => {
  it("say a change is not saved, and ask before leaving with it", async () => {
    await renderClientPage(campaignPage(), detail(progressFixture()));
    await openTab("Settings");
    const from = await screen.findByLabelText("From");
    expect(screen.queryByText("You have unsaved changes.")).toBeNull();
    fireEvent.change(from, { target: { value: "11:00" } });
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
    expect(hasOpenDrafts()).toBe(true);
  });

  it("send only what was changed, so a page left open puts nothing back", async () => {
    const { calls } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "draft" }), { [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: noContent() }),
    );
    await openTab("Settings");
    const settings = (await screen.findByLabelText("From")).closest("section")!;
    const save = within(settings).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "11:00" } });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const sent = JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}") as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(["calling_hours"]);
  });
});

describe("one campaign's page", () => {
  it("offers Edit and Delete on a draft, and Delete restates what it does before it acts", async () => {
    const rendered = await renderClientPage(campaignPage(), detail(progressFixture()));
    // The group draws a phone menu and a desktop one; CSS shows one, jsdom has both.
    const more = (await screen.findAllByRole("button", { name: "More actions for Diwali offer" }))[1]!;
    fireEvent.click(more);
    expect((await screen.findByRole("menuitem", { name: "Edit" })).getAttribute("href")).toBe(
      `/c/acme/campaigns/${CAMPAIGN_ID}/edit`,
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete draft…" }));
    expect(screen.getByText("Delete this draft?")).toBeTruthy();
    expect(rendered.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("keeps the way back to the list through Edit", async () => {
    window.history.replaceState(null, "", "/?from=list");
    try {
      await renderClientPage(campaignPage(), detail(progressFixture()));
      expect(screen.getByRole("link", { name: "All campaigns" })).toBeTruthy();
      fireEvent.click((await screen.findAllByRole("button", { name: "More actions for Diwali offer" }))[1]!);
      expect((await screen.findByRole("menuitem", { name: "Edit" })).getAttribute("href")).toBe(
        `/c/acme/campaigns/${CAMPAIGN_ID}/edit?from=list`,
      );
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("says an operator-archived campaign calls nobody, why, and offers only Restore and a copy (F-10)", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "paused",
          launched_at: "2026-10-14T04:30:00Z",
          archived_at: "2026-11-05T10:00:00Z",
          archived_by_realm: "admin",
          archive_reason: "Several people asked not to be called",
        }),
      ),
    );
    await screen.findByText("Archived. It calls nobody.");
    expect(container.textContent).toContain("Why: Several people asked not to be called");
    expect(screen.getAllByRole("button", { name: /Restore/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
  });

  it("says why Restore was refused on an archived campaign's own page", async () => {
    await renderClientPage(
      <ToastProvider>{campaignPage()}</ToastProvider>,
      detail(progressFixture({ status: "paused", launched_at: "2026-10-14T04:30:00Z", archived_at: "2026-11-05T10:00:00Z" }), {
        [`POST /v1/campaigns/${CAMPAIGN_ID}/restore`]: problem(404, {
          title: "Campaign not found",
          detail: "This campaign was deleted meanwhile.",
        }),
      }),
    );
    await screen.findByText("Archived. It calls nobody.");
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
    expect(await screen.findAllByText(/This campaign was deleted meanwhile\./)).not.toHaveLength(0);
  });

  it("says Not calling, with the reason, for a running campaign the gate refuses", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "running",
          launched_at: "2026-10-14T04:30:00Z",
          not_calling: [{ rule: "national_dnd_scrub_expired", reason: "The scrub expired." }],
        }),
      ),
    );
    await screen.findByText("Not calling anyone right now");
    expect(container.textContent).not.toContain("Running");
    expect(container.textContent).toContain("national do-not-disturb check");
  });

  it("gives a running campaign stopped by an offer in its agent's script a way to that agent", async () => {
    await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "running",
          launched_at: "2026-10-14T04:30:00Z",
          not_calling: [{ rule: "script_promotional", reason: "The script is promotional." }],
        }),
      ),
    );
    await screen.findByText("Not calling anyone right now");
    expect(screen.getByRole("link", { name: "Open the agent" }).getAttribute("href")).toBe(
      `/c/acme/agents/${AGENT_ID}`,
    );
  });

  it("gives a draft refused for the truthful-answer rule a way to the agent that lost it", async () => {
    await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "draft" }), {
        [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: {
          ready: false,
          blockers: [
            { rule: "truthful_answer_drift", reason: "This agent is no longer carrying the rule. Publish it again." },
          ],
        },
      }),
    );
    await openTab("Checks");
    await screen.findByText(/no longer carrying the rule/);
    expect(screen.getByRole("link", { name: "Open the agent" }).getAttribute("href")).toBe(
      `/c/acme/agents/${AGENT_ID}`,
    );
  });

  it("answers Stop in the page's own words, once", async () => {
    let status = "running";
    await renderClientPage(
      <ToastProvider>{campaignPage()}</ToastProvider>,
      detail(progressFixture({ status, launched_at: "2026-10-14T04:30:00Z" }), {
        [`/v1/campaigns/${CAMPAIGN_ID}`]: () => progressFixture({ status, launched_at: "2026-10-14T04:30:00Z" }),
        [`POST /v1/campaigns/${CAMPAIGN_ID}/pause`]: () => {
          status = "paused";
          return new Response(null, { status: 204 });
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Stop campaign" }));
    expect(await screen.findByText("Campaign stopped")).toBeTruthy();
    expect(screen.getByText("Start it again whenever you like.")).toBeTruthy();
    expect(screen.queryByText(/resume/i)).toBeNull();
  });

  it("after the opt-out review, asks only for the press that starts it again", async () => {
    await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "paused",
          launched_at: "2026-10-14T04:30:00Z",
          pause_reason: "complaint_spike",
          complaint_reviewed_at: "2026-10-14T06:00:00Z",
        }),
        { [`/v1/campaigns/${CAMPAIGN_ID}/opt-outs`]: [] },
      ),
    );
    expect(await screen.findByText("Reviewed. Press Start campaign to go on.")).toBeTruthy();
    expect(screen.queryByText(/confirm below/)).toBeNull();
    expect(screen.queryByText(/resume now/)).toBeNull();
  });

  it("keeps the owner on the questions after an answer, with the way to the script", async () => {
    const asked = {
      id: "q-1",
      calls: 2,
      topic: "Parking",
      kind: "didnt_know",
      question: "Is there parking?",
      answer: null,
      times: 2,
      last_seen_at: "2026-10-14T05:00:00Z",
      last_call_id: null,
    };
    await renderClientPage(
      <ToastProvider>{campaignPage()}</ToastProvider>,
      detail(progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z" }), {
        [`/v1/campaigns/${CAMPAIGN_ID}/questions`]: [asked, { ...asked, id: "q-2", topic: "Fees" }],
        [`POST /v1/campaigns/${CAMPAIGN_ID}/questions/answer`]: workspaceFixture(),
      }),
    );
    await openTab("Improve");
    fireEvent.click((await screen.findAllByRole("button", { name: "Answer it" }))[0]);
    fireEvent.change(screen.getByLabelText("What should the agent say?"), { target: { value: "Yes, behind the shop." } });
    fireEvent.click(screen.getByRole("button", { name: "Keep this answer" }));
    expect(await screen.findByText("Answer added to Knowledge")).toBeTruthy();
    expect(screen.getByRole("button", { name: "See the script" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Answer it" })).toBeTruthy();
  });

  it("lets staff the owner allows into Knowledge answer a campaign's questions", async () => {
    const asked = {
      id: "q-1", calls: 2, topic: "Parking", kind: "didnt_know", question: "Is there parking?", answer: null, times: 2,
      last_seen_at: "2026-10-14T05:00:00Z", last_call_id: null,
    };
    const running = progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z" });
    const staff = (permissions: string[]) => ({
      "/v1/me": { ...ME, role: "staff", permissions },
      [`/v1/campaigns/${CAMPAIGN_ID}/questions`]: [asked],
    });
    await renderClientPage(campaignPage(), detail(running, staff(["leads:read", "kb:write"])));
    await openTab("Improve");
    const button = await screen.findByRole("button", { name: "Answer it" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    cleanup();

    await renderClientPage(campaignPage(), detail(running, staff(["leads:read"])));
    await openTab("Improve");
    const held = await screen.findByRole("button", { name: "Answer it" });
    await waitFor(() => expect(held.getAttribute("title")).toBe("Only an account owner can answer for your agents."));
    expect(held.hasAttribute("disabled")).toBe(true);
  });

  it("holds Start after a complaint spike until the review is confirmed", async () => {
    const rendered = await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "paused",
          launched_at: "2026-10-14T04:30:00Z",
          pause_reason: "complaint_spike",
          complaint_review_required: true,
        }),
        {
          [`/v1/campaigns/${CAMPAIGN_ID}/opt-outs`]: [
            {
              call_id: "call-1",
              at: "2026-10-14T05:00:00Z",
              words_redacted: "stop calling me",
              contact_name: "Priya",
            },
          ],
          [`POST /v1/campaigns/${CAMPAIGN_ID}/complaint-review`]: new Response(null, { status: 204 }),
        },
      ),
    );
    await screen.findByText("stop calling me");
    fireEvent.click(screen.getAllByRole("button", { name: "Start campaign" })[0]);
    const box = await screen.findByRole("dialog");
    expect(box.textContent).toContain("Review the opt-outs first.");
    expect((within(box).getByRole("button", { name: "Start campaign" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(box).getByRole("button", { name: "Close" }));
    const confirm = screen.getByRole("button", { name: "Confirm I've reviewed them" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /read these/ }));
    fireEvent.click(confirm);
    await vi.waitFor(() =>
      expect(
        rendered.calls.some((c) => c.method === "POST" && c.path.endsWith("/complaint-review")),
      ).toBe(true),
    );
  });

  it.each([
    [
      "a confirmed opt-out review",
      { pause_reason: "complaint_spike" as const, complaint_reviewed_at: "2026-10-14T06:00:00Z" },
    ],
    ["a spending-limit pause once the limit may be raised", { pause_reason: "spend_cap" as const }],
  ])("lets Start resume after %s; the server answers whether the cause still holds", async (_name, pause) => {
    const rendered = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "paused", launched_at: "2026-10-14T04:30:00Z", ...pause }), {
        [`/v1/campaigns/${CAMPAIGN_ID}/opt-outs`]: [],
        [`POST /v1/campaigns/${CAMPAIGN_ID}/resume`]: new Response(null, { status: 204 }),
      }),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0]);
    const box = await screen.findByRole("dialog");
    const start = within(box).getByRole("button", { name: "Start campaign" }) as HTMLButtonElement;
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    await vi.waitFor(() =>
      expect(rendered.calls.some((c) => c.method === "POST" && c.path.endsWith("/resume"))).toBe(true),
    );
  });

  it("names an out-of-credit pause and links to adding credit", async () => {
    await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({ status: "paused", launched_at: "2026-10-14T04:30:00Z", pause_reason: "out_of_credit" }),
      ),
    );
    expect((await screen.findAllByText("Paused: out of credit")).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toBe(
      "/c/acme/billing?tab=credits",
    );
  });

  it("shows each person's outcome with their next try and a link to the call", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z", total: 1 }), {
        [contactsPath()]: contactsFixture({
          total: 1,
          counts: { ...contactsFixture().counts, busy: 1 },
          items: [
            {
              id: "cc-1",
              name: "Priya",
              phone_e164: "+919876543210",
              outcome: "busy",
              attempts: 1,
              last_attempt_at: "2026-10-14T05:00:00Z",
              included: true,
              will_retry: true,
              number_gone: false,
              next_attempt_at: "2026-10-14T05:30:00Z",
              call_id: "call-9",
            },
          ],
        }),
        [`/v1/campaigns/${CAMPAIGN_ID}/results`]: resultsFixture({
          contacts: 1,
          tried: 1,
          pickup_rate: 0,
          credits_spent_inr: "12.50",
        }),
      }),
    );
    await openTab("People");
    expect(await screen.findAllByText("Busy")).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "Open the call with Priya" }).getAttribute("href")).toBe("/c/acme/calls/call-9");
    // One word on the row; the tries and the rest open with the name.
    expect(container.textContent).not.toContain("Try 1 of 3");
    fireEvent.click(screen.getByRole("button", { name: "What happened with Priya" }));
    expect(container.textContent).toContain("Next try");
    expect(container.textContent).toContain("Try 1 of 3");
    // The money is in the results, a tab away from the people.
    await openTab("Progress");
    expect(await screen.findByText(/₹12\.5/)).toBeTruthy();
  });

  it("says why a person not called yet is waiting and when they are tried", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z", total: 1 }), {
        [contactsPath()]: contactsFixture({
          total: 1,
          counts: { ...contactsFixture().counts, not_called: 1 },
          items: [
            {
              id: "cc-2",
              name: "Ravi",
              phone_e164: "+919876543211",
              outcome: "not_called",
              attempts: 0,
              last_attempt_at: null,
              included: true,
              will_retry: false,
              number_gone: false,
              next_attempt_at: null,
              waiting_reason: "Called recently, so this campaign waits before ringing them again.",
              waiting_until: "2026-10-18T05:30:00Z",
              call_id: null,
            },
          ],
        }),
      }),
    );
    await openTab("People");
    fireEvent.click(await screen.findByRole("button", { name: "What happened with Ravi" }));
    expect(container.textContent).toContain("Called recently, so this campaign waits");
    expect(container.textContent).toContain("Next try");
  });

  it("breaks the results down by the agent's outcomes and each choice it asks about", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z", total: 3 }), {
        [`/v1/campaigns/${CAMPAIGN_ID}/results`]: resultsFixture({
          contacts: 3,
          tried: 3,
          business_outcomes: [{ key: "onboarded", label: "Onboarded", count: 2 }],
          business_outcomes_unset: 1,
          fields: [
            {
              key: "registered",
              label: "Registered on the app",
              values: [
                { value: "Yes", count: 2 },
                { value: "No", count: 0 },
              ],
              not_captured: 1,
            },
          ],
          leads: 9,
          interested_leads: 3,
          recent_leads: [{ id: "lead-1", name: "రాము", status: "interested", updated_at: "2026-10-14T05:00:00Z" }],
        }),
      }),
    );
    await openTab("Progress");
    await screen.findByText("What people said");
    // How the counts are made sits behind the heading's info button, not on the page.
    expect(screen.getByRole("button", { name: "About What people said" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "How it ended" }).textContent).toBe("How it endedOnboardedAll 2 people1 ended as none of these");
    expect(screen.getByRole("region", { name: "Registered on the app" }).textContent).toBe("Registered on the appYesAll 2 who said1 did not say");
    expect(screen.getByRole("button", { name: "All its leads" })).toBeTruthy();
    // Counted as the Leads tab beside it counts them, not everybody the campaign called.
    expect(container.textContent).toContain("Showing 1 of 3, goals reached first.");
  });

  it("starts a finished campaign again from where it stopped (0.4.47)", async () => {
    await renderClientPage(
      campaignPage(),
      detail(
        progressFixture({
          status: "completed",
          launched_at: "2026-10-14T04:30:00Z",
          total: 3,
          contacts: { pending: 2, connected: 1 },
          to_call: 2,
        }),
        { [`/v1/campaigns/${CAMPAIGN_ID}/launch-check`]: { ready: true, blockers: [] } },
      ),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "Start campaign" }))[0]);
    const box = await screen.findByRole("dialog");
    expect(box.textContent).toContain("It carries on from where it stopped.");
    expect(box.textContent).toContain("2 people are still to be called.");
    expect(screen.queryByRole("button", { name: "Call the unreached again" })).toBeNull();
  });
});

describe("the saved test numbers", () => {
  it("says the list did not load, and saves nothing over it, rather than showing none", async () => {
    const rendered = await renderClientPage(
      campaignPage(),
      detail(progressFixture(), {
        [`/v1/campaigns/${CAMPAIGN_ID}/test-numbers`]: problem(503, { title: "Service unavailable" }),
      }),
    );
    const section = (await screen.findByRole("button", { name: "Test call" })).closest("section") as HTMLElement;
    expect(await within(section).findByText("Did not load")).toBeTruthy();
    await openRows();
    expect((await within(section).findByRole("alert")).textContent).toContain("Service unavailable");
    fireEvent.change(within(section).getByLabelText("Your number"), { target: { value: "98765 43210" } });
    const save = within(section).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    // Saving replaces the whole list, so it waits for the list it would replace.
    expect(save.disabled).toBe(true);
    expect(rendered.calls.some((c) => c.method === "PUT" && c.path.endsWith("/test-numbers"))).toBe(false);
  });
});

describe("editing a draft", () => {
  it("reads the draft's settings back and sends only the edit the server takes", async () => {
    const rendered = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({
          name: "Autumn",
          retry_policy: { max_attempts: 2, gaps_minutes: [60], spread: true },
        }),
        [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: new Response(null, { status: 204 }),
      }),
    );
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    expect(name.value).toBe("Autumn");
    expect(rendered.container.textContent).toContain("2 tries, 1 hour apart");
    fireEvent.change(name, { target: { value: "Autumn recall" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const sent = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "PATCH");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(sent.name).toBe("Autumn recall");
    expect(sent.retry_policy).toEqual({ max_attempts: 2, gaps_minutes: [60] });
  });

  it("holds a draft that asked for more calls at once than the account's lines to those lines", async () => {
    const rendered = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ concurrency: 5 }),
        [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: new Response(null, { status: 204 }),
      }),
    );
    const pace = await screen.findByRole("radiogroup", { name: "Calls at the same time" });
    expect(within(pace).getByRole("radio", { name: "2" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const sent = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "PATCH");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(sent.concurrency).toBe(2);
  });

  it("offers no form for a campaign that has started", async () => {
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({ [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ status: "running" }) }),
    );
    await screen.findByText(/Only a draft can be changed/);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("Pip on the campaign pages", () => {
  it("offers Pip to write the script in the draft's Script section, and sends nothing until asked", async () => {
    const rendered = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ id: CAMPAIGN_ID, status: "draft" })),
    );
    // The next thing to do stands open: there is a goal and no script yet.
    await screen.findByRole("heading", { name: "Let Pip, our AI agent, write the script" });
    expect(rendered.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("offers to answer questions about a launched campaign", async () => {
    await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "completed", launched_at: "2026-10-14T04:30:00Z" })),
    );
    await openTab("Progress");
    await screen.findByRole("button", { name: /^Ask Pip about this campaign/ });
  });
});

describe("nameFromGoal", () => {
  it("names the goal and the IST day, and gives nothing for a blank goal", () => {
    // 19:00 UTC on 4 Nov is already 5 Nov in India.
    expect(nameFromGoal("  Booked   a visit ", new Date("2026-11-04T19:00:00Z"))).toBe("Booked a visit, 5 Nov");
    expect(nameFromGoal("   ")).toBe("");
  });
});

describe("what a campaign is for", () => {
  it("offers the agent's own outcomes that move a lead up as goals on Edit, and sends the one picked", async () => {
    const rendered = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture(),
        [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: new Response(null, { status: 204 }),
      }),
    );
    const suggestions = await screen.findByRole("group", { name: "Goal suggestions" });
    expect(within(suggestions).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Booked a visit",
      "Wants the price list",
    ]);
    fireEvent.click(within(suggestions).getByRole("button", { name: "Booked a visit" }));
    expect((screen.getByRole("textbox", { name: GOAL_FIELD }) as HTMLInputElement).value).toBe("Booked a visit");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const sent = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "PATCH");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(sent.goal).toBe("Booked a visit");
  });

  it("reads them back on Edit and sends the changed goal", async () => {
    const rendered = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture(),
        [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: new Response(null, { status: 204 }),
      }),
    );
    const goal = (await screen.findByRole("textbox", { name: GOAL_FIELD })) as HTMLInputElement;
    expect(goal.value).toBe("They book a service visit");
    expect((screen.getByRole("textbox", { name: PURPOSE_FIELD }) as HTMLInputElement).value).toBe(
      "Our Diwali offer on service plans",
    );
    fireEvent.change(goal, { target: { value: "They renew the plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const sent = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "PATCH");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(sent.goal).toBe("They renew the plan");
    expect(sent.purpose).toBe("Our Diwali offer on service plans");
  });

  it("says a missing name under its own box, and goes to it", async () => {
    const { calls } = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({ [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture() }),
    );
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Give this campaign a name.");
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("keeps the draft's number when the list of numbers did not load", async () => {
    const numberId = "0192f0aa-7777-7000-8000-000000000abc";
    const rendered = await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({
        [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture({ number_id: numberId }),
        "/v1/campaigns/numbers": problem(403, { title: "Not now", detail: "We could not read your numbers." }),
        [`PATCH /v1/campaigns/${CAMPAIGN_ID}`]: new Response(null, { status: 204 }),
      }),
    );
    await screen.findByRole("textbox", { name: GOAL_FIELD });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const sent = await vi.waitFor(() => {
      const call = rendered.calls.find((c) => c.method === "PATCH");
      expect(call).toBeDefined();
      return JSON.parse(call!.body ?? "{}");
    });
    expect(sent.number_id).toBe(numberId);
  });

  it("keeps the draft's saved name when its goal is read back on Edit", async () => {
    // The edit page sets the saved name and then the saved goal in one pass; the name must
    // not be replaced by one made from the goal.
    await renderClientPage(
      <EditCampaignPage params={Promise.resolve({ slug: "acme", campaignId: CAMPAIGN_ID })} />,
      newRoutes({ [`/v1/campaigns/${CAMPAIGN_ID}`]: progressFixture() }),
    );
    const name = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    expect(name.value).toBe("Diwali offer");
    fireEvent.change(screen.getByRole("textbox", { name: GOAL_FIELD }), { target: { value: "They renew" } });
    expect(name.value).toBe("Diwali offer");
  });

  it("shows the goal on the campaign, how many reached it, and each person's verdict", async () => {
    const { container } = await renderClientPage(
      campaignPage(),
      detail(progressFixture({ status: "running", launched_at: "2026-10-14T04:30:00Z", total: 1 }), {
        [contactsPath()]: contactsFixture({
          total: 1,
          counts: { ...contactsFixture().counts, connected: 1 },
          items: [
            {
              id: "cc-1",
              name: "Priya",
              phone_e164: "+919876543210",
              outcome: "connected",
              attempts: 1,
              last_attempt_at: "2026-10-14T05:00:00Z",
              included: true,
              will_retry: false,
              number_gone: false,
              next_attempt_at: null,
              call_id: "call-9",
              goal_reached: "yes",
              goal_reason: "They booked a visit for Saturday before the call ended.",
            },
          ],
        }),
        [`/v1/campaigns/${CAMPAIGN_ID}/results`]: resultsFixture({
          contacts: 1,
          tried: 1,
          people_answered: 4,
          goal: { reached: 3, not_reached: 0, unclear: 1, not_judged: 0 },
        }),
      }),
    );
    await openTab("People");
    fireEvent.click(await screen.findByRole("button", { name: "What happened with Priya" }));
    expect(container.textContent).toContain("They book a service visit");
    expect(container.textContent).toContain("Campaign goal reached");
    // The why sits under the verdict, so "Campaign goal unclear" on a row says what was missing.
    expect(container.textContent).toContain("They booked a visit for Saturday before the call ended.");
    await openTab("Progress");
    await screen.findByText(/3 of 4/);
    expect(container.textContent).toContain("3 of 4");
    expect(container.textContent).toContain("1 unclear");
  });
});

describe("what Pip is told on a campaign's page", () => {
  it("names the campaign, its agent and its main task", async () => {
    let holder: SurfaceHolder | null = null;
    function Probe() {
      holder = useCopilotSurfaceHolder();
      return null;
    }
    await renderClientPage(
      <>
        {campaignPage()}
        <Probe />
      </>,
      detail(progressFixture()),
    );
    await vi.waitFor(() => {
      const facts = (holder as SurfaceHolder | null)?.read().facts ?? [];
      expect(facts.find((fact) => fact.key === "campaign_id")?.value).toBe(CAMPAIGN_ID);
      expect(facts.map((fact) => fact.key)).toEqual(expect.arrayContaining(["agent_name", "main_task", "script"]));
    });
  });
});

describe("deleting a draft", () => {
  it("does not re-read the deleted campaign, so its page never flashes a not-found before it moves on", async () => {
    const PROGRESS = `/v1/campaigns/${CAMPAIGN_ID}`;
    const rendered = await renderClientPage(
      campaignPage(),
      detail(progressFixture(), { [`DELETE ${PROGRESS}`]: { outcome: "deleted" } }),
    );
    fireEvent.click((await screen.findAllByRole("button", { name: "More actions for Diwali offer" }))[1]);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete draft…" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));

    await vi.waitFor(() => expect(rendered.calls.some((c) => c.method === "DELETE")).toBe(true));
    const deletedAt = rendered.calls.findIndex((c) => c.method === "DELETE");
    // Give any re-read the invalidation would start time to go out.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const rereads = rendered.calls
      .slice(deletedAt + 1)
      .filter((c) => c.method === "GET" && c.path.startsWith(PROGRESS));
    expect(rereads.map((c) => c.path)).toEqual([]);
  });
});
