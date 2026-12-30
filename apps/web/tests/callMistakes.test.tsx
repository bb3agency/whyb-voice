import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import CallMistakesPage from "@/app/admin/ops/call-mistakes/page";
import { boardSummary, workLine } from "@/app/admin/ops/call-mistakes/boardWords";
import { CallMistakes } from "@/components/improvement/CallMistakes";
import type { Me } from "@/lib/api/client";
import {
  FLEET_FIXES_LIMIT,
  FLEET_FIXES_PATH,
  FLEET_SPEECH_HEALS_PATH,
  PLATFORM_MISTAKES_PATH,
  callMistakeFix,
  agentMistakesPath,
  mistakeFixedPath,
  mistakeUndoPath,
  REPAIRS_PATH,
  repairDecisionPath,
  type AgentMistake,
  type FleetFix,
  type FleetSpeechHeal,
  type PlatformMistake,
  type PlatformMistakes,
  type RepairAsk,
  type Repairs,
} from "@/lib/api/callMistakes";

import { problem, renderAdminPage, renderClientPage, stillLoading, type Routes } from "./harness";

/** The fleet list asks for one more fix than it shows, to know when it is cut. */
const FIXES = `${FLEET_FIXES_PATH}?limit=${FLEET_FIXES_LIMIT + 1}`;
const HEALS = `${FLEET_SPEECH_HEALS_PATH}?limit=${FLEET_FIXES_LIMIT + 1}`;

/**
 * Mistakes on real calls (D-949). The client card must word each state as ours to fix and
 * never ask the owner to act; the admin board must post a note and show the API's refusal.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "calls:read", "org:manage", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

/** The Undo once the account's permissions are in: held until then. */
async function undoReady() {
  const undo = await screen.findByRole("button", { name: "Undo our fix: Said the same line again" });
  await waitFor(() => expect(undo.hasAttribute("disabled")).toBe(false));
  return undo;
}

function mistake(over: Partial<AgentMistake> = {}): AgentMistake {
  return {
    kind: "said_again",
    label: "Said the same line again",
    instead: "With no clear reply, ask once in other words, then offer the next step.",
    calls: 3,
    calls_since_fix: 0,
    last_seen_at: "2026-10-25T10:00:00Z",
    last_call_id: "call-9",
    fixed_at: null,
    state: "agent_testing",
    clean_calls: 0,
    fix_holder: null,
    fix_waiting: false,
    can_undo: false,
    found_in_script: false,
    ...over,
  };
}

async function renderCard(items: AgentMistake[], extra: Routes = {}, shown = 10) {
  const view = await renderClientPage(<CallMistakes agentId="agent-1" />, {
    "/v1/me": OWNER,
    [agentMistakesPath("agent-1")]: { items, window_days: 30, shown },
    ...extra,
  });
  if (items.length > 0) fireEvent.click(await screen.findByRole("button", { name: /^See (all|it)/ }));
  return view;
}

/** Every row of the drawer, whichever tab it stands under. */
const allRows = async () =>
  within(await screen.findByRole("list", { name: "Every mistake on real calls" })).getAllByRole("listitem", { hidden: true });
const tab = (name: RegExp) => fireEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name }));

