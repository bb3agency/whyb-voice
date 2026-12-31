import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STUDIO_MINUTES_USED, TrialCallCard, TrialCallPanel } from "@/app/c/[slug]/TrialCallPanel";
import { TrialChipView, TrialStrip, trialView } from "@/app/c/[slug]/TrialBanner";
import { TRIAL_LOCK_COPY } from "@/app/c/[slug]/TrialLockNotice";
import {
  TEST_CALL_POLL_MS,
  testCallKey,
  testCallPollMs,
  type TestCall,
  type TrialCallResult,
  type TrialPanel,
} from "@/lib/api/trialCalls";

import { OWNER_ME, activeTrialBlock, agentRow, prepaidWallet } from "./fixtures/sharedReads";
import { putWords } from "@/lib/words/say";
import { loadTelugu } from "@/lib/words/telugu";
import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage } from "./harness";

/**
 * A free trial is test calls only, until the client adds credit (D-697): the strip on every
 * screen says so and links to the one step that ends it, and the dashboard's panel places a
 * test call from an agent to a number the client types.
 */

afterEach(cleanup);

/** Placing a test call is the owner's (`core/rbac.py`). */
const STAFF_ME = { ...OWNER_ME, role: "staff", permissions: ["org:read", "calls:read", "leads:read", "agents:read", "wallet:read"] };

const CREDITS = "/c/acme/billing?tab=credits";
const HREFS = {
  creditsHref: CREDITS,
  agentsHref: "/c/acme/agents",
  newAgentHref: "/c/acme/agents/first",
};
const ENDS = new Date("2026-10-10T17:28:00Z");

function panel(over: Partial<TrialPanel> = {}): TrialPanel {
  return {
    on_trial: true,
    paid_test_calls: false,
    status: "active",
    ends_at: "2026-10-10T17:28:00Z",
    days_remaining: 3,
    free_minutes: 30,
    minutes_used: 4,
    minutes_left: 26,
    calls_today: 2,
    daily_cap: 10,
    max_call_seconds: 180,
    pledge_accepted: true,
    shared_line: false,
    needs_number: false,
    can_call: true,
    blocked_reason: null,
    ...over,
  };
}

const TRIAL_NUMBER = "+918045678901";

/** What `POST /v1/trial/calls` answers for a placed call (D-885: our id and the number). */
function placed(callId: string): TrialCallResult {
  return {
    status: "queued",
    call_handle: `out_${callId}`,
    blocked_reason: null,
    blocked_rule: null,
    call_id: callId,
    caller_number: TRIAL_NUMBER,
  };
}

function testCall(over: Partial<TestCall> = {}): TestCall {
  return {
    id: "call-1",
    agent_id: "agent-out",
    agent_name: "Caller",
    status: "queued",
    status_source: "call",
    placed_at: new Date(Date.now() - 30_000).toISOString(),
    started_at: null,
    duration_s: null,
    outcome_tag: null,
    business_outcome_label: null,
    headline: null,
    caller_number: null,
    ...over,
  };
}

describe("the trial in the shell on a test-calls-only trial", () => {
  it("the chip's panel says what is left and that everything else opens with credit", () => {
    const wallet = prepaidWallet({
      balance_inr: "0.00",
      trial: activeTrialBlock({ test_calls_only: true, free_minutes: 30, minutes_left: 26 }),
    });
    const view = trialView(wallet);
    if (view === null) throw new Error("expected a trial");
    render(
      <TrialChipView view={view} creditsHref={CREDITS} open now={new Date(ENDS.getTime() - 70 * 3_600_000)} />,
    );
    const panel = screen.getByRole("dialog", { name: "Your free trial" });
    const text = panel.textContent ?? "";
    expect(text).toContain("10 Oct, 10:58\u00a0pm IST");
    expect(text).toContain("26 of 30 minutes left");
    // The bar fills with what is left, as its words say.
    expect(screen.getByRole("meter", { name: "Free minutes" }).getAttribute("aria-valuenow")).toBe("26");
    expect(text).toContain("Add credit to open your number, incoming calls, campaigns and verification.");
    expect(text).not.toContain("Free until then");
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toBe(CREDITS);
  });

  it("draws no bar of minutes for a paying client's trial, which only its days end", () => {
    const wallet = prepaidWallet({
      trial: activeTrialBlock({ test_calls_only: false, free_minutes: 20, minutes_left: null }),
    });
    render(<TrialChipView view={trialView(wallet)!} creditsHref={CREDITS} open now={new Date(ENDS.getTime() - 70 * 3_600_000)} />);
    expect(screen.getByRole("dialog", { name: "Your free trial" }).textContent).toContain("Free until then.");
    expect(screen.queryByRole("meter", { name: "Free minutes" })).toBeNull();
  });

  it("says the trial has ended once it has, and still offers the way on", () => {
    window.localStorage.clear();
    const wallet = prepaidWallet({
      trial: activeTrialBlock({
        active: false,
        status: "expired",
        days_remaining: null,
        test_calls_only: true,
      }),
    });
    const { container } = render(<TrialStrip wallet={wallet} slug="acme" creditsHref={CREDITS} />);
    expect(container.textContent).toContain("Free trialHas ended");
    expect(screen.getByRole("link", { name: "Add credit" })).toBeTruthy();
  });

  it("names no internals in the locked-screen copy", () => {
    for (const copy of Object.values(TRIAL_LOCK_COPY)) {
      expect(copy.body).not.toMatch(/tenant|workspace|bolna|D-\d/i);
    }
  });
});

