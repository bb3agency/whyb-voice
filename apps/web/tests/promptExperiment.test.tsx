import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AgentPromptPage from "@/app/admin/tenants/[tenantId]/agents/[agentId]/prompt/page";
import { concludeMessage } from "@/app/admin/tenants/[tenantId]/agents/[agentId]/prompt/experimentCopy";
import type { Experiment, ExperimentState } from "@/lib/api/publishing";

import { renderAdminRoute, routeParams } from "./adminRoute";
import { browserOffline, problem, type Routes } from "./harness";
import {
  agentCallHandling,
  organizationCallHandling,
  teamAlertReads,
  agentReplyLength,
  agentRow,
  agentTurnDetection,
} from "./fixtures/sharedReads";
/*
 * The agent page is a settings layout (D-661, D-657): one section is mounted at a time,
 * chosen by `?section=`. Each describe opens the section that owns its subject.
 */
const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => nav.params,
  usePathname: () => "/admin/tenants/t/agents/a/prompt",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));
function openSection(id: string) {
  nav.params = new URLSearchParams(`section=${id}`);
}

/**
 * The A/B script test panel on the agent's prompt screen (ROADMAP M3).
 *
 * This screen decides whether a client's live script is replaced, off a conversion rate.
 * So the defects worth pinning are all one defect — **the screen claiming more than the
 * server did** — in four costumes:
 *
 * 1. **Under the minimum sample, no comparison may appear.** No gap interval, no winner
 *    badge, and the arm that is ahead is labelled "ahead so far". A percentage over 11
 *    calls is not a result, and two percentages side by side with a green box over them
 *    IS a verdict however the caption is worded.
 * 2. **"Ahead" and "better" are different words and must stay different.** A 3-point gap
 *    on 40 calls is inconclusive, and the screen has to say so rather than leaving the
 *    reader to compare the two numbers itself.
 * 3. **A failed results read is a refusal, never an empty state** (BUILD-LOG §52). An
 *    experiment whose endpoint 503s must not render as "no test running" or "no
 *    conversions yet", and the Start form — which is built from the same payload's
 *    `rules` — must not appear either.
 * 4. **A real winner is still allowed to be declared.** A gate so tight that nothing ever
 *    passes it is its own dishonesty, and the test that only asserts refusals would pass
 *    against a panel that never says anything.
 * 5. **A rate over a population that was not randomised cannot be rendered bare.** An
 *    arm can be credited with an inbound call its own line answered (D-60) — a fact, but
 *    not a draw — and that call sits in the denominator of the rate beside calls that
 *    were split. The screen must say so on the row, and must not count the call as one
 *    we dialled.
 * 6. **Every ending names the test it is ending.** The server used to conclude "whatever
 *    is running" on this agent, so a press from a screen showing an ended test would end
 *    the NEXT one — this panel's read is cached for 30s, which is exactly long enough.
 *    The id in the body is the id on screen, and a refusal about a test that has already
 *    ended is rendered as the refusal it is.
 *
 * Everything statistical is the SERVER's: `headline`, `caveat` and `basis` are printed
 * verbatim, so these tests feed the payloads the API produces rather than re-deriving a
 * verdict here.
 */

const TENANT = "0192f0aa-7777-7000-8000-0000000000a1";
const AGENT = "0192f0aa-7777-7000-8000-0000000000b2";
/** The test the panel is DISPLAYING — and therefore the one every ending must name. */
const EXPERIMENT_ID = "0192f0aa-7777-7000-8000-0000000000d1";

const TENANT_PATH = `/v1/admin/tenants/${TENANT}`;
const ME_PATH = "/v1/admin/me";
const HISTORY_PATH = `/v1/admin/tenants/${TENANT}/agents/${AGENT}/prompt`;
const PENDING_PATH = `/v1/agents/${AGENT}/pending`;
const LANES_PATH = "/v1/agents/lanes";
const EXPERIMENT_PATH = `/v1/agents/${AGENT}/experiment`;
const CONCLUDE_PATH = `/v1/admin/tenants/${TENANT}/agents/${AGENT}/experiment/conclude`;
const CAP_PATH = `/v1/admin/tenants/${TENANT}/agents/${AGENT}/call-cap`;

