import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import FollowUpPage from "@/app/c/[slug]/follow-ups/[followUpId]/page";
import FollowUpsPage from "@/app/c/[slug]/follow-ups/page";
import { newFollowUpPrompt } from "@/app/c/[slug]/follow-ups/Starters";
import { resultWords, stepLines } from "@/app/c/[slug]/follow-ups/followUpCopy";
import type { BulkSelection } from "@/app/c/[slug]/leads/BulkActionBar";
import {
  StartFollowUp,
  StartedNotice,
  startableByHand,
  type StartedFollowUp,
} from "@/app/c/[slug]/leads/StartFollowUp";
import { ToastProvider } from "@/components/arc/toast";
import type { Me } from "@/lib/api/client";
import type {
  FollowUpListOut,
  FollowUpOut,
  FollowUpResultsOut,
  FollowUpRunsOut,
  FollowUpSettings,
  FollowUpStartersOut,
  FollowUpStep,
} from "@/lib/api/followUps";
import type { WhatsAppTemplate } from "@/lib/api/whatsapp";
import { useAssistantRequests, type AssistantRequest } from "@/lib/copilot/launcher";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage } from "./harness";
import { askedFor } from "./fixtures/dates";

/**
 * Follow-ups (D-940): the list, the ready-made ones, one Follow-up's steps with their
 * small edits, publishing with problems, the leads in it and its results. Built against
 * the HTTP contract in docs/FOLLOW-UPS.md.
 */

function me(role: "owner" | "staff", permissions: string[]): Me {
  return {
    user_id: "u1",
    realm: "client",
    role,
    permissions,
    impersonating: false,
    withheld_acts: [],
    organization: { id: "o1", name: "Sri Clinic", slug: "acme", status: "active" },
  };
}

const OWNER = me("owner", ["leads:read", "leads:dispatch", "calls:place"]);
const STAFF = me("staff", ["leads:read", "leads:write"]);

const ID = "0192f0aa-7777-7000-8000-000000000001";
const PATH = `/v1/follow-ups/${ID}`;

const STEPS: FollowUpStep[] = [
  {
    id: "s1",
    kind: "call",
    summary: "Call with Riya, try 3 times, an hour apart",
    agent_id: "agent-1",
    wait_minutes: 0,
    wait_seconds: null,
    retries: 2,
    retry_minutes: 60,
    next: { answered: "s2", not_reached: "s5" },
  },
  { id: "s2", kind: "decide", summary: "How did the call go?", on: { interested: "s3", not_interested: null }, other: "s4" },
  { id: "s3", kind: "assign", summary: "Give them to Kiran", user_id: "u2", next: null },
  { id: "s4", kind: "wait", summary: "Wait 1 day", days: 1, hours: null, minutes: null, until_field: null, at: null, offset_days: 0, next: null },
  {
    id: "s5",
    kind: "whatsapp",
    summary: "Send “we tried to reach you”",
    template_id: "t1",
    values: [{ source: "lead_name" }],
    next: { sent: null, not_sent: null },
  },
];

const SETTINGS: FollowUpSettings = {
  again: "never",
  goal: null,
  max_days: 14,
  starts_per_hour: null,
  stop_on_reply: true,
  stop_on_won_lost: true,
};

function followUp(overrides: Partial<FollowUpOut> = {}): FollowUpOut {
  return {
    id: ID,
    name: "Qualify new leads",
    status: "live",
    starter: "qualify_new_leads",
    trigger: { kind: "new_lead", source_ids: null },
    starts_when: "Somebody new is saved",
    settings: SETTINGS,
    rules: [],
    steps: STEPS,
    has_unpublished_changes: false,
    live_version: { number: 2, published_at: "2026-10-29T05:00:00Z" },
    counts: { running: 2, waiting: 3, done_30d: 10, goal_30d: 4 },
    problems: [],
    updated_at: "2026-10-30T05:00:00Z",
    day_limit: 30,
    ...overrides,
  };
}

const LIST: FollowUpListOut = {
  items: [
    {
      id: ID,
      name: "Qualify new leads",
      status: "live",
      starter: "qualify_new_leads",
      starts_when: "Somebody new is saved from any source",
      trigger: { kind: "new_lead", source_ids: null },
      has_unpublished_changes: false,
      counts: { running: 2, waiting: 3, done_30d: 10, goal_30d: 4 },
      updated_at: "2026-10-30T05:00:00Z",
    },
    {
      id: "0192f0aa-7777-7000-8000-000000000002",
      name: "Win back",
      status: "paused",
      starter: null,
      starts_when: "You start it for leads",
      trigger: { kind: "manual" },
      has_unpublished_changes: true,
      counts: { running: 0, waiting: 0, done_30d: 1, goal_30d: 0 },
      updated_at: "2026-10-30T05:00:00Z",
    },
  ],
};

