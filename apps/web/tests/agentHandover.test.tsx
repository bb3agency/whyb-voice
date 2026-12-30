import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AgentDetailPage from "@/app/c/[slug]/agents/[agentId]/page";
import { move, ontoLatest, toEdit } from "@/app/c/[slug]/agents/panels/handoverDraft";
import type { Agent, HandoffOut } from "@/lib/api/agents";

import { profileDigests } from "./businessProfileFixture";
import { problem, renderClientPage } from "./harness";
import {
  AGENT_SPEND_PATH,
  LANES,
  agentScript,
  clientLlmTiers,
  clientVoiceTuning,
  spendThisMonth,
  agentCallHandling,
  organizationCallHandling,
  teamAlertReads,
  noVoiceNotes,
  URGENT_CLOSED,
  WHATSAPP_NOTICE,
} from "./fixtures/sharedReads";
import { noneReady } from "./fixtures/actions";
import { agentPageReads } from "./fixtures/agentRows";

// Who takes a call has a row of its own on the agent's page, so every test here opens it.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("section=handover"),
  usePathname: () => "/c/acme/agents/agent-1",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

/**
 * WHO A CALLER IS PUT THROUGH TO — the client's own screen (D-533, D-1380). What costs most here is a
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

/**
 * The rest of this screen, stubbed to the minimum that keeps it quiet.
 *
 * DELIBERATELY NOT SHARED WITH `agentDetail.test.tsx`. That file's fixtures are shaped by
 * what IT asserts — the staged/live pointers, the voice, the lifecycle moves — and a common
 * fixture would make every change to one file's premise a change to the other's. What is
 * shared is the SCREEN, which is the thing under test in both. Each unrouted endpoint here
 * exists for one reason only: an unstubbed request throws in this harness, the panel that
 * made it renders its own `role="alert"`, and a second alert on the page turns every
 * assertion below into a race.
 */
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
  engine: "bolna",
  published: true,
  inbound_number_count: 1,
  extraction_fields: [],
  llm_tier: null,
  llm_tier_effective: "standard",
  llm_tier_label: "Standard",
  llm_tier_source: "platform",
  llm_surcharged: false,
};

const PENDING = {
  agent_id: "agent-1",
  agent_status: "live",
  published: true,
  has_pending: false,
  pending: [],
  effective_call_cap_s: 600,
  call_cap_is_platform_default: true,
  worst_case_call_cost_inr: "65.00",
  precedence_rule:
    "Script decides content, rules decide conduct, voice only changes delivery.",
  voice: {
    configured: null,
    live: null,
    republish_required: false,
    headline: "Callers hear the default voice.",
  },
  engine_verification: null,
};

function routes(over: Record<string, unknown> = {}) {
  return {
    ...agentPageReads(),
    "/v1/me": OWNER,
    "/v1/agents/agent-1": AGENT,
    "/v1/agents/agent-1/pending": PENDING,
    "/v1/agents/agent-1/call-handling": agentCallHandling(),
    "/v1/organization/call-handling": organizationCallHandling(),
    ...teamAlertReads(),
    "/v1/agents/agent-1/script": agentScript(),
    "/v1/kb/notes": { notes: [] },
    "/v1/organization/llm-defaults": clientLlmTiers({ available: [] }),
    "/v1/agents/agent-1/actions": {
      ...noneReady, api_actions_enabled: false,
      calendar_available: false,
      tools: [],
    },
    "/v1/integrations/credentials": [],
    "/v1/teach/questions?agent_id=agent-1": { items: [], open_count: 0 },
    // Mistakes on real calls, beside it on Training (D-949); `callMistakes.test.tsx` is its subject.
    "/v1/agents/agent-1/call-mistakes": { items: [], window_days: 30 },
    "/v1/agents/lanes": LANES,
    // The header's "spent this month" line (owners hold billing:read).
    [AGENT_SPEND_PATH]: spendThisMonth(),
    "/v1/business-profile": PROFILE,
    // The Voice section, at the top of the same Settings tab.
    "/v1/agents/engine-catalogue": { available: true, voices: [], models: [] },
    "/v1/agents/agent-1/voice-tuning": clientVoiceTuning(),
    ...noVoiceNotes(),
    ...over,
  };
}

const page = (
  <AgentDetailPage
    params={Promise.resolve({ slug: "acme", agentId: "agent-1" })}
  />
);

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
    recent: [],
    digest: "h1",
    on_duty_member_id: "m1",
    unavailable_reason: null,
    remediation: null,
    published: true,
    ...over,
  };
}

