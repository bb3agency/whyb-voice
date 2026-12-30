import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import CallbacksPage from "@/app/c/[slug]/callbacks/page";
import { CallAgain, type Dialer } from "@/app/c/[slug]/calls/CallAgain";
import type { CallbacksBulkResult, ScheduledCallback } from "@/lib/api/callbacks";
import type { Me } from "@/lib/api/client";
import { useClientRealm } from "@/lib/api/session";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, type ApiCall } from "./harness";
import { PLAN_ID, planFixture } from "./planFixture";
import { dltRegistrationRoute } from "./campaignFixtures";

/**
 * Moving and calling off call-backs, one or many (D-893 L1), and the Calls screen's
 * "Call again", which asks for a plan and dials nobody.
 */

const OWNER: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["leads:read", "leads:dispatch", "calls:place"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
};

function waiting(n: number): ScheduledCallback {
  return {
    id: `0192f0aa-3333-7000-8000-00000000000${n}`,
    agent_id: "0192f0aa-2222-7000-8000-000000000002",
    lead_id: null,
    name: null,
    phone_e164: `+91******321${n}`,
    requested_at: "2026-09-29T10:30:00Z",
    status: "scheduled",
    attempts: 0,
    explanation: "Booked for the time the caller asked for.",
    last_call_id: null,
    settled_at: null,
    held: false,
    plays_message: false,
    note: null,
    follow_up: null,
  };
}

const LIST = "/v1/callbacks?limit=200&open_only=false";

function sent(calls: ApiCall[], method: string, path: string): Record<string, unknown> | null {
  const call = calls.find((c) => c.method === method && c.path === path);
  return call?.body ? (JSON.parse(call.body) as Record<string, unknown>) : null;
}

describe("a call-back about a message a campaign plays", () => {
  it("says that the message plays, and names no agent", async () => {
    await renderClientPage(<CallbacksPage />, {
      "/v1/me": OWNER,
      "/v1/agents": [{ id: waiting(1).agent_id, name: "Front desk", status: "live", direction: "outbound" }],
      [LIST]: [{ ...waiting(1), plays_message: true }],
    });
    expect((await screen.findAllByText("Plays a message")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Front desk")).toBeNull();
  });
});

describe("the list on a small laptop", () => {
  it("keeps the wide name column for windows it leaves the buttons room in", async () => {
    await renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, [LIST]: [{ ...waiting(1), name: "Neha" }] });
    // At 1280 the wider column pushed Move and Cancel over the words of the status (measured in a browser).
    const column = (await screen.findByText("Neha")).closest('[class*="min-w-40"]');
    expect(column?.className.split(" ")).toEqual(["min-w-40", "min-[84rem]:min-w-52"]);
  });
});

describe("moving a call-back", () => {
  it("offers only the call-back hours and sends the time with its India offset", async () => {
    const row = waiting(1);
    const { calls } = await renderClientPage(<CallbacksPage />, {
      "/v1/me": OWNER,
      [LIST]: [row],
      [`PATCH /v1/callbacks/${row.id}`]: { ...row, requested_at: "2026-09-30T05:30:00Z" },
    });

    fireEvent.click(await screen.findByRole("button", { name: /^Move the call-back to / }));
    const dialog = await screen.findByRole("dialog", { name: "Move this call-back" });
    expect(within(dialog).getByText(/9am to 9pm/)).toBeTruthy();
    await expectNoA11yViolations(dialog, "Move a call-back");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move it" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const body = sent(calls, "PATCH", `/v1/callbacks/${row.id}`);
    expect(String(body?.at)).toMatch(/T\d\d:\d\d:00\+05:30$/);
  });
});

describe("a call-back its campaign's pause holds (D-914)", () => {
  it("reads On hold with the reason, and a waiting one does not", async () => {
    const held: ScheduledCallback = {
      ...waiting(1),
      held: true,
      explanation: "On hold while its campaign is paused. It will be called once the campaign resumes.",
    };
    await renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, [LIST]: [held, waiting(2)] });
    expect(await screen.findByText("On hold")).toBeTruthy();
    expect(screen.getByText(/will be called once the campaign resumes/)).toBeTruthy();
    expect(screen.getAllByText("Waiting").length).toBeGreaterThan(0);
  });
});