const STARTERS: FollowUpStartersOut = {
  items: [
    {
      key: "qualify_new_leads",
      name: "Qualify new leads",
      description: "Call each new lead and pass the interested ones on.",
      starts_when: "Somebody new is saved",
      trigger: { kind: "new_lead", source_ids: null },
      steps: STEPS,
      settings: SETTINGS,
      available: true,
      needs: [],
    },
    {
      key: "missed_call_callback",
      name: "Call back missed calls",
      description: "Ring back anyone whose call you missed.",
      starts_when: "An incoming call is missed",
      trigger: { kind: "call_ended", agent_ids: null, calls: "inbound", outcomes: ["missed"] },
      steps: [STEPS[3]],
      settings: SETTINGS,
      available: true,
      needs: [],
    },
    {
      key: "appointment_reminder",
      name: "Visit reminder",
      description: "Message the lead the day before their visit.",
      starts_when: "1 day before the lead's visit date",
      trigger: { kind: "lead_date", field: "visit_date", offset_days: -1, at: "10:00" },
      steps: [STEPS[4]],
      settings: SETTINGS,
      available: false,
      needs: ["whatsapp_template"],
    },
  ],
};

const TEMPLATES: WhatsAppTemplate[] = [
  {
    id: "t1",
    account_id: "wa1",
    body: "We tried to reach you.",
    category: "UTILITY",
    header: null,
    footer: null,
    button: null,
    previous: null,
    edit_from: null,
    category_changed_to: null,
    decided_at: "2026-10-01T05:00:00Z",
    language: "en",
    name: "tried_to_reach",
    origin: "client",
    purpose: null,
    rejection_code: null,
    status: "approved",
    submitted_at: "2026-10-01T04:00:00Z",
    variables: [],
  },
  {
    id: "t2",
    account_id: "wa1",
    body: "Your visit is tomorrow.",
    category: "UTILITY",
    header: null,
    footer: null,
    button: null,
    previous: null,
    edit_from: null,
    category_changed_to: null,
    decided_at: "2026-10-01T05:00:00Z",
    language: "en",
    name: "visit_reminder",
    origin: "client",
    purpose: null,
    rejection_code: null,
    status: "approved",
    submitted_at: "2026-10-01T04:00:00Z",
    variables: [],
  },
];

function detail(routes: Record<string, unknown>, client?: QueryClient) {
  return renderClientPage(
    <ToastProvider>
      <FollowUpPage params={Promise.resolve({ slug: "acme", followUpId: ID })} />
    </ToastProvider>,
    { "/v1/me": OWNER, [PATH]: followUp(), ...routes },
    "acme",
    client,
  );
}

