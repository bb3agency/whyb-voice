import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import MakeCallPage from "@/app/c/[slug]/make-a-call/page";
import { ToastProvider } from "@/components/arc/toast";
import type { CallSummary, Me } from "@/lib/api/client";
import { clientNavigation } from "@/lib/clientNav";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";

import { problem, renderClientPage, stillLoading } from "./harness";

/**
 * Make a call (founder, 5 Nov 2026): the one form for one call to one person. What these
 * pin is what the person sees and what is sent: only agents that place calls, the request
 * by id or by number and never a number in a URL, every refusal as the gate's own sentence
 * with the one thing it cannot say (the next allowed time, where credit is added), one
 * Idempotency-Key per attempt, and the live card after the call is placed.
 */

const OWNER: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["calls:read", "leads:read", "leads:write", "leads:dispatch", "calls:place"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Rytu Store", slug: "acme", status: "active" },
};

const STAFF: Me = { ...OWNER, role: "staff", permissions: ["calls:read", "leads:read", "leads:write"] };

const DIALER = {
  id: "agent-out",
  name: "Field caller",
  published: true,
  status: "live",
  direction: "outbound",
};
const RECEPTIONIST = {
  id: "agent-in",
  name: "Front desk",
  published: true,
  status: "live",
  direction: "inbound",
};

const RECENT = "/v1/calls?placed_by_person=true&limit=10&test_calls=false";
const BOOKED = "/v1/callbacks?limit=200&open_only=true&booked_by_person=true";
const WAITING = "/v1/callbacks?limit=200&open_only=true";

function recentCall(over: Partial<CallSummary> = {}): CallSummary {
  return {
    id: "call-9",
    agent_id: "agent-out",
    campaign: null,
    inbound_line: null,
    agent_name: "Field caller",
    direction: "outbound",
    status: "completed",
    caller_e164: "+919812345678",
    lead_name: "Suresh",
    started_at: "2026-11-04T05:30:00Z",
    duration_s: 61,
    outcome_tag: "answered",
    summary_state: "ready",
    test_call: false,
    cut_short: false,
    summary: null,
    lead_id: "lead-9",
    follow_up_state: null,
    ...over,
  };
}

function routes(over: Record<string, unknown> = {}) {
  return {
    "/v1/me": OWNER,
    "/v1/agents": [RECEPTIONIST, DIALER],
    [RECENT]: [],
    [BOOKED]: [],
    [WAITING]: [],
    ...over,
  };
}

const page = (
  <ToastProvider>
    <MakeCallPage />
  </ToastProvider>
);

function arriveAt(search: string) {
  window.history.replaceState(null, "", `/c/acme/make-a-call${search}`);
}

afterEach(() => arriveAt(""));

function sent(calls: { path: string; method: string; body: string | null }[]) {
  return calls.filter((c) => c.method === "POST" && c.path === "/v1/one-calls").map((c) => JSON.parse(c.body ?? "{}"));
}

async function fillNumberForm(phone = "9876543210", reason = "Confirm Saturday's visit") {
  fireEvent.change(await screen.findByLabelText("Phone number"), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText("Why are you calling?"), { target: { value: reason } });
}

describe("the sidebar", () => {
  it("names the screen Make a call, under Calls, whose page has the button to it", () => {
    const calls = clientNavigation("acme").find((group) => group.heading === "Calls");
    expect(calls?.items.map((item) => item.label)).toContain("Make a call");
  });
});

