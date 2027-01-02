import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { CampaignWorkspace } from "@/app/c/[slug]/campaigns/CampaignWorkspace";
import { FoldGroup } from "@/app/c/[slug]/campaigns/FoldSection";
import { ToastProvider } from "@/components/arc/toast";
import { showFinding } from "@/lib/api/scriptChecks";
import { EMPTY_SCRIPT, type CallScript, type ConversationStage } from "@/lib/api/script";

import { expectNoA11yViolations } from "./a11y";
import {
  FIXTURE_AGENT_ID,
  FIXTURE_CAMPAIGN_ID,
  openRows,
  scriptVersionsFixture,
  settingsFixture,
  windowIs,
  workspaceFixture,
} from "./campaignFixtures";
import { noReply, problem, renderClientPage, type Routes } from "./harness";

/**
 * The Script section of a campaign as cards (founder, 1 Jan 2027): every act the section had is
 * still in reach, one box's editor stands beside the flow without closing it off, and what the
 * cards say is what the script holds.
 */

const base = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}`;

const stage = (over: Partial<ConversationStage>): ConversationStage => ({
  id: "a",
  name: "A",
  mode: "guide",
  instruction: "Do A.",
  sounds_like: "",
  branches: [],
  otherwise: "",
  collect: [],
  procedure: [],
  position: null,
  step: 1,
  scripts: {},
  qa: [],
  coaching: [],
  ...over,
});

const SCRIPT: CallScript = {
  ...EMPTY_SCRIPT,
  schema_version: 2,
  opening_line: "Hello, this is the farm desk.",
  goal: "They have the app.",
  faqs: [{ question: "Is it free?", answer: "Yes." }],
  objections: [
    { objection: "Busy", response: "When suits you?" },
    { objection: "No", response: "May I ask why?" },
  ],
  stages: [
    stage({ id: "ask", name: "Ask", instruction: "Ask if they use it.", branches: [{ when: "Busy", target: "call_back" }], qa: [{ question: "Who is this?", answer: "The farm desk." }] }),
    stage({ id: "help", name: "Help", instruction: "Help them install it.", step: 2 }),
  ],
  step_outcomes: [{ step: 1, outcome: "They have answered." }],
};

/** Pip changed the owner's script since: theirs can be put back. */
const MINE = { id: "v1", author: "owner" as const, owner_made: true, reason: "You saved the script.", created_at: "2026-11-23T10:40:00Z" };
const VERSIONS = scriptVersionsFixture({
  current_version_id: "v2",
  put_back: { version: MINE, unavailable: null },
  versions: [{ ...MINE, id: "v2", owner_made: false, reason: "Pip wrote each step's outcome." }, MINE],
});

const routes = (over: Partial<ReturnType<typeof workspaceFixture>> = {}, more: Routes = {}): Routes => ({
  [`${base}/workspace`]: workspaceFixture({ script: SCRIPT, step_outcomes_by_owner: true, ...over }),
  [`${base}/settings`]: settingsFixture(),
  [`${base}/script/versions`]: VERSIONS,
  [`${base}/script/checks`]: { findings: [], blocks_live: false },
  "/v1/kb/notes": { notes: [] },
  "/v1/kb/uploads": [],
  "/v1/agents": [],
  "/v1/me": noReply(),
  [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
  ...more,
});

const render = async (given: Routes = routes(), canWrite = true) => {
  const view = await renderClientPage(
    <ToastProvider>
      <FoldGroup rows>
        <CampaignWorkspace campaignId={FIXTURE_CAMPAIGN_ID} canWrite={canWrite} refusal={canWrite ? undefined : "Only the owner can change it."} />
      </FoldGroup>
    </ToastProvider>,
    given,
  );
  await openRows();
  return view;
};

const box = (name: RegExp) => screen.findByRole("button", { name });
const panel = () => screen.queryByRole("complementary", { name: /^Edit the/ });
/** A press of the mouse, which counts its clicks; the keyboard's does not. */
const press = (element: HTMLElement) => {
  element.focus();
  fireEvent.click(element, { detail: 1 });
};

beforeEach(() => window.localStorage.clear());

describe("every act of the script section is in reach", () => {
  it("on a wide page", async () => {
    windowIs(1440);
    await render();
    // What it says, with its own way to change each part.
    expect((await screen.findByRole("region", { name: "First thing it says" })).textContent).toContain("Hello, this is the farm desk.");
    expect(screen.getByRole("region", { name: "The goal" }).textContent).toContain("They have the app.");
    for (const name of ["Change the first thing it says", "Change the goal", "2 steps", "1 quick fact", "2 answers if they say no or not now"])
      expect(screen.getByRole("button", { name })).toBeTruthy();
    for (const name of ["Edit script", "Rehearse", "What it is told"]) expect(await screen.findByRole("button", { name })).toBeTruthy();
    // Pip writes it again: a tone, a note, and where to add files.
    expect(screen.getByRole("button", { name: "Write it again" })).toBeTruthy();
    expect(screen.getByLabelText("Tone")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a note for Pip" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick files and notes" })).toBeTruthy();
    // The flow's own.
    for (const name of ["Undo", "Redo", "Versions", "Add a step", "Open full screen", "About the call steps"])
      expect(screen.getByRole("button", { name })).toBeTruthy();

    fireEvent.keyDown(screen.getByRole("button", { name: "More actions for the script" }), { key: "Enter" });
    for (const name of ["Start from another script", "Paste a script", "Copy this script"])
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
  });

  it("asks Pip for the plan and for every “Done when…” from one menu", async () => {
    windowIs(1440);
    const { calls } = await render(routes({}, { [`POST ${base}/script/proposal`]: workspaceFixture({ script: SCRIPT }) }));
    fireEvent.keyDown(await box(/^Ask Pip$/), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Rewrite every “Done when…”" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Plan what callers might say" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && JSON.parse(call.body ?? "{}").part === "flow")).toBe(true));
  });

  it("puts the flow back from before Pip, inside Versions", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Versions$/));
    const list = await screen.findByRole("dialog", { name: "Versions" });
    fireEvent.click(within(list).getByRole("button", { name: "Put back the flow from before Pip" }));
    expect(await screen.findByRole("dialog", { name: "Put back the flow from before Pip?" })).toBeTruthy();
  });

  it("on a phone, where writing it again opens a sheet and its steps are cards", async () => {
    windowIs(390);
    const { container } = await render();
    expect(screen.queryByRole("button", { name: "Write it again" })).toBeNull();
    fireEvent.click(await box(/^Let Pip write a new one$/));
    const sheet = within(await screen.findByRole("dialog", { name: "Write it again" }));
    expect(sheet.getByLabelText("Tone")).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Add a note for Pip" })).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Close" }));
    const first = within(screen.getByRole("region", { name: "Step 1" }));
    expect(first.getByText("They have answered.")).toBeTruthy();
    expect(first.getByRole("button", { name: "Add a reply to step 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add step 3" })).toBeTruthy();
    await expectNoA11yViolations(container, "the script's cards on a phone");
  });

  it("keeps Pip's offer the main act while there is no script", async () => {
    await render(routes({ script: null }));
    expect(await box(/^Let Pip write it$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start from another script" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The goal" })).toBeNull();
  });
});

describe("what the cards say", () => {
  it("counts one as one, none as none, and says what is not written", async () => {
    await render(routes({ script: { ...SCRIPT, opening_line: " ", goal: "", faqs: [], objections: [], stages: [SCRIPT.stages[0]!] } }));
    expect((await screen.findByRole("region", { name: "First thing it says" })).textContent).toContain("Not written yet.");
    expect(screen.getByRole("region", { name: "The goal" }).textContent).toContain("Not written yet.");
    for (const name of ["1 step", "0 quick facts", "0 answers if they say no or not now"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.getByText("Step", { selector: "span" })).toBeTruthy();
  });

  it("gives a person who may not change it nothing that looks pressable and is not", async () => {
    await render(routes(), false);
    expect(await screen.findByText("1 quick fact")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "1 quick fact" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change the goal" })).toBeNull();
    // The steps can still be read.
    expect(screen.getByRole("button", { name: "2 steps" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Ask if they use it/ }));
    const name = within(await screen.findByRole("dialog")).getByRole<HTMLInputElement>("textbox", { name: "What the caller might say" });
    expect(name.readOnly).toBe(true);
  });

  it("opens Edit script on the part that was pressed", async () => {
    await render();
    fireEvent.click(await box(/^Change the goal$/));
    const goal = await screen.findByRole("button", { name: /^The goal/ });
    await waitFor(() => expect(goal.getAttribute("aria-expanded")).toBe("true"));
  });
});

describe("the editor beside the flow", () => {
  it("opens for a box, swaps for another, and closes with Escape back onto the box", async () => {
    windowIs(1440);
    await render();
    press(await box(/^Reply 1\.1/));
    expect(panel()?.textContent).toContain("Ask");
    expect(screen.queryByRole("dialog")).toBeNull();
    // The flow is still there to press.
    press(await box(/^Reply 2\.1/));
    expect(within(panel()!).getByRole("heading", { name: "Help" })).toBeTruthy();
    fireEvent.keyDown(panel()!, { key: "Escape" });
    expect(panel()).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Reply 2\.1/);
  });

  it("takes the focus when what opened it has gone, as a menu's item does", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^More for reply 2\.1$/));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit 2.1" }));
    await waitFor(() => expect(panel()?.contains(document.activeElement)).toBe(true));
  });

  it("stays open when Escape is for a menu over it", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Reply 1\.1/));
    fireEvent.contextMenu(await box(/^Reply 2\.1/));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(panel()).not.toBeNull();
  });

  it("opens the first words from the card over the flow, even with the steps folded", async () => {
    windowIs(1440);
    await render();
    const fold = await box(/^Call steps/);
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    press(screen.getByRole("button", { name: "Change the first thing it says" }));
    expect(await screen.findByRole("complementary", { name: "Edit the first thing it says" })).toBeTruthy();
    expect(fold.getAttribute("aria-expanded")).toBe("true");
  });

  it("works in the full-screen flow, where Escape closes the editor before the screen", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Open full screen$/));
    const full = await screen.findByRole("dialog", { name: "Call steps" });
    fireEvent.click(within(full).getByRole("button", { name: /^Reply 1\.1/ }));
    await waitFor(() => expect(full.contains(panel())).toBe(true));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(panel()).toBeNull());
    expect(screen.getByRole("dialog", { name: "Call steps" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Call steps" })).toBeNull());
  });

  it("opens one Versions list from the full-screen flow", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Open full screen$/));
    const full = await screen.findByRole("dialog", { name: "Call steps" });
    fireEvent.click(within(full).getByRole("button", { name: "Versions" }));
    await screen.findAllByRole("dialog", { name: "Versions" });
    expect(screen.getAllByRole("dialog", { name: "Versions" })).toHaveLength(1);
  });

  it("removes the reply, and Undo brings it back", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Reply 2\.1/));
    fireEvent.click(screen.getByRole("button", { name: "Remove this reply (2.1)" }));
    expect(panel()).toBeNull();
    expect(screen.queryByRole("button", { name: /^Reply 2\.1/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await box(/^Reply 2\.1/)).toBeTruthy();
  });

  it("is a sheet on a phone, with its own Remove", async () => {
    windowIs(390);
    await render();
    fireEvent.click(await box(/Ask if they use it/));
    const sheet = within(await screen.findByRole("dialog", { name: "1.1 Ask" }));
    expect(sheet.getByRole("button", { name: "Remove this reply (1.1)" })).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("saving from the editor", () => {
  it("has one Save, at the editor's foot while it is open and under the flow when it is not", async () => {
    windowIs(1440);
    await render(routes({}, { [`PUT ${base}/script`]: problem(409, { title: "The script changed meanwhile", detail: "Reload to see it." }) }));
    fireEvent.click(await box(/^Reply 2\.1/));
    fireEvent.change(within(panel()!).getByRole("textbox", { name: "What the agent does" }), { target: { value: "Help them, slowly." } });
    expect(screen.getAllByRole("button", { name: "Save flow" })).toHaveLength(1);
    expect(panel()!.contains(screen.getByRole("button", { name: "Save flow" }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    // Refused: said where it was pressed, and the words are kept.
    await waitFor(() => expect(within(panel()!).getByText("The script changed meanwhile")).toBeTruthy());
    fireEvent.click(within(panel()!).getByRole("button", { name: "Close" }));
    expect(screen.getAllByRole("button", { name: "Save flow" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("button", { name: "Save flow" })).toBeNull();
  });

  it("marks the tab that holds something unfinished, and Save opens it on the field", async () => {
    windowIs(1440);
    const { calls } = await render();
    fireEvent.click(await box(/^Reply 1\.1/));
    fireEvent.click(screen.getByRole("radio", { name: "Questions 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a caller response" }));
    fireEvent.click(screen.getByRole("radio", { name: "What it does" }));
    const marked = screen.getByRole("radio", { name: /^Questions 2.*needs finishing/ });
    expect(marked.getAttribute("aria-checked")).toBe("false");
    await expectNoA11yViolations(panel()!, "the editor with an unfinished tab");

    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    await waitFor(() => expect(marked.getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"));
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("opens the box the unfinished part is in when none is open", async () => {
    windowIs(1440);
    await render();
    fireEvent.click(await box(/^Reply 2\.1/));
    fireEvent.change(screen.getByRole("textbox", { name: "What the agent does" }), { target: { value: "" } });
    fireEvent.click(within(panel()!).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    await waitFor(() => expect(within(panel()!).getByRole("heading", { name: "Help" })).toBeTruthy());
  });
});

describe("Show me, on a line in a tab that is not open", () => {
  it("opens the tab and lands on the line", async () => {
    windowIs(1440);
    const finding = {
      check: "textbook_words",
      path: "stages.0.qa.0.answer",
      stage_id: "ask",
      message: "Uses a textbook word.",
      detail: "Uses a textbook word.",
      line: "The farm desk.",
      severity: "block" as const,
    };
    await render(routes({}, { [`${base}/script/checks`]: { findings: [finding], blocks_live: true } }));
    fireEvent.click(await box(/^Reply 1\.1/));
    expect(await screen.findByRole("radio", { name: /^Questions 1.*to check/ })).toBeTruthy();
    expect(screen.queryByText("Uses a textbook word.")).toBeNull();
    act(() => showFinding(finding));
    await waitFor(() => expect(screen.getByRole("radio", { name: /^Questions 1/ }).getAttribute("aria-checked")).toBe("true"));
    const line = await within(panel()!).findByText("Uses a textbook word.");
    expect(line.closest("[hidden]")).toBeNull();
  });
});