describe("the test-call panel", () => {
  it("shows days, minutes and today's calls, and places a test call with a held key", async () => {
    const agent = agentRow({ id: "agent-out", name: "Caller", direction: "outbound" });
    const page = await renderClientPage(
      <TrialCallCard trial={panel()} {...HREFS} />,
      {
        "/v1/agents": [agent],
        "POST /v1/trial/calls": placed("call-t1"),
        "/v1/me": OWNER_ME,
        // The call, followed by the id the placement answered with (D-885).
        "/v1/trial/calls/call-t1": testCall({
          id: "call-t1",
          status: "completed",
          duration_s: 40,
          outcome_tag: "answered",
          headline: "Asked about opening hours.",
          caller_number: TRIAL_NUMBER,
        }),
      },
    );
    const text = page.container.textContent ?? "";
    expect(screen.getByRole("heading", { name: "26 free minutes left" })).toBeTruthy();
    expect(text).toContain("of 30");
    expect(text).toContain("Trial endsin 3 days");
    expect(text).toContain("Test calls today2 of 10");
    expect(text).toContain("up to 3 minutes each");
    await screen.findByRole("option", { name: "Caller" });
    fireEvent.change(screen.getByPlaceholderText("9876543210 or +919876543210"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Call me" }));
    });
    const post = page.calls.find((call) => call.method === "POST" && call.path === "/v1/trial/calls");
    expect(JSON.parse(post!.body!)).toEqual({ agent_id: "agent-out", number: "9876543210", number_is_mine: true });
    expect(post?.headers["Idempotency-Key"]).toBeTruthy();
    const followed = await screen.findByRole("region", { name: "This test call" });
    const said = followed.textContent ?? "";
    expect(said).toContain("Ended");
    expect(said).toContain("It rang from +91 80456 78901.");
    expect(said).toContain("0:40");
    expect(said).toContain("Answered");
    expect(said).toContain("Asked about opening hours.");
    expect(screen.getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-t1");
    expect(page.calls.some((call) => call.path.startsWith("/v1/calls?"))).toBe(false);
  });

  it("requires the own-number tick before a test call, and sends it (D-855)", async () => {
    const agent = agentRow({ id: "agent-out", name: "Caller", direction: "outbound" });
    const page = await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agent],
      "POST /v1/trial/calls": placed("call-t3"),
      "/v1/me": OWNER_ME,
      "/v1/trial/calls/call-t3": testCall({ id: "call-t3" }),
    });
    await screen.findByRole("option", { name: "Caller" });
    fireEvent.change(screen.getByPlaceholderText("9876543210 or +919876543210"), {
      target: { value: "9876543210" },
    });
    const call = screen.getByRole("button", { name: "Call me" });
    // Unticked, the button waits and says why; a press places nothing.
    expect(call.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Tick that this number is your own.")).toBeTruthy();
    expect(screen.getByText("Test calls can only ring a phone that is yours.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(call);
    });
    expect(page.calls.some((c) => c.method === "POST" && c.path === "/v1/trial/calls")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    expect(call.getAttribute("aria-disabled")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Call me" }));
    });
    const post = page.calls.find((call) => call.method === "POST" && call.path === "/v1/trial/calls");
    expect(JSON.parse(post!.body!)).toEqual({ agent_id: "agent-out", number: "9876543210", number_is_mine: true });
    // A number that is one's own rings at any hour, so a shop that closes at nine is not told to wait.
    expect(screen.getByText(/^Test calls: any time, up to/)).toBeTruthy();
  });

  it("asks for the code first when the phone has not shown it is theirs (D-1304)", async () => {
    const agent = agentRow({ id: "agent-out", name: "Caller", direction: "outbound" });
    const { container, calls } = await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agent],
      "/v1/me": OWNER_ME,
      "POST /v1/trial/own-number": { attested: false, needs_code: true },
      "POST /v1/trial/own-number/code": null,
      "POST /v1/trial/own-number/confirm": null,
    });
    await screen.findByRole("option", { name: "Caller" });
    fireEvent.change(screen.getByPlaceholderText("9876543210 or +919876543210"), { target: { value: "9876543210" } });
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/trial/own-number")).toBe(true));
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    const send = await screen.findByRole("button", { name: "Send the code" });
    expect(screen.getByRole("button", { name: "Call me" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Enter the code from WhatsApp first.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(send);
    });
    const field = await screen.findByLabelText("Code from WhatsApp");
    fireEvent.change(field, { target: { value: "123456" } });
    await expectNoA11yViolations(container, "the phone's code");
    // Enter confirms the code; it does not place the call.
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    await waitFor(() => expect(screen.queryByLabelText("Code from WhatsApp")).toBeNull());
    const sent = (path: string) => JSON.parse(calls.find((call) => call.path === path)!.body!);
    expect(sent("/v1/trial/own-number/code")).toEqual({ number: "9876543210" });
    expect(sent("/v1/trial/own-number/confirm")).toEqual({ number: "9876543210", code: "123456" });
    expect(screen.getByRole("button", { name: "Call me" }).getAttribute("aria-disabled")).toBeNull();
    expect(calls.some((call) => call.path === "/v1/trial/calls" && call.method === "POST")).toBe(false);
  });

  it("offers a Clear voice beside Add credit when the trial's Studio minutes are used", async () => {
    const agent = agentRow({ id: "agent-out", name: "Caller", direction: "outbound" });
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agent],
      "POST /v1/trial/calls": problem(422, {
        type: `https://whybvoice.com/problems/${STUDIO_MINUTES_USED}`,
        title: "Your Studio minutes for the trial are used up",
        status: 422,
        kind: "business_rule",
        detail: "This free trial includes 15 minutes of test calls on Studio voices.",
        remediation: "Switch this agent to a Clear voice, or add credit to keep using Studio.",
      }),
      "/v1/me": OWNER_ME,
    });
    await screen.findByRole("option", { name: "Caller" });
    fireEvent.change(screen.getByPlaceholderText("9876543210 or +919876543210"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Call me" }));
    });
    expect(await screen.findByText(/15 minutes of test calls on Studio voices/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose a Clear voice" }).getAttribute("href")).toBe(
      "/c/acme/agents/agent-out?section=voice",
    );
    expect(screen.getAllByRole("link", { name: "Add credit" }).map((link) => link.getAttribute("href"))).toContain(
      CREDITS,
    );
  });

  it("asks for the promise first, and does not offer a call the server would refuse", async () => {
    await renderClientPage(
      <TrialCallCard
        trial={panel({ pledge_accepted: false, can_call: false, blocked_reason: "Accept the promise." })}
        {...HREFS}
      />,
      { "/v1/agents": [agentRow({ direction: "outbound" })] },
    );
    expect(screen.getByText("Accept the no-cold-calls promise")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Call me" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toBe(CREDITS);
  });

  it("shows no call form while there is no line to ring from, and leads to the agent's script", async () => {
    const row = agentRow({ direction: "inbound" });
    await renderClientPage(
      <TrialCallCard
        trial={panel({ can_call: false, blocked_reason: "No line yet.", blocked_rule: "trial_calling_not_ready" })}
        {...HREFS}
      />,
      {
        "/v1/agents": [row],
        [`/v1/agents/${row.id}/jobs`]: { jobs: [{ kind: "inbound_line", id: "line-1", name: "Calls to your number", status: "draft" }] },
      },
    );
    expect(await screen.findByText("No line yet.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Type to your agent" }).getAttribute("href")).toMatch(/\/inbound\/line-1$/),
    );
    expect(screen.queryByLabelText("Number to call")).toBeNull();
    expect(screen.queryByRole("button", { name: "Make a test call" })).toBeNull();
  });

  it("offers no Add credit to staff, whose credit page is closed", async () => {
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} creditsHref={null} />, {
      "/v1/agents": [agentRow({ direction: "outbound" })],
    });
    expect(await screen.findByRole("meter", { name: "Free minutes" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Add credit" })).toBeNull();
    expect(screen.getByText("Ask the account owner to add credit.")).toBeTruthy();
    // The bar fills with what is left, as its words say.
    expect(screen.getByRole("meter", { name: "Free minutes" }).getAttribute("aria-valuenow")).toBe("26");
  });
});

