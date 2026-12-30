import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { stageOf } from "@/app/c/[slug]/go-live/GoLiveGuide";
import { GO_LIVE_STEPS } from "@/lib/goLiveSteps";
import GoLivePage from "@/app/c/[slug]/go-live/page";
import type { GoLive } from "@/lib/api/goLive";
import { walletKey } from "@/lib/api/wallet";
import { goLiveOffered, pollMs } from "@/lib/api/goLive";

import { OWNER_ME, agentRow } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

/**
 * "GO LIVE" (D-859): after the first payment the owner verifies the business, gets a number
 * and switches an agent on, in plain words with no provider named, and each waiting step names
 * its real reason (OB-1, OB-2, OB-10).
 */

const nav = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/go-live",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: (path: string) => nav.pushed.push(path),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

beforeEach(() => {
  nav.pushed = [];
});

const page = <GoLivePage params={Promise.resolve({ slug: "acme" })} />;

function guide(over: Partial<GoLive> = {}): GoLive {
  return {
    due: true,
    owed_at: "2026-10-23T06:00:00Z",
    finished_at: null,
    dismissed_at: null,
    current: "verify",
    verify: "todo",
    agreements: "done",
    pledge: "todo",
    number: "locked",
    numbers: 0,
    switch_on: "todo",
    live_agents: 0,
    live_lines: 0,
    ...over,
  };
}

function routes(over: Record<string, unknown> = {}) {
  return { "/v1/me": OWNER_ME, "/v1/go-live": guide(), "/v1/agents": [], ...over };
}

describe("what the guide derives", () => {
  it("has three owner steps", () => {
    expect(GO_LIVE_STEPS.map((step) => step.id)).toEqual(["verify", "number", "switch_on"]);
    expect(stageOf("verify")).toBe("verify");
    expect(stageOf("done")).toBe("switch_on");
  });

  it("polls only while something is under way", () => {
    expect(pollMs(guide())).toBe(false);
    expect(pollMs(guide({ verify: "in_review" }))).toBe(20_000);
    expect(pollMs(guide({ verify: "done", number: "being_got" }))).toBe(20_000);
    expect(pollMs(guide({ verify: "done" }))).toBe(false);
  });

  it("is offered on the dashboard until finished, even once put aside", () => {
    expect(goLiveOffered(guide({ due: false, dismissed_at: "2026-10-23T07:00:00Z" }))).toBe(true);
    expect(goLiveOffered(guide({ finished_at: "2026-10-23T07:00:00Z" }))).toBe(false);
    expect(goLiveOffered(guide({ owed_at: null }))).toBe(false);
  });
});

