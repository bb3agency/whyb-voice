import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CampaignWorkspace } from "@/app/c/[slug]/campaigns/CampaignWorkspace";
import { ProposalReview } from "@/app/c/[slug]/agents/[agentId]/script/ProposalReview";
import { StepActions } from "@/app/c/[slug]/agents/[agentId]/script/StepActions";
import { DEFAULT_LIMITS, moveAction, type StepAction } from "@/app/c/[slug]/agents/[agentId]/script/scriptModel";
import { EMPTY_SCRIPT, type CallScript, type ConversationStage } from "@/lib/api/script";
import { endonym } from "@/lib/languageNames";

import { expectNoA11yViolations } from "./a11y";
import {
  FIXTURE_AGENT_ID,
  FIXTURE_CAMPAIGN_ID,
  openRows,
  scriptVersionsFixture,
  settingsFixture,
  workspaceFixture,
} from "./campaignFixtures";
import { noReply, renderClientPage, type ApiCall, type Routes } from "./harness";

/**
 * A step's actions are a list of their own in what the agent is told: rewriting the step's text
 * leaves them standing, so every editor of a step shows them all and can take each one away.
 */

const base = `/v1/campaigns/${FIXTURE_CAMPAIGN_ID}`;

const ACTIONS: StepAction[] = [
  { action: "Ask what they need.", wait_for: "they say what it is" },
  { action: "Ask when they want it.", wait_for: "" },
  { action: "Ask who it is for.", wait_for: "" },
];