/** The row's own name, once the row the address asked for is open and its list is drawn. */
const panelHeading = async () => {
  const name = await screen.findByRole("button", { name: "Hand over to" });
  await waitFor(() => expect(name.getAttribute("aria-expanded")).toBe("true"));
  await screen.findByRole("switch", { name: /Let callers reach your team/ });
  return name;
};

const WARNING = "Nobody is chosen to take calls.";

/** The page with this hand-over list, open and ready to change. */
async function panel(over: Partial<HandoffOut> = {}, more: Record<string, unknown> = {}) {
  const drawn = await renderClientPage(page, routes({ [HANDOFF_PATH]: handoff(over), ...more }));
  await panelHeading();
  // The editor fails closed until `/v1/me` has said this session holds `org:manage`.
  const calls = screen.getByRole("switch", { name: "Let callers reach your team" });
  await waitFor(() => expect(calls.matches(":disabled")).toBe(false));
  return { ...drawn, text: () => (drawn.container.textContent ?? "").replace(/\s+/g, " ") };
}

const sentCount = (calls: { method: string; path: string }[]) =>
  calls.filter((call) => call.method === "PUT" && call.path === HANDOFF_PATH).length;

type Sent = {
  enabled: boolean;
  whatsapp: boolean;
  expected_digest: string;
  members: { contact_id: string; active: boolean; note: string | null; hours: unknown; takes_calls: boolean; takes_urgent: boolean }[];
  urgent?: { enabled: boolean; hours: string; signs: { text: string; by: string }[] | null; help_number: string | null };
};

