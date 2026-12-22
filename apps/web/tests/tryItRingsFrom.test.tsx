import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TryIt } from "@/app/c/[slug]/agents/[agentId]/sections/tryIt";
import type { TrialPanel } from "@/lib/api/trialCalls";

import { agentRow } from "./fixtures/sharedReads";
import { noReply, renderClientPage } from "./harness";

/**
 * WHERE AN AGENT'S TEST CALL RINGS FROM (D-1020): a paying account with a number of its own
 * hears it from that number, one with none from our test number, and one that cannot ring
 * says why.
 */

afterEach(cleanup);

const AGENT = agentRow({
  id: "agent-out",
  name: "Varsha",
  direction: "outbound",
  published: true,
});

function paidPanel(): TrialPanel {
  return {
    on_trial: false,
    paid_test_calls: true,
    status: null,
    ends_at: null,
    days_remaining: null,
    free_minutes: null,
    minutes_used: 0,
    minutes_left: null,
    calls_today: 0,
    daily_cap: 10,
    max_call_seconds: 180,
    own_number_max_call_seconds: 900,
    pledge_accepted: true,
    shared_line: true,
    needs_number: false,
    can_call: true,
    blocked_reason: null,
  };
}

const RINGS_FROM = "/v1/trial/rings-from?agent_id=agent-out";

async function tryIt(
  ownNumber: string | null,
  extra: Record<string, unknown> = {},
) {
  return renderClientPage(
    <TryIt
      agent={AGENT}
      slug="acme"
      onTrial={false}
      number="98765 43210"
      onNumber={() => {}}
    />,
    {
      "/v1/trial": paidPanel(),
      [RINGS_FROM]: { own_number: ownNumber },
      ...extra,
    },
  );
}

describe("an agent's test call on a paying account", () => {
  it("names the account's own number when it has one", async () => {
    await tryIt("+919876543210");
    await waitFor(() =>
      expect(
        screen.getByText(
          "Varsha rings you from your number +91 98765 43210. Billed like any call.",
        ),
      ).toBeTruthy(),
    );
  });

  it("says our test number when the account has no number yet", async () => {
    await tryIt(null);
    await waitFor(() =>
      expect(
        screen.getByText(
          "Varsha rings you from our test number. Billed like any call.",
        ),
      ).toBeTruthy(),
    );
  });

  it("says why it cannot ring at all, never that its own number will ring", async () => {
    const why = "Test calls are paused for this account right now.";
    await tryIt(null, {
      [RINGS_FROM]: { own_number: null, unavailable: why },
    });
    await waitFor(() => expect(screen.getByText(why)).toBeTruthy());
    expect(screen.queryByText(/rings you from your number/)).toBeNull();
  });

  it("holds Ring my phone while the call it placed is still on", async () => {
    const { calls } = await tryIt("+919000000001", {
      "POST /v1/trial/calls": { status: "queued", call_id: "call-9", caller_number: null, blocked_reason: null },
      "/v1/trial/calls/call-9": {
        id: "call-9",
        agent_id: "agent-out",
        agent_name: "Varsha",
        status: "in_progress",
        status_source: "call",
        placed_at: new Date().toISOString(),
        started_at: null,
        duration_s: null,
        outcome_tag: null,
        business_outcome_label: null,
        headline: null,
        caller_number: null,
      },
      "/v1/calls/call-9": noReply(),
      "/v1/me": noReply(),
    });
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Ring my phone" }));
    await screen.findByText("This test call");
    const placed = () => calls.filter((call) => call.method === "POST" && call.path === "/v1/trial/calls").length;
    expect(placed()).toBe(1);
    // Long enough for the button's own "Calling" to pass: what holds it after that is the call.
    expect(await screen.findByText("One call at a time.", undefined, { timeout: 4000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Ring my phone/ }));
    expect(placed()).toBe(1);
  });
});
