import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AttentionPage from "@/app/c/[slug]/attention/page";
import { CutShortPeople } from "@/app/c/[slug]/campaigns/CutShortPeople";
import { ToastProvider } from "@/components/arc/toast";
import type { Me } from "@/lib/api/client";
import type { CutShort, CutShortPerson } from "@/lib/api/cutShort";
import { callOutcome, verdictLead } from "@/lib/callReview";

import { FIXTURE_CAMPAIGN_ID as CAMPAIGN_ID } from "./campaignFixtures";
import { EMPTY_NOTIFICATIONS, NOTIFICATIONS_PATH } from "./fixtures/sharedReads";
import { problem, renderClientPage } from "./harness";

/**
 * The people whose campaign call we cut short (D-1149): who, what was said last, and the two
 * answers, on the campaign's page and in Needs attention. The server decides who is listed.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["leads:read", "leads:write", "leads:dispatch", "calls:place", "calls:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const PATH = `/v1/campaigns/${CAMPAIGN_ID}/cut-short`;

function person(over: Partial<CutShortPerson> = {}): CutShortPerson {
  return {
    call_id: "call-1",
    name: "Priya",
    phone_e164: "+919812345678",
    at: "2026-12-19T05:30:00Z",
    last_words: "How much is the yearly plan",
    last_said_by: "caller",
    call_back_at: null,
    ...over,
  };
}

const list = (...people: CutShortPerson[]): CutShort => ({ total: people.length, people });

function show(routes: Record<string, unknown>, me: Me = ME) {
  return renderClientPage(
    <ToastProvider>
      <CutShortPeople slug="acme" campaignId={CAMPAIGN_ID} />
    </ToastProvider>,
    { "/v1/me": me, ...routes } as Parameters<typeof renderClientPage>[1],
  );
}

/** Buttons wait for the role to be known. */
async function press(name: string | RegExp) {
  const button = (await screen.findByRole("button", { name })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

describe("the campaign's own page", () => {
  it("names each person, what was said last, and gives two buttons", async () => {
    await show({
      [PATH]: {
        total: 61,
        people: [
          person(),
          person({ call_id: "call-2", name: null, last_said_by: "agent", last_words: "One moment" }),
          person({ call_id: "call-3", name: "Ravi", last_words: null, call_back_at: "2026-12-20T04:30:00Z" }),
        ],
      },
    });
    const rows = within(await screen.findByRole("list", { name: "People to call again" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(screen.getByText("Showing the latest 3 of 61.")).toBeTruthy();
    expect(within(rows[0]).getByRole("link", { name: "Priya" }).getAttribute("href")).toBe("/c/acme/calls/call-1");
    expect(within(rows[0]).getByText(/They said last: “How much is the yearly plan”/)).toBeTruthy();
    expect(within(rows[0]).getByRole("button", { name: "Call again: Priya" })).toBeTruthy();
    expect(within(rows[0]).getByRole("button", { name: "No need to call: Priya" })).toBeTruthy();
    expect(within(rows[1]).getByText(/Agent said last/)).toBeTruthy();
    // A call already booked is said in the buttons' place.
    expect(within(rows[2]).getByText(/Call booked/)).toBeTruthy();
    expect(within(rows[2]).queryByRole("button")).toBeNull();
    expect(within(rows[2]).queryByText(/said last/)).toBeNull();
  });

  it("draws nothing while nobody waits, and says so when the list did not load", async () => {
    const quiet = await show({ [PATH]: list() });
    await waitFor(() => expect(quiet.container.textContent).toBe(""));
    quiet.unmount();
    await show({ [PATH]: problem(500, { title: "Broken", detail: "Broken" }) });
    expect(await screen.findByText("Calls we cut short did not load.")).toBeTruthy();
  });

  it("lets staff ring them only where their owner said they may call (D-1305)", async () => {
    const staff: Me = { ...ME, role: "staff", permissions: ["leads:read", "leads:write", "calls:read"] };
    const refused = await show({ [PATH]: list(person()) }, staff);
    const no = (await screen.findByRole("button", { name: "Call again: Priya" })) as HTMLButtonElement;
    await waitFor(() => expect((screen.getByRole("button", { name: /No need/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(no.disabled).toBe(true);
    refused.unmount();
    await show({ [PATH]: list(person()) }, { ...staff, permissions: [...staff.permissions, "calls:place"] });
    const yes = (await screen.findByRole("button", { name: "Call again: Priya" })) as HTMLButtonElement;
    await waitFor(() => expect(yes.disabled).toBe(false));
  });

  it("rings them through the call-back door, and they leave the list", async () => {
    let waiting = list(person());
    const posted: string[] = [];
    await show({
      [PATH]: () => waiting,
      "POST /v1/calls/call-1/callback": () => {
        posted.push("call-1");
        waiting = list();
        return { status: "queued", call_handle: "h", call_id: "call-9", blocked_reason: null, blocked_rule: null, follow_up_number: 1 };
      },
    });
    await press("Call again: Priya");
    expect(await screen.findByText("Calling them now")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("list", { name: "People to call again" })).toBeNull());
    expect(posted).toEqual(["call-1"]);
  });

  it.each([
    ["calling_hours", "You can call back from 9:00 am tomorrow.", "Pick a time", "/c/acme/make-a-call?call=call-1&when=later"],
    ["no_credits", "Your credit ran out.", "Add credit", "/c/acme/billing?tab=credits"],
    ["dnc", "They asked not to be called.", null, null],
  ])("keeps a refusal (%s) in the row with its way out", async (rule, reason, label, to) => {
    await show({
      [PATH]: list(person()),
      "POST /v1/calls/call-1/callback": { status: "blocked", blocked_reason: reason, blocked_rule: rule },
    });
    await press("Call again: Priya");
    const said = await screen.findByText(new RegExp(reason));
    if (label) expect(within(said).getByRole("link", { name: label }).getAttribute("href")).toBe(to);
    else expect(within(said).queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Call again: Priya" })).toBeTruthy();
  });

  it("shows what went wrong when the call could not be placed", async () => {
    await show({
      [PATH]: list(person()),
      "POST /v1/calls/call-1/callback": problem(409, { title: "Already calling", detail: "Somebody is calling them already.", code: "idempotency_in_flight" }),
    });
    await press("Call again: Priya");
    expect(await screen.findByText(/Somebody is calling them already/)).toBeTruthy();
  });

  it("takes them off with No need, and puts them back on Undo", async () => {
    let waiting = list(person());
    const marks: unknown[] = [];
    await show({
      [PATH]: () => waiting,
      "PUT /v1/calls/call-1/follow-up": (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { state: string | null };
        marks.push(body);
        waiting = body.state ? list() : list(person());
        return { call_id: "call-1", state: body.state, previous_state: body.state ? null : "resolved", changed: true };
      },
    });
    await press("No need to call: Priya");
    expect(await screen.findByText("Taken off the list")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("list", { name: "People to call again" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("list", { name: "People to call again" })).toBeTruthy();
    expect(marks).toEqual([{ state: "resolved" }, { state: null, expected_state: "resolved" }]);
  });

  it("holds both buttons for a role that may not press them", async () => {
    await show({ [PATH]: list(person()) }, { ...ME, role: "staff", permissions: ["leads:read", "calls:read"] });
    for (const name of ["Call again: Priya", "No need to call: Priya"]) {
      const button = (await screen.findByRole("button", { name })) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(true));
    }
  });
});

describe("needs attention", () => {
  it("gives the same two buttons, not a link over the row", async () => {
    await renderClientPage(
      <ToastProvider>
        <AttentionPage params={Promise.resolve({ slug: "acme" })} />
      </ToastProvider>,
      {
        "/v1/me": ME,
        [NOTIFICATIONS_PATH]: EMPTY_NOTIFICATIONS,
        "/v1/attention": {
          total: 1,
          counts: { call_cut_short: 1 },
          items: [
            {
              kind: "call_cut_short",
              id: "call-1",
              title: "Call Priya again",
              detail: "A fault on our side cut the call short. From Diwali offer.",
              rule: null,
              occurred_at: "2026-12-19T05:30:00Z",
              href: `/campaigns/${CAMPAIGN_ID}`,
            },
          ],
        },
      },
    );
    const link = await screen.findByRole("link", { name: "Call Priya again" });
    expect(link.getAttribute("href")).toBe(`/c/acme/campaigns/${CAMPAIGN_ID}`);
    expect(screen.getAllByText("Cut short by us").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^Call again/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^No need/ })).toBeTruthy();
  });
});

describe("the call itself", () => {
  const call = { status: "completed", outcome_tag: "hung_up_early", summary_state: "ready", cut_short: true } as const;

  it("blames us, never the person", () => {
    expect(callOutcome(call)).toEqual({ words: "Cut short by us", kind: "neutral" });
    expect(verdictLead({ ...call, callback: null, callback_requested: false })).toEqual({
      heading: "Cut short by us",
      reason: "A fault on our side ended this call early.",
      goalLed: false,
      goalSaid: false,
    });
    expect(callOutcome({ ...call, cut_short: false }).words).toBe("Hung up early");
  });
});