/** `GET /v1/agents/{id}/pending` of a live agent with nothing waiting. */
const PENDING = {
  agent_id: AGENT,
  agent_status: "live",
  published: true,
  has_pending: false,
  pending: [],
  effective_call_cap_s: 600,
  call_cap_is_platform_default: true,
  worst_case_call_cost_inr: null,
  precedence_rule: "Script decides content.",
  engine_verification: {
    state: "applied",
    confirmed: true,
    verified_at: "2026-08-15T09:20:00Z",
    headline:
      "The voice platform was read back and is running this script and voice.",
  },
};

const RULES = {
  metrics: [
    { key: "call_outcome_resolved", label: "calls the agent resolved" },
    { key: "lead_won", label: "leads eventually won" },
  ],
  default_metric: "call_outcome_resolved",
  minimum_calls_per_variant: 40,
  split_min_bp: 500,
  split_total_bp: 10000,
  peeking_caveat: "The 95% confidence is per reading.",
};

function variant(over: Record<string, unknown> = {}) {
  return {
    variant_id: "0192f0aa-7777-7000-8000-0000000000c1",
    label: "A",
    prompt_version: 1,
    weight_bp: 5000,
    published: true,
    outbound_dialled: 60,
    completed: 50,
    inbound_completed: 0,
    conversions: 10,
    rate: 0.2,
    rate_low: 0.112,
    rate_high: 0.331,
    ...over,
  };
}

function experiment(over: Partial<Experiment> = {}): Experiment {
  return {
    experiment_id: EXPERIMENT_ID,
    agent_id: AGENT,
    name: "Direct booking greeting",
    status: "running",
    conversion_metric: "call_outcome_resolved",
    conversion_metric_label: "calls the agent resolved",
    started_at: "2026-08-01T04:30:00Z",
    concluded_at: null,
    promoted_label: null,
    variants: [variant(), variant({ label: "B", prompt_version: 2 })],
    minimum_calls_per_variant: 40,
    basis: "measured",
    verdict: "inconclusive",
    leader_label: null,
    winner_label: null,
    difference_point: 0,
    difference_low: -0.1,
    difference_high: 0.1,
    headline: "No difference we can stand behind.",
    caveat: RULES.peeking_caveat,
    attributed_directions: ["outbound"],
    coverage_note: "",
    ...over,
  };
}

function state(over: Partial<ExperimentState> = {}): ExperimentState {
  return { agent_id: AGENT, rules: RULES, experiment: null, ...over };
}

const VERSIONS = [
  {
    id: "v2",
    version: 2,
    notes: "challenger",
    created_at: "2026-08-01T04:00:00Z",
    active: true,
  },
  {
    id: "v1",
    version: 1,
    notes: "control",
    created_at: "2026-07-01T04:00:00Z",
    active: false,
  },
];

function render(routes: Partial<Routes> = {}) {
  return renderAdminRoute(
    <AgentPromptPage
      params={routeParams({ tenantId: TENANT, agentId: AGENT })}
    />,
    {
      [TENANT_PATH]: { id: TENANT, name: "Sunrise Clinic", slug: "sunrise" },
      "/v1/agents": [agentRow({ id: AGENT })],
      [ME_PATH]: {
        realm: "admin",
        user_id: "0192f0aa-7777-7000-8000-0000000000f2",
        role: "operator",
        permissions: ["agents:read", "agents:write"],
      },
      [HISTORY_PATH]: VERSIONS,
      [`/v1/agents/${AGENT}/call-handling`]: agentCallHandling(AGENT),
      "/v1/organization/call-handling": organizationCallHandling(),
      ...teamAlertReads(AGENT),
      [`/v1/admin/tenants/${TENANT}/agents/${AGENT}/reply-length`]: agentReplyLength(AGENT),
      [`/v1/admin/tenants/${TENANT}/agents/${AGENT}/turn-detection`]: agentTurnDetection(AGENT),
      [PENDING_PATH]: PENDING,
      [LANES_PATH]: {
        precedence_rule: "Script decides content.",
        lanes: [],
        call_cap_default_s: 600,
        call_cap_min_s: 60,
        call_cap_max_s: 3600,
      },
      [EXPERIMENT_PATH]: state(),
      ...routes,
    },
  );
}