const stage = (over: Partial<ConversationStage>): ConversationStage => ({
  id: "need",
  name: "Says yes",
  mode: "guide",
  instruction: "Find out what they need.",
  sounds_like: "",
  branches: [],
  otherwise: "",
  collect: [],
  procedure: ACTIONS,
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
  opening_line: "Hello, this is the shop.",
  stages: [stage({}), stage({ id: "close", name: "Says goodbye", instruction: "Thank them.", step: 2, procedure: [] })],
};

const routes: Routes = {
  [`${base}/workspace`]: workspaceFixture({ script: SCRIPT }),
  [`${base}/settings`]: settingsFixture(),
  [`${base}/script/versions`]: scriptVersionsFixture(),
  [`${base}/script/checks`]: { findings: [], blocks_live: false },
  "/v1/kb/notes": { notes: [] },
  "/v1/kb/uploads": [],
  "/v1/agents": [],
  "/v1/me": noReply(),
  [`/v1/agents/${FIXTURE_AGENT_ID}/script`]: noReply(),
  [`PUT ${base}/script`]: workspaceFixture({ script: SCRIPT }),
};

const openStep = async (name: RegExp) => {
  const view = await renderClientPage(<CampaignWorkspace campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, routes);
  await openRows();
  fireEvent.click(await screen.findByRole("button", { name }));
  return view;
};

const savedStep = (calls: ApiCall[]) => {
  const put = calls.filter((c) => c.method === "PUT" && c.path === `${base}/script`);
  expect(put).toHaveLength(1);
  return (JSON.parse(put[0]?.body ?? "null") as { script: CallScript }).script.stages[0]!;
};

const box = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;

describe("a step's actions in the step panel", () => {
  it("shows every one, and saves the step without the one removed", async () => {
    const view = await openStep(/Says yes/);
    expect(ACTIONS.map((_, i) => box(`Action ${i + 1}`).value)).toEqual(ACTIONS.map((a) => a.action));
    fireEvent.click(screen.getByRole("button", { name: "Remove action 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    await waitFor(() => expect(view.calls.some((c) => c.method === "PUT")).toBe(true));
    expect(savedStep(view.calls).procedure).toEqual([ACTIONS[0], ACTIONS[2]]);
  });

  it("saves a changed one, one added and the rest as they were", async () => {
    const view = await openStep(/Says yes/);
    fireEvent.change(box("Action 2"), { target: { value: "Ask which day suits." } });
    fireEvent.click(screen.getByRole("button", { name: "Move action 3 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Add an action" }));
    fireEvent.change(box("Action 4"), { target: { value: "Read it back." } });
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    await waitFor(() => expect(view.calls.some((c) => c.method === "PUT")).toBe(true));
    expect(savedStep(view.calls).procedure?.map((a) => a.action)).toEqual([
      "Ask what they need.",
      "Ask who it is for.",
      "Ask which day suits.",
      "Read it back.",
    ]);
  });

  it("shows a step that only talks no empty list, only the way to add one", async () => {
    await openStep(/Says goodbye/);
    expect(screen.queryByText("Its actions, in order")).toBeNull();
    expect(screen.queryByRole("textbox", { name: /^Action/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add an action" }));
    expect(box("Action 1").value).toBe("");
  });

  it("opens on an action that was left empty, and says what to do", async () => {
    const view = await openStep(/Says goodbye/);
    fireEvent.click(screen.getByRole("button", { name: "Add an action" }));
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    expect(screen.getAllByText("Say what is done here, or remove this action.").length).toBeGreaterThan(0);
    expect(box("Action 1").getAttribute("aria-invalid")).toBe("true");
    expect(view.calls.some((c) => c.method === "PUT")).toBe(false);
  });
});

// One without a word list of its own beside the three most calls are in.
describe.each([
  ["te-IN", "Telugu"],
  ["hi-IN", "Hindi"],
  ["en-IN", "English"],
  ["ta-IN", "Tamil"],
])("a step panel in %s", (tag, name) => {
  const line = `${endonym(tag) ?? name} 3 BHK?`;
  const script: CallScript = {
    ...SCRIPT,
    stages: [
      stage({
        scripts: { [tag]: line },
        examples: { [tag]: { turns: [line, line, line], confused: line, stuck: "", busy: "" } },
        procedure: [{ action: line, wait_for: "" }],
      }),
      stage({ id: "talk", name: "Only talks", step: 2, procedure: [], examples: { [tag]: { turns: [line, line, line], confused: "", stuck: "", busy: "" } } }),
    ],
  };
  const open = async (step: RegExp) => {
    const view = await renderClientPage(<CampaignWorkspace campaignId={FIXTURE_CAMPAIGN_ID} canWrite />, {
      ...routes,
      [`${base}/workspace`]: workspaceFixture({ script }),
      [`${base}/settings`]: settingsFixture({ defaults: { language_primary: tag as "te-IN", languages_extra: [] } }),
    });
    await openRows();
    fireEvent.click(await screen.findByRole("button", { name: step }));
    await screen.findByLabelText(new RegExp(`^Script in ${name}`));
    return view;
  };

  it("holds the action and the lines in its own letters, and names no other language", async () => {
    const view = await open(/Says yes/);
    expect(box("Action 1").value).toBe(line);
    expect(box("Way 1").value).toBe(line);
    const others = ["Telugu", "Hindi", "Tamil"].filter((other) => other !== name);
    const panel = screen.getByRole("radiogroup", { name: "Part of this reply" }).parentElement!;
    expect(panel.contains(box("Action 1"))).toBe(true);
    for (const other of others) expect(panel.textContent).not.toContain(other);
    fireEvent.click(screen.getByRole("button", { name: "Remove action 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Save flow" }));
    await waitFor(() => expect(view.calls.some((c) => c.method === "PUT")).toBe(true));
    const saved = savedStep(view.calls);
    expect(saved.procedure).toEqual([]);
    expect(saved.examples?.[tag]?.turns).toEqual([line, line, line]);
  });

  it("names the three moments of a step that only talks", async () => {
    await open(/Only talks/);
    for (const moment of ["To bring it up", "To bring it up from what they said", "To answer them"]) {
      expect(box(moment).value).toBe(line);
    }
  });
});

describe("the list itself", () => {
  const list = (over: Partial<Parameters<typeof StepActions>[0]> = {}) =>
    render(<StepActions idBase="t" stageId="need" actions={ACTIONS} limits={DEFAULT_LIMITS} issues={[]} onChange={vi.fn()} {...over} />);

  it("is read, not changed, by somebody who may not write", () => {
    list({ readOnly: true });
    expect(box("Action 1").readOnly).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is nothing for them in a step with none", () => {
    const { container } = list({ readOnly: true, actions: [] });
    expect(container.innerHTML).toBe("");
  });

  it("puts a check's warning under the action it is about", () => {
    list({ warnings: [{ path: "stages.need.procedure.1.action", message: "Asks for two things.", text: ACTIONS[1]!.action }] });
    const second = box("Action 2").closest("li")!;
    expect(within(second).getByText("Asks for two things.")).toBeTruthy();
    expect(screen.getAllByText("Asks for two things.")).toHaveLength(1);
  });

  it("stops offering more at the most a step can hold", () => {
    list({ actions: Array.from({ length: DEFAULT_LIMITS.maxProcedureSteps }, (_, i) => ({ action: `Do ${i}.`, wait_for: "" })) });
    expect(screen.queryByRole("button", { name: "Add an action" })).toBeNull();
    expect(screen.getByText("15 is the most.")).toBeTruthy();
  });

  it("moves one and keeps the rest in order", () => {
    expect(moveAction(ACTIONS, 2, 0)).toEqual([ACTIONS[2], ACTIONS[0], ACTIONS[1]]);
    expect(moveAction(ACTIONS, 0, 9)).toEqual(ACTIONS);
  });

  it("passes axe", async () => {
    const { container } = list();
    await expectNoA11yViolations(container, "a step's actions");
  });
});

describe("a step's actions on Pip's draft", () => {
  it("can be removed before the draft is kept", () => {
    const onApply = vi.fn();
    const proposal = { ...SCRIPT, stages: [stage({ instruction: "Find out what they need today." }), SCRIPT.stages[1]!] };
    render(<ProposalReview current={SCRIPT} proposal={proposal} languages={[{ tag: "te-IN", name: "Telugu" }]} onApply={onApply} onDiscard={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Says yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove action 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Done with Says yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Use it in my script" }));
    const kept = (onApply.mock.calls[0]?.[0] as CallScript).stages[0];
    expect(kept?.procedure).toEqual(ACTIONS.slice(1));
  });
});