describe("cancelling one the server will not cancel", () => {
  it("says why and leaves only the way out", async () => {
    const row = waiting(1);
    await renderClientPage(<CallbacksPage />, {
      "/v1/me": OWNER,
      [LIST]: [row],
      [`DELETE /v1/callbacks/${row.id}`]: problem(409, {
        title: "It is being placed now.",
        detail: "It is being placed now.",
      }),
    });

    fireEvent.click(await screen.findByRole("button", { name: /^Cancel the call-back to / }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Yes, cancel/ }));
    expect(await within(dialog).findByText(/It is being placed now/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: /^Yes, cancel/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("changing the ticked call-backs", () => {
  it("offers a tick box only where there is something left to change", async () => {
    const done: ScheduledCallback = { ...waiting(3), status: "completed", settled_at: "2026-09-29T10:35:00Z" };
    await renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, [LIST]: [waiting(1), done] });

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select every waiting call-back" }));
    expect(await screen.findByRole("region", { name: "1 call-back selected" })).toBeTruthy();
    expect(screen.getAllByRole("checkbox", { name: /^Select the call-back to/ })).toHaveLength(1);
  });

  it("calls them off each on its own and says which were left as they were, and why", async () => {
    const [a, b] = [waiting(1), waiting(2)];
    const result: CallbacksBulkResult = {
      changed: 1,
      results: [
        { callback_id: a.id, status: "cancelled", requested_at: null, reason: null },
        {
          callback_id: b.id,
          status: "not_waiting",
          requested_at: null,
          reason: "It is no longer waiting: it is being placed now or has already ended.",
        },
      ],
    };
    const { calls } = await renderClientPage(<CallbacksPage />, {
      "/v1/me": OWNER,
      [LIST]: [a, b],
      "POST /v1/callbacks/bulk": result,
    });

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select every waiting call-back" }));
    const bar = await screen.findByRole("region", { name: "2 call-backs selected" });
    fireEvent.click(within(bar).getByRole("button", { name: "Cancel them" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel 2 call-backs?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, cancel them" }));

    expect(await screen.findByText("Cancelled 1 call-back.")).toBeTruthy();
    expect(screen.getByText(/1 left as it was: It is no longer waiting/)).toBeTruthy();
    expect(sent(calls, "POST", "/v1/callbacks/bulk")).toEqual({
      action: "cancel",
      callback_ids: [a.id, b.id],
    });
    // The selection is spent.
    expect(screen.queryByRole("region", { name: /selected/ })).toBeNull();
    // What was left is read out where the person is, not where the list starts.
    expect(document.activeElement?.textContent).toContain("1 left as it was");
  });

  it("says a change that left nobody out in a message that is seen anywhere on the page", async () => {
    const row = waiting(1);
    await renderClientPage(
      <ToastProvider>
        <CallbacksPage />
      </ToastProvider>,
      {
        "/v1/me": OWNER,
        [LIST]: [row],
        "POST /v1/callbacks/bulk": {
          changed: 1,
          results: [{ callback_id: row.id, status: "cancelled", requested_at: null, reason: null }],
        } satisfies CallbacksBulkResult,
      },
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select every waiting call-back" }));
    const bar = await screen.findByRole("region", { name: "1 call-back selected" });
    fireEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Yes, cancel/ }));
    expect(await screen.findByText("Cancelled 1 call-back")).toBeTruthy();
    expect(screen.queryByText(/left as it was/)).toBeNull();
  });
});

const DIALER: Dialer = { id: "0192f0aa-2222-7000-8000-000000000009", name: "Follow-ups" };

function Again({ dialers }: { dialers: Dialer[] | undefined }) {
  const { session } = useClientRealm();
  const [toDay, setToDay] = useState("2026-10-26");
  return (
    <>
      <button onClick={() => setToDay("2026-10-27")}>Another day</button>
      <CallAgain
        session={session}
        dialers={dialers}
        scope={{ direction: "outbound", fromDay: "2026-10-20", toDay, testCalls: false }}
      />
    </>
  );
}

describe("calling the unanswered again", () => {
  it("asks how they agreed, then shows the plan; nobody is called before Approve", async () => {
    const { calls } = await renderClientPage(<Again dialers={[DIALER]} />, {
      "/v1/me": OWNER,
      ...dltRegistrationRoute(),
      "POST /v1/copilot/plans": planFixture({ tool: "calls_place_bulk" }),
      [`/v1/copilot/plans/${PLAN_ID}`]: planFixture({ tool: "calls_place_bulk" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Call again" }));
    const dialog = await screen.findByRole("dialog", { name: "Call again" });
    await expectNoA11yViolations(dialog, "Call again");
    fireEvent.click(within(dialog).getByRole("button", { name: "Show me the plan" }));
    expect(await within(dialog).findByText("Choose how they agreed to be called.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(/How did these people agree/), {
      target: { value: "inbound_enquiry" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Show me the plan" }));

    expect(await screen.findByRole("region", { name: /Plan:/ })).toBeTruthy();
    expect(sent(calls, "POST", "/v1/copilot/plans")).toEqual({
      tool: "calls_place_bulk",
      args: {
        lens: {
          last_outcome: "missed",
          direction: "outbound",
          last_call_from: "2026-10-20",
          last_call_to: "2026-10-26",
          test_calls: false,
        },
        lead_ids: null,
        agent_id: DIALER.id,
        classification: "service",
        consent_source: "inbound_enquiry",
      },
    });
    expect(calls.some((c) => c.path.endsWith("/approve"))).toBe(false);

    // The list under it is narrowed another way: the plan still means the people of before, and says so.
    expect(screen.queryByText(/for your earlier filters/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Another day" }));
    expect(screen.getByText(/for your earlier filters/)).toBeTruthy();
  });

  it("says plainly when no agent can place calls", async () => {
    await renderClientPage(<Again dialers={[]} />, { "/v1/me": OWNER });
    expect(await screen.findByText(/No agent can call out right now/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Call again" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("a call-back row", () => {
  it("names the person first with the number under it, and the number alone when nobody is known", async () => {
    const named: ScheduledCallback = { ...waiting(1), name: "Ravi Kumar", phone_e164: "+919000000001" };
    const { container } = await renderClientPage(<CallbacksPage />, {
      "/v1/me": OWNER,
      [LIST]: [named, { ...waiting(2), phone_e164: "+919000000002" }],
    });
    const name = await screen.findByText("Ravi Kumar");
    const cell = name.parentElement!;
    expect(cell.textContent).toMatch(/^Ravi Kumar\+91 90000 00001/);
    expect(screen.getByText("+91 90000 00002")).toBeTruthy();
    expect(screen.queryByText(/unknown/i)).toBeNull();
    // The person is what the controls and the dialogs name too.
    expect(screen.getByRole("checkbox", { name: "Select the call-back to Ravi Kumar" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Select the call-back to +91 90000 00002" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /^Cancel the call-back to / })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Ravi Kumar +91 90000 00001");
    await expectNoA11yViolations(container, "Call-backs with a name");
  });

  it("links to its lead and to the call it placed, and to neither when it has none", async () => {
    const linked: ScheduledCallback = {
      ...waiting(1),
      status: "completed",
      lead_id: "0192f0aa-4444-7000-8000-000000000001",
      last_call_id: "0192f0aa-5555-7000-8000-000000000001",
      settled_at: "2026-09-29T10:31:00Z",
    };
    await renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, [LIST]: [linked, waiting(2)] });

    // The waiting row has neither, so there is one menu.
    fireEvent.click(await screen.findByRole("button", { name: /More actions for the call-back to/ }));
    expect((await screen.findByRole("menuitem", { name: "Open their page" })).getAttribute("href")).toBe(
      `/c/acme/leads/${linked.lead_id}`,
    );
    expect(screen.getByRole("menuitem", { name: "Open the call" }).getAttribute("href")).toBe(
      `/c/acme/calls/${linked.last_call_id}`,
    );
  });

  it("offers to ring them now where the call-back is late or never got through, and not once they were called", async () => {
    const lead_id = "0192f0aa-4444-7000-8000-000000000001";
    const missed: ScheduledCallback = { ...waiting(1), status: "missed", lead_id, settled_at: "2026-09-29T10:31:00Z" };
    const called: ScheduledCallback = { ...waiting(2), status: "completed", lead_id, settled_at: "2026-09-29T10:31:00Z" };
    await renderClientPage(<CallbacksPage />, { "/v1/me": OWNER, [LIST]: [missed, called] });
    const [first, second] = await screen.findAllByRole("button", { name: /More actions for the call-back to/ });
    fireEvent.click(first);
    expect((await screen.findByRole("menuitem", { name: "Call now" })).getAttribute("href")).toContain(
      `/c/acme/make-a-call?lead=${lead_id}`,
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.click(second);
    await screen.findByRole("menuitem", { name: "Open their page" });
    expect(screen.queryByRole("menuitem", { name: "Call now" })).toBeNull();
  });
});
