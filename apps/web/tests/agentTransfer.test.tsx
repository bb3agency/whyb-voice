import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AgentTransferPage from "@/app/c/[slug]/agents/[agentId]/transfer/page";
import { move, ontoLatest, toEdit } from "@/app/c/[slug]/agents/[agentId]/transfer/transferDraft";
import type { Agent, HandoffOut } from "@/lib/api/agents";

import { profileDigests } from "./businessProfileFixture";
import { problem, renderClientPage } from "./harness";
import { URGENT_CLOSED, WHATSAPP_NOTICE } from "./fixtures/sharedReads";

/**
 * TRANSFER TO A PERSON — who a caller is put through to (D-533, D-1380). What costs most here is a
 * promise the client would repeat to their own callers: who is rung, when, and that it is saved whole.
 */

const OWNER = {
  user_id: "u1",
  realm: "client",
  role: "owner",
  permissions: [
    "agents:read",
    "calls:read",
    "leads:read",
    "billing:read",
    "org:read",
    "org:manage",
    "kb:write",
  ],
  impersonating: false,
  organization: {
    id: "o1",
    name: "Sri Clinic",
    slug: "acme",
    status: "active",
  },
};

const AGENT: Agent = {
  id: "agent-1",
  name: "Reception",
  direction: "inbound",
  status: "live",
  archived_at: null,
  language_primary: "te-IN",
  reply_languages: ["te-IN"],
  disclosure_line:
    "Namaskaram, this is an AI assistant calling for Sri Clinic.",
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
  inbound_number_count: 1,
  extraction_fields: [],
  llm_tier: null,
  llm_tier_effective: "standard",
  llm_tier_label: "Standard",
  llm_tier_source: "platform",
  llm_surcharged: false,
};

const page = <AgentTransferPage params={Promise.resolve({ slug: "acme", agentId: "agent-1" })} />;

const HANDOFF_PATH = "/v1/agents/agent-1/handoff";

/** The business profile the list picks people from (D-695). */
const PROFILE = {
  business_name: "Sri Clinic",
  legal_name: null,
  hours: [],
  facts: [],
  branches: [],
  services: [],
  faqs: [],
  staff: [],
  booking_rules: null,
  contacts: [
    { id: "c1", label: "Ravi", phone_e164: "+919000000001", note: null },
    { id: "c2", label: "Priya", phone_e164: "+919000000002", note: null },
  ],
  languages: [],
  digests: profileDigests(),
  setup: { steps: [], started: true, dismissed: false, complete: false },
  blockers: [],
  updated_at: null,
  agents_updated: null,
};

function member(
  over: Partial<HandoffOut["members"][number]> = {},
): HandoffOut["members"][number] {
  return {
    id: "m1",
    contact_id: "c1",
    position: 0,
    label: "Ravi",
    phone_e164: "+919000000001",
    active: true,
    hours: null,
    note: null,
    takes_calls: true,
    takes_urgent: false,
    whatsapp_agreed: true,
    on_duty: true,
    ...over,
  };
}

function urgent(over: Partial<HandoffOut["urgent"]> = {}): HandoffOut["urgent"] {
  return {
    ...URGENT_CLOSED,
    available: true,
    signs: [
      { text: "Gas smell", by: "ai" },
      { text: "Water coming in", by: "owner" },
    ],
    ...over,
  };
}

function handoff(over: Partial<HandoffOut> = {}): HandoffOut {
  return {
    agent_id: "agent-1",
    enabled: true,
    trigger: null,
    effective_trigger:
      "Hand the call to a person when the caller asks to speak to a human.",
    spoken_line: "Okay, I am putting you through to someone from our team now.",
    members: [
      member(),
      member({
        id: "m2",
        contact_id: "c2",
        position: 1,
        label: "Priya",
        phone_e164: "+919000000002",
        on_duty: false,
      }),
    ],
    urgent: urgent(),
    whatsapp: true,
    whatsapp_notice: WHATSAPP_NOTICE,
    whatsapp_preview: "Urgent caller for Sri Clinic\nName: Lakshmi\nReason: Gas smell",
    opening_today: [{ opens: "09:00", closes: "20:00" }],
    recent: [],
    digest: "h1",
    on_duty_member_id: "m1",
    unavailable_reason: null,
    remediation: null,
    published: true,
    ...over,
  };
}

type Over = Partial<HandoffOut>;