describe("making a call by number", () => {
  it("offers only agents that place calls, and sends the number, agent and reason", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": { status: "queued", call_id: "call-1", lead_id: "lead-1" },
        "/v1/calls/live?ids=call-1": [{ id: "call-1", status: "ringing", status_source: "engine", live_state: "live" }],
      }),
    );
    const agent = (await screen.findByLabelText("Agent")) as HTMLSelectElement;
    expect([...agent.options].map((o) => o.textContent)).toEqual(["Field caller"]);
    await fillNumberForm();
    fireEvent.change(screen.getByLabelText("Name (optional)"), { target: { value: "Ravi" } });
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));

    await screen.findByRole("region", { name: /^Calling Ravi/ });
    expect(sent(calls)).toEqual([
      { phone: "9876543210", name: "Ravi", agent_id: "agent-out", reason: "Confirm Saturday's visit", details: null },
    ]);
    // The live card follows the call and links to it.
    const card = await screen.findByRole("region", { name: "Calling Ravi, +91 98765 43210" });
    // It took the form's place: the keyboard is on it.
    await waitFor(() => expect(card.contains(document.activeElement)).toBe(true));
    // The status line (the step track names "Ringing" too).
    await waitFor(() => expect(within(card).getAllByText("Ringing")).toHaveLength(2));
    expect(within(card).getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-1");
  });

  it("says how the call ended, links to it, and offers the next call", async () => {
    await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": { status: "queued", call_id: "call-1", lead_id: "lead-1" },
        "/v1/calls/live?ids=call-1": [{ id: "call-1", status: "no_answer", status_source: "call", live_state: null }],
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    const card = await screen.findByRole("region", { name: /^Called \+91 98765 43210/ });
    expect(await within(card).findByText("No answer")).toBeTruthy();
    // Nobody picked up, so talking is not ticked off.
    const talking = within(card).getByText("Talking").closest("li");
    expect(talking?.querySelector("svg")).toBeNull();
    expect(within(card).getByText("Ringing").closest("li")?.querySelector("svg")).not.toBeNull();
    expect(within(card).getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-1");
    fireEvent.click(within(card).getByRole("button", { name: "Make another call" }));
    expect(await screen.findByLabelText("Phone number")).toBeTruthy();
  });

  it("asks before leaving with a call typed and not made, and no more once it is placed", async () => {
    await renderClientPage(
      page,
      routes({ "POST /v1/one-calls": { status: "queued", call_id: "call-1", lead_id: "lead-1" }, "/v1/calls/live?ids=call-1": [] }),
    );
    await screen.findByLabelText("Agent");
    expect(hasOpenDrafts()).toBe(false);
    await fillNumberForm();
    expect(hasOpenDrafts()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    await screen.findByRole("region", { name: /^Calling/ });
    expect(hasOpenDrafts()).toBe(false);
  });

  it("asks for the number and the reason before sending anything", async () => {
    const { calls } = await renderClientPage(page, routes());
    // The press waits for the agents who could place it.
    await screen.findByLabelText("Agent");
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    expect(await screen.findByText("Enter the number to call.")).toBeTruthy();
    expect(screen.getByText("Say why you are calling, in one line.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Phone number")));
    expect(sent(calls)).toEqual([]);
  });

  it("says when no agent can place calls, and where to set one up", async () => {
    await renderClientPage(page, routes({ "/v1/agents": [RECEPTIONIST] }));
    expect(await screen.findByText(/No agent can place calls yet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Set one up" }).getAttribute("href")).toBe("/c/acme/agents");
    expect((screen.getByRole("button", { name: "Call now" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a refusal is the gate's answer", () => {
  it("outside calling hours, offers the next allowed time and books it there", async () => {
    let answer = 0;
    const { calls } = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": () => {
          answer += 1;
          return answer === 1
            ? {
                status: "blocked",
                blocked_rule: "calling_hours",
                blocked_reason: "Calls can only be placed between 9 am and 9 pm. You can call from 9:00 am tomorrow.",
                opens_at: "2026-11-06T03:30:00Z",
              }
            : { status: "scheduled", callback_id: "cb-1", lead_id: "lead-1", requested_at: "2026-11-06T03:30:00Z" };
        },
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));

    expect(await screen.findByText(/You can call from 9:00 am tomorrow/)).toBeTruthy();
    expect(screen.queryByText(/calling_hours/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Book it for/ }));
    expect(await screen.findByText(/Booked for/)).toBeTruthy();
    expect(sent(calls)[1].at).toBe("2026-11-06T03:30:00Z");
    expect(screen.getByRole("button", { name: "Cancel it" })).toBeTruthy();
  });

  it("puts a refusal away once the number is changed, because it was about the other one", async () => {
    await renderClientPage(
      page,
      routes({ "POST /v1/one-calls": { status: "blocked", blocked_rule: "dnc", blocked_reason: "This number is on your do-not-call list." } }),
    );
    await screen.findByLabelText("Agent");
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    expect(await screen.findByText("This number is on your do-not-call list.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "9876543211" } });
    expect(screen.queryByText("This number is on your do-not-call list.")).toBeNull();
  });

  it("sends a refusal for credit to the screen that fixes it, without the rule's name", async () => {
    const { container } = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": {
          status: "blocked",
          blocked_rule: "no_credits",
          blocked_reason: "This account has no calling credit left.",
        },
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    expect(await screen.findByText("This account has no calling credit left.")).toBeTruthy();
    // `?tab=credits` opens the Add credit drawer; the bare billing page made it one more step.
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toBe("/c/acme/billing?tab=credits");
    expect(container.textContent).not.toContain("no_credits");
  });

  it("finds what was typed for a refused call again after its cause was cleared on another page", async () => {
    const table = routes({
      "POST /v1/one-calls": { status: "blocked", blocked_reason: "There is no credit left.", blocked_rule: "no_credits" },
    });
    const first = await renderClientPage(page, table);
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    const fix = await screen.findByRole("link", { name: "Add credit" });
    expect(fix.getAttribute("href")).toContain("/c/acme/billing?tab=credits");
    first.unmount();

    await renderClientPage(page, table);
    expect(((await screen.findByLabelText("Phone number")) as HTMLInputElement).value).toBe("9876543210");
    expect((screen.getByLabelText("Why are you calling?") as HTMLInputElement).value).toBe("Confirm Saturday's visit");
  });

  it.each([
    ["kyc_not_verified", "Verify your business", "/c/acme/verify-business"],
    ["platform_fee_overdue", "Pay the fee", "/c/acme/billing"],
    ["truthful_answer_drift", "Open the agent", "/c/acme/agents/agent-out"],
  ])("gives a %s refusal the button that fixes it", async (rule, label, target) => {
    await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": { status: "blocked", blocked_rule: rule, blocked_reason: "Not allowed yet." },
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    await screen.findByText("Not allowed yet.");
    expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(target);
  });

  it("drops the +91 beside a number typed with its own country code", async () => {
    await renderClientPage(page, routes());
    const phone = await screen.findByLabelText("Phone number");
    expect(screen.getByText("+91")).toBeTruthy();
    fireEvent.change(phone, { target: { value: "+447700900123" } });
    expect(screen.queryByText("+91")).toBeNull();
  });

  it("puts the server's sentence for a bad number under the number", async () => {
    await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": problem(422, {
          title: "That number cannot be called",
          detail: "Enter a 10-digit mobile number, or a number with its country code.",
          kind: "validation",
          fields: [{ field: "phone", rule: "format", message: "not a phone number" }],
        }),
      }),
    );
    await fillNumberForm("12345");
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    const phone = screen.getByLabelText("Phone number");
    await waitFor(() => expect(phone.getAttribute("aria-invalid")).toBe("true"));
    // Said once, under the box it is about, with the keyboard back in it.
    expect(screen.getAllByText(/10-digit mobile number/)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(phone));
  });

  it("names the call that was made, whatever is typed while it is being placed, and places one", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { calls } = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": () => new Promise((resolve) => (answer = resolve)),
        "/v1/calls/live?ids=call-1": [],
      }),
    );
    await fillNumberForm("91 98765 43210", "Confirm the visit");
    const form = screen.getByRole("button", { name: "Call now" }).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "9000000099" } });
    fireEvent.change(screen.getByLabelText("Why are you calling?"), { target: { value: "Something else" } });
    answer({ status: "queued", call_id: "call-1", lead_id: "lead-1" });

    expect(await screen.findByRole("region", { name: "Calling +91 98765 43210" })).toBeTruthy();
    expect(screen.getByText("Confirm the visit")).toBeTruthy();
    expect(screen.queryByText("Something else")).toBeNull();
    expect(sent(calls)).toHaveLength(1);
  });

  it("sends the same Idempotency-Key when a press that got no answer is retried", async () => {
    let answers = 0;
    const { calls } = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": () => {
          answers += 1;
          return answers === 1
            ? problem(504, { title: "Timed out", kind: "transient", retryable: true })
            : { status: "queued", call_id: "call-1", lead_id: "lead-1" };
        },
        "/v1/calls/live?ids=call-1": [],
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /Call now|Try again/ }));
    await screen.findByRole("region", { name: /^Calling / });
    const keys = calls
      .filter((c) => c.path === "/v1/one-calls")
      .map((c) => (c as unknown as { headers: Record<string, string> }).headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("arriving from a lead or a call", () => {
  it("names the lead, preselects the agent and sends the lead's id, not its number", async () => {
    arriveAt("?lead=lead-a&agent=agent-out");
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/leads/lead-a": { id: "lead-a", name: "Lakshmi", phone_e164: "+919876543210" },
        "POST /v1/one-calls": { status: "queued", call_id: "call-2", lead_id: "lead-a" },
        "/v1/calls/live?ids=call-2": [],
      }),
    );
    expect(await screen.findByText("Lakshmi")).toBeTruthy();
    expect(screen.queryByLabelText("Phone number")).toBeNull();
    const back = () => screen.getByRole("link", { name: "Back to the lead" }).getAttribute("href");
    expect(back()).toBe("/c/acme/leads/lead-a");
    fireEvent.change(screen.getByLabelText("Why are you calling?"), { target: { value: "Your seeds are in" } });
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    await screen.findByRole("region", { name: /^Calling / });
    expect(back()).toBe("/c/acme/leads/lead-a");
    expect(sent(calls)).toEqual([
      { lead_id: "lead-a", agent_id: "agent-out", reason: "Your seeds are in", details: null },
    ]);
  });

  it("follows up a call by its id, with no reason to type", async () => {
    arriveAt("?call=c1");
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/calls/c1": { id: "c1", lead_name: "Lakshmi", caller_e164: "+919876543210", lead_id: "lead-a" },
        "/v1/calls/c1/callback": { eligible: true, reason: null, rule: null, follow_up_number: 1 },
        "POST /v1/one-calls": { status: "queued", call_id: "call-3", lead_id: "lead-a", follow_up_number: 1 },
        "/v1/calls/live?ids=call-3": [],
      }),
    );
    expect(await screen.findByText("Calling back")).toBeTruthy();
    expect(screen.queryByLabelText("Why are you calling?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    const card = await screen.findByRole("region", { name: /^Calling Lakshmi/ });
    expect(within(card).getByText("Call-back #1")).toBeTruthy();
    expect(sent(calls)).toEqual([{ call_id: "c1" }]);
  });
});