describe("the card for someone who may not place a test call", () => {
  it("says who may, in place of a form the server would refuse", async () => {
    await renderClientPage(<TrialCallPanel slug="acme" trial={panel()} canAddCredit={false} />, {
      "/v1/agents": [agentRow({ direction: "outbound" })],
      "/v1/me": STAFF_ME,
    });
    expect(await screen.findByText("Only an account owner can place calls.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Call me" })).toBeNull();
  });

  it("does not tell them to add credit once the minutes are used", async () => {
    const page = await renderClientPage(
      <TrialCallCard trial={panel({ days_remaining: null, minutes_left: 0, minutes_used: 30, can_call: false })} {...HREFS} creditsHref={null} />,
      { "/v1/agents": [agentRow({ direction: "outbound" })] },
    );
    expect(await screen.findByText("Your free minutes are used up.")).toBeTruthy();
    expect(page.container.textContent).not.toContain("Free minutes used up. Add credit.");
  });
});

describe("what is left of the trial, on its card", () => {
  const shown = async (over: Partial<TrialPanel>) => {
    const page = await renderClientPage(<TrialCallCard trial={panel(over)} {...HREFS} />, {
      "/v1/agents": [agentRow({ direction: "outbound" })],
    });
    return { text: () => page.container.textContent ?? "", meter: () => screen.queryByRole("meter", { name: "Free minutes" }) };
  };

  it("draws one mark for each free minute, and a plain bar for more than can be seen apart", async () => {
    const few = await shown({ free_minutes: 15, minutes_left: 9 });
    expect(few.meter()?.children).toHaveLength(15);
    expect([...few.meter()!.children].filter((mark) => mark.className.includes("bg-(--place)"))).toHaveLength(9);
    cleanup();
    const many = await shown({ free_minutes: 1000, minutes_left: 997 });
    expect(many.meter()?.children).toHaveLength(1);
    expect(many.meter()?.getAttribute("aria-valuetext")).toBe("997 of 1,000 minutes left");
  });

  it("counts one minute as one", async () => {
    await shown({ free_minutes: 15, minutes_left: 1 });
    expect(screen.getByRole("heading", { name: "1 free minute left" })).toBeTruthy();
  });

  it("says half a minute, as the bill counts it", async () => {
    const page = await shown({ free_minutes: 15, minutes_left: 11.5, minutes_used: 3.5 });
    expect(screen.getByRole("heading", { name: "11.5 free minutes left" })).toBeTruthy();
    expect(page.meter()?.getAttribute("aria-valuetext")).toBe("11.5 of 15 minutes left");
  });

  it.each([
    // 10:58 pm in India on the 10th is when it ends.
    ["2026-10-10T13:00:00Z", "today"],
    ["2026-10-09T18:00:00Z", "tomorrow"],
  ])("on its last day names the day, as the strip over the page does (%s)", async (now, day) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    try {
      const page = await shown({ days_remaining: 1 });
      expect(page.text()).toContain(`Trial ends${day}`);
      expect(page.text()).not.toContain("in 1 day");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says that the minutes are used up, and what comes next", async () => {
    const page = await shown({ status: "expired", days_remaining: null, free_minutes: 15, minutes_left: 0, minutes_used: 15 });
    expect(screen.getByRole("heading", { name: "0 free minutes left" })).toBeTruthy();
    expect(page.text()).toContain("Free minutes used up. Add credit.");
  });

  it("offers no minutes once its days have run out, and does not say that they were used", async () => {
    const page = await shown({ status: "expired", days_remaining: null, minutes_left: 26, minutes_used: 4, can_call: false });
    expect(screen.getByRole("heading", { name: "0 free minutes left" })).toBeTruthy();
    expect(page.meter()?.getAttribute("aria-valuenow")).toBe("0");
    expect(page.text()).toContain("Trial ended");
    expect(page.text()).not.toContain("used up");
    expect(page.text()).not.toContain("Test calls: any time");
    fireEvent.click(screen.getByText("How test calls work"));
    expect(page.text()).not.toContain("Your trial ends");
  });

  it("names no figure where the minutes have no limit", async () => {
    const page = await shown({ free_minutes: null, minutes_left: null });
    expect(page.text()).toContain("Test calls: any time");
    expect(screen.getByRole("heading", { name: "No minute limit" })).toBeTruthy();
    expect(page.meter()).toBeNull();
  });

  it("says why no call can be made in the account's own language", async () => {
    const words = await loadTelugu();
    putWords(words);
    try {
      const why = "Your free trial has ended. Add credit to continue.";
      const page = await shown({ days_remaining: null, can_call: false, blocked_rule: "trial_ended", blocked_reason: why });
      expect(page.text()).toContain(words.given[why]);
      expect(page.text()).not.toContain(why);
    } finally {
      putWords(null);
    }
  });

  it("says what adding credit opens", async () => {
    await shown({});
    fireEvent.click(screen.getByRole("button", { name: /Ready to go live/ }));
    expect(await screen.findByText("Ends the trial. Opens verification, your number, incoming calls and campaigns.")).toBeTruthy();
  });
});

