import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToastProvider } from "@/components/arc/toast";
import InboundLinePage from "@/app/c/[slug]/inbound/[lineId]/page";
import InboundPage from "@/app/c/[slug]/inbound/page";
import { lineFacts } from "@/app/c/[slug]/inbound/lineFacts";
import { useTaskBox } from "@/app/c/[slug]/campaigns/taskBox";
import type { Agent } from "@/lib/api/agents";
import type { CampaignNumber } from "@/lib/api/campaigns";
import type { Me } from "@/lib/api/client";
import type { InboundLine } from "@/lib/api/inboundLines";
import { useCopilotSurfaceHolder, type SurfaceHolder } from "@/lib/copilot/registry";
import { EMPTY_SCRIPT, type CallScript } from "@/lib/api/script";

import { businessProfileFixture } from "./businessProfileFixture";
import { EMPTY_DIAGNOSIS, GIVE_TIME_ON } from "./fixtures/diagnosis";
import { scriptVersionsFixture } from "./campaignFixtures";
import { jobTeamAlert } from "./fixtures/sharedReads";
import { problem, renderClientPage, type ApiCall, type Routes } from "./harness";
import { SHORT_LINE, defaultCopyUnder, longLines } from "./shortCopy";

/**
 * Inbound (D-997): the list of lines and one line's page. A line says what the business's
 * numbers say when called, in one agent's voice; these tests drive its writes over the wire.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "org:read", "org:manage", "leads:read", "leads:dispatch", "calls:place"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const AGENT_ID = "0192f0aa-3333-7000-8000-000000000002";
const OTHER_AGENT_ID = "0192f0aa-3333-7000-8000-000000000003";
const LINE_ID = "0192f0aa-4444-7000-8000-000000000001";
const OTHER_LINE_ID = "0192f0aa-4444-7000-8000-000000000002";

function agent(id: string, name: string): Agent {
  return {
    id,
    name,
    direction: "inbound",
    status: "live",
    language_primary: "te-IN",
    reply_languages: ["te-IN"],
    disclosure_line: "Namaskaram, this is an AI assistant for Sri Clinic.",
    ai_disclosure_line: "Namaskaram, this is an AI assistant for Sri Clinic.",
    ai_disclosure_enabled: true,
    recording_notice_line: "This call is being recorded.",
    caller_memory_notice_line: "I keep a short note of what you ask about.",
    caller_memory_enabled: false,
    caller_memory_available: true,
    caller_memory_paused: false,
    caller_has_screen: false,
    purpose: "sales",
    recording_notice_enabled: true,
    opening_line: "Namaskaram, this is an AI assistant for Sri Clinic. This call is being recorded.",
    script_opening_line: "",
    first_words: "Namaskaram, this is an AI assistant for Sri Clinic. This call is being recorded.",
    truthful_answer_rule: "Whatever these settings say, the agent always answers honestly when a caller asks.",
    engine: "pipecat",
    published: true,
    archived_at: null,
    inbound_number_count: 1,
    extraction_fields: [],
  };
}

const AGENTS = [agent(AGENT_ID, "Reception"), agent(OTHER_AGENT_ID, "Evening desk")];

const SCRIPT: CallScript = { ...EMPTY_SCRIPT, opening_line: "Namaskaram, Sri Clinic." };

function line(over: Partial<InboundLine> = {}): InboundLine {
  return {
    id: LINE_ID,
    name: "Calls to your number",
    call_languages: ["te-IN"],
    example_limits: { turns_min: 3, turns_max: 5, line_max: 200 },
    agent_id: AGENT_ID,
    agent_name: "Reception",
    main_task: "",
    script: null,
    proposal: null,
    version: 0,
    published_at: null,
    live: false,
    awaits_put_live: false,
    source_ids: [],
    numbers: [],
    created_at: "2026-11-16T04:00:00Z",
    ...over,
  };
}

const NUMBER: CampaignNumber = {
  id: "num-1",
  e164: "+918041234567",
  series: "140",
  dlt_status: "approved",
  agent_id: OTHER_AGENT_ID,
  places_calls: false,
  activated: true,
  answerable: true,
  direction: "inbound",
  held: false,
  releasable: false,
  supplied_by_us: true,
};

const lineRoutes = (current: InboundLine, extra: Routes = {}): Routes => ({
  "/v1/me": ME,
  [`/v1/inbound-lines/${LINE_ID}`]: current,
  "/v1/inbound-lines": {
    lines: [current, line({ id: OTHER_LINE_ID, name: "Evening line", numbers: [{ id: "num-1", e164: NUMBER.e164 }] })],
  },
  [`/v1/inbound-lines/${LINE_ID}/calls`]: { calls: [] },
  [`/v1/inbound-lines/${LINE_ID}/test-calls`]: [],
  // The Improve section's readings, for a line with no calls yet.
  [`/v1/inbound-lines/${LINE_ID}/diagnosis`]: EMPTY_DIAGNOSIS,
  [`/v1/inbound-lines/${LINE_ID}/give-callers-time`]: GIVE_TIME_ON,
  [`/v1/inbound-lines/${LINE_ID}/test-numbers`]: { numbers: [] },
  [`/v1/inbound-lines/${LINE_ID}/script/versions`]: scriptVersionsFixture(),
  [`/v1/inbound-lines/${LINE_ID}/script/checks`]: { findings: [], blocks_live: false },
  [`/v1/inbound-lines/${LINE_ID}/notes`]: { agent_id: "agent-1", agent_name: "Front desk", fields: [], core_fields: [], digest: "empty", applied_now: false },
  [`/v1/inbound-lines/${LINE_ID}/team-alert`]: jobTeamAlert("line", LINE_ID),
  "/v1/agents": AGENTS,
  "/v1/kb/notes": { notes: [] },
  "/v1/kb/uploads": [],
  "/v1/business-profile": businessProfileFixture(),
  "/v1/campaigns/numbers": [NUMBER],
  ...extra,
});

const linePage = () => <InboundLinePage params={Promise.resolve({ slug: "acme", lineId: LINE_ID })} />;
const listPage = () => <InboundPage params={Promise.resolve({ slug: "acme" })} />;

/** A line's page with every row open, as Open all leaves it. */
async function renderLine(ui: Parameters<typeof renderClientPage>[0], table: Routes) {
  // Rows remember how they were left, per browser.
  window.localStorage.clear();
  const rendered = await renderClientPage(ui, table);
  fireEvent.click(await screen.findByRole("button", { name: "Open all" }));
  return rendered;
}