describe("calling back somebody a campaign's message was played to (D-1335)", () => {
  const about = (callback: Record<string, unknown>) =>
    routes({
      "/v1/calls/c1": { id: "c1", lead_name: null, caller_e164: "+919876543210", lead_id: null },
      "/v1/calls/c1/callback": { eligible: true, reason: null, rule: null, follow_up_number: 1, plays_message: true, ...callback },
      "POST /v1/one-calls": { status: "queued", call_id: "call-3", lead_id: null, follow_up_number: 1 },
      "/v1/calls/live?ids=call-3": [],
    });

  it("says before the press that they hear the message and no agent talks", async () => {
    arriveAt("?call=c1");
    await renderClientPage(page, about({}));
    expect(await screen.findByText("They hear this campaign's message again. No agent talks to them.")).toBeTruthy();
    expect(screen.queryByText(/picks up where the last call stopped/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    expect(await screen.findByText("Playing")).toBeTruthy();
    expect(screen.queryByText("Talking")).toBeNull();
  });

  it("holds the button, for later too, while there is no message to play", async () => {
    arriveAt("?call=c1&when=later");
    const reason = "This campaign has no message to play. Add one to the campaign first.";
    await renderClientPage(page, about({ eligible: false, rule: "message_missing", reason }));
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Book the call" })).toHaveProperty("disabled", true);
  });
});

describe("the recent list and who may use the screen", () => {
  it("lists the calls people made, each linked to its call", async () => {
    await renderClientPage(page, routes({ [RECENT]: [recentCall()] }));
    const link = await screen.findByRole("link", { name: /Suresh/ });
    expect(link.getAttribute("href")).toBe("/c/acme/calls/call-9");
  });

  it("names the person a booked call is for, and shows the number alone when nobody is known", async () => {
    const booked = {
      id: "cb-1", agent_id: "agent-out", lead_id: "lead-9", name: "Lakshmi", phone_e164: "+919000000001",
      requested_at: "2099-11-06T05:30:00Z", status: "scheduled", attempts: 0, explanation: "",
      last_call_id: null, settled_at: null, held: false, note: null, follow_up: null,
    };
    await renderClientPage(<MakeCallPage />, routes({
      [BOOKED]: [booked, { ...booked, id: "cb-2", lead_id: null, name: null, phone_e164: "+919000000002" }],
    }));
    const panel = await screen.findByRole("region", { name: "Booked for later" });
    const [first, second] = within(panel).getAllByRole("listitem");
    expect(first!.textContent).toMatch(/^Lakshmi\+91 90000 00001/);
    expect(second!.textContent).toMatch(/^\+91 90000 00002/);
  });

  it("keeps the recent calls back until what is booked above them is read", async () => {
    const { calls } = await renderClientPage(page, routes({ [BOOKED]: stillLoading(), [RECENT]: [recentCall()] }));
    await waitFor(() => expect(calls.some((call) => call.path === RECENT)).toBe(true));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole("region", { name: "Recent calls you made" })).toBeNull();
  });

  it("says none yet only from an answer", async () => {
    await renderClientPage(page, routes());
    expect(await screen.findByText(/No calls made from here yet/)).toBeTruthy();
  });

  it("refuses a role that cannot place calls, in words, with no form", async () => {
    await renderClientPage(page, routes({ "/v1/me": STAFF }));
    expect(await screen.findByText(/Staff cannot make calls on this account yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Call now" })).toBeNull();
  });
});

describe("a call-back already promised to the person just called", () => {
  const waiting = (over: Record<string, unknown> = {}) => ({
    id: "cb-1",
    agent_id: "agent-out",
    lead_id: "lead-1",
    name: "Ravi",
    phone_e164: "+919876543210",
    requested_at: "2026-12-27T10:30:00Z",
    status: "scheduled",
    attempts: 0,
    explanation: "",
    last_call_id: null,
    settled_at: null,
    note: null,
    held: false,
    follow_up: null,
    ...over,
  });
  const place = async (over: Record<string, unknown>) => {
    const rendered = await renderClientPage(
      page,
      routes({
        "POST /v1/one-calls": { status: "queued", call_id: "call-1", lead_id: "lead-1" },
        "/v1/calls/live?ids=call-1": [],
        ...over,
      }),
    );
    await fillNumberForm();
    fireEvent.click(screen.getByRole("button", { name: "Call now" }));
    await screen.findByRole("region", { name: /^Calling/ });
    return rendered;
  };

  it("asks once the call is placed, and cancels only theirs", async () => {
    const { calls } = await place({
      [WAITING]: [waiting(), waiting({ id: "cb-2", lead_id: "lead-2", phone_e164: "+919000000001" })],
      "POST /v1/callbacks/bulk": { results: [], changed: 1 },
    });
    expect(await screen.findByText("A call-back to them is still waiting")).toBeTruthy();
    expect(screen.getByText(/It rings them again on .*4:00 pm/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the call-back" }));
    expect(await screen.findByText("Cancelled. They will not be called again for it.")).toBeTruthy();
    const asked = calls.filter((c) => c.path === "/v1/callbacks/bulk").map((c) => JSON.parse(c.body ?? "{}"));
    expect(asked).toEqual([{ action: "cancel", callback_ids: ["cb-1"] }]);
  });

  it("leaves it alone when told to keep it", async () => {
    const { calls } = await place({ [WAITING]: [waiting({ lead_id: null })] });
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    expect(screen.queryByText("A call-back to them is still waiting")).toBeNull();
    expect(calls.some((c) => c.path === "/v1/callbacks/bulk")).toBe(false);
  });

  it("does not say Cancelled for one that is being called", async () => {
    await place({ [WAITING]: [waiting()], "POST /v1/callbacks/bulk": { results: [], changed: 0 } });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the call-back" }));
    expect(await screen.findByText(/It could not be cancelled/)).toBeTruthy();
  });

  it("asks nothing for somebody nobody promised a call, or one being called now", async () => {
    await place({ [WAITING]: [waiting({ status: "dialing" }), waiting({ lead_id: "lead-2", phone_e164: "+919000000001" })] });
    await waitFor(() => expect(screen.queryByText(/still waiting/)).toBeNull());
  });
});