describe("the Training tab's mistakes on real calls", () => {
  it("says so in one line when there were none", async () => {
    await renderCard([]);
    expect(await screen.findByRole("heading", { name: "No mistakes on real calls" })).toBeTruthy();
    expect(screen.getByText("Last 30 days")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Mistakes on real calls" })).toBeNull();
  });

  it("says who has each one now, and never leaves a row bare (D-1156)", async () => {
    const states: [AgentMistake["state"], string][] = [
      ["owner_question", "Needs an answer from you"],
      ["needs_pip", "Needs Pip turned on to test a fix"],
      ["with_team", "Our team is looking at it"],
      ["agent_testing", "Testing a fix"],
      ["agent_unseen", "Not seen when retested · watching calls"],
      ["agent_waiting", "That campaign or line has ended · watching new calls"],
      ["agent_watching", "Fix put in on 2 Dec 2026 · watching calls"],
      ["agent_fixed", "Fixed itself · not seen in 8 calls"],
      ["fixed", "Gone · not seen in the last 8 calls"],
      ["earlier", "Not seen since we changed how calls run"],
    ];
    await renderCard(
      states.map(([state], n) =>
        mistake({ kind: `k${n}`, label: `M${n}`, state, clean_calls: 8, fixed_at: "2026-12-02T10:00:00Z" }),
      ),
    );
    const rows = await allRows();
    expect(rows).toHaveLength(states.length);
    states.forEach(([, words], n) => expect(rows[n]!.textContent).toContain(words));
    // The owner is asked only for what only they can give.
    expect(within(rows[0]!).getByRole("link", { name: "Answer it: M0", hidden: true }).getAttribute("href")).toBe(
      "/c/acme/knowledge?tab=questions",
    );
    expect(within(rows[1]!).getByRole("button", { name: "Turn on Pip: M1", hidden: true })).toBeTruthy();
    for (const row of rows.slice(2)) {
      expect(within(row).queryByRole("link", { name: /Answer it/, hidden: true })).toBeNull();
      expect(within(row).queryByRole("button", { name: /Turn on/, hidden: true })).toBeNull();
    }
  });

  it("shows the console's number of rows on the page, in the server's order, and all of them in the list", async () => {
    await renderCard(
      ["A", "B", "C", "D"].map((label) => mistake({ kind: label, label, state: "agent_testing" })),
      {},
      2,
    );
    const onPage = within(screen.getByRole("list", { name: "Mistakes on real calls", hidden: true })).getAllByRole("listitem", { hidden: true });
    expect(onPage.map((r) => r.querySelector("button")?.textContent)).toEqual(["A", "B"]);
    expect((await allRows()).map((r) => r.querySelector("h3")?.textContent)).toEqual(["A", "B", "C", "D"]);
  });

  it("opens the list on whose turn the pressed mistake is", async () => {
    await renderClientPage(<CallMistakes agentId="agent-1" />, {
      "/v1/me": OWNER,
      [agentMistakesPath("agent-1")]: {
        items: [
          mistake({ kind: "a", label: "A", state: "owner_question" }),
          mistake({ kind: "b", label: "B", state: "agent_testing" }),
          mistake({ kind: "c", label: "C", state: "script_live" }),
        ],
        window_days: 30,
        shown: 3,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "B" }));
    const drawer = await screen.findByRole("dialog", { name: "Mistakes on real calls" });
    expect((within(drawer).getByRole("radio", { name: "Being fixed 1" }) as HTMLInputElement).checked).toBe(true);
    expect(within(drawer).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["B"]);
    tab(/^Fixed/);
    expect(within(drawer).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["C"]);
  });

  it("words each script fix as what is true of the agent (D-985)", async () => {
    await renderCard([
      mistake({ kind: "a", label: "A", state: "script_rolled_back" }),
      mistake({ kind: "c", label: "C", state: "script_fixing" }),
      mistake({ kind: "d", label: "D", state: "script_live", fixed_at: "2026-11-12T10:00:00Z", can_undo: true }),
      mistake({ kind: "e", label: "E", state: "script_undone" }),
      mistake({ kind: "f", label: "F", state: "script_fixed", clean_calls: 6, fixed_at: "2026-11-12T10:00:00Z" }),
    ]);
    const rows = await allRows();
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Came back · we put your script back"),
      expect.stringContaining("Fixing it in your script"),
      expect.stringContaining("Fixed in your script on 12 Nov 2026 · watching calls"),
      expect.stringContaining("You put your old script back"),
      expect.stringContaining("Fixed in your script · not seen in 6 calls"),
    ]);
    // Undo is offered only where the server says the fix can be undone.
    expect(within(rows[2]!).getByRole("button", { name: "Undo our fix: D", hidden: true })).toBeTruthy();
    for (const row of [rows[0]!, rows[1]!, rows[3]!, rows[4]!]) {
      expect(within(row).queryByRole("button", { name: /Undo/, hidden: true })).toBeNull();
    }
  });

  it("counts whose turn each one is, and leaves out a turn nobody has", async () => {
    await renderCard([
      mistake({ kind: "a", label: "A", state: "needs_pip" }),
      mistake({ kind: "b", label: "B", state: "agent_fixed" }),
      // Looked at already, so it asks nothing more of the owner.
      mistake({ kind: "c", label: "C", state: "script_proposed", fix_waiting: false }),
    ]);
    const turns = () =>
      within(screen.getByRole("list", { name: "Whose turn", hidden: true })).getAllByRole("listitem", { hidden: true }).map((r) => r.textContent);
    expect(turns()).toEqual(["1 needs you", "1 being fixed", "1 fixed"]);
    expect(screen.getByRole("heading", { name: "3 mistakes on real calls", hidden: true })).toBeTruthy();
  });

  it("words every status a call's mistake can have", () => {
    expect(callMistakeFix("agent_repaired")).toEqual({ words: "Fixed in your agent", tone: "ok" });
    // A fix that only just went in has shown nothing yet, so it is not called fixed.
    expect(callMistakeFix("watching")).toEqual({ words: "Fix put in, watching calls", tone: "neutral" });
    expect(callMistakeFix("testing")).toEqual({ words: "Testing a fix", tone: "neutral" });
    expect(callMistakeFix("with_team").words).toBe("Our team is looking at it");
  });

  it("opens a fix drafted on a line or campaign there (D-1005)", async () => {
    await renderCard([
      mistake({
        kind: "a",
        label: "A",
        state: "script_proposed",
        fix_waiting: true,
        fix_holder: { kind: "inbound_line", id: "line-1", name: "Front desk" },
      }),
      mistake({
        kind: "b",
        label: "B",
        state: "script_proposed",
        fix_waiting: true,
        fix_holder: { kind: "campaign", id: "camp-1", name: "Site visits" },
      }),
      mistake({ kind: "c", label: "C", state: "script_proposed", fix_waiting: false }),
    ]);
    const rows = await allRows();
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("A fix is ready for you to review"),
      expect.stringContaining("A fix is ready for you to review"),
      expect.stringContaining("You looked at our fix"),
    ]);
    expect(within(rows[0]!).getByRole("link", { name: "Review our fix on Front desk: A", hidden: true }).getAttribute("href")).toBe(
      "/c/acme/inbound/line-1",
    );
    expect(within(rows[1]!).getByRole("link", { name: "Review our fix on Site visits: B", hidden: true }).getAttribute("href")).toBe(
      "/c/acme/campaigns/camp-1",
    );
    expect(within(rows[2]!).queryByRole("link", { name: /Review our fix/, hidden: true })).toBeNull();
  });

  it("says where a fix came from when no call showed the mistake (D-989)", async () => {
    await renderCard([
      mistake({
        state: "script_live",
        calls: 0,
        last_seen_at: null,
        last_call_id: null,
        found_in_script: true,
        fixed_at: "2026-11-13T10:00:00Z",
        can_undo: true,
      }),
    ]);
    const row = (await allRows())[0]!;
    expect(row.textContent).toContain("Found in your script before any call");
    expect(row.textContent).not.toContain("0 calls");
    expect(within(row).queryByRole("link", { name: /^Hear the last one/, hidden: true })).toBeNull();
    expect(within(row).getByRole("button", { name: "Undo our fix: Said the same line again", hidden: true })).toBeTruthy();
  });

  it("undoes our fix and reads the list again", async () => {
    const { calls } = await renderCard(
      [mistake({ state: "script_live", fixed_at: "2026-11-12T10:00:00Z", can_undo: true })],
      { [`POST ${mistakeUndoPath("agent-1", "said_again")}`]: { kind: "said_again", version: 7 } },
    );
    const reads = () => calls.filter((c) => c.path === agentMistakesPath("agent-1")).length;
    const before = reads();
    fireEvent.click(await undoReady());
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.path).toBe(mistakeUndoPath("agent-1", "said_again"));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("holds the undo for staff, with who may", async () => {
    const { calls } = await renderCard([mistake({ state: "script_live", can_undo: true })], {
      "/v1/me": { ...OWNER, role: "staff", permissions: ["agents:read", "calls:read", "org:read"] },
    });
    const undo = await screen.findByRole("button", { name: "Undo our fix: Said the same line again" });
    await waitFor(() => expect(undo.getAttribute("title")).toBe("Only an account owner can undo a fix."));
    fireEvent.click(undo);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("shows why an undo was refused", async () => {
    await renderCard([mistake({ state: "script_fixed", can_undo: true })], {
      [`POST ${mistakeUndoPath("agent-1", "said_again")}`]: problem(409, {
        code: "mistake_fix_script_changed",
        title: "Your script changed after this fix, so it cannot be undone on its own.",
      }),
    });
    fireEvent.click(await undoReady());
    expect((await screen.findByRole("alert")).textContent).toContain("cannot be undone on its own");
  });

  it("says in the list what it should do instead", async () => {
    await renderCard([mistake({ state: "script_fixing" })]);
    expect((await allRows())[0]!.textContent).toContain("Instead: With no clear reply, ask once in other words");
  });

  it("says the list did not load rather than showing an empty one", async () => {
    await renderClientPage(<CallMistakes agentId="agent-1" />, {
      "/v1/me": OWNER,
      [agentMistakesPath("agent-1")]: problem(500, { title: "Something went wrong" }),
    });
    expect((await screen.findByRole("alert")).textContent).toContain("The mistakes on real calls did not load");
    expect(screen.queryByText(/No mistakes/)).toBeNull();
  });
});

const OPERATOR: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-00000000ad09",
  role: "superadmin",
  permissions: ["org:read", "ops:manage"],
};