describe("the test-call panel's agents (D-853)", () => {
  it("offers every agent, a draft marked as one that gets ready when called", async () => {
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [
        agentRow({ id: "front", name: "Front desk", direction: "inbound", status: "paused", published: true }),
        agentRow({ id: "off", name: "Switched off", direction: "outbound", status: "paused", published: true }),
        agentRow({ id: "draft", name: "Still a draft", direction: "outbound", status: "draft", published: false }),
      ],
    });
    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    const names = Array.from(select.options).map((option) => option.textContent);
    expect(names).toEqual(["Front desk", "Switched off", "Still a draft (gets ready when you call)"]);
  });

  it("links an account with no agents to its first one", async () => {
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, { "/v1/agents": [] });
    const link = await screen.findByRole("link", { name: "Build your first agent" });
    expect(link.getAttribute("href")).toBe("/c/acme/agents/first");
  });

  it("does the same when every agent has been deleted, rather than offer an empty list", async () => {
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agentRow({ status: "archived", published: false })],
    });
    expect(await screen.findByRole("link", { name: "Build your first agent" })).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("gets a draft ready, then calls from it", async () => {
    const page = await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agentRow({ id: "draft", name: "Still a draft", status: "draft", published: false })],
      "/v1/agents/draft/prepare": { status: "paused" },
      "POST /v1/trial/calls": placed("call-t2"),
      "/v1/trial/calls/call-t2": testCall({ id: "call-t2", agent_id: "draft" }),
    });
    await screen.findByRole("option", { name: "Still a draft (gets ready when you call)" });
    fireEvent.change(screen.getByPlaceholderText("9876543210 or +919876543210"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Call me" }));
    });
    await screen.findByRole("region", { name: "This test call" });
    const posts = page.calls.filter((call) => call.method === "POST").map((call) => call.path);
    expect(posts.indexOf("/v1/agents/draft/prepare")).toBeGreaterThanOrEqual(0);
    expect(posts.indexOf("/v1/agents/draft/prepare")).toBeLessThan(posts.indexOf("/v1/trial/calls"));
  });
});