describe("the step tree", () => {
  it("indents a decision's branches under their outcome and keeps single exits flat", () => {
    const lines = stepLines(STEPS);
    expect(lines.map((line) => [line.type, line.type === "end" ? null : line.step.id, line.depth, line.branch])).toEqual([
      ["step", "s1", 0, null],
      ["step", "s2", 1, "Answered"],
      ["step", "s3", 2, "Interested"],
      ["end", null, 2, "Not interested"],
      ["step", "s4", 2, "Anything else"],
      ["step", "s5", 1, "Not reached"],
    ]);
  });

  it("never hides a step nothing points at, and points back to one already drawn", () => {
    const lines = stepLines([
      { id: "a", kind: "wait", summary: "Wait", minutes: 5, offset_days: 0, next: "b" },
      { id: "b", kind: "end", summary: "End", goal: false },
      {
        id: "c",
        kind: "call",
        summary: "Lonely call",
        agent_id: null,
        wait_minutes: 0,
        retries: 0,
        retry_minutes: 10,
        // `not_reached` left out: the server's default, which is where the lead stops.
        next: { answered: "b" },
      },
    ]);
    expect(lines.map((line) => `${line.type}:${line.type === "end" ? line.branch : line.step.id}`)).toEqual([
      "step:a",
      "step:b",
      "step:c",
      "goto:b",
      "end:Not reached",
    ]);
  });

  it("names what each step came to in the runner's own codes", () => {
    // `blocked:closed` is the account's calling hours having no opening, not a closed lead.
    expect(resultWords("blocked:closed")).toBe("No calling hours open");
    expect(resultWords("held_for_release")).toBe("Waiting for you to release it");
    expect(resultWords("rebooked")).toBe("Call booked again");
    // The codes the WhatsApp and action steps really write, never shown as codes.
    expect(resultWords("not_sent:whatsapp_recipient_not_opted_in")).toBe(
      "Not sent: they have not agreed to WhatsApp",
    );
    expect(resultWords("not_sent:whatsapp_http_400")).toBe("Not sent");
    expect(resultWords("failed:http_500")).toBe("Did not work");
    expect(resultWords("skipped:lead_assignee_unknown")).toBe("Skipped");
    expect(resultWords("refused:engine_rejected")).toBe("Call not allowed");
    expect(resultWords("do_not_call")).toBe("On do-not-call");
    expect(resultWords("replied")).toBe("They replied on WhatsApp");
    expect(resultWords("lead_won")).toBe("Marked won");
    expect(resultWords("max_days")).toBe("Ran out of days");
    expect(resultWords("stopped_by_client")).toBe("Stopped by you");
    expect(resultWords("delivery")).toBe("Started: somebody new");
    expect(resultWords("manual")).toBe("Started by hand");
  });

  it("says every code the runner records in words, never as the code", () => {
    // Every result `follow_ups/runner.py` records that the table above did not name.
    expect(resultWords("already_told")).toBe("Team already told");
    expect(resultWords("date_passed")).toBe("That date has passed");
    expect(resultWords("no_date")).toBe("No date on file");
    expect(resultWords("failed:action_off")).toBe("The action is switched off");
    expect(resultWords("failed:unconfirmed")).toBe("Not repeated: it may already be done");
    expect(resultWords("not_sent:no_call")).toBe("Not sent: no call yet");
    expect(resultWords("not_sent:no_address")).toBe("Not sent: nobody to tell");
    expect(resultWords("not_sent:no_lead")).toBe("Not sent: nobody saved yet");
    expect(resultWords("skipped:no_lead")).toBe("Skipped: nobody saved yet");
    // A refusal names a compliance rule; the owner reads that the call was not allowed.
    expect(resultWords("blocked:no_consent_record")).toBe("Call not allowed");
    expect(resultWords("blocked:trial_ended")).toBe("Call not allowed");
  });
});

