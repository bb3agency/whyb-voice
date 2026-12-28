/**
 * What the panel offers under an answer that is in (D-1318): it follows from the answer, is never
 * something already asked, waits while a decision is open, and leaves with the next question.
 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NextSteps } from "../src/components/copilot/NextSteps";
import { nextSteps } from "../src/lib/copilot/nextSteps";
import type { CopilotCheckFix, CopilotProposal, CopilotStep, CopilotSurface } from "../src/lib/copilot/types";
import type { CopilotConversation } from "../src/lib/copilot/useCopilotConversation";
import { expectNoA11yViolations } from "./a11y";

const ask = (label: string): CopilotCheckFix => ({ label, ask: label });
const CAMPAIGNS: CopilotCheckFix = {
  label: "Open Campaigns",
  screen: "Campaigns",
  route: "/c/{slug}/campaigns",
  where: "Campaigns, in the left sidebar",
};

const step = (tool: string, next: CopilotCheckFix[] | null, status: CopilotStep["status"] = "done"): CopilotStep => ({
  id: tool,
  tool,
  status,
  args: "",
  next,
});

const HELP = step("help_lookup", [CAMPAIGNS, ask("How do I test a campaign?"), ask("How do I pause a campaign?")]);

const labels = (steps: CopilotStep[], asked: string[] = [], route = "/c/{slug}/leads") =>
  nextSteps({ steps, asked, route }).map((one) => one.label);

describe("what is offered next", () => {
  it("puts the questions first and one screen last", () => {
    expect(labels([HELP])).toEqual(["How do I test a campaign?", "How do I pause a campaign?", "Open Campaigns"]);
  });

  it("never offers what was asked, however it was typed", () => {
    expect(labels([HELP], ["how do i test a campaign"])).toEqual(["How do I pause a campaign?", "Open Campaigns"]);
  });

  it("does not offer to open the screen the person is on, or a page inside it", () => {
    expect(labels([HELP], [], "/c/acme/campaigns")).not.toContain("Open Campaigns");
    expect(labels([HELP], [], "/c/acme/campaigns/42")).not.toContain("Open Campaigns");
  });

  it("offers three at most, from the last lookup first, and one screen", () => {
    const calls = step("calls_recent", [ask("Which of these need a person?"), { ...CAMPAIGNS, label: "Open Calls", route: "/c/{slug}/calls" }]);
    expect(labels([HELP, calls])).toEqual(["Which of these need a person?", "How do I test a campaign?", "Open Calls"]);
  });

  it("offers nothing from a lookup that did not finish", () => {
    expect(labels([step("help_lookup", HELP.next ?? null, "failed")])).toEqual([]);
  });

  it("follows an answer about the screen with the screen's own questions, and a screen without any with nothing", () => {
    expect(labels([], ["Which campaign is running?"], "/c/{slug}/campaigns")).toEqual(["Why can't my campaign launch?"]);
    expect(labels([], [], "/c/{slug}/agreements")).toEqual([]);
  });
});

const SURFACE: CopilotSurface = {
  route: "/c/{slug}/leads",
  title: "Leads",
  realm: "client",
  fields: [],
  apply: () => undefined,
};

function talk(over: Partial<CopilotConversation> = {}): CopilotConversation {
  const base: Partial<CopilotConversation> = {
    turns: [
      { role: "user", content: "How do I start a campaign?", wire: "" },
      { role: "assistant", content: "Press Start campaign.", wire: "", fresh: "here" },
    ],
    steps: [HELP],
    asking: false,
    answeringElsewhere: false,
    error: null,
    navigation: null,
    proposal: null,
    batch: null,
    ...over,
  };
  return base as CopilotConversation;
}

const PROPOSAL = { token: "t1", tool: "campaign_launch" } as CopilotProposal;

function row(
  conversation: CopilotConversation,
  { waiting = false, surface = SURFACE, onAsk = vi.fn(), onNavigate = vi.fn() } = {},
) {
  return (
    <NextSteps
      conversation={conversation}
      surface={surface}
      waiting={waiting}
      disabled={false}
      onAsk={onAsk}
      onNavigate={onNavigate}
    />
  );
}

const shown = () => screen.queryByRole("list", { name: "What to ask next" });

describe("the row under the answer", () => {
  it("asks the question that is tapped", async () => {
    const onAsk = vi.fn();
    const { container } = render(row(talk(), { onAsk }));
    fireEvent.click(screen.getByRole("button", { name: "How do I pause a campaign?" }));
    expect(onAsk).toHaveBeenCalledWith("How do I pause a campaign?");
    await expectNoA11yViolations(container, "NextSteps");
  });

  it("opens the screen", () => {
    const onNavigate = vi.fn();
    render(row(talk(), { onNavigate }));
    fireEvent.click(screen.getByRole("button", { name: "Open Campaigns" }));
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ route: "/c/{slug}/campaigns", screen: "Campaigns" }));
  });

  it("asks before leaving typed work behind", () => {
    const onNavigate = vi.fn();
    render(row(talk(), { onNavigate, surface: { ...SURFACE, unsaved: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Open Campaigns" }));
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Open Campaigns" }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["while Pip is answering", talk({ asking: true }), false],
    ["while a change waits for Confirm", talk({ proposal: PROPOSAL }), true],
    ["when the answer failed", talk({ error: new Error("x") }), false],
    ["while a screen is opening", talk({ navigation: { route: "/c/{slug}/leads", screen: "Leads", where: "" } as CopilotConversation["navigation"] }), false],
    ["for a conversation that was already there", talk({ turns: [{ role: "assistant", content: "Hello", wire: "" }] }), false],
  ])("is not there %s", (_when, conversation, waiting) => {
    render(row(conversation, { waiting }));
    expect(shown()).toBeNull();
  });

  it("offers nothing that follows from a change the person put away", () => {
    const launch = step("campaign_launch", [ask("When will it finish?")]);
    const { rerender } = render(row(talk({ steps: [launch], proposal: PROPOSAL }), { waiting: true }));
    expect(shown()).toBeNull();
    // Confirmed: the card stays and no longer waits.
    rerender(row(talk({ steps: [launch], proposal: PROPOSAL })));
    expect(screen.getByRole("button", { name: "When will it finish?" })).toBeTruthy();
    // Dismissed: the card is gone.
    rerender(row(talk({ steps: [launch] })));
    expect(screen.queryByRole("button", { name: "When will it finish?" })).toBeNull();
  });
});