describe("the guide", () => {
  it("stacks its steps in the side column on a wide screen, not across it", async () => {
    // Frontend audit 8 Nov 2026, W1: a bare `grid-cols-1` lost to the narrow shape's
    // `grid-cols-3`, so at 1440 the three step names overlapped in the 13rem column.
    await renderClientPage(page, routes());
    await screen.findByRole("heading", { name: "Verify your business" });
    const list = screen.getByRole("navigation", { name: "Steps" }).querySelector("ol");
    const classes = (list?.className ?? "").split(/\s+/);
    expect(classes).toContain("@4xl:grid-cols-1");
    expect(classes).not.toContain("grid-cols-1");
  });

  it("lists the agreements and the pledge beside the business check, each with its button", async () => {
    await renderClientPage(
      page,
      routes({ "/v1/go-live": guide({ verify: "done", agreements: "todo", pledge: "todo" }) }),
    );
    expect(await screen.findByRole("heading", { name: "Accept the agreements" })).toBeTruthy();
    // The main button serves the agreements, so their row has no second one; the pledge has its own.
    expect(screen.queryByRole("link", { name: "Read and accept" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read and accept" }));
    expect(nav.pushed).toContain("/c/acme/agreements?from=go-live");
    expect(screen.getByRole("link", { name: "Accept the pledge" }).getAttribute("href")).toBe(
      "/c/acme/verify-business?from=go-live#step-pledge",
    );
    expect(screen.getByText("Needed before your agent calls out")).toBeTruthy();
  });

  it("gives the owner their own turn while we check the business", async () => {
    await renderClientPage(page, routes({ "/v1/go-live": guide({ verify: "in_review", agreements: "todo" }) }));
    expect(await screen.findByText("While we check, accept the agreements.")).toBeTruthy();
    expect(screen.queryByText(/Nothing to do/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read and accept" }));
    expect(nav.pushed).toContain("/c/acme/agreements?from=go-live");
  });

  it("stays, and says why, when Skip for now is refused", async () => {
    await renderClientPage(
      page,
      routes({ "POST /v1/go-live/dismiss": problem(409, { title: "Not now", detail: "The guide could not be put away." }) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    expect(await screen.findByText("The guide could not be put away.")).toBeTruthy();
    expect(nav.pushed).toEqual([]);
  });

  it("does not tell staff of a live account that only an owner can go live", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["org:read"] },
        "/v1/go-live": guide({ current: "done", verify: "done", number: "done", switch_on: "done" }),
      }),
    );
    expect((await screen.findByRole("link", { name: "Go to Dashboard" })).getAttribute("href")).toBe("/c/acme");
    expect(screen.queryByText(/Only an account owner/)).toBeNull();
  });

  it("offers staff neither a skip nor steps they cannot take", async () => {
    await renderClientPage(page, routes({ "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["org:read"] } }));
    expect(await screen.findByText(/Only an account owner/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Steps" })).toBeNull();
  });

  it("does not say that an agent takes calls while the credit is out", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // As the shell round every screen has read it.
    client.setQueryData(walletKey("acme"), { prepaid: true, trial: null, outbound_stopped: true, is_low: true, balance_inr: "-220.40" });
    await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({ current: "done", verify: "done", pledge: "done", number: "done", switch_on: "done" }),
        "/v1/agents": [{ id: "a1", name: "Asha", status: "live", direction: "inbound", published: true }],
        "/v1/inbound-lines": { lines: [] },
      }),
      "acme",
      client,
    );
    expect(await screen.findByText("Credit ran out. All calls stopped.")).toBeTruthy();
    expect(await screen.findByText("Calls stopped")).toBeTruthy();
    expect(screen.queryByText("Your agent is taking calls.")).toBeNull();
    expect(screen.queryByText("Taking calls")).toBeNull();
  });

  it("ends with every step ticked and nothing left to skip", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({ current: "done", verify: "done", pledge: "done", number: "done", switch_on: "done" }),
        "/v1/inbound-lines": { lines: [] },
      }),
    );
    await screen.findByRole("heading", { name: "You're live" });
    expect(screen.getByText("Every step done")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
  });

  it("goes back to the number without being told to put it live once more", async () => {
    const done = { verify: "done", pledge: "done", number: "done" } as const;
    await renderClientPage(page, routes({ "/v1/go-live": guide({ ...done, current: "done", switch_on: "done" }) }));
    await screen.findByRole("heading", { name: "You're live" });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "You have your number" });
    expect(screen.queryByText("Last step: put it live.")).toBeNull();
  });

  it.each([
    ["add_credit", "Opens once you add credit.", "Add credit", "/c/acme/billing?tab=credits&from=go-live"],
    ["ask", "Ask for one. We get it in your business's name.", "Ask for a number", "/c/acme/phone-number?from=go-live"],
    ["send_certificate", "Send it, and we go on getting your number.", "Send the certificate", "/c/acme/phone-number?from=go-live"],
  ] as const)("a verified business held by %s is told its real reason", async (number, hint, action, to) => {
    await renderClientPage(
      page,
      routes({ "/v1/go-live": guide({ current: "number", verify: "done", number }) }),
    );
    expect(await screen.findByText(hint)).toBeTruthy();
    expect(screen.queryByText(/once your business is verified/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify business first" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: action }));
    await waitFor(() => expect(nav.pushed).toContain(to));
  });

  it("offers a free trial the credit its business check waits for, not a page that says so", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(walletKey("acme"), { prepaid: true, trial: { test_calls_only: true } });
    await renderClientPage(
      page,
      routes({ "/v1/go-live": guide({ owed_at: null }), "/v1/compliance/kyc": { self_verification_available: false } }),
      "acme",
      client,
    );
    expect(await screen.findByText("Opens once you add credit.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add credit" }));
    await waitFor(() => expect(nav.pushed).toContain("/c/acme/billing?tab=credits&from=go-live"));
  });

  it("keeps the step, and says so, when a later read of it fails", async () => {
    let answer: unknown = guide({ current: "verify", verify: "in_review" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(page, routes({ "/v1/go-live": () => answer }), "acme", client);
    await screen.findByRole("heading", { name: "We're checking your details" });
    answer = problem(503, { title: "Down", detail: "Try again." });
    await act(async () => {
      await client.invalidateQueries();
    });
    expect(await screen.findByText("Your steps did not refresh.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "We're checking your details" })).toBeTruthy();
  });

  it("still draws for a state it was built before", async () => {
    const odd = { ...guide(), current: "new_step", verify: "new_state", number: "new_state" };
    await renderClientPage(page, routes({ "/v1/go-live": odd }));
    expect(await screen.findByRole("heading", { name: "Put it live" })).toBeTruthy();
  });

  it("moves on by itself when the check it waits on is done, as it says it will", async () => {
    let current = guide({ current: "verify", verify: "in_review" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(page, routes({ "/v1/go-live": () => current }), "acme", client);
    expect(await screen.findByRole("heading", { name: "We're checking your details" })).toBeTruthy();

    current = { ...current, current: "number", verify: "done", number: "ask" };
    await act(async () => {
      await client.invalidateQueries();
    });

    expect(await screen.findByText("Ask for one. We get it in your business's name.")).toBeTruthy();
  });

  it("points an account with no agent to making one, on the switch-on step", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({ current: "switch_on" }),
        "/v1/agents": [],
        "/v1/inbound-lines": { lines: [] },
      }),
    );
    expect(await screen.findByText("No agent to switch on yet")).toBeTruthy();
    const make = screen.getByRole("link", { name: "New agent" });
    expect(make.getAttribute("href")).toBe("/c/acme/agents/new");
  });

  it("opens the existing business check from the first step", async () => {
    await renderClientPage(page, routes());
    fireEvent.click(await screen.findByRole("button", { name: "Verify my business" }));
    await waitFor(() => expect(nav.pushed).toContain("/c/acme/verify-business?from=go-live"));
  });


  it("switches an agent on with its own switch and shows the server's refusal", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({
          current: "switch_on",
          verify: "done",
          number: "done",
          numbers: 1,
        }),
        "/v1/agents": [agentRow({ id: "a1", name: "Sravani", status: "paused", published: true })],
        "/v1/inbound-lines": { lines: [] },
        "POST /v1/agents/a1/activate": problem(409, {
          type: "about:blank",
          title: "Not yet",
          status: 409,
          code: "agent_needs_number",
          detail: "Attach your number to this agent first.",
        }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Switch on" }));
    expect(await screen.findByText(/Attach your number to this agent first/)).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.path === "/v1/agents/a1/activate")).toBe(true);
  });

  it("offers to put the number on a line when it is on none, instead of an empty step", async () => {
    const offLine = {
      id: "l1",
      name: "Calls to your number",
      agent_id: "a1",
      agent_name: "Anjali",
      main_task: "Answer callers.",
      script: { opening_line: "Hello" },
      proposal: null,
      version: 1,
      published_at: null,
      live: false,
      source_ids: [],
      numbers: [],
      created_at: "2026-11-16T04:00:00Z",
    };
    await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({ current: "switch_on", verify: "done", number: "done", numbers: 1 }),
        "/v1/agents": [agentRow({ id: "a1", name: "Anjali", status: "live" })],
        "/v1/inbound-lines": { lines: [offLine] },
      }),
    );
    expect(await screen.findByText("Your number is not on a line yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add it to a line" }).getAttribute("href")).toBe(
      "/c/acme/inbound/l1?from=go-live#line-numbers",
    );
  });

  it("says a draft line on the number answers nobody, and puts it live from here", async () => {
    const draft = {
      id: "l1",
      name: "Calls to your number",
      agent_id: "a1",
      agent_name: "Anjali",
      main_task: "Answer callers.",
      script: { opening_line: "Hello" },
      proposal: null,
      version: 1,
      published_at: null,
      live: false,
      source_ids: [],
      numbers: [{ id: "n1", e164: "+918041234567" }],
      created_at: "2026-11-16T04:00:00Z",
    };
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/go-live": guide({
          current: "switch_on",
          verify: "done",
          number: "done",
          numbers: 1,
        }),
        "/v1/agents": [agentRow({ id: "a1", name: "Anjali", status: "draft" })],
        "/v1/inbound-lines": { lines: [draft] },
        "POST /v1/inbound-lines/l1/publish": { ...draft, live: true, published_at: "2026-11-16T05:00:00Z" },
      }),
    );
    expect(await screen.findByText(/is a draft\. Callers hear nothing until it is live\./)).toBeTruthy();
    // The line answers only while its agent is switched on too, so its switch sits here.
    expect(await screen.findByRole("link", { name: "Anjali" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Switch on" })).toBeTruthy();
    // One filled button: the line comes first.
    const put = screen.getByRole("button", { name: "Put it live" });
    expect(put.className).toContain("bg-action");
    expect(screen.getByRole("button", { name: "Switch on" }).className).not.toContain("bg-action");
    fireEvent.click(put);
    await waitFor(() =>
      expect(calls.some((call) => call.method === "POST" && call.path === "/v1/inbound-lines/l1/publish")).toBe(true),
    );
  });
});