function row(over: Partial<PlatformMistake> = {}): PlatformMistake {
  return {
    kind: "said_again",
    label: "Said the same line again",
    instead: "With no clear reply, ask once in other words, then offer the next step.",
    state: "reaching",
    calls: 6,
    per_100_calls: 15,
    accounts: 2,
    stopped: 0,
    clean_calls: 1,
    last_seen_at: "2026-12-18T10:00:00Z",
    example: { call_id: "call-9", client_slug: "rytu", started_at: "2026-12-18T10:00:00Z", turn_idx: 8 },
    earlier_calls: 0,
    earlier_example: null,
    fixed_in: "agent",
    drafts: 0,
    drafts_waiting: 0,
    agent_rules: 0,
    agent_rules_out: 0,
    agent_rules_refused: 0,
    cases: { testing: 2 },
    item_opened_at: null,
    rule: 'HOW TO SPEAK: "Never re-ask what they said or repeat a sentence"',
    note: null,
    noted_at: null,
    noted_by: null,
    ...over,
  };
}

/** A kind only the calls of the engine before this one showed. */
function earlierRow(over: Partial<PlatformMistake> = {}): PlatformMistake {
  return row({
    kind: "wrong_language",
    label: "Answered in a different language from the caller",
    state: "no_calls",
    calls: 0,
    per_100_calls: null,
    accounts: 0,
    clean_calls: 0,
    last_seen_at: null,
    example: null,
    earlier_calls: 22,
    earlier_example: { call_id: "call-2", client_slug: "rytu", started_at: "2026-12-04T08:00:00Z", turn_idx: null },
    fixed_in: "script",
    rule: "",
    ...over,
  });
}