async function saveMainTask(words: string): Promise<void> {
  const fold = (await screen.findByRole("heading", { name: "Goal" })).closest("section") as HTMLElement;
  fireEvent.click(within(fold).getByRole("button", { name: "Edit" }));
  const task = await screen.findByRole("textbox", { name: "Goal" });
  fireEvent.change(task, { target: { value: words } });
  fireEvent.click(within(task.closest("section") ?? document.body).getByRole("button", { name: "Save" }));
}
/** The numbers marked so in the list. The row's own chip says it too, on a phone and on a computer. */
function notAnswering(fold: HTMLElement): HTMLElement[] {
  expect(within(fold).getAllByText("Not answering").length).toBeGreaterThan(0);
  return within(fold).getAllByRole("listitem").filter((item) => item.textContent?.includes("Not answering"));
}
const writes = (calls: ApiCall[]) => calls.filter((c) => c.method !== "GET");
const bodyOf = (calls: ApiCall[], method: string, path: string) => {
  const call = calls.find((c) => c.method === method && c.path === path);
  expect(call, `${method} ${path}`).toBeTruthy();
  return JSON.parse(call?.body ?? "null") as unknown;
};

describe("the inbound list", () => {
  it("does not call a line live while the phone service is down", async () => {
    await renderClientPage(listPage(), {
      "/v1/me": ME,
      "/v1/phone-service": { state: "not_answering", since: "2026-12-14T01:00:00Z" },
      "/v1/inbound-lines": { lines: [line({ live: true, script: SCRIPT })] },
    });
    expect(await screen.findByText("Paused")).toBeTruthy();
    expect(screen.queryByText("Live")).toBeNull();
  });

  it("shows one row per line with its voice, numbers and state", async () => {
    await renderClientPage(listPage(), {
      "/v1/me": ME,
      "/v1/inbound-lines": {
        lines: [
          line({ live: true, script: SCRIPT, numbers: [{ id: "num-1", e164: NUMBER.e164 }] }),
          line({ id: OTHER_LINE_ID, name: "Evening line", agent_name: "Evening desk" }),
        ],
      },
    });
    const list = await screen.findByRole("list", { name: "Your Inbound lines" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Live")).toBeTruthy();
    expect(within(rows[0]).getAllByText("Reception").length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText("+91 80412 34567", { exact: false })).toBeTruthy();
    expect(within(rows[1]).getByText("Draft")).toBeTruthy();
    expect(within(rows[1]).getByText("No number yet")).toBeTruthy();
    expect(within(rows[1]).getByRole("link", { name: "Evening line" }).getAttribute("href")).toBe(
      `/c/acme/inbound/${OTHER_LINE_ID}?from=list`,
    );
  });

  it("does not call a line live while its agent takes no calls", async () => {
    const live = line({ live: true, script: SCRIPT, numbers: [{ id: "num-1", e164: NUMBER.e164 }] });
    renderClientPage(listPage(), lineRoutes(live, {
      "/v1/agents": [{ ...agent(AGENT_ID, "Reception"), status: "paused" }, agent(OTHER_AGENT_ID, "Evening desk")],
    }));
    expect(await screen.findByText("Not answering")).toBeTruthy();
    expect(screen.queryByText("Live")).toBeNull();
  });

  it("says there are none with one button when the account has no line", async () => {
    await renderClientPage(listPage(), { "/v1/me": ME, "/v1/inbound-lines": { lines: [] } });
    expect(await screen.findByText("No Inbound lines yet.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "New line" })).toHaveLength(1);
  });

  it("starts a line in the chosen agent's voice", async () => {
    const created = line({ agent_id: OTHER_AGENT_ID, agent_name: "Evening desk" });
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      "/v1/inbound-lines": { lines: [] },
      "/v1/agents": AGENTS,
      "POST /v1/inbound-lines": created,
    });
    await screen.findByText("No Inbound lines yet.");
    fireEvent.click(screen.getByRole("button", { name: "New line" }));
    fireEvent.change(await screen.findByLabelText("Whose voice answers?"), { target: { value: OTHER_AGENT_ID } });
    fireEvent.click(screen.getByRole("button", { name: "Start the line" }));
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(1));
    expect(bodyOf(rendered.calls, "POST", "/v1/inbound-lines")).toEqual({ agent_id: OTHER_AGENT_ID });
  });

  it("puts the keyboard in the new line's first box, and back on New line after Cancel", async () => {
    await renderClientPage(listPage(), { "/v1/me": ME, "/v1/inbound-lines": { lines: [] }, "/v1/agents": AGENTS });
    await screen.findByText("No Inbound lines yet.");
    fireEvent.click(screen.getByRole("button", { name: "New line" }));
    // The box is there only once the agents have been read.
    const box = await screen.findByLabelText("Whose voice answers?");
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "New line" }));
  });

  it("starts one line when Start the line is pressed twice at once", async () => {
    const rendered = await renderClientPage(listPage(), {
      "/v1/me": ME,
      "/v1/inbound-lines": { lines: [] },
      "/v1/agents": AGENTS,
      "POST /v1/inbound-lines": line(),
    });
    await screen.findByText("No Inbound lines yet.");
    fireEvent.click(screen.getByRole("button", { name: "New line" }));
    await screen.findByLabelText("Whose voice answers?");
    const start = screen.getByRole("button", { name: "Start the line" });
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(writes(rendered.calls).length).toBeGreaterThan(0));
    await new Promise((settle) => setTimeout(settle, 50));
    expect(writes(rendered.calls)).toHaveLength(1);
  });
});