/** The page with this answer, drawn and ready to change. */
async function open(over: Over = {}, more: Record<string, unknown> = {}) {
  const drawn = await renderClientPage(page, {
    "/v1/me": OWNER,
    "/v1/agents/agent-1": AGENT,
    "/v1/business-profile": PROFILE,
    [HANDOFF_PATH]: handoff(over),
    ...more,
  });
  // The page fails closed until `/v1/me` has said this session holds `org:manage`.
  const calls = await screen.findByRole("switch", { name: "Let callers reach your team" });
  await waitFor(() => expect(calls.matches(":disabled")).toBe(false));
  return { ...drawn, text: () => (drawn.container.textContent ?? "").replace(/\s+/g, " ") };
}

type Sent = {
  enabled: boolean;
  whatsapp: boolean;
  whatsapp_agreed: boolean | null;
  whatsapp_notice: string | null;
  expected_digest: string;
  members: { contact_id: string; active: boolean; note: string | null; hours: unknown; takes_calls: boolean; takes_urgent: boolean }[];
  urgent?: { enabled: boolean; hours: string; signs: { text: string; by: string }[] | null; help_number: string | null };
};
type Calls = { method: string; path: string; body?: string | null }[];

const puts = (calls: Calls) => calls.filter((call) => call.method === "PUT" && call.path === HANDOFF_PATH);