function board(items: PlatformMistake[], over: Partial<PlatformMistakes> = {}): PlatformMistakes {
  return {
    window_days: 30,
    engine: "pipecat",
    engine_label: "Our own call loop",
    checked_calls: 40,
    first_call_at: "2026-12-12T10:00:00Z",
    last_call_at: "2026-12-18T10:00:00Z",
    enough_calls: 20,
    items,
    ...over,
  };
}

function repairs(over: Partial<Repairs> = {}): Repairs {
  return {
    on: true,
    window_days: 30,
    totals: { found: 12, fixed: 7, proving: 4, waiting: 1, pip_off: 0 },
    asks: [],
    shared_rules: [],
    spent_today_inr: "12.40",
    daily_limit_inr: "300",
    ...over,
  };
}

function ask(over: Partial<RepairAsk> = {}): RepairAsk {
  return {
    kind: "said_again",
    label: "Said the same line again",
    instead: "With no clear reply, ask once in other words, then offer the next step.",
    platform_rule: "HOW TO SPEAK",
    everyone: false,
    cases: [
      {
        client_slug: "rytu",
        agent_id: "agent-1",
        agent_name: "Varsha",
        state: "person",
        calls: 6,
        examples: [{ call_id: "call-9", client_slug: "rytu", started_at: "2026-12-18T10:00:00Z", turn_idx: 8 }],
        tries: [
          {
            state: "unproven",
            ended_because: "no_win",
            rule: "Ask one short new question.",
            source: "ready",
            replay_before: { made: 14, replies: 15 },
            replay_after: { made: 9, replies: 15 },
            calls_watched: 0,
            at: "2026-12-19T10:00:00Z",
          },
          {
            state: "rolled_back",
            ended_because: "came_back",
            rule: null,
            source: "words",
            replay_before: { made: 14, replies: 15 },
            replay_after: { made: 2, replies: 15 },
            calls_watched: 3,
            at: "2026-12-18T10:00:00Z",
          },
        ],
      },
    ],
    proposal: {
      scope: "agents",
      rule: "Ask one short new question.",
      rule_key: "ready:2",
      proven: false,
      replay_before: { made: 14, replies: 15 },
      replay_after: { made: 9, replies: 15 },
    },
    ...over,
  };
}

function adminRoutes(over: Routes = {}): Routes {
  return {
    [ADMIN_ME_PATH]: OPERATOR,
    [PLATFORM_MISTAKES_PATH]: board([row(), earlierRow()]),
    [FIXES]: { window_days: 30, items: [] },
    [HEALS]: { window_days: 30, items: [] },
    [REPAIRS_PATH]: repairs(),
    ...over,
  };
}

function fleetFix(over: Partial<FleetFix> = {}): FleetFix {
  return {
    id: "fix-1",
    client_slug: "rytu",
    agent_id: "agent-1",
    agent_name: "Varsha",
    kind: "opened_again",
    label: "Greeted the caller again in the middle of the call",
    state: "live",
    ended_because: null,
    attempts: 1,
    version_before: 4,
    version_after: 5,
    live_at: "2026-11-12T10:00:00Z",
    settled_at: null,
    created_at: "2026-11-12T09:50:00Z",
    found_by: "call",
    times: 1,
    first_opened_at: "2026-11-12T09:50:00Z",
    still_heard: true,
    with_team: false,
    ...over,
  };
}

function speechHeal(over: Partial<FleetSpeechHeal> = {}): FleetSpeechHeal {
  return {
    id: "heal-1",
    client_slug: "rytu",
    agent_id: "agent-1",
    agent_name: "Varsha",
    kinds: ["same_opening"],
    labels: ["Began reply after reply with the same words"],
    state: "watching",
    ended_because: null,
    rule: "Start most replies with the point itself, with no reaction word before it.",
    source: "ready",
    replay_before: { made: 12, replies: 15 },
    replay_after: { made: 1, replies: 15 },
    block_chars: 78,
    calls_watched: 0,
    calls_needed: 8,
    applied_at: "2026-12-02T10:00:00Z",
    settled_at: null,
    ...over,
  };
}

/** What callers still hear stands in a folded row, as everything on the page does. */
const HEARD = "Callers still hear these";
const openRow = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const rowText = (name: string) => screen.getByRole("button", { name }).closest("section")!.firstElementChild!.textContent;

async function openNote(label: string, fold = HEARD) {
  await openRow(fold);
  fireEvent.click(await screen.findByRole("button", { name: `Why? ${label}` }));
  fireEvent.click(screen.getByRole("button", { name: `Note a change: ${label}` }));
}