describe("what Pip is told on a line's page", () => {
  /**
   * The page declared nothing, so Pip knew only that some Inbound page was open and answered
   * about another agent (19 Dec 2026). FAILS IF: the line stops saying which line it is.
   */
  it("names the line, its agent and that it has no main task", async () => {
    let holder: SurfaceHolder | null = null;
    function Probe() {
      holder = useCopilotSurfaceHolder();
      return null;
    }
    await renderClientPage(
      <>
        {linePage()}
        <Probe />
      </>,
      lineRoutes(line()),
    );
    await screen.findByRole("textbox", { name: "Goal" });
    const surface = (holder as SurfaceHolder | null)?.read();
    const facts = Object.fromEntries((surface?.facts ?? []).map((fact) => [fact.key, fact.value]));
    expect(surface?.route).toBe(`/c/acme/inbound/${LINE_ID}`);
    expect(facts).toMatchObject({
      inbound_line_id: LINE_ID,
      agent_id: AGENT_ID,
      agent_name: "Reception",
      main_task: "not written yet",
      script: "not written yet",
      script_draft: "none",
    });
  });

  it("keeps a long main task inside what the server accepts", () => {
    const task = lineFacts(line({ main_task: "x".repeat(4000) })).find((fact) => fact.key === "main_task");
    expect(task?.value.length).toBeLessThanOrEqual(2000);
  });

  it("shows the main task Pip saved in a box nobody typed in, and leaves typed words alone", () => {
    const { result, rerender } = renderHook(({ saved }) => useTaskBox(saved), { initialProps: { saved: "" } });
    expect(result.current.editing).toBe(true);
    rerender({ saved: "Help callers." });
    expect([result.current.editing, result.current.text]).toEqual([false, "Help callers."]);

    const typing = renderHook(({ saved }) => useTaskBox(saved), { initialProps: { saved: "" } });
    act(() => typing.result.current.setText("My own words"));
    typing.rerender({ saved: "Help callers." });
    expect([typing.result.current.editing, typing.result.current.text]).toEqual([true, "My own words"]);
  });
});