/** Presses Save and returns what went out: one request with the whole of it. */
async function saved(calls: { method: string; path: string; body?: string | null }[]): Promise<Sent> {
  const before = sentCount(calls);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(sentCount(calls)).toBe(before + 1));
  return JSON.parse(calls.filter((call) => call.method === "PUT" && call.path === HANDOFF_PATH).at(-1)?.body ?? "{}") as Sent;
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("callers who ask for a person", () => {
  it("says who is tried, in order, and who is tried first right now", async () => {
    const { text } = await panel();
    expect(text()).toContain("Callers who ask for a person reach your team in opening hours");
    expect(text()).toMatch(/Tries Ravi then Priya/);
    expect(text()).toContain("Nobody free? The agent offers a call-back.");
    expect(text()).toContain("Right now Ravi is tried first.");
    expect(text()).not.toContain(WARNING);
  });

  it("prints the server's remedy when the opening hours are missing", async () => {
    const { text } = await panel({
      on_duty_member_id: null,
      unavailable_reason: "hours_unknown",
      remediation: "Add your opening hours so we know when to ring your team.",
    });
    expect(text()).toContain("Add your opening hours");
  });

  it("warns when it is on and nobody is chosen, or everybody is away", async () => {
    const { text } = await panel({ members: [], on_duty_member_id: null, unavailable_reason: "no_members", remediation: "Nobody." });
    expect(text()).toContain(WARNING);
    // Judged on what is being changed: it clears the moment somebody is added.
    fireEvent.change(screen.getByRole("combobox", { name: "Add someone, for callers who ask" }), { target: { value: "c1" } });
    expect(screen.queryByText(new RegExp(WARNING))).toBeNull();
    press("Change: Ravi, for callers who ask");
    fireEvent.click(screen.getByRole("switch", { name: "Ravi can be rung now" }));
    expect(await screen.findByText("Everyone chosen is away. Callers get a call-back.")).toBeTruthy();
  });

  it("shows no warning when it is off, even with nobody chosen", async () => {
    const { text } = await panel({
      enabled: false,
      members: [],
      on_duty_member_id: null,
      unavailable_reason: "disabled",
      remediation: "Transfer to a person is off for this agent. Turn it on to use it.",
    });
    expect(text()).not.toContain(WARNING);
    // The switch already says it is off; no box restates it.
    expect(text()).not.toContain("Transfer to a person is off");
  });

  it("changes the order, marks somebody away and keeps their hours and note, in one save", async () => {
    const hours = { mon: { opens: "10:00", closes: "14:00" } };
    const { calls, text } = await panel({
      members: [
        member({ hours, note: "Mornings" }),
        // Rung only for urgent calls, so passed over by the order.
        member({ id: "m3", contact_id: "c3", position: 1, label: "Sunil", takes_calls: false, takes_urgent: true, on_duty: false }),
        member({ id: "m2", contact_id: "c2", position: 2, label: "Priya", on_duty: false }),
      ],
    });
    // What is noted is in sight without opening anybody.
    expect(text()).toContain("Ravi: Mornings");
    press("Change: Priya, for callers who ask");
    expect(screen.getByRole("button", { name: "Try later: Priya" }).getAttribute("aria-disabled")).toBe("true");
    press("Try earlier: Priya");
    press("Change: Ravi, for callers who ask");
    fireEvent.click(screen.getByRole("switch", { name: "Ravi can be rung now" }));
    expect(text()).toMatch(/Tries Priya then Ravi, away/);
    const body = await saved(calls);
    expect(body.members.filter((one) => one.takes_calls)).toEqual([
      { contact_id: "c2", active: true, note: null, hours: null, takes_calls: true, takes_urgent: false },
      { contact_id: "c1", active: false, note: "Mornings", hours, takes_calls: true, takes_urgent: false },
    ]);
    expect(body.members.find((one) => one.contact_id === "c3")).toMatchObject({ takes_calls: false, takes_urgent: true });
  });

  it("adds someone from the profile, and takes someone off", async () => {
    const { calls } = await panel({ members: [member()] });
    fireEvent.change(screen.getByRole("combobox", { name: "Add someone, for callers who ask" }), { target: { value: "c2" } });
    // Everybody in the profile is on the list now, so there is nobody left to offer.
    expect(screen.queryByRole("combobox", { name: "Add someone, for callers who ask" })).toBeNull();
    press("Change: Ravi, for callers who ask");
    press("Remove Ravi");
    expect((await saved(calls)).members.map((row) => row.contact_id)).toEqual(["c2"]);
  });

  it("switches the WhatsApp message off", async () => {
    const { calls } = await panel();
    fireEvent.click(screen.getByRole("switch", { name: "Send the caller's details on WhatsApp" }));
    expect((await saved(calls)).whatsapp).toBe(false);
  });

  it("says who gets no WhatsApp message yet, until a save has said they agreed", async () => {
    const { calls, text } = await panel({ members: [member(), member({ id: "m2", contact_id: "c2", position: 1, label: "Priya", whatsapp_agreed: false })] });
    // The words that are recorded stand beside the button that records them.
    expect(text()).toContain(`Not sent to Priya yet. Is this true? ${WHATSAPP_NOTICE.text}`);
    press("Yes, they have agreed");
    await waitFor(() => expect(sentCount(calls)).toBe(1));
    expect(JSON.parse(calls.find((call) => call.method === "PUT")?.body ?? "{}")).toMatchObject({
      whatsapp: true,
      whatsapp_notice: WHATSAPP_NOTICE.version,
    });
  });

  it("says of people just added that saving says they agreed, and nothing while nobody is listed", async () => {
    const { text } = await panel({ members: [], enabled: false });
    expect(text()).not.toContain(WHATSAPP_NOTICE.text);
    fireEvent.change(screen.getByRole("combobox", { name: "Add someone, for callers who ask" }), { target: { value: "c2" } });
    expect(text()).toContain(`Not sent to Priya yet. Saving says this is true: ${WHATSAPP_NOTICE.text}`);
    expect(screen.queryByRole("button", { name: "Yes, they have agreed" })).toBeNull();
  });

  it("gives staff the lists to read, with nothing to press", async () => {
    // `PUT /v1/agents/{id}/handoff` is `org:manage`, which `staff` does not hold
    // (`core/rbac.ROLE_PERMISSIONS`); the panel itself is readable on `agents:read`.
    const staff = { ...OWNER, role: "staff", permissions: ["agents:read", "agents:write", "calls:read", "org:read"] };
    const { container, calls } = await renderClientPage(
      page,
      routes({ "/v1/me": staff, [HANDOFF_PATH]: handoff({ members: [member({ note: "Mornings", takes_urgent: true })] }) }),
    );
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/me")).toBe(true));
    await panelHeading();
    expect(container.textContent).toMatch(/Rings Ravi/);
    expect(container.textContent).toContain("Ravi: Mornings");
    expect(screen.queryByRole("button", { name: /^Change: / })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Add someone/ })).toBeNull();
    for (const one of screen.getAllByRole("switch", { name: /your team|WhatsApp/ })) expect(one.matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("urgent callers", () => {
  it("is not shown where it is not open to the account, and a save says nothing of it", async () => {
    const { calls, text } = await panel({ urgent: URGENT_CLOSED });
    expect(text()).not.toContain("Urgent");
    fireEvent.click(screen.getByRole("switch", { name: "Let callers reach your team" }));
    expect(await saved(calls)).not.toHaveProperty("urgent");
  });

  it("saves when it rings, who is rung, what is urgent and the number told first", async () => {
    const { calls, text } = await panel();
    expect(text()).toContain("Written by AI from your business. Change anything.");
    fireEvent.click(screen.getByRole("switch", { name: "Put urgent calls through to your team" }));
    expect(text()).toContain("Nobody is chosen. Add who we ring.");
    fireEvent.change(screen.getByRole("combobox", { name: "When urgent calls reach your team" }), { target: { value: "open" } });
    const add = screen.getByRole("combobox", { name: "Add someone, for urgent calls" });
    fireEvent.change(add, { target: { value: "c2" } });
    fireEvent.change(add, { target: { value: "c1" } });
    expect(text()).toMatch(/Rings all at once Ravi Priya/);

    const signs = () => screen.getAllByRole("button", { name: "Change: an urgent sign" });
    const word = () => screen.getByRole("textbox", { name: "What is urgent, in a few words" });
    fireEvent.click(signs()[0]);
    fireEvent.change(word(), { target: { value: "Gas smell at night" } });
    press("Close: an urgent sign");
    fireEvent.click(signs()[1]);
    press("Remove Water coming in");
    press("Add what is urgent");
    expect(document.activeElement).toBe(word());
    fireEvent.change(word(), { target: { value: "Somebody is stuck" } });

    press("Change: the number told first");
    fireEvent.change(screen.getByRole("textbox", { name: /Number a caller in danger is told first/ }), { target: { value: "1 0-8" } });

    const body = await saved(calls);
    expect(body.urgent).toEqual({
      enabled: true,
      hours: "open",
      signs: [
        { text: "Gas smell at night", by: "owner" },
        { text: "Somebody is stuck", by: "owner" },
      ],
      help_number: "108",
    });
    expect(body.members.map((one) => [one.contact_id, one.takes_calls, one.takes_urgent])).toEqual([
      ["c1", true, true],
      ["c2", true, true],
    ]);
  });

  it("asks who to ring until somebody is chosen", async () => {
    const { text } = await panel({ urgent: urgent({ suggested: true }) });
    expect(text()).toContain("Your callers may have emergencies. Choose who we ring.");
    fireEvent.change(screen.getByRole("combobox", { name: "Add someone, for urgent calls" }), { target: { value: "c1" } });
    expect(text()).not.toContain("Your callers may have emergencies.");
  });

  it("says the list is being written, and puts it beside what is being changed when it comes", async () => {
    let written = false;
    const { calls, text } = await panel(
      {},
      {
        [HANDOFF_PATH]: () =>
          written
            ? handoff({ digest: "h2", urgent: urgent({ signs: [{ text: "Gas smell", by: "ai" }] }) })
            : handoff({ urgent: urgent({ signs: [], writing: true }) }),
      },
    );
    expect(text()).toContain("Being written from your business.");
    fireEvent.click(screen.getByRole("switch", { name: "Send the caller's details on WhatsApp" }));
    press("Add what is urgent");
    fireEvent.change(screen.getByRole("textbox", { name: "What is urgent, in a few words" }), { target: { value: "Somebody is stuck" } });
    written = true;
    await waitFor(() => expect(text()).toContain("Gas smell"), { timeout: 8_000 });
    const body = await saved(calls);
    expect(body).toMatchObject({ expected_digest: "h2", whatsapp: false });
    expect(body.urgent?.signs?.map((sign) => sign.text)).toEqual(["Gas smell", "Somebody is stuck"]);
  }, 12_000);

  it("leaves a list that is still being written alone when something else is saved", async () => {
    const { calls } = await panel({ urgent: urgent({ signs: [], writing: true }) });
    fireEvent.click(screen.getByRole("switch", { name: "Send the caller's details on WhatsApp" }));
    expect((await saved(calls)).urgent?.signs).toBeNull();
  });

  it("says an empty list still connects anybody clearly in danger, and offers to add", async () => {
    const { text } = await panel({ urgent: urgent({ signs: [] }) });
    expect(text()).toContain("Anybody clearly in danger is still connected.");
    expect(screen.getByRole("button", { name: "Add what is urgent" })).toBeTruthy();
  });
});

describe("recent handovers and an edit that crosses somebody else's", () => {
  it("says who took each call, that nobody answered, and which were urgent", async () => {
    const attempt = {
      id: "h1",
      started_at: "2026-09-03T10:00:00Z",
      urgent: false,
      member: "Ravi",
      rang: ["Ravi"],
      outcome: "connected",
      explanation: "Your caller was put through and someone took the call.",
      duration_s: 120,
      second_recording_at_platform: true,
      callback_id: null,
    };
    await panel({
      recent: [
        attempt,
        { ...attempt, id: "h2", urgent: true, member: null, rang: ["Ravi", "Priya"], outcome: "unreached", explanation: "Please ring this caller.", second_recording_at_platform: false },
      ],
    });
    press("Open: Recent handovers");
    const [first, second] = within(screen.getByRole("list", { name: "Recent handovers" })).getAllByText(/took it|Nobody answered/).map((one) => one.closest("li"));
    expect(first?.textContent).toContain("Ravi took it");
    // A client answering a deletion request has to know the call made two recordings.
    expect(first?.textContent).toContain("Recorded separately. Kept like the rest of the call");
    expect(second?.textContent).toContain("Urgent: Nobody answered");
    expect(second?.textContent).toContain("Please ring this caller. Rang Ravi and Priya.");
  });

  it("says somebody else changed the list, then saves what was changed onto the latest", async () => {
    // Elsewhere: Priya taken off, Sunil added. Here: a note about Ravi.
    const theirs = handoff({
      digest: "h2",
      members: [member(), member({ id: "m3", contact_id: "c3", position: 1, label: "Sunil", on_duty: false })],
    });
    let elsewhere = false;
    const { calls } = await panel(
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
    press("Change: Ravi, for callers who ask");
    fireEvent.change(screen.getByRole("textbox", { name: "Note (optional)" }), { target: { value: "Mornings" } });
    expect((await saved(calls)).expected_digest).toBe("h1");
    expect(await screen.findByText(/Someone else changed who takes/)).toBeTruthy();
    press("Load the latest");
    await waitFor(() => expect(screen.queryByText(/Someone else changed who takes/)).toBeNull());
    const second = await saved(calls);
    expect(second.expected_digest).toBe("h2");
    expect(second.members.map((one) => [one.contact_id, one.note])).toEqual([
      ["c1", "Mornings"],
      ["c3", null],
    ]);
  });

  it("puts each side's change onto one list, whichever of them moved, added or took off", () => {
    const saved = (ids: string[], over: Partial<HandoffOut["members"][number]> = {}) =>
      toEdit(handoff({ members: ids.map((id, position) => member({ id: `m-${id}`, contact_id: id, position, ...over })) }));
    const base = saved(["a", "b", "c"]);
    const ids = (edit: { rows: { contact_id: string }[] }) => edit.rows.map((row) => row.contact_id);
    // Nothing moved here: their order and their switch stand.
    const theirs = { ...saved(["c", "a", "d"]), enabled: false };
    expect(ontoLatest(base, base, theirs).enabled).toBe(false);
    expect(ids(ontoLatest(base, base, theirs))).toEqual(["c", "a", "d"]);
    // Moved here: this order stands, and what they added goes behind it.
    expect(ids(ontoLatest(base, { ...base, rows: move(base.rows, 2, 0) }, saved(["a", "b", "c", "d"])))).toEqual(["c", "a", "b", "d"]);
    // Taken off here, changed there: back on the list, as they left it.
    const off = ontoLatest(base, { ...base, rows: base.rows.slice(1) }, saved(["a", "b", "c"], { active: false }));
    expect(off.rows.find((row) => row.contact_id === "a")?.active).toBe(false);
  });

  it("keeps both sides' urgent signs, but one taken off here", () => {
    const signs = (...texts: string[]) =>
      toEdit(handoff({ urgent: urgent({ signs: texts.map((text) => ({ text, by: "ai" as const })) }) }));
    const joined = ontoLatest(signs("a", "b"), signs("b", "mine"), signs("a", "b", "theirs"));
    expect(joined.urgent.signs.map((sign) => sign.text)).toEqual(["b", "theirs", "mine"]);
    expect(new Set(joined.urgent.signs.map((sign) => sign.key)).size).toBe(3);
  });
});
