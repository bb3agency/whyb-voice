import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import FollowUpPage from "@/app/c/[slug]/follow-ups/[followUpId]/page";
import { heldByDraft, messagesOf } from "@/app/c/[slug]/follow-ups/[followUpId]/situationSteps";
import { ToastProvider } from "@/components/arc/toast";
import type { Me } from "@/lib/api/client";
import type { WhatsAppTemplate } from "@/lib/api/whatsapp";
import type { FollowUpOut } from "@/lib/api/followUps";

import { expectNoA11yViolations } from "./a11y";
import { NEXT_PAGE, NOW_COUNTS, OFF, OFFERED, TRIED, decidingFollowUp, offered, situation, situations } from "./fixtures/followUpPeople";
import { ACCOUNT, TEMPLATES, WHATSAPP_CONNECTED } from "./fixtures/whatsapp";
import { ownWordsRead, problem, renderClientPage, type Routes } from "./harness";

/** One situation's page (D-1418): its numbers, the few choices a card takes, what ends it and Try it,
 *  with the full editor one press away and nothing changed by looking. */

const OWNER: Me = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: ["leads:read", "leads:dispatch", "org:read"],
  impersonating: false,
  withheld_acts: [],
  organization: { id: "o1", name: "Sri Homes", slug: "acme", status: "active" },
};
const STAFF: Me = { ...OWNER, role: "staff", permissions: ["leads:read"] };
const PATH = "/v1/follow-ups/fu-deciding";

const open = (id: string, over: Routes = {}) =>
  renderClientPage(
    <ToastProvider>
      <FollowUpPage params={Promise.resolve({ slug: "acme", followUpId: id })} />
    </ToastProvider>,
    {
      "/v1/me": OWNER,
      "/v1/own-words": ownWordsRead({ person: "buyer", people: "buyers", booking: "site visit", bookings: "site visits", takes_bookings: true }),
      "/v1/follow-ups": { items: [] },
      "/v1/follow-ups/starters": { items: [] },
      "/v1/follow-ups/situations": situations(),
      "/v1/follow-ups/people?view=next": NEXT_PAGE,
      [PATH]: decidingFollowUp(),
      [`${PATH}/now`]: NOW_COUNTS,
      ...over,
    },
  );
const pick = (label: string) => screen.findByLabelText(label) as Promise<HTMLSelectElement>;
const puts = (calls: { method: string; path: string; body: string | null }[]) => calls.filter((call) => call.method === "PUT").map((call) => JSON.parse(call.body!));

afterEach(() => window.history.replaceState(null, "", "/"));

describe("the numbers", () => {
  it("open exactly the people they count", async () => {
    const run = (id: string, name: string) => ({ id, lead_id: `lead-${id}`, lead_name: name, status: "waiting", step_id: "w1", step_summary: "Wait 3 days", attempt: 1, wake_at: null, last_result: null, started_at: "2026-12-29T06:00:00Z", ended_at: null, end_reason: null, goal_reached: false });
    const { container, calls } = await open("fu-deciding", {
      [`${PATH}/runs?step_id=w1`]: { items: [run("a", "Waits First")], next_cursor: null },
      [`${PATH}/runs?step_id=m1`]: { items: [run("b", "At The Message")], next_cursor: null },
      [`${PATH}/runs?how=said_no`]: { items: [{ ...run("c", "Said No One"), status: "stopped", last_result: "booked", end_reason: "said_no" }], next_cursor: null },
    });
    expect(await screen.findByRole("button", { name: "35 in it now: see them" })).toBeTruthy();
    expect(screen.getByText("All but the first are of the last 30 days.")).toBeTruthy();
    await expectNoA11yViolations(container, "follow-up-situation");
    // 11 wait for the message and 1 is at it: both are "here", and both lists are read.
    fireEvent.click(screen.getByRole("button", { name: "12 here now: After 3 days" }));
    expect(await screen.findByText("Waits First")).toBeTruthy();
    expect(await screen.findByText("At The Message")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "6 said no: see them" }));
    expect((await screen.findByText("Said No One")).closest("tr")?.textContent).toContain("They said no");
    expect(calls.some((call) => call.path === `${PATH}/runs?how=said_no`)).toBe(true);
    // Somebody at a step this version no longer has is not lost from the page.
    fireEvent.click(screen.getByRole("tab", { name: "Steps" }));
    expect(await screen.findByRole("button", { name: "1 buyer at steps of an older version" })).toBeTruthy();
  });

  it("opens on who is in it now, from a count on the page of all", async () => {
    window.history.replaceState(null, "", "/?people=now");
    const { calls } = await open("fu-deciding", {
      [`${PATH}/runs?status=waiting`]: { items: [], next_cursor: null },
      [`${PATH}/runs?status=running`]: { items: [], next_cursor: null },
    });
    expect(await screen.findByRole("button", { name: "Only: In it now. Show everybody" })).toBeTruthy();
    await waitFor(() => expect(calls.filter((call) => call.path.includes("/runs?status=")).length).toBe(2));
  });
});