describe("one inbound line", () => {
  it("says the agent changed when another is chosen, the name of the box it was chosen in", async () => {
    await renderLine(
      <ToastProvider>{linePage()}</ToastProvider>,
      lineRoutes(line(), { [`PATCH /v1/inbound-lines/${LINE_ID}`]: line({ agent_id: OTHER_AGENT_ID, agent_name: "Evening desk" }) }),
    );
    fireEvent.change(await screen.findByLabelText("Agent"), { target: { value: OTHER_AGENT_ID } });
    expect(await screen.findByText("Agent changed")).toBeTruthy();
  });

  it("saves the main task", async () => {
    const rendered = await renderLine(
      <ToastProvider>{linePage()}</ToastProvider>,
      lineRoutes(line(), { [`PATCH /v1/inbound-lines/${LINE_ID}`]: line({ main_task: "Book visits." }) }),
    );
    const task = await screen.findByRole("textbox", { name: "Goal" });
    fireEvent.change(task, { target: { value: "Book visits." } });
    fireEvent.click(within(task.closest("section") ?? document.body).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(1));
    expect(bodyOf(rendered.calls, "PATCH", `/v1/inbound-lines/${LINE_ID}`)).toEqual({ main_task: "Book visits." });
    // The box closes on success: a toast says it was kept, and the keyboard goes on to Edit.
    expect(await screen.findByText("Goal saved")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit" })));
    // Phone numbers names each number's line, so a change to the line reads that list again.
    const numberReads = () => rendered.calls.filter((c) => c.path === "/v1/campaigns/numbers").length;
    await waitFor(() => expect(numberReads()).toBeGreaterThan(1));
  });

  it("says the server's own reason when a new line name is refused", async () => {
    await renderLine(
      linePage(),
      lineRoutes(line(), {
        [`PATCH /v1/inbound-lines/${LINE_ID}`]: problem(422, { title: "Name this line", detail: "Give the line a short name." }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit Line name: Calls to your number" }));
    const box = screen.getByRole("textbox", { name: "Line name" });
    fireEvent.change(box, { target: { value: "​" } });
    fireEvent.click(within(box.closest("form") as HTMLElement).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give the line a short name.")).toBeTruthy();
  });

  it.each([
    ["shows what the line says first on calls it makes, once that is written", "Hello, ringing you back.", true],
    ["offers no such part where none is written", "", false],
  ])("%s", async (_name, placed, shown) => {
    await renderLine(
      <InboundLinePage params={Promise.resolve({ slug: "acme", lineId: LINE_ID })} />,
      lineRoutes(line({ main_task: "Book visits.", script: { ...SCRIPT, outbound_opening_line: placed } })),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit script" }));
    await screen.findAllByText("First thing it says");
    expect(screen.queryAllByText("First thing it says when it calls").length > 0).toBe(shown);
  });

  it("shows both first lines of a line that also calls, and its steps by name", async () => {
    const both = { ...SCRIPT, outbound_opening_line: "Hello, ringing you back." };
    await renderLine(
      <InboundLinePage params={Promise.resolve({ slug: "acme", lineId: LINE_ID })} />,
      lineRoutes(line({ main_task: "Book visits.", script: both })),
    );
    const answers = await screen.findByRole("region", { name: "First thing it says" });
    expect(answers.textContent).toContain(SCRIPT.opening_line || "Not written yet.");
    expect(screen.getByRole("region", { name: "First thing it says when it calls" }).textContent).toContain("Hello, ringing you back.");
    // Its page draws no flow, so the tile lists the steps here.
    const tile = screen.queryByRole("button", { name: /^\d+ steps?$/ });
    if (SCRIPT.stages.length === 0) expect(tile).toBeNull();
    else {
      fireEvent.click(tile!);
      expect(tile!.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("list", { name: "Steps" }).textContent).toContain(SCRIPT.stages[0]!.name);
    }
    fireEvent.click(screen.getByRole("button", { name: "Change the first thing it says when it calls" }));
    const part = await screen.findByRole("button", { name: /^First thing it says when it calls/ });
    await waitFor(() => expect(part.getAttribute("aria-expanded")).toBe("true"));
  });

  it("opens the counted parts of the script from its summary, and asks Pip again quietly", async () => {
    await renderLine(
      <InboundLinePage params={Promise.resolve({ slug: "acme", lineId: LINE_ID })} />,
      lineRoutes(line({ main_task: "Book visits.", script: SCRIPT })),
    );
    expect(await screen.findByRole("button", { name: "Write it again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Let Pip write it" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^\d+ quick facts?$/ }));
    const toggle = await screen.findByRole("button", { name: /^Quick facts/ });
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
  });

  it("puts the keyboard back on the script once Pip's draft is discarded", async () => {
    const proposal = {
      id: "prop-1",
      status: "ready" as const,
      script: { ...SCRIPT, opening_line: "Namaskaram, thanks for calling Sri Clinic." },
      base_script: EMPTY_SCRIPT,
      left_out: [],
      disclosure: null,
      note: null,
      reason: null,
      why: {},
      fixes: null,
      requested_at: "2026-11-16T04:05:00Z",
    };
    let gone = false;
    await renderLine(
      <InboundLinePage params={Promise.resolve({ slug: "acme", lineId: LINE_ID })} />,
      lineRoutes(line({ main_task: "Book visits." }), {
        [`/v1/inbound-lines/${LINE_ID}`]: () =>
          line({ main_task: "Book visits.", script: proposal.script, proposal: gone ? null : proposal }),
        [`DELETE /v1/inbound-lines/${LINE_ID}/proposal/prop-1`]: () => {
          gone = true;
          return null;
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit script" })));
  });

  it("keeps Pip's draft by its proposal id and the script and version it was shown over", async () => {
    const proposal = {
      id: "prop-1",
      status: "ready" as const,
      script: { ...SCRIPT, opening_line: "Namaskaram, thanks for calling Sri Clinic." },
      base_script: EMPTY_SCRIPT,
      left_out: [],
      disclosure: null,
      note: null,
      reason: null,
      why: {},
      fixes: null,
      requested_at: "2026-11-16T04:05:00Z",
    };
    const rendered = await renderLine(
      linePage(),
      lineRoutes(line({ main_task: "Book visits.", proposal, version: 7 }), {
        [`PUT /v1/inbound-lines/${LINE_ID}/script`]: line({ main_task: "Book visits.", script: proposal.script, live: true }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use it on live calls" }));
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(1));
    expect(bodyOf(rendered.calls, "PUT", `/v1/inbound-lines/${LINE_ID}/script`)).toEqual({
      script: proposal.script,
      expected_version: 7,
      edited_from: EMPTY_SCRIPT,
      proposal_id: "prop-1",
    });
  });

  it("keeps the script and Edit script on screen while a failed try stands", async () => {
    const proposal = {
      id: "prop-1",
      status: "failed" as const,
      script: null,
      base_script: null,
      left_out: [],
      disclosure: null,
      note: "It took too long to write.",
      reason: "timeout",
      why: {},
      fixes: null,
      requested_at: "2026-11-16T04:05:00Z",
    };
    await renderLine(linePage(), lineRoutes(line({ main_task: "Book visits.", script: SCRIPT, proposal })));
    expect(await screen.findByText("It took too long to write.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit script" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit script" }));
    expect(await screen.findByRole("button", { name: /^Quick facts/ })).toBeTruthy();
  });

  it("says a stale save changed nothing and reloads the line from its Reload", async () => {
    const proposal = {
      id: "prop-1",
      status: "ready" as const,
      script: { ...SCRIPT, opening_line: "Namaskaram, thanks for calling Sri Clinic." },
      base_script: EMPTY_SCRIPT,
      left_out: [],
      disclosure: null,
      note: null,
      reason: null,
      why: {},
      fixes: null,
      requested_at: "2026-11-16T04:05:00Z",
    };
    const rendered = await renderLine(
      linePage(),
      lineRoutes(line({ main_task: "Book visits.", proposal, version: 3 }), {
        [`PUT /v1/inbound-lines/${LINE_ID}/script`]: problem(409, {
          type: "https://whybvoice.com/problems/script_changed_elsewhere",
          title: "We could not complete that",
          status: 409,
          detail: "Someone else changed this script after you opened it.",
          remediation: "Reload to see their version, then make your change again.",
        }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use it on live calls" }));
    expect(await screen.findByText("Someone else changed this script after you opened it.")).toBeTruthy();
    const reads = () => rendered.calls.filter((c) => c.method === "GET" && c.path === `/v1/inbound-lines/${LINE_ID}`).length;
    await waitFor(() => expect(reads()).toBeGreaterThan(1));
    const before = reads();
    fireEvent.click(screen.getByRole("button", { name: "Reload the script" }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByText("Someone else changed this script after you opened it.")).toBeNull());
  });

  it("gives the way to verify when a number waits for the business check", async () => {
    await renderLine(
      linePage(),
      lineRoutes(line(), {
        [`POST /v1/inbound-lines/${LINE_ID}/numbers`]: problem(422, {
          type: "https://whybvoice.com/problems/number_not_activated",
          title: "We cannot do that",
          detail: "We have not yet verified this business's identity.",
        }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a number" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move it here" }));
    const verify = await screen.findByRole("link", { name: "Verify your business" });
    expect(verify.getAttribute("href")).toBe("/c/acme/verify-business");
  });

  it("puts the keyboard in the number's box, and back on the button after Cancel", async () => {
    await renderLine(linePage(), lineRoutes(line()));
    const add = await screen.findByRole("button", { name: "Add a number" });
    add.focus();
    fireEvent.click(add);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Number to add")));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a number" })));
  });

  it("adds a number and says which line it moves from", async () => {
    const rendered = await renderLine(
      <ToastProvider>{linePage()}</ToastProvider>,
      lineRoutes(line(), {
        [`POST /v1/inbound-lines/${LINE_ID}/numbers`]: line({ numbers: [{ id: "num-1", e164: NUMBER.e164 }] }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a number" }));
    expect(await screen.findByText("It moves from Evening line.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Move it here" }));
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(1));
    expect(bodyOf(rendered.calls, "POST", `/v1/inbound-lines/${LINE_ID}/numbers`)).toEqual({ number_id: "num-1" });
    expect(await screen.findByText("Moved here from Evening line")).toBeTruthy();
  });

  it("rings the owner's phone with a draft line, a saved number one tap away, and lists the call", async () => {
    const CALL_ID = "0192f0aa-5555-7000-8000-000000000001";
    const rendered = await renderLine(
      linePage(),
      lineRoutes(line({ main_task: "Book visits.", script: SCRIPT }), {
        [`/v1/inbound-lines/${LINE_ID}/test-numbers`]: { numbers: ["+919876543210"] },
        [`/v1/inbound-lines/${LINE_ID}/test-calls`]: [
          { call_id: CALL_ID, placed_at: "2026-11-16T05:00:00Z", status: "completed", duration_s: 64, has_recording: false, can_end: false },
        ],
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: CALL_ID },
        // The Improve section reviews the latest test call.
        [`/v1/calls/${CALL_ID}`]: { steps: [], mistakes: [] },
      }),
    );
    const fold = (await screen.findByRole("heading", { name: "Test call" })).closest("section") as HTMLElement;
    // Before Calls taken, as on a campaign's page.
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings.indexOf("Test call")).toBeLessThan(headings.indexOf("Calls taken"));
    const number = await within(fold).findByRole("button", { name: "Change: Number to call" });
    await waitFor(() => expect(number.textContent).toBe("+91 98765 43210"));
    fireEvent.click(number);
    expect((within(fold).getByRole("textbox", { name: /Number to call/ }) as HTMLInputElement).value).toBe("+91 98765 43210");
    // The saved numbers are the account's, kept by the campaigns; a line only uses them.
    expect(within(fold).queryByRole("button", { name: /Remove/ })).toBeNull();
    // Vouching for the number is the owner's own tick (D-855): never assumed, and required,
    // since a test call rings only the owner's own phone.
    const mine = within(fold).getByRole("checkbox", { name: /This number is my own/ }) as HTMLInputElement;
    expect(mine.checked).toBe(false);
    expect(within(fold).getByRole("button", { name: "Call me" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(mine);
    fireEvent.click(within(fold).getByRole("button", { name: "Call me" }));
    const testCall = `/v1/inbound-lines/${LINE_ID}/test-call`;
    await waitFor(() => expect(writes(rendered.calls).filter((c) => c.path === testCall)).toHaveLength(1));
    expect(bodyOf(rendered.calls, "POST", testCall)).toEqual({
      number: "+919876543210",
      number_is_mine: true,
    });
    expect(await within(fold).findByText(/Calling you now/)).toBeTruthy();
    expect(within(fold).getByText("Your test calls")).toBeTruthy();
    for (const link of within(fold).getAllByRole("link", { name: "Open the call" })) {
      expect(link.getAttribute("href")).toBe(`/c/acme/calls/${CALL_ID}`);
    }
  });

  it("asks for the script before a line can be heard", async () => {
    await renderLine(linePage(), lineRoutes(line()));
    const fold = (await screen.findByRole("heading", { name: "Test call" })).closest("section") as HTMLElement;
    expect(within(fold).getByText("Write the script first, then hear it here.")).toBeTruthy();
    expect(within(fold).queryByRole("button", { name: "Call me" })).toBeNull();
  });

  it("offers Put it live for a saved script that is not live yet", async () => {
    await renderLine(linePage(), lineRoutes(line({ main_task: "Book visits.", script: SCRIPT })));
    expect(await screen.findByRole("button", { name: "Put it live" })).toBeTruthy();
    expect(screen.getByText("Not live yet")).toBeTruthy();
  });

  it("says a number on a line that is not live answers nobody, with the button that puts it live (D3)", async () => {
    const withNumber = line({ main_task: "Book visits.", script: SCRIPT, numbers: [{ id: "num-1", e164: NUMBER.e164 }] });
    const rendered = await renderLine(
      linePage(),
      lineRoutes(withNumber, {
        [`POST /v1/inbound-lines/${LINE_ID}/publish`]: { ...withNumber, live: true },
      }),
    );
    const fold = (await screen.findByRole("heading", { name: "Numbers" })).closest("section") as HTMLElement;
    expect(notAnswering(fold)).toHaveLength(1);
    fireEvent.click(within(fold).getByRole("button", { name: "Put this line live" }));
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(1));
    expect(writes(rendered.calls)[0]?.path).toBe(`/v1/inbound-lines/${LINE_ID}/publish`);
  });

  it("asks for the script first when a draft line has a number", async () => {
    await renderLine(linePage(), lineRoutes(line({ numbers: [{ id: "num-1", e164: NUMBER.e164 }] })));
    const fold = (await screen.findByRole("heading", { name: "Numbers" })).closest("section") as HTMLElement;
    expect(notAnswering(fold)).toHaveLength(1);
    expect(within(fold).queryByRole("button", { name: "Put this line live" })).toBeNull();
    expect(within(fold).getByRole("link", { name: "Write the script" }).getAttribute("href")).toBe("#line-script");
  });

  it("offers Put it live on a live line whose edit was kept but not put live", async () => {
    const live = line({ main_task: "Book visits.", script: SCRIPT, live: true, published_at: "2026-11-16T05:00:00Z" });
    const rendered = await renderLine(
      linePage(),
      lineRoutes(live, {
        [`PATCH /v1/inbound-lines/${LINE_ID}`]: problem(502, {
          title: "Saved, but not live yet",
          detail: "The voice platform did not answer.",
          remediation: "Press Put it live to finish; your change is kept.",
        }),
        [`POST /v1/inbound-lines/${LINE_ID}/publish`]: live,
      }),
    );
    expect(await screen.findByText("Live")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Put it live" })).toBeNull();
    await saveMainTask("Book visits and take messages.");
    fireEvent.click(await screen.findByRole("button", { name: "Put it live" }));
    await waitFor(() => expect(writes(rendered.calls).map((c) => c.path)).toContain(`/v1/inbound-lines/${LINE_ID}/publish`));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Put it live" })).toBeNull());
  });

  it("says a live line's last change is not on calls yet, with the button that puts it there", async () => {
    // As read after a reload: nothing on this page was refused, the line itself says so.
    const behind = line({ main_task: "Book visits.", script: SCRIPT, live: true, awaits_put_live: true });
    const rendered = await renderLine(
      linePage(),
      lineRoutes(behind, { [`POST /v1/inbound-lines/${LINE_ID}/publish`]: { ...behind, awaits_put_live: false } }),
    );
    expect(await screen.findByText("Last change not live")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Put it live" }));
    await waitFor(() => expect(screen.queryByText("Last change not live")).toBeNull());
    expect(writes(rendered.calls)[0]?.path).toBe(`/v1/inbound-lines/${LINE_ID}/publish`);
  });

  it("keeps the header's Put it live away from a live line whose edit went live", async () => {
    const live = line({ main_task: "Book visits.", script: SCRIPT, live: true, published_at: "2026-11-16T05:00:00Z" });
    let saves = 0;
    const rendered = await renderLine(
      linePage(),
      lineRoutes(live, {
        [`PATCH /v1/inbound-lines/${LINE_ID}`]: () =>
          ++saves === 1 ? problem(502, { title: "Saved, but not live yet", detail: "Not answered." }) : live,
      }),
    );
    // A voice change refused after it was kept, then an edit that put the line live again.
    fireEvent.change(await screen.findByLabelText("Agent"), { target: { value: OTHER_AGENT_ID } });
    expect(await screen.findByRole("button", { name: "Put it live" })).toBeTruthy();
    expect(screen.getByText("Not answered.")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Agent"), { target: { value: OTHER_AGENT_ID } });
    await waitFor(() => expect(writes(rendered.calls)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Put it live" })).toBeNull());
    expect(screen.queryByText("Not answered.")).toBeNull();
  });

  it("shows no warning on the numbers of a live line", async () => {
    await renderLine(
      linePage(),
      lineRoutes(line({ script: SCRIPT, live: true, numbers: [{ id: "num-1", e164: NUMBER.e164 }] })),
    );
    const fold = (await screen.findByRole("heading", { name: "Numbers" })).closest("section") as HTMLElement;
    expect(within(fold).queryByText("Not answering")).toBeNull();
    expect(within(fold).queryByRole("button", { name: "Put this line live" })).toBeNull();
  });

  it("says which number of a live line our calls do not reach, with the way to its page", async () => {
    const current = line({
      script: SCRIPT,
      live: true,
      numbers: [
        { id: "num-1", e164: NUMBER.e164 },
        { id: "num-2", e164: "+918041234568" },
      ],
    });
    await renderLine(
      linePage(),
      lineRoutes(current, {
        "/v1/campaigns/numbers": [NUMBER, { ...NUMBER, id: "num-2", e164: "+918041234568", answerable: false }],
      }),
    );
    const fold = (await screen.findByRole("heading", { name: "Numbers" })).closest("section") as HTMLElement;
    expect(await within(fold).findByText("Some calls do not reach this line yet.")).toBeTruthy();
    expect(notAnswering(fold)).toHaveLength(1);
    expect(notAnswering(fold)[0]?.textContent).toContain("+91 80412 34568");
    expect(within(fold).getByRole("link", { name: "Check your numbers" }).getAttribute("href")).toBe("/c/acme/phone-number");
  });

  it("reads the account's numbers again once a line goes live, so they stop reading as set up", async () => {
    const withNumber = line({ main_task: "Book visits.", script: SCRIPT, numbers: [{ id: "num-1", e164: NUMBER.e164 }] });
    const rendered = await renderLine(
      linePage(),
      lineRoutes(withNumber, { [`POST /v1/inbound-lines/${LINE_ID}/publish`]: { ...withNumber, live: true } }),
    );
    const reads = () => rendered.calls.filter((c) => c.method === "GET" && c.path === "/v1/campaigns/numbers").length;
    const button = await screen.findByRole("button", { name: "Put this line live" });
    await waitFor(() => expect(reads()).toBe(1));
    fireEvent.click(button);
    await waitFor(() => expect(reads()).toBe(2));
  });

  it("says a live line's numbers answer nobody while its voice is not taking calls", async () => {
    await renderLine(
      linePage(),
      lineRoutes(line({ script: SCRIPT, live: true, numbers: [{ id: "num-1", e164: NUMBER.e164 }] }), {
        "/v1/agents": [{ ...agent(AGENT_ID, "Reception"), status: "paused" }, agent(OTHER_AGENT_ID, "Evening desk")],
      }),
    );
    const fold = (await screen.findByRole("heading", { name: "Numbers" })).closest("section") as HTMLElement;
    expect(await within(fold).findByText("Reception is not taking calls, so callers hear nothing.")).toBeTruthy();
    expect(notAnswering(fold)).toHaveLength(1);
    expect(within(fold).getByRole("link", { name: "Open Reception" }).getAttribute("href")).toBe(`/c/acme/agents/${AGENT_ID}`);
    // Putting the line live again would not help; the voice is the fix.
    expect(within(fold).queryByRole("button", { name: "Put this line live" })).toBeNull();
  });

  it("counts only the sources still in the pick list as chosen", async () => {
    const KEPT = "0192f0aa-5555-7000-8000-0000000000a1";
    const GONE = "0192f0aa-5555-7000-8000-0000000000a2";
    await renderLine(
      linePage(),
      lineRoutes(line({ source_ids: [KEPT, GONE] }), {
        "/v1/kb/notes": {
          notes: [{ id: KEPT, name: "Opening hours", state: "in_use", version: 1, chunks: 1, changed_at: "2026-11-16T04:00:00Z", restorable: false }],
        },
      }),
    );
    await screen.findByRole("checkbox", { name: /Opening hours/ });
    const files = screen.getByRole("heading", { name: "Files" }).closest("section") as HTMLElement;
    // The row names what is chosen, and a source no longer in Knowledge has no name to give.
    expect((files.firstElementChild as HTMLElement).textContent).toBe("FilesOpening hours");
  });

  it("keeps Archive off while the line answers a number, which the server refuses", async () => {
    await renderLine(linePage(), lineRoutes(line({ numbers: [{ id: "num-1", e164: NUMBER.e164 }] })));
    fireEvent.click(screen.getByRole("button", { name: /^More actions/ }));
    const archive = await screen.findByRole("menuitem", { name: "Archive this line…" });
    expect(archive.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Move its numbers to another line first.")).toBeTruthy();
  });

  it("archives a line with no number from its menu, once asked", async () => {
    const rendered = await renderLine(
      linePage(),
      lineRoutes(line(), { [`POST /v1/inbound-lines/${LINE_ID}/archive`]: line() }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^More actions/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive this line…" }));
    const question = await screen.findByRole("dialog", { name: "Archive this line?" });
    expect(writes(rendered.calls)).toHaveLength(0);
    fireEvent.click(within(question).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(writes(rendered.calls).map((c) => c.path)).toEqual([`/v1/inbound-lines/${LINE_ID}/archive`]));
  });

  it("renames from the same menu, and leads to all its calls", async () => {
    await renderLine(linePage(), lineRoutes(line()));
    fireEvent.click(screen.getByRole("button", { name: /^More actions/ }));
    expect((await screen.findByRole("menuitem", { name: "All its calls" })).getAttribute("href")).toBe(
      `/c/acme/calls?inbound_line_id=${LINE_ID}`,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(await screen.findByRole("textbox", { name: "Line name" })).toBeTruthy();
  });

  it("folds each part to a row that says what it holds now", async () => {
    window.localStorage.clear();
    await renderClientPage(
      linePage(),
      lineRoutes(line({ main_task: "Book visits.", script: SCRIPT, numbers: [{ id: "num-1", e164: NUMBER.e164 }] })),
    );
    const said = async (title: string) =>
      ((await screen.findByRole("heading", { level: 2, name: title })).closest("section")?.firstElementChild as HTMLElement).textContent;
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(await said("Goal")).toContain("Book visits.");
    expect(await said("Agent")).toContain("Reception");
    expect(await said("Numbers")).toContain("+91 80412 34567");
    // Not live, so its number rings nobody: said on the shut row.
    expect(await said("Numbers")).toContain("Not answering");
    expect(await said("Script")).toMatch(/steps?/);
  });

  it("opens the row a link on the page jumps to", async () => {
    window.localStorage.clear();
    await renderClientPage(linePage(), lineRoutes(line({ main_task: "Book visits.", numbers: [{ id: "num-1", e164: NUMBER.e164 }] })));
    const script = await screen.findByRole("button", { name: "Script" });
    fireEvent.click(script);
    expect(script.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Numbers" }));
    fireEvent.click(screen.getByRole("link", { name: "Write the script" }));
    await waitFor(() => expect(script.getAttribute("aria-expanded")).toBe("true"));
  });

  it("links from the calls it took to all its calls in the call log (D-1006)", async () => {
    await renderLine(
      linePage(),
      lineRoutes(line(), {
        [`/v1/inbound-lines/${LINE_ID}/calls`]: {
          calls: [
            { id: "call-1", started_at: "2026-11-16T05:00:00Z", duration_s: 64, status: "completed", outcome_tag: "answered" },
            { id: "call-2", started_at: "2026-11-16T04:00:00Z", duration_s: 0, status: "no_answer", outcome_tag: "missed" },
          ],
        },
      }),
    );
    const fold = (await screen.findByRole("heading", { name: "Calls taken" })).closest("section") as HTMLElement;
    const all = await within(fold).findByRole("link", { name: "All its calls" });
    // A call nobody answered has no length, here as in the call log.
    expect(within(fold).getByText("1:04")).toBeTruthy();
    expect(within(fold).getByText("—")).toBeTruthy();
    expect(all.getAttribute("href")).toBe(`/c/acme/calls?inbound_line_id=${LINE_ID}`);
  });
});

describe("the inbound screens speak in short lines", () => {
  const copy = defaultCopyUnder(["src/app/c/[slug]/inbound"], {
    attrs: /^(info|title|aria-label|placeholder)$/,
    constants: /_INFO$|_PLACEHOLDER$/,
  });

  it("reads the screens at all", () => {
    expect(copy.some((c) => c.text === "Add a number")).toBe(true);
  });

  it(`keeps every default line to about ${SHORT_LINE} characters`, () => {
    expect(longLines(copy)).toEqual([]);
  });
});

describe("the saved versions of a line's script", () => {
  const SCRIPTED = line({ script: SCRIPT, version: 3, main_task: "Book visits.", published_at: "2026-11-20T04:00:00Z" });
  const VERSIONS = `/v1/inbound-lines/${LINE_ID}/script/versions`;

  it("says why there is nothing to put back, inside the list", async () => {
    const [first] = scriptVersionsFixture().versions;
    await renderLine(
      linePage(),
      lineRoutes(SCRIPTED, {
        [VERSIONS]: scriptVersionsFixture({ versions: [first, { ...first, id: "0192f0aa-9999-7000-8000-000000000002" }] }),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Versions" }));
    expect(within(await screen.findByRole("dialog", { name: "Versions" })).getByText("This is already your version.")).toBeTruthy();
  });

  it("says so when they did not load, instead of leaving Versions out in silence", async () => {
    await renderLine(
      linePage(),
      lineRoutes(SCRIPTED, {
        [VERSIONS]: problem(503, {
          type: "urn:whyb:internal/unavailable",
          title: "Unavailable",
          detail: "Unavailable",
          kind: "internal",
        }),
      }),
    );
    expect(await screen.findByText("The saved versions did not load.")).toBeTruthy();
  });
});