describe("the Follow-ups list", () => {
  it("lists each one with what starts it, its state and its counts, and is accessible", async () => {
    const { container } = await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": LIST,
      "/v1/follow-ups/starters": STARTERS,
    });
    const table = await screen.findByRole("table", { name: "Your Follow-ups" });
    const first = within(table).getByRole("link", { name: "Qualify new leads" }).closest("tr");
    // The server's own line, not one this screen composes.
    expect(first?.textContent).toContain("Somebody new is saved from any source");
    expect(first?.textContent).toContain("On");
    expect(first?.textContent).toContain("5");
    const second = within(table).getByRole("link", { name: "Win back" }).closest("tr");
    expect(second?.textContent).toContain("Paused");
    expect(second?.textContent).toContain("Changes not published");
    await expectNoA11yViolations(container, "follow-ups-list");
  });

  it("says so when there are none, and only from a list the server sent", async () => {
    await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": { items: [] },
      "/v1/follow-ups/starters": STARTERS,
    });
    expect(await screen.findByText("No Follow-ups yet.")).toBeTruthy();
  });

  it("does not claim none on a failed read", async () => {
    await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": problem(500, { title: "Down", detail: "We could not load that." }),
      "/v1/follow-ups/starters": STARTERS,
    });
    expect(await screen.findByText(/Your Follow-ups did not load/)).toBeTruthy();
    expect(screen.queryByText("No Follow-ups yet.")).toBeNull();
  });

  it("opens Pip with the request written, and sends nothing", async () => {
    const asked: AssistantRequest[] = [];
    function Listener() {
      useAssistantRequests((request) => asked.push(request));
      return null;
    }
    render(<Listener />);
    const { calls } = await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": LIST,
      "/v1/follow-ups/starters": STARTERS,
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Follow-up" }));
    expect(asked).toEqual([{ prompt: newFollowUpPrompt("a lead") }]);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("offers the ready-made ones the account does not have, and makes a draft from one", async () => {
    const { calls } = await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": LIST,
      "/v1/follow-ups/starters": STARTERS,
      "POST /v1/follow-ups": followUp({ id: "new-1", status: "draft", live_version: null }),
    });
    const starter = await screen.findByRole("button", { name: "Use ready-made: Call back missed calls" });
    // Already made from this starter, so not offered twice.
    expect(screen.queryByRole("button", { name: "Use ready-made: Qualify new leads" })).toBeNull();
    await act(async () => {
      fireEvent.click(starter);
    });
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(sent.starter).toBe("missed_call_callback");
    expect(sent.name).toBe("Call back missed calls");
    expect(sent.trigger.kind).toBe("call_ended");
    // The server refuses a step that carries its display line back.
    expect(sent.steps.length).toBeGreaterThan(0);
    expect(sent.steps.some((step: Record<string, unknown>) => "summary" in step)).toBe(false);
    // Made, and the page is moving to it: a second press must not make a second draft.
    await waitFor(() => expect(starter.getAttribute("aria-disabled")).toBe("true"));
    await act(async () => {
      fireEvent.click(starter);
    });
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("offers a ready-made one the account cannot use yet only as the fix for what it needs", async () => {
    const { calls } = await renderClientPage(<FollowUpsPage />, {
      "/v1/me": OWNER,
      "/v1/follow-ups": LIST,
      "/v1/follow-ups/starters": STARTERS,
    });
    expect(await screen.findByText("Visit reminder")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use ready-made: Visit reminder" })).toBeNull();
    const fix = screen.getByRole("link", { name: "Connect WhatsApp" });
    expect(fix.getAttribute("href")).toBe("/c/acme/integrations#whatsapp");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("shows a role without leads:dispatch no button that would be refused", async () => {
    const { calls } = await renderClientPage(<FollowUpsPage />, {
      "/v1/me": STAFF,
      "/v1/follow-ups": LIST,
    });
    expect(await screen.findByRole("table", { name: "Your Follow-ups" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New Follow-up" })).toBeNull();
    expect(screen.queryByText("Ready-made")).toBeNull();
    expect(calls.some((call) => call.path === "/v1/follow-ups/starters")).toBe(false);
  });
});

describe("one Follow-up's steps", () => {
  it("says which calls start it, and where it does not go on as usual", async () => {
    await detail({
      [`/v1/follow-ups/${ID}`]: followUp({
        starts_when: "A call to the chosen inbound line is missed",
        rules: ["It goes on when they reply", "At most 20 start in an hour"],
      }),
    });
    expect(await screen.findByText("Starts when: A call to the chosen inbound line is missed")).toBeTruthy();
    expect(screen.getByText("It goes on when they reply")).toBeTruthy();
    expect(screen.getByText("At most 20 start in an hour")).toBeTruthy();
  });

  it("draws branches under their outcome, one line per step, and is accessible", async () => {
    const { container } = await detail({});
    expect(await screen.findByRole("heading", { level: 1, name: "Qualify new leads" })).toBeTruthy();
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(steps.textContent).toContain("Call with Riya, try 3 times, an hour apart");
    expect(steps.textContent).toContain("If “Interested”");
    expect(steps.textContent).toContain("If anything else");
    expect(steps.textContent).toContain("Stops here");
    // No Publish while nothing differs from what runs.
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    await expectNoA11yViolations(container, "follow-up-detail");
  });

  it("changes a wait through PATCH with step_edits", async () => {
    const { calls } = await detail({
      [`PATCH ${PATH}`]: followUp({ has_unpublished_changes: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Wait 1 day" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change the wait" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the wait" });
    fireEvent.change(within(dialog).getByLabelText("Wait"), { target: { value: "2" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}")).toEqual({
      step_edits: [{ step_id: "s4", remove: false, wait: { days: 2 } }],
      expected_updated_at: "2026-10-30T05:00:00Z",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("takes a wait typed in Telugu digits", async () => {
    const { calls } = await detail({
      [`PATCH ${PATH}`]: followUp({ has_unpublished_changes: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Wait 1 day" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change the wait" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the wait" });
    // U+0C68 is the Telugu digit two.
    fireEvent.change(within(dialog).getByLabelText("Wait"), { target: { value: String.fromCodePoint(0x0c68) } });
    expect(within(dialog).queryByText("Enter a whole number.")).toBeNull();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}")).toEqual({
      step_edits: [{ step_id: "s4", remove: false, wait: { days: 2 } }],
      expected_updated_at: "2026-10-30T05:00:00Z",
    });
  });

  it("changes a WhatsApp step's message to another approved one", async () => {
    const { calls } = await detail({
      "/v1/whatsapp/templates": TEMPLATES,
      [`PATCH ${PATH}`]: followUp({ has_unpublished_changes: true }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Send “we tried to reach you”" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change the message" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the message" });
    fireEvent.change(await within(dialog).findByLabelText("Message"), { target: { value: "t2" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}")).toEqual({
      step_edits: [{ step_id: "s5", remove: false, template_id: "t2" }],
      expected_updated_at: "2026-10-30T05:00:00Z",
    });
  });

  it("asks for a message when the step's own is no longer approved, rather than closing as if saved", async () => {
    const { calls } = await detail({ "/v1/whatsapp/templates": TEMPLATES.filter((each) => each.id !== "t1") });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Send “we tried to reach you”" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change the message" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the message" });
    await within(dialog).findByLabelText("Message");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose a message.")).toBeTruthy();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("offers a way to an agent that calls, when there is none to choose", async () => {
    await detail({
      "/v1/agents": [],
      [PATH]: followUp({ status: "draft", has_unpublished_changes: true, problems: [{ step_id: "s1", code: "agent_unknown", message: "Choose an agent of this account." }] }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Choose an agent of this account\./ }));
    const dialog = await screen.findByRole("dialog", { name: "Change who calls" });
    expect((await within(dialog).findByRole("link", { name: "Set one up" })).getAttribute("href")).toBe("/c/acme/agents");
  });

  it("removes a step at once and sends the removal", async () => {
    const without = followUp({ steps: STEPS.filter((step) => step.id !== "s3"), has_unpublished_changes: true });
    let removed = false;
    const { calls } = await detail({
      [`GET ${PATH}`]: () => (removed ? without : followUp()),
      [`PATCH ${PATH}`]: () => {
        removed = true;
        return without;
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Give them to Kiran" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove this step" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    });
    await waitFor(() => expect(screen.queryByText("Give them to Kiran")).toBeNull());
    expect(JSON.parse(calls.find((call) => call.method === "PATCH")?.body ?? "{}")).toEqual({
      step_edits: [{ step_id: "s3", remove: true }],
      expected_updated_at: "2026-10-30T05:00:00Z",
    });
  });

  it("puts a removed step back with Undo, as the whole draft it was in", async () => {
    const without = followUp({
      steps: STEPS.filter((step) => step.id !== "s3"),
      has_unpublished_changes: true,
      updated_at: "2026-10-28T09:00:00Z",
    });
    let removed = false;
    const { calls } = await detail({
      [`GET ${PATH}`]: () => (removed ? without : followUp()),
      [`PATCH ${PATH}`]: () => {
        removed = true;
        return without;
      },
      [`PUT ${PATH}/draft`]: () => {
        removed = false;
        return followUp();
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Give them to Kiran" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove this step" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Give them to Kiran")).toBeTruthy();
    const body = JSON.parse(calls.find((call) => call.method === "PUT")?.body ?? "{}") as {
      steps: { id: string; summary?: string }[];
      expected_updated_at: string;
    };
    expect(body.expected_updated_at).toBe(without.updated_at);
    expect(body.steps.map((step) => step.id)).toEqual(STEPS.map((step) => step.id));
    expect(body.steps.some((step) => "summary" in step)).toBe(false);
  });

  const CHANGED = {
    type: "https://whybvoice.com/problems/follow_up_changed",
    title: "This follow-up changed",
    status: 409,
    kind: "conflict",
    detail: "Someone changed this follow-up since you opened it, so it was not saved.",
  };

  it("leaves the draft alone when Undo meets somebody's later change", async () => {
    const without = followUp({ steps: STEPS.filter((step) => step.id !== "s3"), updated_at: "2026-10-28T09:00:00Z" });
    let removed = false;
    await detail({
      [`GET ${PATH}`]: () => (removed ? without : followUp()),
      [`PATCH ${PATH}`]: () => {
        removed = true;
        return without;
      },
      [`PUT ${PATH}/draft`]: problem(409, CHANGED),
    });
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Give them to Kiran" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove this step" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("A colleague changed this first")).toBeTruthy();
    expect(screen.queryByText("Could not put it back")).toBeNull();
  });

  /** Opens the wait of step s4, types 3, and lets somebody else save before Save is pressed. */
  async function lateSave(theirs: FollowUpOut) {
    let now = followUp();
    let refused = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { calls } = await detail(
      {
        [`GET ${PATH}`]: () => now,
        [`PATCH ${PATH}`]: () => {
          if (refused) return theirs;
          refused = true;
          return problem(409, CHANGED);
        },
      },
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: "More actions for Wait 1 day" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change the wait" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the wait" });
    fireEvent.change(within(dialog).getByLabelText("Wait"), { target: { value: "3" } });
    now = theirs;
    await act(() => client.invalidateQueries({ queryKey: ["follow-ups"] }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/Someone changed this follow-up since you opened it/)).toBeTruthy();
    const patches = () => calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body ?? "{}"));
    expect(patches()[0].expected_updated_at).toBe("2026-10-30T05:00:00Z");
    fireEvent.click(within(dialog).getByRole("button", { name: "Load the latest" }));
    return { dialog, patches };
  }

  it("keeps what was typed when a colleague saved first, and saves it onto their version", async () => {
    const { dialog, patches } = await lateSave(followUp({ name: "Renamed", updated_at: "2026-10-30T06:00:00Z" }));
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: "Load the latest" })).toBeNull());
    expect((within(dialog).getByLabelText("Wait") as HTMLInputElement).value).toBe("3");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]).toEqual({
      step_edits: [{ step_id: "s4", remove: false, wait: { days: 3 } }],
      expected_updated_at: "2026-10-30T06:00:00Z",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes the change when the colleague took that step out", async () => {
    await lateSave(followUp({ steps: STEPS.filter((step) => step.id !== "s4"), updated_at: "2026-10-30T06:00:00Z" }));
    expect(await screen.findByText("A colleague changed this first")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("publishing", () => {
  it("lists the problems as buttons that open their step, and sends the time it read", async () => {
    const draft = followUp({
      has_unpublished_changes: true,
      problems: [{ step_id: "s5", code: "template_not_approved", message: "This message is not approved yet." }],
    });
    const { calls } = await detail({
      [PATH]: draft,
      "/v1/whatsapp/templates": TEMPLATES,
      [`POST ${PATH}/publish`]: problem(422, {
        type: "https://whybvoice.com/problems/follow_up_invalid",
        title: "Fix first",
        detail: "This Follow-up has problems.",
      }),
    });
    const fix = await screen.findByRole("button", { name: /This message is not approved yet\./ });
    fireEvent.click(fix);
    // The editor that puts it right, not only the row: on a phone the page moved and nothing said why.
    const editor = await screen.findByRole("dialog", { name: "Change the message" });
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(document.activeElement?.id).toBe("follow-up-step-s5"),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    });
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/publish`)).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === `${PATH}/publish`)?.body ?? "{}")).toEqual({
      expected_updated_at: draft.updated_at,
    });
    // The problems are already listed; the 422's sentence is not repeated under them.
    expect(screen.queryByText("This Follow-up has problems.")).toBeNull();
  });
});

describe("the status controls", () => {
  it("confirms turning off before stopping every lead in it", async () => {
    const { calls } = await detail({ [`POST ${PATH}/turn-off`]: followUp({ status: "off" }) });
    fireEvent.click(await screen.findByRole("button", { name: "Switch off" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch off “Qualify new leads”?" });
    expect(dialog.textContent).toContain("It stops for everyone in it now.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Switch it off" }));
    });
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/turn-off`)).toBe(true));
  });

  it("shows a read-only role no button that would be refused", async () => {
    const { calls } = await detail({ "/v1/me": STAFF });
    expect(await screen.findByRole("heading", { level: 1, name: "Qualify new leads" })).toBeTruthy();
    for (const name of ["Pause", "Switch off", "Publish"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /More actions for/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Ask Pip to change it/ })).toBeNull();
    expect(calls.some((call) => call.method !== "GET")).toBe(false);
  });
});

describe("the leads in it", () => {
  const RUNS: FollowUpRunsOut = {
    items: [
      {
        id: "r1",
        lead_id: "lead-1",
        lead_name: "Anil Kumar",
        status: "waiting",
        // A step the published version had and the draft no longer does: the run's own
        // `step_summary` is the one that still names it.
        step_id: "s-old",
        step_summary: "Wait 2 days",
        attempt: 1,
        wake_at: "2026-10-31T04:30:00Z",
        last_result: "branch:call_back",
        started_at: "2026-10-29T06:00:00Z",
        ended_at: null,
        end_reason: null,
        goal_reached: false,
      },
      {
        id: "r2",
        lead_id: "lead-2",
        lead_name: "Lakshmi",
        status: "done",
        step_id: "s3",
        step_summary: "Give them to Kiran",
        attempt: 1,
        wake_at: null,
        last_result: "answered",
        started_at: "2026-10-28T06:00:00Z",
        ended_at: "2026-10-28T07:00:00Z",
        end_reason: "goal",
        goal_reached: true,
      },
    ],
    next_cursor: null,
  };

  it("lists each lead with where they are and stops one after confirming", async () => {
    const { calls } = await detail({
      [`${PATH}/runs`]: RUNS,
      [`POST ${PATH}/runs/r1/stop`]: { ...RUNS.items[0], status: "stopped" },
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Leads" }));
    const table = await screen.findByRole("table", { name: "Leads in this Follow-up" });
    const anil = within(table).getByRole("link", { name: "Anil Kumar" });
    expect(anil.getAttribute("href")).toBe("/c/acme/leads/lead-1");
    expect(anil.closest("tr")?.textContent).toContain("Wait 2 days");
    expect(anil.closest("tr")?.textContent).toContain("Next:");
    expect(anil.closest("tr")?.textContent).toContain("Went: Call back");
    expect(within(table).getByRole("link", { name: "Lakshmi" }).closest("tr")?.textContent).toContain("Reached goal");
    // Only a lead still in it can be stopped.
    expect(within(table).queryByRole("button", { name: "Stop for Lakshmi" })).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Stop for Anil Kumar" }));
    const dialog = await screen.findByRole("dialog", { name: "Stop for Anil Kumar?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Stop it" }));
    });
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/runs/r1/stop`)).toBe(true));
  });

  it("shows every step one lead took, with its result, its time and its call", async () => {
    await detail({
      [`${PATH}/runs`]: RUNS,
      [`${PATH}/runs/r2`]: {
        ...RUNS.items[1],
        events: [
          { step_id: STEPS[0]!.id, kind: "start", result: "manual", at: "2026-10-28T06:00:00Z", call_id: null },
          { step_id: STEPS[0]!.id, kind: "call", result: "answered", at: "2026-10-28T06:05:00Z", call_id: "call-9" },
          { step_id: "gone", kind: "end", result: "end", at: "2026-10-28T07:00:00Z", call_id: null },
        ],
      },
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Leads" }));
    fireEvent.click(await screen.findByRole("button", { name: "See the steps of Lakshmi" }));
    const drawer = await screen.findByRole("dialog", { name: "Steps of Lakshmi" });
    const steps = await within(drawer).findAllByRole("listitem");
    expect(steps.map((step) => step.querySelector("p")?.textContent)).toEqual(["Started by hand", "Answered", "Finished"]);
    expect(steps[1]!.textContent).toContain(STEPS[0]!.summary);
    expect(within(steps[1]!).getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/c/acme/calls/call-9");
    expect(within(steps[2]!).queryByRole("link")).toBeNull();
  });

  it("calls a lead with no name on file unnamed, not still being added", async () => {
    await detail({
      [`${PATH}/runs`]: {
        items: [
          { ...RUNS.items[0], id: "r3", lead_id: "lead-3", lead_name: null },
          { ...RUNS.items[0], id: "r4", lead_id: null, lead_name: null },
        ],
        next_cursor: null,
      },
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Leads" }));
    const table = await screen.findByRole("table", { name: "Leads in this Follow-up" });
    expect(within(table).getByRole("link", { name: "No name yet" }).getAttribute("href")).toBe("/c/acme/leads/lead-3");
    expect(within(table).getAllByText("Being added")).toHaveLength(1);
  });

  it("pages with the server's cursor", async () => {
    const { calls } = await detail({
      [`${PATH}/runs`]: { ...RUNS, next_cursor: "c2" },
      [`${PATH}/runs?cursor=c2`]: { items: [], next_cursor: null },
    });
    fireEvent.click(await screen.findByRole("tab", { name: "Leads" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    });
    await waitFor(() => expect(calls.some((call) => call.path === `${PATH}/runs?cursor=c2`)).toBe(true));
  });
});

describe("the results", () => {
  const RESULTS: FollowUpResultsOut = {
    days: 30,
    started: 40,
    finished: 31,
    goal_reached: 12,
    steps: [
      { step_id: "s1", reached: 40, exits: { answered: 28, not_reached: 12 } },
      { step_id: "s2", reached: 28, exits: { interested: 12, other: 16 } },
    ],
  };

  it("shows the totals and each step's count and exits in a table", async () => {
    await detail({ [`${PATH}/results?${askedFor(30)}`]: RESULTS });
    fireEvent.click(await screen.findByRole("tab", { name: "Results" }));
    const table = await screen.findByRole("table", { name: /^Each step, / });
    expect(screen.getAllByText("Started")[0].closest("div")?.textContent).toContain("40");
    const call = within(table).getByText("Call with Riya, try 3 times, an hour apart").closest("tr");
    expect(call?.textContent).toContain("40");
    expect(call?.textContent).toContain("Answered 28");
    expect(call?.textContent).toContain("Not reached 12");
  });
});

describe("starting a Follow-up for picked leads", () => {
  const MANUAL_ID = "0192f0aa-7777-7000-8000-000000000009";
  const STARTABLE: FollowUpListOut = {
    items: [
      ...LIST.items,
      {
        id: MANUAL_ID,
        name: "Payment reminder",
        status: "live",
        starter: null,
        starts_when: "You start it for leads",
        trigger: { kind: "manual" },
        has_unpublished_changes: false,
        counts: { running: 0, waiting: 0, done_30d: 0, goal_30d: 0 },
        updated_at: "2026-10-30T05:00:00Z",
      },
    ],
  };

  function view(selection: BulkSelection, routes: Record<string, unknown>, filteredTotal = 3) {
    /** The screen keeps the answer beside the bar, because the bar goes once the ticks are spent. */
    function Bar() {
      const [started, setStarted] = useState<StartedFollowUp | null>(null);
      return (
        <>
          {started ? (
            <StartedNotice
              {...started}
              slug="acme"
              href={(path) => path}
              onDismiss={() => setStarted(null)}
              renderPlan={(planId) => <p>Plan {planId}</p>}
            />
          ) : null}
          <StartFollowUp
            session={{ orgSlug: "acme" }}
            startable={startableByHand(STARTABLE)}
            selection={selection}
            lens={{ status: "hot" }}
            filteredTotal={filteredTotal}
            canStart
            startReason={null}
            onStarted={setStarted}
          />
        </>
      );
    }
    return renderClientPage(<Bar />, { "/v1/follow-ups": STARTABLE, ...routes });
  }

  it("offers only Follow-ups that are on and started by hand, and sends the ticked leads", async () => {
    const { calls } = await view(
      { ids: ["lead-1", "lead-2"], wholeQuery: false },
      { [`POST /v1/follow-ups/${MANUAL_ID}/start`]: { started: 2, skipped: 0, plan_id: null } },
    );
    const select = await screen.findByLabelText("Follow-up");
    expect(Array.from((select as HTMLSelectElement).options).map((option) => option.text)).toEqual([
      "Payment reminder",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Start for 2 people" }));
    await expectNoA11yViolations(await screen.findByRole("dialog"), "start-follow-up");
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Start for 2" }));
    });
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}")).toEqual({
      lead_ids: ["lead-1", "lead-2"],
    });
    expect(await screen.findByText(/Started “Payment reminder” for 2/)).toBeTruthy();
  });

  it("offers nothing when no Follow-up that is on is started by hand", () => {
    expect(startableByHand(LIST)).toEqual([]);
    expect(startableByHand(undefined)).toEqual([]);
  });

  it("sends the table's lens with the confirmed count for every matching lead", async () => {
    const { calls } = await view(
      { ids: [], wholeQuery: true },
      { [`POST /v1/follow-ups/${MANUAL_ID}/start`]: { started: 0, skipped: 0, plan_id: "plan-9" } },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Start for 3 people" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Start for 3" }));
    });
    expect(await screen.findByText("Plan plan-9")).toBeTruthy();
    expect(JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}")).toEqual({
      lens: { status: "hot" },
      expected_count: 3,
    });
  });

  it("starts more than 200 leads too: the server answers with a plan the screen follows", async () => {
    // Over 200 is not refused (docs/FOLLOW-UPS.md, "The contract as built"): the route
    // approves a `follow_up_start` plan and a worker starts them in batches.
    const { calls } = await view(
      { ids: [], wholeQuery: true },
      { [`POST /v1/follow-ups/${MANUAL_ID}/start`]: { started: 0, skipped: 4, plan_id: "plan-250" } },
      250,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Start for 250 people" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/start in batches/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "250" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Start for 250" }));
    });
    expect(await screen.findByText("Plan plan-250")).toBeTruthy();
    expect(JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}")).toEqual({
      lens: { status: "hot" },
      expected_count: 250,
    });
    expect(screen.queryByText(/Up to 200 leads/)).toBeNull();
  });

  it("shows the server's refusal inside the dialog in its own words", async () => {
    await view(
      { ids: [], wholeQuery: true },
      {
        [`POST /v1/follow-ups/${MANUAL_ID}/start`]: problem(409, {
          type: "https://whybvoice.com/problems/follow_up_start_set_moved",
          title: "The leads changed",
          detail: "This now matches 4 leads rather than the 3 you confirmed, so nobody was started.",
        }),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Start for 3 people" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Start for 3" }));
    });
    expect(await screen.findByText(/rather than the 3 you confirmed/)).toBeTruthy();
  });
});