describe("Still deciding", () => {
  it("writes its steps as sentences, in the language and with the buttons each message has", async () => {
    await open("fu-deciding");
    expect((await pick("When message 1 goes")).selectedOptions[0]!.text).toBe("3 days");
    expect((await pick("When message 2 goes")).selectedOptions[0]!.text).toBe("1 week");
    expect((await pick("Message 3")).selectedOptions[0]!.text).toBe("New price");
    expect(screen.getByText("On WhatsApp, in English. Two buttons: “Call me” and “Not now”.")).toBeTruthy();
    // No message twice, and none with a blank only a person can fill.
    const options = Array.from((await pick("Message 1")).options);
    expect(options.map((option) => option.text)).toEqual(["New floor plan", "Festival offer", "Needs a word · has a blank to fill"]);
    expect(options[2]!.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("saves the days and messages chosen, and keeps what fills the blanks of the others", async () => {
    const { calls } = await open("fu-deciding", { "PUT /v1/follow-ups/situations/deciding": situation("deciding") });
    fireEvent.change(await pick("When message 1 goes"), { target: { value: "2" } });
    fireEvent.change(await pick("Message 3"), { target: { value: "t4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Anybody who starts now gets this. Those already in it keep theirs.")).toBeTruthy();
    expect(puts(calls)).toEqual([
      {
        messages: [
          { after_days: 2, template_id: "t1", values: [{ source: "lead_name" }] },
          { after_days: 7, template_id: "t2", values: [{ source: "lead_name" }] },
          { after_days: 14, template_id: "t4" },
        ],
      },
    ]);
  });

  it("will not save a day that is not later than the one before it", async () => {
    await open("fu-deciding");
    fireEvent.change(await pick("When message 1 goes"), { target: { value: "10" } });
    expect(screen.getByText("Each message needs a later day than the one before it.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).getAttribute("aria-disabled") ?? String((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled)).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((await pick("When message 1 goes")).value).toBe("3");
  });

  it("adds a message on a later day, and takes one out", async () => {
    await open("fu-deciding");
    fireEvent.click(await screen.findByRole("button", { name: "Add a message" }));
    expect((await pick("When message 4 goes")).selectedOptions[0]!.text).toBe("3 weeks");
    expect((await pick("Message 4")).value).toBe("t4");
    fireEvent.click(screen.getByRole("button", { name: "Take out message 1" }));
    expect(screen.queryByLabelText("Message 4")).toBeNull();
  });

  it("keeps the choices made when the server refuses them, with its reason", async () => {
    await open("fu-deciding", {
      "PUT /v1/follow-ups/situations/deciding": problem(409, {
        type: "https://whybvoice.com/problems/situation_has_draft",
        title: "Not saved",
        detail: "This follow-up has changes that are not published yet.",
      }),
    });
    fireEvent.change(await pick("When message 1 goes"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/This follow-up has changes that are not published yet/)).toBeTruthy();
    expect((await pick("When message 1 goes")).value).toBe("2");
  });

  it("waits while changes are not published, so that saving publishes none of them unseen", async () => {
    await open("fu-deciding", { [PATH]: decidingFollowUp({ has_unpublished_changes: true }) });
    expect(await screen.findByText("Publish the changes above first, then choose here.")).toBeTruthy();
    expect((await pick("When message 1 goes")).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("gives steps somebody shaped by hand the full editor only", async () => {
    const ending: FollowUpOut["steps"] = [
      { id: "told", kind: "tell_team", summary: "Tell the team", why: "x", next: "after" },
      { id: "after", kind: "set_status", summary: "Mark them lost", status: "lost", next: null },
    ];
    const shaped = decidingFollowUp({ steps: [...decidingFollowUp().steps.slice(0, -1), ...ending] });
    const { calls } = await open("fu-deciding", { [PATH]: shaped });
    expect(await screen.findByRole("button", { name: "More actions for Mark them lost" })).toBeTruthy();
    expect(screen.queryByLabelText("Message 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change every step" })).toBeNull();
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("opens every step in the editor, and asks before choices not saved are left", async () => {
    await open("fu-deciding");
    fireEvent.change(await pick("When message 1 goes"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Change every step" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("button", { name: "More actions for Send “new floor plan”" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the short view" }));
    expect((await pick("When message 1 goes")).value).toBe("3");
  });

  it("reads the short view back only from the steps the card itself makes", () => {
    const made = decidingFollowUp();
    expect(messagesOf(made.steps)?.messages.map((message) => message.afterDays)).toEqual([3, 7, 14]);
    const hours = structuredClone(made.steps);
    Object.assign(hours[0]!, { days: null, hours: 72 });
    expect(messagesOf(hours)).toBeNull();
    const parts = structuredClone(made.steps);
    Object.assign(parts[1]!, { next: { sent: "w2", not_sent: null } });
    expect(messagesOf(parts)).toBeNull();
    // The server refuses a second save of an off one's calls, and shows the draft of an off Still deciding.
    const waiting = decidingFollowUp({ status: "off", has_unpublished_changes: true });
    expect([heldByDraft("missed", waiting), heldByDraft("deciding", waiting)]).toEqual([true, false]);
  });
});

describe("writing a message from Still deciding", () => {
  const MANAGER: Me = { ...OWNER, permissions: [...OWNER.permissions, "org:manage"] };
  const MADE: WhatsAppTemplate = { ...TEMPLATES[1]!, id: "t-new", account_id: ACCOUNT.id, name: "come_and_see", origin: "client", purpose: null, status: "pending", rejection_code: null };
  const withMade = (status: string) => {
    let made = false;
    const now = { ...MADE, status };
    const approved = { ...situation("deciding").choices, offered: [...OFFERED, offered("t-new", "come_and_see", { replies: ["Call me", "Not now"] })] };
    return {
      "/v1/me": MANAGER,
      "/v1/whatsapp": WHATSAPP_CONNECTED,
      "/v1/whatsapp/templates": () => (made ? [now] : []),
      "/v1/follow-ups/situations": () => situations(made && status === "approved" ? { deciding: { choices: approved } } : {}),
      "POST /v1/whatsapp/templates": () => {
        made = true;
        return now;
      },
    } satisfies Routes;
  };
  const write = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Write a new one" }));
    const drawer = await screen.findByRole("dialog", { name: "New message" });
    // A Follow-up's message starts with its two buttons.
    expect((within(drawer).getByRole("radio", { name: "Two reply buttons" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(within(drawer).getByLabelText("What is this message for?"), { target: { value: "Come and see" } });
    fireEvent.change(within(drawer).getByLabelText("The message"), { target: { value: "Would you like to come and see it?" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Send to Meta" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull());
  };

  it("says that it waits for Meta, offers it to no day before that, and keeps what was chosen", async () => {
    const { calls } = await open("fu-deciding", withMade("pending"));
    fireEvent.change(await pick("When message 1 goes"), { target: { value: "2" } });
    await write();
    expect(await screen.findByText("Waiting for Meta: “Come and see”. It answers in up to 24 hours. Once approved, you can choose it here.")).toBeTruthy();
    expect(Array.from((await pick("Message 1")).options).some((option) => option.text === "Come and see")).toBe(false);
    expect((await pick("When message 1 goes")).value).toBe("2");
    expect(JSON.parse(calls.find((call) => call.method === "POST")!.body!).button).toEqual({ kind: "replies", texts: ["Call me", "Not now"] });
    expect(puts(calls)).toEqual([]);
  });

  it("chooses it once it may be sent, and leaves the saving to the owner", async () => {
    const { calls } = await open("fu-deciding", withMade("approved"));
    await write();
    await waitFor(async () => expect((await pick("Message 4")).value).toBe("t-new"));
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(puts(calls)).toEqual([]);
  });

  it("says when Meta does not allow it", async () => {
    await open("fu-deciding", withMade("rejected"));
    await write();
    expect(await screen.findByText(/Meta does not allow “Come and see”\./)).toBeTruthy();
  });

  it("is where somebody with no message at all begins", async () => {
    await open("deciding", {
      ...withMade("pending"),
      "/v1/follow-ups/situations": situations({ deciding: { ...OFF, follow_up: null, needs: ["whatsapp_message"], choices: { ...situation("deciding").choices, messages: [], offered: [] } } }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add a message" }));
    expect(await screen.findByRole("dialog", { name: "New message" })).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Still deciding", hidden: true }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe("calls", () => {
  const CALLS = decidingFollowUp({
    id: "fu-new",
    name: "Call new leads",
    starter: "call_new_leads",
    trigger: { kind: "new_lead", source_ids: null },
    steps: [{ id: "s1", kind: "call", summary: "Call with Asha", agent_id: "agent-1", wait_minutes: 0, wait_seconds: null, retries: 2, retry_minutes: 60, next: { answered: null, not_reached: null } }],
  });

  it("changes only what was chosen", async () => {
    const { calls } = await open("fu-new", {
      "/v1/follow-ups/fu-new": CALLS,
      "/v1/follow-ups/fu-new/now": { ...NOW_COUNTS, here: [{ step_id: "s1", people: 3 }] },
      "PUT /v1/follow-ups/situations/new": situation("new"),
    });
    expect((await pick("How many more times to call")).selectedOptions[0]!.text).toBe("twice more");
    expect(screen.getByText("Call them at once")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Calls for 7 days" })).toBeTruthy();
    fireEvent.change(await pick("How many more times to call"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts(calls)).toEqual([{ tries: 1 }]));
  });

  it("says the days an enquiry allows calls as the server has them", async () => {
    await open("fu-new", {
      "/v1/follow-ups/fu-new": CALLS,
      "/v1/follow-ups/fu-new/now": { ...NOW_COUNTS, here: [] },
      "/v1/follow-ups/situations": { ...situations(), enquiry_call_days: 1 },
    });
    expect(await screen.findByRole("region", { name: "Calls for 1 day" })).toBeTruthy();
    expect(screen.queryByText(/7 days/)).toBeNull();
  });

  it("offers no second try where the console gives none", async () => {
    await open("fu-new", {
      "/v1/follow-ups/fu-new": CALLS,
      "/v1/follow-ups/fu-new/now": NOW_COUNTS,
      "/v1/follow-ups/situations": situations({ new: { choices: { tries: null, retry_minutes: null, wait_minutes: null, messages: [], offered: [] } } }),
    });
    expect(await screen.findByText("Call them at once")).toBeTruthy();
    expect(screen.queryByLabelText("How many more times to call")).toBeNull();
  });
});

describe("one nobody has made yet", () => {
  const NOT_MADE: Routes = { "/v1/follow-ups/situations": situations({ missed: { ...OFF, follow_up: null } }) };

  it("opens under its own word and makes nothing by being looked at", async () => {
    const { container, calls } = await open("missed", NOT_MADE);
    expect(await screen.findByText("Off. Nobody is in it.")).toBeTruthy();
    expect((await pick("How soon to call back")).selectedOptions[0]!.text).toBe("5 minutes");
    await expectNoA11yViolations(container, "follow-up-not-made");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("is made by being switched on", async () => {
    const { calls } = await open("missed", { ...NOT_MADE, "PUT /v1/follow-ups/situations/missed": situation("missed", { ...OFF, follow_up: null }) });
    await act(async () => {
      fireEvent.click(await screen.findByRole("switch", { name: "You missed their call" }));
    });
    await waitFor(() => expect(puts(calls)).toEqual([{ on: true }]));
  });
});

describe("what ends it", () => {
  it("states three facts and one choice, and puts the choice into force", async () => {
    const draft = decidingFollowUp({ has_unpublished_changes: true, updated_at: "2026-12-31T06:31:00Z" });
    const { calls } = await open("fu-deciding", {
      [`PATCH ${PATH}`]: draft,
      [`POST ${PATH}/publish`]: decidingFollowUp({ settings: { ...draft.settings, stop_on_reply: false } }),
    });
    const ends = await screen.findByRole("region", { name: "It stops when they" });
    expect(within(ends).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Book a site visit", "Say no", "Ask for you", "Reply on WhatsApp"]);
    // Only one of the four is a control.
    fireEvent.click(within(ends).getByRole("checkbox", { name: "Reply on WhatsApp" }));
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/publish`)).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "PATCH")!.body!);
    expect(sent).toMatchObject({ settings: { stop_on_reply: false, stop_on_won_lost: true, max_days: 21 }, expected_updated_at: "2026-12-30T05:00:00Z" });
    expect(JSON.parse(calls.find((call) => call.path === `${PATH}/publish`)!.body!)).toEqual({ expected_updated_at: draft.updated_at });
  });

  it.each([
    ["off, which publishing would switch on", { status: "off" as const }],
    ["with other changes waiting", { has_unpublished_changes: true }],
  ])("keeps the choice as a draft for one that is %s", async (_, over) => {
    const { calls } = await open("fu-deciding", { [PATH]: decidingFollowUp(over), [`PATCH ${PATH}`]: decidingFollowUp({ ...over, has_unpublished_changes: true }) });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Reply on WhatsApp" }));
    expect(await screen.findByText("Saved to the draft")).toBeTruthy();
    expect(calls.some((call) => call.path === `${PATH}/publish`)).toBe(false);
  });

  it("does not speak of a booking to a business that takes none", async () => {
    await open("fu-deciding", { "/v1/own-words": ownWordsRead({ takes_bookings: false }), [`${PATH}/now`]: { ...NOW_COUNTS, ended: { ...NOW_COUNTS.ended, booked: 0 } } });
    const ends = await screen.findByRole("region", { name: "It stops when they" });
    expect(ends.textContent).not.toMatch(/book/i);
    await screen.findByRole("button", { name: "6 said no: see them" });
    expect(screen.queryByText(/^booked/)).toBeNull();
  });
});

describe("Try it on one person", () => {
  it("shows the dates and exact words, what would be skipped and why, and sends nothing", async () => {
    const { calls } = await open("fu-deciding", { [`${PATH}/try?lead_id=lead-ravi`]: TRIED });
    fireEvent.click(await screen.findByRole("button", { name: "Show me" }));
    const drawer = await screen.findByRole("dialog", { name: "What Ravi Teja would get" });
    const [first, second] = await within(drawer).findAllByRole("listitem");
    expect(first!.textContent).toContain("On Sunday at 12pm");
    expect(first!.textContent).toContain("Hello Ravi Teja, here is the new floor plan.");
    expect(second!.textContent).toContain("Would not go out. They had this message before.");
    // Words that would not go are not shown as if they would.
    expect(second!.textContent).not.toContain("Still interested?");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("says when it would not start for them at all", async () => {
    await open("fu-deciding", { [`${PATH}/try?lead_id=lead-ravi`]: { ...TRIED, starts_not: "with_colleague" } });
    fireEvent.click(await screen.findByRole("button", { name: "Show me" }));
    expect(await screen.findByText("A colleague has them, so it would not start.")).toBeTruthy();
  });

  it("says when a campaign's form brought them", async () => {
    await open("fu-deciding", { [`${PATH}/try?lead_id=lead-ravi`]: { ...TRIED, starts_not: "a_campaigns" } });
    fireEvent.click(await screen.findByRole("button", { name: "Show me" }));
    expect(await screen.findByText("The form they filled in belongs to a campaign, which calls them itself. This would not start.")).toBeTruthy();
  });
});

describe("somebody who may only look", () => {
  it("sees all of it and is offered no change", async () => {
    const { calls } = await open("fu-deciding", { "/v1/me": STAFF });
    expect((await pick("When message 1 goes")).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Reply on WhatsApp" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Add a message" })).toBeNull();
    expect(screen.getByRole("button", { name: "See every step" })).toBeTruthy();
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });
});