describe("Ops > Call mistakes", () => {
  // A fold remembers how it was left, so each test starts from a browser that has none saved.
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = "";
  });

  it("says on the closed row what our team has to act on, and opens a log it could not read", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [FIXES]: { window_days: 30, items: [
            fleetFix({ state: "needs_person", ended_because: "no_script_cause", with_team: true }),
            fleetFix({ id: "fix-3", agent_id: "agent-3", state: "needs_person", ended_because: "no_script_cause" }),
            fleetFix({ id: "fix-2", agent_id: "agent-2", state: "needs_person", still_heard: false }),
          ] },
        [HEALS]: problem(500, { title: "Something went wrong" }),
      }),
    );
    expect(await screen.findByText("1 with our team")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Script fixes" }).getAttribute("aria-expanded")).toBe("false");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Rules tried" }).getAttribute("aria-expanded")).toBe("true"),
    );
  });

  it("lists every rule tried, with its replay and what came of it (D-1156)", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [HEALS]: {
          window_days: 30,
          items: [
            speechHeal(),
            speechHeal({
              id: "heal-2",
              agent_name: "Asha",
              state: "rolled_back",
              ended_because: "came_back",
              calls_watched: 8,
              settled_at: "2026-12-02T12:00:00Z",
            }),
          ],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Rules tried" }));
    const table = await screen.findByRole("table", { name: "Rules tried by agent" });
    const rows = within(table).getAllByRole("row");
    const watching = rows.find((r) => (r.textContent ?? "").includes("Varsha"));
    expect(watching?.textContent).toContain("Waiting for calls");
    expect(watching?.textContent).toContain("No calls since it went in, so there is nothing to judge yet. Mistake in 12 of 15 replays before, 1 of 15 with the rule.");
    expect(watching?.textContent).toContain("Began reply after reply with the same words");
    const back = rows.find((r) => (r.textContent ?? "").includes("Asha"));
    expect(back?.textContent).toContain("Taken out");
    expect(back?.textContent).toContain("Calls showed the mistake again, so it was taken out.");
  });

  it("lists every agent's script fixes with where each stands (D-985)", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [FIXES]: {
          window_days: 30,
          items: [
            fleetFix(),
            fleetFix({
              id: "fix-2",
              agent_name: "Asha",
              state: "rolled_back",
              ended_because: "worse",
              attempts: 2,
              found_by: "script_check",
            }),
          ],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Script fixes" }));
    const table = await screen.findByRole("table", { name: "Script fixes by agent and mistake" });
    const rows = within(table).getAllByRole("row");
    const live = rows.find((r) => (r.textContent ?? "").includes("Varsha"));
    expect(live?.textContent).toContain("Live, watching calls");
    expect(live?.textContent).toContain("Script v4 → v5");
    const back = rows.find((r) => (r.textContent ?? "").includes("Asha"));
    expect(back?.textContent).toContain("Put back");
    expect(back?.textContent).toContain("Other mistakes rose");
    // What opened each fix (D-989).
    expect(live?.textContent).toContain("Seen on a call");
    expect(back?.textContent).toContain("Found in the script before any call");
  });

  it("says when the script fixes are more than it shows", async () => {
    const many = Array.from({ length: FLEET_FIXES_LIMIT + 1 }, (_, n) => fleetFix({ id: `fix-${n}` }));
    renderAdminPage(<CallMistakesPage />, adminRoutes({ [FIXES]: { window_days: 30, items: many } }));
    fireEvent.click(await screen.findByRole("button", { name: "Script fixes" }));
    const table = await screen.findByRole("table", { name: "Script fixes by agent and mistake" });
    // The header row plus the shown fixes, never the extra one fetched to detect the cut.
    expect(within(table).getAllByRole("row").length).toBeLessThanOrEqual(FLEET_FIXES_LIMIT + 1);
    expect(await screen.findByText(/there are more/)).toBeTruthy();
  });

  it("says nothing about more when every fix is shown", async () => {
    renderAdminPage(<CallMistakesPage />, adminRoutes({ [FIXES]: { window_days: 30, items: [fleetFix()] } }));
    fireEvent.click(await screen.findByRole("button", { name: "Script fixes" }));
    await screen.findByRole("table", { name: "Script fixes by agent and mistake" });
    expect(screen.queryByText(/there are more/)).toBeNull();
  });

  it("says one row per agent and mistake, with a fix no new call needs waiting for calls", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [FIXES]: {
          window_days: 30,
          items: [
            fleetFix({
              state: "needs_person",
              ended_because: "no_script_cause",
              times: 6,
              still_heard: false,
              version_before: null,
              version_after: null,
            }),
          ],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Script fixes" }));
    const table = await screen.findByRole("table", { name: "Script fixes by agent and mistake" });
    const fix = within(table).getAllByRole("row")[1]!;
    expect(fix.textContent).toContain("Waiting for calls");
    expect(fix.textContent).toContain("No new call shows it. Last time, no line of the script causes it");
    expect(within(fix).getByText("6")).toBeTruthy();
    expect(screen.queryByText(/with our team/)).toBeNull();
  });

  it("says a mistake the script does not cause was handed on", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [FIXES]: {
          window_days: 30,
          items: [fleetFix({ state: "needs_person", ended_because: "no_script_cause", version_before: null })],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Script fixes" }));
    const table = await screen.findByRole("table", { name: "Script fixes by agent and mistake" });
    const fix = within(table).getAllByRole("row")[1]!;
    expect(fix.textContent).toContain("Handed on");
    expect(fix.textContent).toContain("No line of the script causes it");
    expect(screen.queryByText(/with our team$/)).toBeNull();
  });

  it("says there is nothing to judge before the first call on the engine in use", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [PLATFORM_MISTAKES_PATH]: board(
          [earlierRow(), row({ kind: "stalled", label: "Stopped after a few words", state: "never_seen", example: null })],
          { checked_calls: 0, first_call_at: null, last_call_at: "2026-12-04T08:00:00Z" },
        ),
      }),
    );
    expect(await screen.findByText("No calls on our own call loop yet")).toBeTruthy();
    expect(screen.getByText(/so there is nothing to judge\. The last checked call was on 4 Dec 2026\./)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Mistakes callers still hear" })).toBeNull();
    for (const name of ["Too few calls to judge", "Never heard"]) {
      expect(screen.getByRole("button", { name }).getAttribute("aria-expanded")).toBe("false");
    }
    expect(document.body.textContent).not.toContain("Not fixed yet");
  });

  it("lists first what callers still hear, with how often, who fixes it and a call to open", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [PLATFORM_MISTAKES_PATH]: board([
          row({ stopped: 3, item_opened_at: "2026-12-18T10:47:00Z", cases: { person: 1, watching: 1 } }),
          row({ kind: "restated", label: "Said its last point again in other words", state: "back", cases: { testing: 1 }, calls: 1, accounts: 1 }),
          row({ kind: "brackets", label: "Read out something in brackets", state: "stopped", stopped: 12, example: null }),
          row({ kind: "opened_again", label: "Greeted the caller again", state: "quiet", clean_calls: 31 }),
        ]),
      }),
    );
    expect(await screen.findByText("2 kinds of mistake still reach callers")).toBeTruthy();
    // The closed row names them.
    expect(rowText(HEARD)).toBe(
      `${HEARD}Said the same line again, Said its last point again in other words2`,
    );
    await openRow(HEARD);
    const rows = within(screen.getByRole("list", { name: "Mistakes callers still hear" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Heard on 6 of 40 calls · 2 clients · last on 18 Dec 2026");
    expect(rows[0]!.textContent).toContain(
      "Stopped 3 more times before callers heard it. Waiting for you since 18 Dec 2026. 1 agent out of automatic tries, 1 agent fixed, watching calls.",
    );
    expect(rows[1]!.textContent).toContain("Came back");
    expect(rows[1]!.textContent).toContain("1 agent testing a fix.");
    const link = within(rows[0]!).getByRole("link", { name: "Open the call, line 9: Said the same line again", hidden: true });
    expect(link.textContent).toBe("Open the call, line 9");
    expect(link.getAttribute("href")).toBe("/admin/view-as?slug=rytu&path=%2Fcalls%2Fcall-9");

    fireEvent.click(screen.getByRole("button", { name: "Stopped in time" }));
    expect(screen.getByText("Stopped 12 times before the caller heard it")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not heard any more" }));
    expect(screen.getByText("Not heard since 18 Dec 2026, over 31 calls")).toBeTruthy();
  });

  it("gives a rate only once there are a hundred calls to take it from", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({ [PLATFORM_MISTAKES_PATH]: board([row({ calls: 30, per_100_calls: 7.5 })], { checked_calls: 400 }) }),
    );
    await openRow(HEARD);
    expect(await screen.findByText(/Heard on 30 of 400 calls · 7\.5 in 100/)).toBeTruthy();
  });

  it.each([
    [{ cases: { script: 1, pip_off: 2 } }, "1 agent being fixed in the script, 2 agents waiting until Pip is on for the account."],
    [{ cases: { unseen: 1 } }, "1 agent not seen again on a replay, watching calls."],
    [{ cases: { waiting: 2 } }, "2 agents waiting for a new call, because the campaign or line has ended."],
    [{ cases: {} }, ""],
  ])("says what is being done: %o", (over, words) => {
    expect(workLine(row(over))).toBe(words);
  });

  it("says in one line what the healer found, with the whole count behind the note", async () => {
    renderAdminPage(<CallMistakesPage />, adminRoutes());
    await openRow("Waiting for you");
    expect(rowText("Waiting for you")).toContain("Nothing");
    expect(screen.getByText("12 mistakes found in 30 days, 7 fixed by itself.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /waiting for you$/, expanded: false }));
    expect(
      await screen.findByText("12 found in 30 days · 7 fixed by itself · 4 being worked on · 1 waiting for a person."),
    ).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Mistakes waiting for you" })).toBeNull();
  });

  it("says on the closed row that the repairs are off, or did not load", async () => {
    const off = renderAdminPage(<CallMistakesPage />, adminRoutes({ [REPAIRS_PATH]: repairs({ on: false }) }));
    await waitFor(() => expect(rowText("Waiting for you")).toContain("Repairs off"));
    await openRow("Waiting for you");
    expect(screen.getByRole("link", { name: "Open the healer's settings" })).toBeTruthy();
    off.unmount();
    window.localStorage.clear();
    renderAdminPage(<CallMistakesPage />, adminRoutes({ [REPAIRS_PATH]: problem(500, { title: "Down" }) }));
    expect(await screen.findByText("The repairs did not load.")).toBeTruthy();
    expect(rowText("Waiting for you")).toContain("Did not load");
  });

  it("opens the row a mistake with something to decide stands in", async () => {
    window.location.hash = "#said_again";
    window.localStorage.setItem("whyb:fold:/admin/ops/call-mistakes:waiting", "closed");
    renderAdminPage(<CallMistakesPage />, adminRoutes({ [REPAIRS_PATH]: repairs({ asks: [ask()] }) }));
    await waitFor(() => expect(document.activeElement?.id).toBe("decide-said_again"));
    expect(screen.getByRole("button", { name: "Waiting for you" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("shows what was tried and puts the proposed rule in once it is confirmed", async () => {
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [REPAIRS_PATH]: repairs({ asks: [ask()] }),
        [`POST ${repairDecisionPath("said_again", "accept")}`]: { kind: "said_again", agents: 1 },
      }),
    );
    const item = await screen.findByRole("list", { name: "Mistakes waiting for you" });
    expect(item.textContent).toContain("Callers heard it on 6 calls · Varsha");
    expect(item.textContent).toContain("Best rule tried so far");
    expect(item.textContent).toContain("Mistake in 14 of 15 replays before, 9 of 15 with the rule");
    expect(item.textContent).toContain("The replay was not clearly better with it.");
    expect(item.textContent).toContain("A rule naming its own words. Calls showed the mistake again, so it was taken out.");
    fireEvent.click(within(item).getByRole("button", { name: "Use this rule: Said the same line again" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Ask one short new question.");
    expect(dialog.textContent).toContain("It goes into the call rules of Varsha.");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Use this rule" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.path).toBe(repairDecisionPath("said_again", "accept"));
    expect(JSON.parse(sent.body!)).toEqual({ scope: "agents", rule_key: "ready:2" });
    // The list still holds the ask here, and the question has closed all the same.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("takes one rule out of one agent once it is confirmed, and only a rule that is in", async () => {
    const path = "/v1/ops/call-mistakes/speech-heals/heal-1/take-back";
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [HEALS]: {
          window_days: 30,
          items: [speechHeal(), speechHeal({ id: "heal-2", agent_name: "Asha", state: "unproven", ended_because: "no_win" })],
        },
        [`POST ${path}`]: { kind: "same_opening", agents: 1 },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Rules tried" }));
    const [button, ...others] = await screen.findAllByRole("button", { name: /^Take it out of / });
    expect(others).toEqual([]);
    expect(button!.getAttribute("aria-label")).toBe(
      "Take it out of Varsha: Began reply after reply with the same words",
    );
    fireEvent.click(button!);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Take it out" }));
    expect(dialog.textContent).toContain("Start most replies with the point itself");
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.path).toBe(path));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("takes a rule every agent has out again once it is confirmed", async () => {
    const rule = {
      kind: "restated",
      label: "Said its last point again in other words",
      rule: "Say a point once; after they reply, go on to the next thing.",
      accepted_at: "2026-12-19T10:00:00Z",
      accepted_by: "Umesh",
    };
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [REPAIRS_PATH]: repairs({ shared_rules: [rule] }),
        [`POST ${repairDecisionPath("restated", "take-back")}`]: { kind: "restated", agents: 0 },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Rules every agent has" }));
    fireEvent.click(await screen.findByRole("button", { name: `Take it out: ${rule.label}` }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Every client's agents are published again now without it.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Take it out" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.path).toBe(repairDecisionPath("restated", "take-back")),
    );
  });

  it("says a mistake of several agents is ours, and dismisses only once that is confirmed", async () => {
    const one = ask();
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [REPAIRS_PATH]: repairs({
          asks: [
            ask({
              everyone: true,
              cases: [one.cases[0]!, { ...one.cases[0]!, agent_id: "agent-2", agent_name: "Asha", tries: [] }],
              proposal: { ...one.proposal!, scope: "everyone", proven: true },
            }),
          ],
        }),
        [`POST ${repairDecisionPath("said_again", "dismiss")}`]: { kind: "said_again", agents: 2 },
      }),
    );
    const list = await screen.findByRole("list", { name: "Mistakes waiting for you" });
    expect(list.textContent).toContain("2 agents make it, so our own rules cause it.");
    expect(list.textContent).toContain("Proposed rule for every client's agents");
    fireEvent.click(within(list).getByRole("button", { name: "Dismiss: Said the same line again" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("If callers hear it again, the repairs start over.");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.path).toBe(repairDecisionPath("said_again", "dismiss")),
    );
  });

  it.each([
    [{ checked_calls: 12 }, "No mistake reaches callers so far, from 12 calls on our own call loop in 30 days. It takes 20 calls to say one is gone."],
    [{ checked_calls: 60 }, "No mistake reaches callers, from 60 calls on our own call loop in 30 days."],
    [{ checked_calls: 0, last_call_at: null }, "No calls on our own call loop yet, so there is nothing to judge."],
  ])("says the truth on top: %o", (over, words) => {
    const { strong, rest } = boardSummary(board([earlierRow()], over));
    expect(strong + rest).toBe(words);
  });

  it("keeps our rule's name, the last note and the note button behind Why?", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [PLATFORM_MISTAKES_PATH]: board([
          row({ note: "Rephrase rule added.", noted_at: "2026-12-10T10:00:00Z", noted_by: "Umesh" }),
        ]),
      }),
    );
    await openRow(HEARD);
    const why = await screen.findByRole("button", { name: "Why? Said the same line again" });
    const panel = document.getElementById(why.getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
    fireEvent.click(why);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain('HOW TO SPEAK: "Never re-ask what they said or repeat a sentence"');
    expect(panel.textContent).toContain("Rephrase rule added. (10 Dec 2026, Umesh)");
  });

  it("opens the fold a healer item links to, at its kind", async () => {
    window.location.hash = "#wrong_language";
    renderAdminPage(<CallMistakesPage />, adminRoutes());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Too few calls to judge" }).getAttribute("aria-expanded")).toBe("true"),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe("wrong_language"));
    expect(document.activeElement?.textContent).toContain("Heard on 22 earlier calls, last on 4 Dec 2026");
  });

  it("refuses a blank note in words, then posts the note and reads the board again", async () => {
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({ [`POST ${mistakeFixedPath("wrong_language")}`]: { kind: "wrong_language", fixed_at: "2026-11-01T10:00:00Z" } }),
    );
    await openNote("Answered in a different language from the caller", "Too few calls to judge");
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save note" }));
    expect(await within(dialog).findByText("Write what changed.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    const reads = calls.filter((c) => c.path === PLATFORM_MISTAKES_PATH).length;
    fireEvent.change(within(dialog).getByLabelText("What changed"), { target: { value: "  Reply-language rule tightened.  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = calls.find((c) => c.method === "POST");
    expect(sent?.path).toBe(mistakeFixedPath("wrong_language"));
    expect(JSON.parse(sent!.body!)).toEqual({ note: "Reply-language rule tightened." });
    await waitFor(() => expect(calls.filter((c) => c.path === PLATFORM_MISTAKES_PATH).length).toBeGreaterThan(reads));
  });

  it("sends one note however often Enter is pressed while it is out", async () => {
    const { calls } = renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({ [`POST ${mistakeFixedPath("said_again")}`]: stillLoading() }),
    );
    await openNote("Said the same line again");
    const dialog = screen.getByRole("dialog");
    const note = within(dialog).getByLabelText("What changed");
    fireEvent.change(note, { target: { value: "Rephrase rule added." } });
    // The form has no submit button inside it, so Enter submits it directly.
    fireEvent.submit(note.closest("form")!);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Save note" }).getAttribute("aria-busy")).toBe("true"),
    );
    fireEvent.submit(note.closest("form")!);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save note" }));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("shows the API's refusal and keeps the dialog open", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [`POST ${mistakeFixedPath("said_again")}`]: problem(400, {
          code: "mistake_fix_note_missing",
          title: "Say what was fixed",
          detail: "A fix needs a note saying what changed.",
        }),
      }),
    );
    await openNote("Said the same line again");
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("What changed"), { target: { value: "x" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save note" }));
    expect(await within(dialog).findByText(/A fix needs a note saying what changed/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the reader at the panel when the decided row leaves", async () => {
    let decided = false;
    renderAdminPage(
      <ToastProvider>
        <CallMistakesPage />
      </ToastProvider>,
      adminRoutes({
        [REPAIRS_PATH]: () => repairs({ asks: decided ? [] : [ask()] }),
        [`POST ${repairDecisionPath("said_again", "dismiss")}`]: () => {
          decided = true;
          return { kind: "said_again", agents: 1 };
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss: Said the same line again" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Nothing is waiting for you"));
    expect(screen.getByText("Dismissed")).toBeTruthy();
  });

  it("names the client by its business name where the operator may read the directory", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({
        [ADMIN_ME_PATH]: { ...OPERATOR, permissions: [...OPERATOR.permissions, "admin:tenants"] },
        ["/v1/admin/tenants?limit=100"]: { rows: [{ id: "t-1", slug: "rytu", name: "Rytu Agro" }], total: 1, limit: 100, offset: 0 },
        [HEALS]: { window_days: 30, items: [speechHeal()] },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Rules tried" }));
    const table = await screen.findByRole("table", { name: "Rules tried by agent" });
    expect(await within(table).findByText("Rytu Agro")).toBeTruthy();
    expect(within(table).queryByText("rytu")).toBeNull();
  });

  it("says a read the server refused once, with nothing to press", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({ [PLATFORM_MISTAKES_PATH]: problem(403, { title: "Not allowed", detail: "Your admin account cannot see this." }) }),
    );
    expect(await screen.findByText("Your admin account cannot see this.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Script fixes" })).toBeNull();
  });

  it("refuses an admin without ops:manage in words", async () => {
    renderAdminPage(
      <CallMistakesPage />,
      adminRoutes({ [ADMIN_ME_PATH]: { ...OPERATOR, permissions: ["org:read"] } }),
    );
    expect(await screen.findByText(/does not have permission to read and note the call mistakes/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