/** Presses Save and returns what went out: one request with the whole of it. */
async function saved(calls: Calls): Promise<Sent> {
  const before = puts(calls).length;
  press("Save changes");
  await waitFor(() => expect(puts(calls)).toHaveLength(before + 1));
  return JSON.parse(puts(calls).at(-1)?.body ?? "{}") as Sent;
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
const flip = (name: string) => fireEvent.click(screen.getByRole("switch", { name }));
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const choose = async (who: string, item: string) => {
  press(`More actions for ${who}`);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const isTicked = (name: string) => (screen.getByRole("checkbox", { name }) as HTMLInputElement).checked;

const URGENT_SWITCH = "Put urgent calls through to your team";
const AGREED = new RegExp(WHATSAPP_NOTICE.text);

describe("the two kinds of call", () => {
  it("shows when the business is open today, and who is rung first now", async () => {
    const { text } = await open({ opening_today: [{ opens: "10:00", closes: "13:00" }, { opens: "17:00", closes: "21:00" }] });
    expect(text()).toContain("Opening hours, 10:00 am to 1:00 pm and 5:00 pm to 9:00 pm");
    expect(screen.getByRole("link", { name: "Change opening hours" }).getAttribute("href")).toContain("/settings/business?");
    expect(text()).toContain("Right now Ravi is rung first.");
  });

  it.each([
    [[], "Closed today", "Change opening hours"],
    [[{ opens: "00:00", closes: "23:59" }], "Open all day", "Change opening hours"],
    [null, "No opening hours for today", "Add opening hours"],
  ])("says so when today's hours are %j", async (opening_today, words, link) => {
    const { text } = await open({ opening_today });
    expect(text()).toContain(words);
    expect(screen.getByRole("link", { name: link })).toBeTruthy();
  });

  it("prints the server's remedy when nobody has said when the business is open", async () => {
    const { text } = await open({
      opening_today: null,
      on_duty_member_id: null,
      unavailable_reason: "hours_unknown",
      remediation: "Add your opening hours so we know when to ring your team.",
      urgent: urgent({ enabled: true, hours: "open" }),
      members: [member({ takes_urgent: true })],
    });
    expect(text()).toContain("Add your opening hours so we know when to ring your team.");
    expect(text()).toContain("Add your opening hours, or choose day and night.");
  });

  it("warns on the switch itself while it is on and nobody can be rung, and says plainly when it is off", async () => {
    const { text } = await open({ urgent: urgent({ enabled: true }) });
    const warned = (name: string) => document.getElementById(screen.getByRole("switch", { name }).getAttribute("aria-describedby") ?? "")?.textContent;
    expect(warned(URGENT_SWITCH)).toBe("Nobody is ticked for urgent calls.");
    // Judged on what is being changed: it clears the moment somebody is ticked.
    tick("Urgent calls: Ravi");
    expect(text()).not.toContain("Nobody is ticked for urgent calls.");
    await choose("Ravi", "Mark Ravi as away");
    expect(warned(URGENT_SWITCH)).toBe("Everyone ticked is away, so nobody is rung.");
    tick("Asks for a person: Priya");
    expect(text()).toContain("Everyone ticked is away. Callers get a call-back.");
    flip(URGENT_SWITCH);
    flip("Let callers reach your team");
    expect(warned(URGENT_SWITCH)).toBe("Off. Urgent callers are not put through.");
    expect(warned("Let callers reach your team")).toBe("Off. They are offered a call-back.");
  });

  it("shows only callers who ask for a person where urgent calls are not open, and says nothing of them in a save", async () => {
    const { calls, text } = await open({ urgent: URGENT_CLOSED });
    for (const heading of ["Urgent calls", "What counts as urgent", "If the caller is in danger"]) {
      expect(screen.queryByRole("heading", { name: heading })).toBeNull();
    }
    expect(text()).not.toContain("Urgent calls");
    flip("Let callers reach your team");
    expect(await saved(calls)).not.toHaveProperty("urgent");
  });

  it("says only the server's sentence where no call can be put through", async () => {
    await renderClientPage(page, {
      "/v1/me": OWNER,
      "/v1/agents/agent-1": AGENT,
      "/v1/business-profile": PROFILE,
      [HANDOFF_PATH]: handoff({ unavailable_reason: "platform_cannot_transfer", remediation: "Transfers are not available yet." }),
    });
    expect(await screen.findByText("Transfers are not available yet.")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("the team", () => {
  it("lists each person once, ticks them for either kind and moves them, in one save that keeps their hours and note", async () => {
    const hours = { mon: { opens: "10:00", closes: "14:00" } };
    const { calls } = await open({ members: [member({ hours, note: "Mornings" }), member({ id: "m2", contact_id: "c2", position: 1, label: "Priya", on_duty: false })] });
    expect(screen.getAllByRole("listitem").filter((row) => /Mornings/.test(row.textContent ?? ""))).toHaveLength(1);
    tick("Urgent calls: Priya");
    press("More actions for Priya");
    expect((await screen.findByRole("menuitem", { name: "Move Priya down" })).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move Priya up" }));
    expect(screen.getByText("Priya is now rung 1st.")).toBeTruthy();
    expect((await saved(calls)).members).toEqual([
      { contact_id: "c2", active: true, note: null, hours: null, takes_calls: true, takes_urgent: true },
      { contact_id: "c1", active: true, note: "Mornings", hours, takes_calls: true, takes_urgent: false },
    ]);
  });

  it("gives no turn to somebody away, and keeps their ticks", async () => {
    const { calls } = await open();
    const turn = (who: string) => {
      const by = screen.getByRole("checkbox", { name: `Asks for a person: ${who}` }).getAttribute("aria-describedby");
      return by ? document.getElementById(by)?.textContent : null;
    };
    expect([turn("Ravi"), turn("Priya")]).toEqual(["Rung 1st", "Rung 2nd"]);
    await choose("Ravi", "Mark Ravi as away");
    expect([turn("Ravi"), turn("Priya")]).toEqual([null, "Rung 1st"]);
    expect(screen.getByText("Away")).toBeTruthy();
    expect((await saved(calls)).members[0]).toMatchObject({ contact_id: "c1", active: false, takes_calls: true });
  });

  it("writes a note, and takes somebody off", async () => {
    const { calls } = await open();
    await choose("Ravi", "Add a note");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note about Ravi" }));
    type("Note about Ravi", "Mornings");
    press("Done with the note about Ravi");
    await choose("Priya", "Remove Priya");
    expect((await saved(calls)).members.map((one) => [one.contact_id, one.note])).toEqual([["c1", "Mornings"]]);
  });

  it("adds somebody of the business profile for every kind, and asks again whether they agreed", async () => {
    const { calls, text } = await open({ members: [member()] });
    expect(screen.getByRole("checkbox", { name: AGREED }).matches(":checked")).toBe(true);
    press("Add a person");
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Priya/ }));
    expect(isTicked("Urgent calls: Priya")).toBe(true);
    expect(screen.getByRole("checkbox", { name: AGREED }).matches(":checked")).toBe(false);
    expect(text()).toContain("Not sent to Priya until you tick this.");
    // Left alone, nothing is said of anybody's agreement.
    expect(await saved(calls)).toMatchObject({ whatsapp_agreed: null, whatsapp_notice: null });
  });

  it("writes somebody new into the business profile without losing what is being changed", async () => {
    const { calls } = await open(
      { members: [member()] },
      {
        "PATCH /v1/business-profile": { ...PROFILE, contacts: [...PROFILE.contacts, { id: "c9", label: "Sunil", phone_e164: "+919876543210", note: null }] },
      },
    );
    await choose("Ravi", "Mark Ravi as away");
    press("Add a person");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Someone new" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add a person" }));
    fireEvent.click(dialog.getByRole("button", { name: "Add" }));
    expect(dialog.getByText("Write their name.")).toBeTruthy();
    type("Name", "Sunil");
    type("Mobile number", "98765 43210");
    // By Enter: the button takes a second press at once for a double one.
    fireEvent.submit(screen.getByRole("textbox", { name: "Mobile number" }).closest("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const patch = JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}") as { contacts: { label: string; phone_e164: string }[] };
    expect(patch.contacts.map((one) => one.phone_e164)).toEqual(["+919000000001", "+919000000002", "+919876543210"]);
    // The dialog's own form never sends the page's.
    expect(puts(calls)).toHaveLength(0);
    expect((await saved(calls)).members.map((one) => [one.contact_id, one.active])).toEqual([["c1", false], ["c9", true]]);
  });

  it("asks who to ring when nobody is listed, and says there may be emergencies when the AI found some", async () => {
    const { text } = await open({ enabled: false, members: [], on_duty_member_id: null, unavailable_reason: "disabled", urgent: urgent({ suggested: true }) });
    expect(text()).toContain("Who should we ring?");
    expect(text()).toContain("Your callers may have emergencies. Add at least one person.");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(WHATSAPP_NOTICE.text)).toBeNull();
  });

  it("asks who is rung for urgent calls until somebody is ticked", async () => {
    const { text } = await open({ urgent: urgent({ suggested: true }) });
    expect(text()).toContain("Your callers may have emergencies. Tick who we ring for urgent calls.");
    tick("Urgent calls: Ravi");
    expect(text()).not.toContain("Your callers may have emergencies.");
  });

  it("gives staff the page to read, with nothing to change", async () => {
    // `PUT /v1/agents/{id}/handoff` is `org:manage`, which `staff` does not hold
    // (`core/rbac.ROLE_PERMISSIONS`); the page itself is readable on `agents:read`.
    const staff = { ...OWNER, role: "staff", permissions: ["agents:read", "calls:read", "org:read"] };
    await renderClientPage(page, { "/v1/me": staff, "/v1/agents/agent-1": AGENT, "/v1/business-profile": PROFILE, [HANDOFF_PATH]: handoff() });
    await screen.findByRole("heading", { name: "Your team" });
    expect(screen.queryByRole("button", { name: /^(More actions|Change |Remove )/ })).toBeNull();
    for (const one of [...screen.getAllByRole("switch"), ...screen.getAllByRole("checkbox"), ...screen.getAllByRole("button", { name: "Add a person" })]) {
      expect(one.matches(":disabled")).toBe(true);
    }
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("what is urgent, and the number told first", () => {
  it("changes, adds and removes lines, and marks the AI's only while one is left", async () => {
    const { calls, text } = await open();
    expect(text()).toContain("Written by AI");
    press("Change Gas smell");
    type("What is urgent, in a few words", "Gas smell at night");
    press("Done");
    expect(text()).not.toContain("Written by AI");
    press("Remove Water coming in");
    type("Add something else that is urgent", "gas smell at night");
    expect(text()).toContain("That is on the list already.");
    type("Add something else that is urgent", "Somebody is stuck");
    press("Add to what counts as urgent");
    // Typed and not added: a save takes it along rather than losing it.
    type("Add something else that is urgent", "No power");
    fireEvent.click(screen.getByRole("radio", { name: "Opening hours only" }));
    type("First, tell them to call", "1 0-8");
    expect(text()).toContain("“Please call 108 now. I am connecting you to the team.”");
    expect((await saved(calls)).urgent).toEqual({
      enabled: false,
      hours: "open",
      signs: ["Gas smell at night", "Somebody is stuck", "No power"].map((words) => ({ text: words, by: "owner" })),
      help_number: "108",
    });
  });

  it("goes back to the platform's number when the box is left empty, and sends none of its own", async () => {
    const { calls } = await open({ urgent: urgent({ help_number: "108" }) });
    const box = screen.getByRole("textbox", { name: "First, tell them to call" }) as HTMLInputElement;
    type("First, tell them to call", "");
    fireEvent.blur(box);
    expect(box.value).toBe("112");
    expect((await saved(calls)).urgent?.help_number).toBeNull();
  });

  it("does not send a number too short to ring", async () => {
    const { calls, text } = await open();
    type("First, tell them to call", "1");
    press("Save changes");
    expect(text()).toContain("Use at least 3 digits.");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "First, tell them to call" }));
    expect(puts(calls)).toHaveLength(0);
  });

  it("says the AI is writing the list, and puts it into what is being changed when it comes", async () => {
    let written = false;
    const { calls, text } = await open(
      {},
      {
        [HANDOFF_PATH]: () =>
          written ? handoff({ digest: "h2", urgent: urgent({ signs: [{ text: "Gas smell", by: "ai" }] }) }) : handoff({ urgent: urgent({ signs: [], writing: true }) }),
      },
    );
    expect(text()).toContain("AI is reading your business and writing this list.");
    flip("Send the caller's details on WhatsApp");
    written = true;
    await waitFor(() => expect(text()).toContain("Gas smell"), { timeout: 8_000 });
    expect(await saved(calls)).toMatchObject({ expected_digest: "h2", whatsapp: false, urgent: { signs: [{ text: "Gas smell", by: "ai" }] } });
  }, 12_000);

  it("leaves a list that is still being written alone when something else is saved", async () => {
    const { calls } = await open({ urgent: urgent({ signs: [], writing: true }) });
    flip("Send the caller's details on WhatsApp");
    expect((await saved(calls)).urgent?.signs).toBeNull();
  });

  it("says an empty list still connects anybody clearly in danger", async () => {
    const { text } = await open({ urgent: urgent({ signs: [] }) });
    expect(text()).toContain("Nothing listed. Anybody clearly in danger is still connected.");
    expect(screen.getByRole("textbox", { name: "Add something else that is urgent" })).toBeTruthy();
  });
});

describe("the WhatsApp message and the people's agreement", () => {
  const unsaid = { members: [member(), member({ id: "m2", contact_id: "c2", position: 1, label: "Priya", whatsapp_agreed: false })] };

  it("shows the message as it will look, and records a tick with the words it stood beside", async () => {
    const { calls, text } = await open(unsaid);
    expect(text()).toContain("Urgent caller for Sri ClinicName: LakshmiReason: Gas smell");
    expect(text()).toContain("Not sent to Priya until you tick this.");
    fireEvent.click(screen.getByRole("checkbox", { name: AGREED }));
    expect(await saved(calls)).toMatchObject({ whatsapp_agreed: true, whatsapp_notice: WHATSAPP_NOTICE.version });
  });

  it("messages nobody once the box is cleared", async () => {
    const { calls, text } = await open();
    fireEvent.click(screen.getByRole("checkbox", { name: AGREED }));
    expect(text()).toContain("Nobody is messaged until you tick this.");
    expect(await saved(calls)).toMatchObject({ whatsapp: true, whatsapp_agreed: false, whatsapp_notice: null });
  });
});

describe("the callers put through", () => {
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const attempt: HandoffOut["recent"][number] = {
    id: "h1",
    started_at: at(0),
    urgent: false,
    member: "Ravi",
    rang: ["Ravi"],
    caller: "Lakshmi",
    call_id: "call-1",
    outcome: "connected",
    explanation: "",
    duration_s: 120,
    second_recording_at_platform: true,
    callback_id: null,
  };
  const missed = { ...attempt, id: "h2", urgent: true, member: null, caller: "Imran", call_id: "call-2", outcome: "unreached", second_recording_at_platform: false };

  it("says who took each, and rings back an urgent caller nobody answered through the call's own door", async () => {
    const { calls } = await open(
      { recent: [attempt, missed, { ...missed, id: "h3", urgent: false, caller: "Sunita", callback_id: "cb-1" }] },
      {
        "/v1/me": { ...OWNER, permissions: [...OWNER.permissions, "calls:place"] },
        "POST /v1/calls/call-2/callback": { status: "queued", call_id: null, blocked_rule: null, blocked_reason: null },
      },
    );
    const rows = within(screen.getByRole("list", { name: "Callers put through" })).getAllByRole("listitem");
    expect(rows[0]?.textContent).toMatch(/Lakshmi.*Asked for a person.*Ravi took it/);
    // A client answering a deletion request has to know the call made two recordings.
    expect(rows[0]?.textContent).toContain("Recorded separately. Kept like the rest of the call.");
    expect(rows[1]?.textContent).toMatch(/Imran.*Urgent.*Nobody answered/);
    expect(rows[2]?.textContent).toMatch(/Sunita.*Asked for a person.*Call-back booked/);
    expect(screen.getAllByRole("button", { name: /^Call now/ })).toHaveLength(1);
    const now = screen.getByRole("button", { name: "Call now: Imran" });
    await waitFor(() => expect(now.matches(":disabled")).toBe(false));
    fireEvent.click(now);
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.path === "/v1/calls/call-2/callback")).toBe(true));
  });

  it("calls them lately when none was today", async () => {
    await open({ recent: [{ ...attempt, started_at: at(72) }] });
    expect(screen.getByRole("heading", { name: "Lately" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^See all/ }).getAttribute("href")).toBe("/c/acme/calls?agent_id=agent-1");
  });
});