describe("following a test call on the card (D-885)", () => {
  it("walks one call from calling to ringing to connected to ended, read by its id", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const started = new Date(Date.now() - 65_000).toISOString();
    const steps: TestCall[] = [
      testCall({ id: "call-s", status: "queued" }),
      testCall({ id: "call-s", status: "ringing", status_source: "engine" }),
      testCall({ id: "call-s", status: "in_progress", status_source: "engine", started_at: started }),
      testCall({ id: "call-s", status: "completed", started_at: started, duration_s: 72, outcome_tag: "answered" }),
    ];
    let step = 0;
    await renderClientPage(
      <TrialCallCard trial={panel()} {...HREFS} />,
      {
        "/v1/agents": [agentRow({ id: "agent-out", name: "Caller", direction: "outbound" })],
        "/v1/me": OWNER_ME,
        "GET /v1/trial/calls": [testCall({ id: "call-s" })],
        "/v1/trial/calls/call-s": () => steps[Math.min(step, steps.length - 1)],
      },
      "acme",
      client,
    );
    const region = await screen.findByRole("region", { name: "Your last test call" });
    const says = async (words: string) => {
      await screen.findByText(words, { exact: false });
      return region.textContent ?? "";
    };
    const next = async () => {
      step += 1;
      await act(async () => {
        await client.refetchQueries({ queryKey: testCallKey("acme", "call-s") });
      });
    };
    expect(await says("Placing the call.")).toContain("Calling");

    await next();
    expect(await says("Your phone is ringing.")).toContain("Ringing");

    await next();
    expect(await says("You're talking to your agent.")).toContain("Connected");
    expect(screen.getByRole("timer").textContent).toMatch(/^1:0\d$/);
    expect(screen.queryByRole("link", { name: "Open the call" })).toBeNull();

    await next();
    const ended = await says("The call has ended.");
    expect(ended).toContain("1:12");
    expect(ended).toContain("Answered");
    expect(screen.getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-s");
  });

  it("polls a running call often and stops once it has ended", () => {
    const now = Date.now();
    expect(testCallPollMs(testCall({ status: "queued" }), now)).toBe(TEST_CALL_POLL_MS);
    expect(testCallPollMs(testCall({ status: "in_progress" }), now)).toBe(TEST_CALL_POLL_MS);
    for (const status of ["no_answer", "busy", "voicemail", "failed"] as const) {
      expect(testCallPollMs(testCall({ status }), now)).toBe(false);
    }
    expect(testCallPollMs(testCall({ status: "completed", headline: "Done." }), now)).toBe(false);
    // An ended call still waiting for its summary is read on the live stream's slow poll.
    expect(testCallPollMs(testCall({ status: "completed" }), now)).toBe(20_000);
    // A call that still reads as live long after it was placed is not asked about forever.
    const stale = testCall({ status: "queued", placed_at: new Date(now - 60 * 60_000).toISOString() });
    expect(testCallPollMs(stale, now)).toBe(false);
  });

  it.each([
    ["no_answer", "Not answered", "Nobody picked up."],
    ["busy", "Line busy", "Try again in a minute."],
    ["voicemail", "Went to voicemail", "Call again and pick up."],
    ["failed", "Did not go through", "Check the number and try again."],
  ] as const)("says a call that ended %s in plain words with what to do", async (status, label, step) => {
    const ended = testCall({ id: "call-x", status, duration_s: 0, caller_number: TRIAL_NUMBER });
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agentRow({ id: "agent-out", name: "Caller", direction: "outbound" })],
      "GET /v1/trial/calls": [ended],
      "/v1/trial/calls/call-x": ended,
    });
    const region = await screen.findByRole("region", { name: "Your last test call" });
    await screen.findByText(label);
    expect(region.textContent).toContain(step);
    expect(region.textContent).toContain("It rang from +91 80456 78901.");
  });

  it("shows today's test calls again after a reload, the newest followed and the rest listed", async () => {
    const newest = testCall({ id: "call-3", status: "completed", duration_s: 95, headline: "Booked a visit." });
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agentRow({ id: "agent-out", name: "Caller", direction: "outbound" })],
      "GET /v1/trial/calls": [
        newest,
        testCall({ id: "call-2", status: "no_answer", duration_s: 0 }),
        testCall({ id: "call-1", status: "completed", duration_s: 30, outcome_tag: "answered" }),
      ],
      "/v1/trial/calls/call-3": newest,
    });
    const last = await screen.findByRole("region", { name: "Your last test call" });
    expect(await screen.findByText("Booked a visit.")).toBeTruthy();
    expect(last.textContent).toContain("1:35");
    const earlier = screen.getByRole("region", { name: "Earlier test calls today" });
    const rows = earlier.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("No answer");
    expect(rows[1].textContent).toContain("Answered");
    const links = Array.from(earlier.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/c/acme/calls/call-2", "/c/acme/calls/call-1"]);
  });

  it("says nothing about earlier calls on a day with none", async () => {
    await renderClientPage(<TrialCallCard trial={panel()} {...HREFS} />, {
      "/v1/agents": [agentRow({ id: "agent-out", name: "Caller", direction: "outbound" })],
    });
    await screen.findByRole("option", { name: "Caller" });
    expect(screen.queryByRole("region", { name: "Your last test call" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Earlier test calls today" })).toBeNull();
  });
});