/** Presses an ending, then says yes in the question that names it. */
async function end(press: string, confirm: string) {
  fireEvent.click(await screen.findByRole("button", { name: press }));
  const question = within(await screen.findByRole("dialog"));
  fireEvent.click(question.getByRole("button", { name: confirm }));
}

describe("the A/B script test panel", () => {
  beforeEach(() => openSection("test"));
  it("publishes no comparison and no winner below the minimum sample", async () => {
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          variants: [
            variant({
              completed: 11,
              conversions: 5,
              rate: 0.4545,
              rate_low: 0.211,
              rate_high: 0.72,
            }),
            variant({
              label: "B",
              prompt_version: 2,
              completed: 11,
              conversions: 1,
              rate: 0.0909,
              rate_low: 0.016,
              rate_high: 0.38,
            }),
          ],
          basis: "insufficient_data",
          verdict: "not_enough_data",
          leader_label: "A",
          winner_label: null,
          difference_point: null,
          difference_low: null,
          difference_high: null,
          headline:
            "Not enough calls to compare yet — 11 completed on the smaller arm.",
        }),
      }),
    });

    await screen.findByText(/Not enough calls to compare yet/);
    // The arm that is ahead is named as an ORDERING. The word "better", and any winner
    // badge, must be nowhere on the screen.
    expect(screen.getByText("ahead so far")).toBeTruthy();
    expect(container.textContent).not.toContain("Winner:");
    // And the absent gap says WHY it is absent rather than showing a dash or a zero.
    expect(container.textContent).toContain(
      "The two are compared once each has 40 completed calls",
    );
    expect(container.textContent).not.toContain("A's rate is likely");
  });

  it("still draws no gap on an unearned basis even if a difference arrives with it", async () => {
    /**
     * The belt to the server's braces, and it earns its place: `results_for` nulls the
     * difference whenever the basis is not `measured`, so the previous test cannot tell
     * whether this screen is checking the BASIS or merely the absence of numbers. This
     * payload is the one a future API change (or a stale cached body) could produce —
     * counts too small, interval present — and the screen must obey the basis.
     */
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          variants: [
            variant({ completed: 11, conversions: 5, rate: 0.4545 }),
            variant({
              label: "B",
              prompt_version: 2,
              completed: 11,
              conversions: 1,
              rate: 0.09,
            }),
          ],
          basis: "insufficient_data",
          verdict: "not_enough_data",
          difference_point: 0.36,
          difference_low: 0.02,
          difference_high: 0.7,
          headline: "Not enough calls to compare yet.",
        }),
      }),
    });

    await screen.findByText(/Not enough calls to compare yet/);
    expect(container.textContent).not.toContain("A's rate is likely");
    expect(container.textContent).toContain(
      "The two are compared once each has 40 completed calls",
    );
  });

  it("distinguishes 'B is ahead' from 'B is better' on a measured but inconclusive read", async () => {
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          variants: [
            variant({ completed: 40, conversions: 8, rate: 0.2 }),
            variant({
              label: "B",
              prompt_version: 2,
              completed: 40,
              conversions: 7,
              rate: 0.175,
            }),
          ],
          leader_label: "A",
          headline:
            "No difference we can stand behind. The plausible range still includes zero.",
        }),
      }),
    });

    await screen.findByText(/No difference we can stand behind/);
    expect(screen.getByText("ahead so far")).toBeTruthy();
    expect(container.textContent).not.toContain("Winner:");
    // Measured, so the interval IS shown — the refusal is about the claim, not the data.
    expect(container.textContent).toContain("A's rate is likely");
  });

  it("declares a winner when the server does, so the gate is not simply always closed", async () => {
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          variants: [
            variant({ completed: 200, conversions: 20, rate: 0.1 }),
            variant({
              label: "B",
              prompt_version: 2,
              completed: 200,
              conversions: 70,
              rate: 0.35,
            }),
          ],
          verdict: "winner",
          leader_label: "B",
          winner_label: "B",
          difference_point: -0.25,
          difference_low: -0.33,
          difference_high: -0.17,
          headline: "Variant B converts better.",
        }),
      }),
    });

    await screen.findByText(/Variant B converts better/);
    expect(container.textContent).toContain("Winner: version B");
    expect(container.textContent).toContain("A's rate is likely");
    // Promotion is offered per arm, naming the version it would publish.
    expect(screen.getByRole("button", { name: "Use version B (v2)" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Stop the test" }),
    ).toBeTruthy();
  });

  it("refuses rather than reporting an empty experiment when the read fails", async () => {
    const { container } = await render({
      [EXPERIMENT_PATH]: problem(503, {
        title: "Upstream unavailable",
        detail: "We could not read this agent's script test.",
        retryable: true,
      }),
    });

    await screen.findByText("We could not read this agent's script test.");
    // §52: not an empty state, not a number, not a state.
    expect(container.textContent).not.toContain("No completed calls yet");
    expect(container.textContent).not.toContain("The two are compared once");
    // And no Start form: it is built from `rules` in the payload that failed, so
    // offering it would mean defaulting a split and a metric from nothing.
    expect(screen.queryByRole("button", { name: /Start test/ })).toBeNull();
  });

  it("prints the server's caveat and the outbound-only coverage note verbatim", async () => {
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          coverage_note: "Only outbound calls are assigned to an arm.",
        }),
      }),
    });

    await screen.findByText(/No difference we can stand behind/);
    expect(container.textContent).toContain(
      "The 95% confidence is per reading.",
    );
    expect(container.textContent).toContain(
      "Only outbound calls are assigned to an arm.",
    );
  });

  it("qualifies the rate of an arm whose denominator holds calls nobody split", async () => {
    /**
     * The defect this replaced: one count called `dialled` held every assigned call, so
     * an inbound call an arm's own line answered was reported as a call we placed, and
     * the rate over it read as a clean randomised comparison.
     *
     * Both halves are pinned here. The Outgoing calls column is OUTBOUND — an arm with 40
     * completed calls of which 12 arrived inbound has dialled 30, not 42 — and a line
     * under the table names the mixture for that version.
     */
    const { container } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          variants: [
            variant({
              outbound_dialled: 45,
              completed: 40,
              inbound_completed: 0,
              conversions: 8,
            }),
            variant({
              label: "B",
              prompt_version: 2,
              outbound_dialled: 30,
              completed: 40,
              inbound_completed: 12,
              conversions: 7,
              rate: 0.175,
            }),
          ],
          coverage_note:
            "Some inbound calls were answered by an arm's own line.",
        }),
      }),
    });

    await screen.findByText(/No difference we can stand behind/);
    expect(container.textContent).toContain(
      "Version B's rate includes 12 incoming calls its line answered",
    );
    expect(container.textContent).toContain("not split between versions");
    // The unmixed arm's rate stays a bare reading — the qualifier is a statement about
    // this arm's data, not a blanket disclaimer bolted onto every row.
    expect(container.textContent).toContain("20.0% (11.2%–33.1%)");
    expect(container.textContent).not.toContain("Version A's rate includes");
    // And the calls we placed are 30, not the 40 that completed.
    //
    // Read off the cell the claim is ABOUT — version B's Outgoing calls column — rather than the
    // bare `screen.getByText("30")` this used to be. A naked number pins neither the arm
    // nor the column: any element that ever reads exactly "30" anywhere on this screen
    // satisfies it, and a second one breaks the test with "found multiple elements"
    // rather than with anything about dialling. That is the same defect class as the
    // `/600s/` wait in the call-cap test below, which is how CI actually found it.
    //
    // The column index is DERIVED from the header row rather than written down, because
    // a column inserted to its left silently moves it — `leadSources.test.tsx` carries a
    // comment recording exactly that repair being made by hand.
    const arms = within(
      screen.getByRole("region", { name: "The two versions" }),
    );
    const dialled = arms
      .getAllByRole("columnheader")
      .findIndex((th) => th.textContent === "Calls");
    const armB = arms.getByText(/^B · v2/).closest("tr");
    expect(armB, "no row for arm B").not.toBeNull();
    expect(
      (armB as HTMLElement).querySelectorAll("th, td")[dialled]?.textContent,
    ).toMatch(/^30 outgoing/);
  });

  it("points a new script test to a campaign instead of offering one on the agent (D-1019)", async () => {
    await render();

    await screen.findByText("New script tests run on a campaign: use its opening test.");
    expect(screen.queryByRole("button", { name: /Start test/ })).toBeNull();
  });

  it("names the test on screen in every ending, rather than 'whatever is running'", async () => {
    /**
     * The console half of the fix. `POST .../experiment/conclude` requires an
     * `experiment_id`; the server answers about the test that id names and never falls
     * back to the agent's current one. That is only worth anything if the console sends
     * the id it is DISPLAYING — sending "the running one" from here would just move the
     * defect one process to the left.
     *
     * Asserted on the request body rather than on a rendered sentence, because the body
     * is the whole contract: a screen that renders correctly and posts `{promote: "B"}`
     * is the exact failure this pins.
     */
    const { calls } = await render({
      [EXPERIMENT_PATH]: state({ experiment: experiment() }),
      [`POST ${CONCLUDE_PATH}`]: {
        experiment_id: EXPERIMENT_ID,
        promoted_label: "B",
        new_version: 3,
        applied: true,
        engine_synced: true,
        changed: true,
      },
    });

    const concludeBodies = () =>
      calls
        .filter((call) => call.method === "POST" && call.path === CONCLUDE_PATH)
        .map((call) => JSON.parse(call.body ?? "{}"));

    await end("Use version B (v2)", "Use version B");
    await screen.findByText(/Version B is now v3\./);

    await end("Stop the test", "Stop the test");
    await waitFor(() => expect(concludeBodies()).toHaveLength(2));

    expect(concludeBodies()).toEqual([
      { experiment_id: EXPERIMENT_ID, promote: "B" },
      { experiment_id: EXPERIMENT_ID, promote: null },
    ]);
  });

  it("asks before it puts a version live, showing how little the numbers say", async () => {
    const { calls } = await render({
      [EXPERIMENT_PATH]: state({
        experiment: experiment({
          basis: "insufficient_data",
          verdict: "not_enough_data",
          headline: "Not enough calls to compare yet.",
        }),
      }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Use version B (v2)" }));

    const question = within(await screen.findByRole("dialog"));
    expect(question.getByText("Use version B (v2) from now on?")).toBeTruthy();
    expect(question.getByText("Not enough calls to compare yet.")).toBeTruthy();
    fireEvent.click(question.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.filter((call) => call.path === CONCLUDE_PATH)).toHaveLength(0);
  });

  it("renders the refusal when the test on screen has already ended another way", async () => {
    /**
     * The stale screen, end to end. The read is cached for 30 seconds and refetched on
     * focus, so an operator can press "Use version A" on a test a colleague ended promoting B.
     * The server names the ending it found; this panel must PRINT that refusal, because
     * the alternative — a silent failure, or worse the old fallback that would have
     * concluded whichever test is running now — is how an operator learns the wrong
     * script is live from a client instead of from us.
     */
    await render({
      [EXPERIMENT_PATH]: state({ experiment: experiment() }),
      [`POST ${CONCLUDE_PATH}`]: problem(409, {
        title: "Conflict",
        detail:
          "This script test has already ended promoting variant B, so it cannot now promote variant A.",
        remediation: "Reload the agent to see how it ended.",
      }),
    });

    await end("Use version A (v1)", "Use version A");

    await screen.findByText(/already ended promoting variant B/);
    // The refusal stands in the question that was answered, which is drawn over the page.
    expect(document.body.textContent).toContain(
      "Reload the agent to see how it ended.",
    );
    // Nothing was promoted, so nothing may read as a promotion.
    expect(document.body.textContent).not.toContain("Version A is now");
  });

  it("reports a promotion this press performed, with the version it minted", async () => {
    await render({
      [EXPERIMENT_PATH]: state({ experiment: experiment() }),
      [`POST ${CONCLUDE_PATH}`]: {
        experiment_id: EXPERIMENT_ID,
        promoted_label: "B",
        new_version: 3,
        applied: true,
        engine_synced: true,
        changed: true,
      },
    });

    await end("Use version B (v2)", "Use version B");

    await screen.findByText(/Version B is now v3\./);
    expect(screen.getByText(/Callers hear it now\./)).toBeTruthy();
    // The same promotion, before one of the live agent's lines has taken it.
    const waiting = concludeMessage(
      { experiment_id: EXPERIMENT_ID, promoted_label: "B", new_version: 3, applied: true, engine_synced: false, changed: true },
      true,
    );
    expect(waiting).toContain("A line or campaign has not taken it yet.");
  });

  it("does not report a promotion for a conclude that ended nothing", async () => {
    /**
     * The server is idempotent about ending a test: the second operator on this screen,
     * and the retry of a request whose response was lost, both get 200 with the arm the
     * test ENDED on and a null version — nothing was promoted or published twice.
     *
     * Rendering that response through the success branch printed "Promoted variant B as
     * vnull. It is STAGED — press Apply above", which is two false statements about the
     * platform's state at the operator who is least able to check: one who has just been
     * beaten to the button by a colleague.
     */
    const { container } = await render({
      [EXPERIMENT_PATH]: state({ experiment: experiment() }),
      [`POST ${CONCLUDE_PATH}`]: {
        experiment_id: EXPERIMENT_ID,
        promoted_label: "B",
        new_version: null,
        applied: false,
        engine_synced: false,
        changed: false,
      },
    });

    await end("Use version B (v2)", "Use version B");

    await screen.findByText(
      /This test had already ended with version B\./,
    );
    expect(container.textContent).not.toContain("vnull");
    // The success branch's staged-change sentence, which would send this operator to
    // press Apply for a version that does not exist.
    expect(container.textContent).not.toContain("It waits for Apply");
  });
});

describe("the call cap", () => {
  beforeEach(() => openSection("limits"));
  /**
   * ONE READING OF A CAP, SHARED WITH THE CLIENT'S OWN SCREEN.
   *
   * This card had its own `minutesReading` ("10 min") while `c/[slug]/agents` had
   * `formatCallCap` ("10 minutes") — the same field, `effective_call_cap_s`, spelled two
   * ways in the two consoles, so an operator and the client they were on the phone to
   * were reading different sentences about one number. Both now come from
   * `components/ui.tsx::formatCallCap`; `agents.test.tsx` pins the client half.
   */
  it.each([
    ["live", true, "Callers get it now."],
    ["live", false, "A line or campaign has not taken it yet. We are trying it again."],
    ["paused", true, "The agent is off, so no caller hears it yet."],
    ["draft", false, "The agent is off, so no caller hears it yet."],
  ])("says of a %s agent, taken %s: %s", async (agent_status, engine_synced, said) => {
    await render({
      [PENDING_PATH]: { ...PENDING, agent_status, published: agent_status !== "draft" },
      [`PATCH ${CAP_PATH}`]: { effective_call_cap_s: 300, is_platform_default: false, engine_synced },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change the longest call" }));
    const box = screen.getByLabelText("Longest call");
    fireEvent.change(box, { target: { value: "300" } });
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const note = await screen.findByText(/^Saved\. 5 minutes a call/);
    expect(note.textContent).toContain(said);
  });

  it("reads the cap the way the client's own screen reads it", async () => {
    const { container } = await render();

    // Waits on the row's own value: the row is a skeleton until the pending read lands.
    const inForce = await screen.findByText("10 minutes");

    const row = inForce.closest(".py-3\\.5") as HTMLElement | null;
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("Longest call")).toBeTruthy();
    expect(within(row as HTMLElement).getByText("Platform default")).toBeTruthy();
    // Never bare seconds: that is a second spelling of the client's own figure.
    expect(container.textContent).not.toContain("600s");
  });
});

/**
 * §52 on the version history — the `?.length` collapse the guard cannot see.
 *
 * `history.data?.length ? <ul/> : <EmptyState "No prompt versions yet"/>` read the empty
 * state off a query whose `data` is undefined not only while it loads but for a read
 * TanStack never started — the paused state a dropped connection produces (`isLoading ===
 * false`, `error === null`, `data === undefined`). So an operator whose connection had
 * dropped was told this agent has no prompt history — on the screen where they would then
 * write what they believe is its first version. The refusal now owns the failed read AND
 * the paused one, folded into the card so a failure is not stated as an empty history at
 * the same time.
 */
describe("the version history when the read did not answer (§52)", () => {
  beforeEach(() => openSection("script"));
  it("refuses rather than claiming no versions over a read the browser never made", async () => {
    browserOffline();
    const { container } = await render();

    await waitFor(() =>
      expect(container.textContent).toContain(
        "The version history did not load.",
      ),
    );
    // Never "No prompt versions yet" off a request that never left the browser.
    expect(container.textContent).not.toContain("No prompt versions yet");
  });
});