describe("an edit that crosses somebody else's", () => {
  it("says somebody else changed the list, then saves what was changed onto the latest", async () => {
    // Elsewhere: Priya taken off, Sunil added. Here: a note about Ravi.
    const theirs = handoff({ digest: "h2", members: [member(), member({ id: "m3", contact_id: "c3", position: 1, label: "Sunil", on_duty: false })] });
    let elsewhere = false;
    const { calls } = await open(
      {},
      {
        [HANDOFF_PATH]: () => (elsewhere ? theirs : handoff()),
        [`PUT ${HANDOFF_PATH}`]: () => {
          if (elsewhere) return theirs;
          elsewhere = true;
          return problem(409, {
            type: "https://whybvoice.com/problems/handoff_changed_elsewhere",
            title: "Conflict",
            status: 409,
            kind: "conflict",
            detail: "Someone else changed who takes these calls while you were editing.",
          });
        },
      },
    );
    await choose("Ravi", "Add a note");
    type("Note about Ravi", "Mornings");
    expect((await saved(calls)).expected_digest).toBe("h1");
    expect(await screen.findByText(/Someone else changed who takes/)).toBeTruthy();
    press("Load the latest");
    await waitFor(() => expect(screen.queryByText(/Someone else changed who takes/)).toBeNull());
    const second = await saved(calls);
    expect(second.expected_digest).toBe("h2");
    expect(second.members.map((one) => [one.contact_id, one.note])).toEqual([["c1", "Mornings"], ["c3", null]]);
  });

  it("puts each side's change onto one list, whichever of them moved, added or took off", () => {
    const list = (ids: string[], over: Partial<HandoffOut["members"][number]> = {}) =>
      toEdit(handoff({ members: ids.map((id, position) => member({ id: `m-${id}`, contact_id: id, position, ...over })) }));
    const base = list(["a", "b", "c"]);
    const ids = (edit: ReturnType<typeof toEdit>) => edit.people.map((person) => person.contact_id);
    // Nothing moved here: their order and their switch stand.
    const theirs = { ...list(["c", "a", "d"]), enabled: false };
    expect(ontoLatest(base, base, theirs).enabled).toBe(false);
    expect(ids(ontoLatest(base, base, theirs))).toEqual(["c", "a", "d"]);
    // Moved here: this order stands, and what they added goes behind it.
    expect(ids(ontoLatest(base, { ...base, people: move(base.people, "c", -1) }, list(["a", "b", "c", "d"])))).toEqual(["a", "c", "b", "d"]);
    // Taken off here, changed there: back on the list, as they left it.
    const off = ontoLatest(base, { ...base, people: base.people.slice(1) }, list(["a", "b", "c"], { active: false }));
    expect(off.people.find((person) => person.contact_id === "a")?.active).toBe(false);
  });

  it("keeps both sides' urgent signs, but one taken off here", () => {
    const signs = (...texts: string[]) => toEdit(handoff({ urgent: urgent({ signs: texts.map((words) => ({ text: words, by: "ai" as const })) }) }));
    const joined = ontoLatest(signs("a", "b"), signs("b", "mine"), signs("a", "b", "theirs"));
    expect(joined.urgent.signs.map((sign) => sign.text)).toEqual(["b", "theirs", "mine"]);
    expect(new Set(joined.urgent.signs.map((sign) => sign.key)).size).toBe(3);
  });
});
