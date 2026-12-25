import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AskAssistant } from "@/components/copilot/AskAssistant";
import { ClientCopilotDock } from "@/components/copilot/CopilotDock";
import { ApprovalsInbox } from "@/components/copilot/workspace/ApprovalsInbox";
import { ClientAssistantWorkspace } from "@/components/copilot/workspace/AssistantWorkspace";
import { ActivityLog } from "@/components/copilot/workspace/ActivityLog";
import { Routines } from "@/components/copilot/workspace/Routines";
import { ToastProvider } from "@/components/arc/toast";
import { useClientSession } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { selectionFact, selectionSummary, MAX_SELECTED_IDS } from "@/lib/copilot/selection";
import { noFill } from "@/lib/copilot/types";
import { clockWords } from "@/lib/clock";
import { scheduleWords } from "@/lib/copilot/workspace";

import { expectNoA11yViolations } from "./a11y";
import {
  DONE_ACTION,
  PENDING_APPROVAL,
  PREVIEW,
  REFUSED_ACTION,
  ROUTINE_ON,
  RUNNING_JOB,
  workspaceRoutes,
} from "./copilotWorkspaceFixture";
import { JobCard } from "@/components/copilot/JobCard";
import { QueryClient } from "@tanstack/react-query";

import { NeverAnswers, NoReply, renderClientPage, type ApiCall } from "./harness";
import { PLAN_ID, planFixture } from "./planFixture";
import { TasksList } from "@/components/copilot/workspace/TasksList";

function posted(calls: ApiCall[], path: string): ApiCall[] {
  return calls.filter((call) => call.method === "POST" && call.path === path);
}

/** A screen that declares two ticked leads, the way the leads table does. */
function LeadsLike() {
  useCopilotSurface({
    route: "/c/acme/leads",
    title: "Leads",
    realm: "client",
    fields: [],
    facts: [selectionFact("Leads ticked (lead ids)", ["lead-1", "lead-2"], false)],
    apply: noFill,
  });
  return <AskAssistant prompt="Summarise the leads I've ticked." />;
}

describe("the words the workspace uses", () => {
  it("says a schedule the way a person would", () => {
    expect(scheduleWords({ days: ["mon", "tue", "wed", "thu", "fri"], time: "09:30" })).toBe(
      "Weekdays at 9:30\u00a0am",
    );
    expect(scheduleWords({ days: ["fri"], time: "17:00" })).toBe("Every Friday at 5:00\u00a0pm");
    expect(
      scheduleWords({ days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], time: "00:05" }),
    ).toBe("Every day at 12:05\u00a0am");
    expect(scheduleWords({ days: ["sat", "sun"], time: "12:00" })).toBe("Weekends at 12:00\u00a0pm");
    expect(scheduleWords({ days: ["mon", "thu"], time: "10:00" })).toBe("Mon, Thu at 10:00\u00a0am");
    expect(clockWords("nonsense")).toBe("nonsense");
  });

  it("sends selected ids, bounded, and names the selection without them", () => {
    const many = Array.from({ length: MAX_SELECTED_IDS + 5 }, (_, i) => `id-${i}`);
    const fact = selectionFact("Leads ticked", many, false);
    expect(fact.value.startsWith(`${many.length} selected (first ${MAX_SELECTED_IDS}):`)).toBe(true);
    expect(fact.value).not.toContain(`id-${MAX_SELECTED_IDS}`);
    const surface = { route: "/", title: "", realm: "client" as const, fields: [], apply: noFill };
    expect(selectionSummary({ ...surface, facts: [fact] })).toBe(`${many.length} selected`);
    expect(selectionSummary({ ...surface, facts: [selectionFact("x", [], false)] })).toBeNull();
    expect(selectionSummary({ ...surface, facts: [selectionFact("x", [], true)] })).toBe(
      "Everything these filters match",
    );
  });
});

describe("the side panel", () => {
  it("opens from a 'Let Pip do this' button with the request written but NOT sent", async () => {
    const view = await renderClientPage(
      <>
        <ClientCopilotDock />
        <LeadsLike />
      </>,
      { "/v1/copilot/conversation?limit=50": { turns: [], has_more: false } },
    );
    const opener = screen.getByRole("button", { name: "Let Pip do this: Summarise the leads I've ticked." });
    opener.focus();
    fireEvent.click(opener);
    const panel = await screen.findByRole("dialog");
    const box = within(panel).getByRole("textbox");
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("Summarise the leads I've ticked."));
    // It is told what is selected, in words, so "these" has a referent.
    expect(within(panel).getByText("Using: 2 selected")).toBeTruthy();
    // A button never spends the allowance: nothing was asked.
    expect(view.calls.some((call) => call.path.startsWith("/v1/copilot/ask"))).toBe(false);
    await expectNoA11yViolations(view.container.ownerDocument.body, "the side panel");

    // A Tab past its end goes back to the button that opened it, not to the top of the page.
    const last = within(panel).getAllByRole("button").at(-1) as HTMLElement;
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(opener);

    // Escape closes it and hands the keyboard back.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // To the button that asked, not to the bar's.
    expect(document.activeElement).toBe(opener);
  });
});

describe("a question half written", () => {
  it("is still in the box when the panel is opened again, and an emptied box stays empty", async () => {
    await renderClientPage(<ClientCopilotDock />, {
      "/v1/copilot/conversation?limit=50": { turns: [], has_more: false },
    });
    const launcher = screen.getByRole("button", { name: "Ask Pip" });
    fireEvent.click(launcher);
    const box = () => within(screen.getByRole("dialog")).getByRole("textbox") as HTMLTextAreaElement;
    await screen.findByRole("dialog");
    fireEvent.change(box(), { target: { value: "How do I change the greeting" } });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(launcher);
    await screen.findByRole("dialog");
    expect(box().value).toBe("How do I change the greeting");
    fireEvent.change(box(), { target: { value: "" } });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(launcher);
    await screen.findByRole("dialog");
    expect(box().value).toBe("");
  });
});

describe("a control under the side panel", () => {
  const rect = (left: number, right: number) => () =>
    ({ left, right, width: right - left, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;

  it("is not left hidden when the keyboard reaches it: the panel closes and the focus stays there", async () => {
    await renderClientPage(
      <>
        <ClientCopilotDock />
        <button type="button">Under it</button>
        <button type="button">Beside it</button>
        <LeadsLike />
      </>,
      { "/v1/copilot/conversation?limit=50": { turns: [], has_more: false } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Let Pip do this: Summarise the leads I've ticked." }));
    const panel = await screen.findByRole("dialog");
    panel.getBoundingClientRect = rect(1024, 1440);

    const beside = screen.getByRole("button", { name: "Beside it" });
    beside.getBoundingClientRect = rect(300, 400);
    beside.focus();
    fireEvent.keyUp(beside, { key: "Tab" });
    expect(screen.queryByRole("dialog")).toBeTruthy();

    const under = screen.getByRole("button", { name: "Under it" });
    under.getBoundingClientRect = rect(1300, 1400);
    under.focus();
    fireEvent.keyUp(under, { key: "Tab" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(under);
  });
});

describe("Pip's own page", () => {
  const page = (
    <ToastProvider>
      <PipPage />
      <LeadsLike />
    </ToastProvider>
  );

  it("puts a request from an Ask Pip button in its own ask box, and opens no second panel", async () => {
    const view = await renderClientPage(
      <>
        {page}
        <ClientCopilotDock />
      </>,
      workspaceRoutes(),
    );
    const box = await screen.findByLabelText("Your question about this screen");
    fireEvent.click(screen.getByRole("button", { name: "Let Pip do this: Summarise the leads I've ticked." }));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("Summarise the leads I've ticked."));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(view.calls.some((call) => call.path.startsWith("/v1/copilot/ask"))).toBe(false);
  });

  it("says a figure could not be checked, and reads it again", async () => {
    const routes: Record<string, unknown> = { ...workspaceRoutes(), "/v1/copilot/approvals": new NoReply() };
    await renderClientPage(page, routes);
    const again = await screen.findByRole("button", { name: /Try again/ });
    expect(screen.getByText("Could not check")).toBeTruthy();
    routes["/v1/copilot/approvals"] = workspaceRoutes()["/v1/copilot/approvals"];
    fireEvent.click(again);
    await waitFor(() => expect(screen.queryByText("Could not check")).toBeNull());
  });

  it("names a task that waits for the person once, in the list of what waits", async () => {
    const routes: Record<string, unknown> = workspaceRoutes();
    await renderClientPage(page, routes);
    expect(await screen.findByRole("heading", { name: "Waiting for you" })).toBeTruthy();
    // The figure's label and the list's title, and no third one over the task.
    expect(screen.getAllByText("Waiting for you")).toHaveLength(2);
  });

  it("says a task waits for the person when the approvals do not list it", async () => {
    await renderClientPage(page, {
      ...workspaceRoutes(),
      "/v1/copilot/approvals": { actions: [], has_more: false },
    });
    // The row over the task: not the figure's label, nor the words read out beside the row.
    expect(await screen.findByText("Waiting for you", { selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Waiting for you" })).toBeNull();
  });
});

describe("the figures beside the conversation when nothing answers", () => {
  it("says it once, with one Try again for all three", async () => {
    await renderClientPage(<PipPage />, {
      ...workspaceRoutes(),
      "/v1/copilot/approvals": new NoReply(),
      "/v1/copilot/jobs": new NoReply(),
      "/v1/copilot/routines": new NoReply(),
    });
    expect(await screen.findByText("What waits for you and what is running did not load.")).toBeTruthy();
    expect(screen.queryByText("Could not check")).toBeNull();
  });
});

function PipPage() {
  const session = useClientSession();
  return <ClientAssistantWorkspace session={session} route="/c/acme/assistant" onNavigate={() => undefined} />;
}

function WithSession({ children }: { children: (session: ReturnType<typeof useClientSession>) => React.ReactNode }) {
  return <ToastProvider>{children(useClientSession())}</ToastProvider>;
}

describe("the Approvals inbox", () => {
  it("shows what approving would change before the button that does it", async () => {
    const view = await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        [`/v1/copilot/approvals/${PENDING_APPROVAL.id}/preview`]: PREVIEW,
        [`POST /v1/copilot/approvals/${PENDING_APPROVAL.id}/approve`]: {
          tool: "dnc_add",
          object_type: "lead",
          object_id: "x",
          applied: true,
          detail: "Added to your do-not-call list.",
        },
      },
    );
    const row = await screen.findByRole("button", { name: /do-not-call list so no campaign/ });
    // Approve is not offered until the fresh reading has arrived.
    fireEvent.click(row);
    const approve = await screen.findByRole("button", { name: "Approve" });
    await screen.findByText("Never called again");
    expect(screen.getByText("Nothing")).toBeTruthy();
    expect(screen.getByText(/needs the owner/)).toBeTruthy();
    await waitFor(() => expect(approve).toHaveProperty("disabled", false));
    await expectNoA11yViolations(view.container, "the approvals inbox, open");
    await act(async () => {
      fireEvent.click(approve);
    });
    await waitFor(() =>
      expect(
        posted(view.calls, `/v1/copilot/approvals/${PENDING_APPROVAL.id}/approve`),
      ).toHaveLength(1),
    );
  });

  it("draws a change of several lines as a list, not one run-on paragraph", async () => {
    await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        [`/v1/copilot/approvals/${PENDING_APPROVAL.id}/preview`]: {
          ...PREVIEW,
          current: "Wait a day",
          proposed: "Wait an hour\nCall again",
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /do-not-call list so no campaign/ }));
    expect((await screen.findByText("Call again")).tagName).toBe("LI");
    expect(screen.getByText("Wait an hour").tagName).toBe("LI");
    expect(screen.getByText("Wait a day").tagName).toBe("DD");
  });

  it("waits for one answer before it takes the other, on a plan", async () => {
    const planned = { ...PENDING_APPROVAL, plan_id: PLAN_ID, summary: "Set 140 leads to contacted" };
    await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        "/v1/copilot/approvals": { actions: [planned], has_more: false },
        [`/v1/copilot/plans/${PLAN_ID}`]: planFixture(),
        [`POST /v1/copilot/approvals/${planned.id}/reject`]: new NeverAnswers(),
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Set 140 leads to contacted/ }));
    const approve = await screen.findByRole("button", { name: /^Approve: / });
    await waitFor(() => expect(approve).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(approve).toHaveProperty("disabled", true));
  });

  it("does not offer Approve when the step no longer applies", async () => {
    await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        [`/v1/copilot/approvals/${PENDING_APPROVAL.id}/preview`]: {
          ...PREVIEW,
          title: "This no longer applies",
          still_applies: false,
          refusal: "That lead has been deleted.",
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /do-not-call list so no campaign/ }));
    await screen.findByText("That lead has been deleted.");
    expect(screen.getByRole("button", { name: "Approve" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Decline" })).toHaveProperty("disabled", false);
  });
});

describe("a background job card in the panel", () => {
  it("offers Stop while the job runs, posts it, and shows the job cancelled", async () => {
    let cancelled = false;
    const working = { ...RUNNING_JOB, progress: RUNNING_JOB.progress.slice(0, 1) };
    const jobPath = `/v1/copilot/jobs/${RUNNING_JOB.id}`;
    const view = await renderClientPage(
      <WithSession>
        {(session) => (
          <JobCard
            session={session}
            realm="client"
            job={{ job_id: RUNNING_JOB.id, status: "running", goal: RUNNING_JOB.goal, detail: "" }}
          />
        )}
      </WithSession>,
      {
        ...workspaceRoutes(),
        [`GET ${jobPath}`]: () =>
          cancelled ? { ...working, status: "cancelled" } : working,
        [`POST ${jobPath}/cancel`]: () => {
          cancelled = true;
          return { ...RUNNING_JOB, status: "cancelled" };
        },
      },
    );
    await screen.findByText("Working on it");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    expect(posted(view.calls, `${jobPath}/cancel`)).toHaveLength(1);
    expect(await screen.findByText("Cancelled")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull());
  });
});

describe("a background job that waits for the person", () => {
  it("says so, and leads to the approval instead of counting on", async () => {
    // Its latest step is one only a person may allow.
    const job = RUNNING_JOB;
    await renderClientPage(
      <WithSession>
        {(session) => (
          <JobCard
            session={session}
            realm="client"
            job={{ job_id: job.id, status: "running", goal: job.goal, detail: "" }}
          />
        )}
      </WithSession>,
      { ...workspaceRoutes(), [`/v1/copilot/jobs/${job.id}`]: job },
    );
    const way = await screen.findByRole("link", { name: "Open approvals" });
    expect(way.getAttribute("href")).toBe("/c/acme/assistant?tab=approvals");
    expect(screen.queryByText("Working on it")).toBeNull();
  });
});

describe("the activity log", () => {
  it("offers Undo only where the server does, and posts it", async () => {
    const view = await renderClientPage(
      <WithSession>{(session) => <ActivityLog session={session} realm="client" />}</WithSession>,
      {
        ...workspaceRoutes(),
        [`POST /v1/copilot/actions/${DONE_ACTION.id}/undo`]: {
          action_id: DONE_ACTION.id,
          tool: "lead_set_status",
          detail: "The lead is back to New.",
        },
      },
    );
    await screen.findByText(DONE_ACTION.summary as string);
    expect(screen.getByText(REFUSED_ACTION.refusal_reason as string)).toBeTruthy();
    const undos = screen.getAllByRole("button", { name: /^Undo:/ });
    expect(undos).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Show older" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "What Pip did" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(undos[0]);
    });
    expect((await screen.findAllByText("The lead is back to New.")).length).toBeGreaterThan(0);
    // The row still says what was undone.
    expect(screen.getByText(DONE_ACTION.summary as string)).toBeTruthy();
    expect(posted(view.calls, `/v1/copilot/actions/${DONE_ACTION.id}/undo`)).toHaveLength(1);
  });
});

describe("an approval whose answer was lost", () => {
  it("says it no longer waits once it has left the list, instead of only going", async () => {
    const table: Record<string, unknown> = {
      ...workspaceRoutes(),
      [`/v1/copilot/approvals/${PENDING_APPROVAL.id}/preview`]: PREVIEW,
      [`POST /v1/copilot/approvals/${PENDING_APPROVAL.id}/approve`]: new NoReply(),
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      table,
      "acme",
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Review/ }));
    await screen.findByText(PREVIEW.summary as string);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    expect(await screen.findByText("We could not confirm that went through.")).toBeTruthy();

    table["/v1/copilot/approvals"] = { actions: [], has_more: false };
    await act(async () => {
      await client.refetchQueries();
    });
    expect(await screen.findByText(/This no longer waits for you/)).toBeTruthy();
    expect(screen.getByText(PENDING_APPROVAL.summary as string)).toBeTruthy();
    expect(screen.queryByText("Nothing is waiting for you.")).toBeNull();
    expect(posted(view.calls, `/v1/copilot/approvals/${PENDING_APPROVAL.id}/approve`)).toHaveLength(1);
  });
});

describe("the activity log with older pages open", () => {
  it("keeps the rows a new entry pushes off the first page", async () => {
    const row = (n: number) => ({ ...DONE_ACTION, id: `row-${n}`, summary: `Change ${n}`, created_at: `2026-11-09T06:0${n}:00Z` });
    const first = "/v1/copilot/actions?limit=30";
    const table: Record<string, unknown> = {
      ...workspaceRoutes(),
      [first]: { actions: [row(5), row(4)], has_more: true },
      [`${first}&before=${encodeURIComponent(row(4).created_at)}`]: { actions: [row(3)], has_more: false },
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(
      <WithSession>{(session) => <ActivityLog session={session} realm="client" />}</WithSession>,
      table,
      "acme",
      client,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
    await screen.findByText("Change 3");

    table[first] = { actions: [row(6), row(5)], has_more: true };
    await act(async () => {
      await client.refetchQueries();
    });
    await screen.findByText("Change 6");
    expect(screen.getAllByText(/^Change \d$/).map((line) => line.textContent)).toEqual(
      ["Change 6", "Change 5", "Change 4", "Change 3"],
    );
  });
});

describe("routines", () => {
  it("creates a routine one question at a time and sends a schedule in order", async () => {
    const view = await renderClientPage(
      <WithSession>{(session) => <Routines session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        "POST /v1/copilot/routines": ROUTINE_ON,
      },
    );
    await screen.findByText(ROUTINE_ON.name);
    expect(screen.getByText(/Weekdays at 9:30 am/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New routine" }));
    const drawer = await screen.findByRole("dialog", { name: "New routine" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Friday summary" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText("When should it run?");
    // Add Monday to Friday: the wire is Monday-first whatever order it was ticked in.
    fireEvent.click(within(drawer).getByRole("button", { name: "Monday" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText(/waits in\s+Approvals/);
    await act(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "Add routine" }));
    });
    await waitFor(() => expect(posted(view.calls, "/v1/copilot/routines")).toHaveLength(1));
    const body = JSON.parse(posted(view.calls, "/v1/copilot/routines")[0].body ?? "{}");
    expect(body).toEqual({
      name: "Friday summary",
      instruction:
        "Summarise this week's calls: how many came in, who asked for a call-back, and who to call next.",
      schedule: { days: ["mon", "fri"], time: "17:00" },
      enabled: true,
    });
  });

  it("says the routine was added once the drawer has closed", async () => {
    await renderClientPage(
      <ToastProvider>
        <WithSession>{(session) => <Routines session={session} />}</WithSession>
      </ToastProvider>,
      {
        ...workspaceRoutes(),
        "POST /v1/copilot/routines": ROUTINE_ON,
      },
    );
    await screen.findByText(ROUTINE_ON.name);
    fireEvent.click(screen.getByRole("button", { name: "New routine" }));
    const drawer = await screen.findByRole("dialog", { name: "New routine" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Friday summary" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText("When should it run?");
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText(/waits in\s+Approvals/);
    await act(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "Add routine" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New routine" })).toBeNull());
    expect(await screen.findByText("Routine added")).toBeTruthy();
  });
});

describe("a routine whose answer was lost", () => {
  it("closes as added once it is on the list, so it is not added twice", async () => {
    const table: Record<string, unknown> = { ...workspaceRoutes(), "POST /v1/copilot/routines": new NoReply() };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderClientPage(
      <ToastProvider>
        <WithSession>{(session) => <Routines session={session} />}</WithSession>
      </ToastProvider>,
      table,
      "acme",
      client,
    );
    await screen.findByText(ROUTINE_ON.name);
    fireEvent.click(screen.getByRole("button", { name: "New routine" }));
    const drawer = await screen.findByRole("dialog", { name: "New routine" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Friday summary" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText("When should it run?");
    fireEvent.click(within(drawer).getByRole("button", { name: "Next" }));
    await within(drawer).findByText(/waits in\s+Approvals/);
    await act(async () => fireEvent.click(within(drawer).getByRole("button", { name: "Add routine" })));
    expect((await screen.findAllByText("We could not confirm that went through.")).length).toBeGreaterThan(0);

    const added = { ...ROUTINE_ON, id: "0192f0aa-0000-7000-8000-00000000c0de", name: "Friday summary" };
    table["/v1/copilot/routines"] = { routines: [ROUTINE_ON, added] };
    await act(async () => {
      await client.refetchQueries();
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New routine" })).toBeNull());
    expect(await screen.findByText("Routine added")).toBeTruthy();
  });
});

describe("a routine's row while it works", () => {
  it("says a run is starting, though the menu it was picked from has closed", async () => {
    await renderClientPage(
      <WithSession>{(session) => <Routines session={session} />}</WithSession>,
      { ...workspaceRoutes(), [`POST /v1/copilot/routines/${ROUTINE_ON.id}/run`]: new NeverAnswers() },
    );
    const trigger = await screen.findByRole("button", { name: `More actions for ${ROUTINE_ON.name}` });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Run now" }));
    expect(await screen.findByText(/starting…/)).toBeTruthy();
  });

  it("says its switch is saving", async () => {
    await renderClientPage(
      <WithSession>{(session) => <Routines session={session} />}</WithSession>,
      { ...workspaceRoutes(), [`PATCH /v1/copilot/routines/${ROUTINE_ON.id}`]: new NeverAnswers() },
    );
    fireEvent.click(await screen.findByRole("switch", { name: `Run ${ROUTINE_ON.name} on its schedule` }));
    expect(await screen.findByText("Saving")).toBeTruthy();
  });
});

describe("plans in the workspace (D-893)", () => {
  const STAGED_PLAN = {
    ...PENDING_APPROVAL,
    id: "0192f0aa-0000-7000-8000-00000000a0f1",
    tool: "leads_bulk_update",
    summary: "Set 140 leads to contacted",
    plan_id: PLAN_ID,
    confirm_action: null,
  };

  it("draws a staged plan as the plan card and approves it through the inbox", async () => {
    const view = await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        "/v1/copilot/approvals": { actions: [STAGED_PLAN], has_more: false },
        [`/v1/copilot/plans/${PLAN_ID}`]: planFixture(),
        [`POST /v1/copilot/approvals/${STAGED_PLAN.id}/approve`]: {
          tool: "leads_bulk_update",
          object_type: "plan",
          object_id: PLAN_ID,
          applied: true,
          detail: "Approved.",
          plan_id: PLAN_ID,
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Set 140 leads to contacted/ }));
    const card = await screen.findByRole("region", { name: /Plan: Set 140 leads/ });
    // The preview read is for single steps; a plan is its own preview.
    expect(view.calls.some((call) => call.path.endsWith("/preview"))).toBe(false);
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    // ONE way to say no in the inbox (audit 8 Nov W4-10): the plan card's own Cancel
    // cancelled the plan, left the approval waiting, and the inbox then said "Approved".
    expect(within(card).queryByRole("button", { name: /Cancel: / })).toBeNull();
    await expectNoA11yViolations(view.container, "the approvals inbox, a staged plan");
    fireEvent.click(within(card).getByRole("button", { name: /Approve: / }));
    await waitFor(() =>
      expect(posted(view.calls, `/v1/copilot/approvals/${STAGED_PLAN.id}/approve`)).toHaveLength(1),
    );
    expect(posted(view.calls, `/v1/copilot/plans/${PLAN_ID}/approve`)).toHaveLength(0);
  });

  it("says nothing ran when the server did not run the staged plan", async () => {
    await renderClientPage(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {
        ...workspaceRoutes(),
        "/v1/copilot/approvals": { actions: [STAGED_PLAN], has_more: false },
        [`/v1/copilot/plans/${PLAN_ID}`]: planFixture(),
        [`POST /v1/copilot/approvals/${STAGED_PLAN.id}/approve`]: {
          tool: "leads_bulk_update",
          object_type: "plan",
          object_id: PLAN_ID,
          applied: false,
          detail: "That plan was stopped, so nothing was run.",
          plan_id: null,
        },
      },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Set 140 leads to contacted/ }));
    const card = await screen.findByRole("region", { name: /Plan: Set 140 leads/ });
    fireEvent.click(within(card).getByRole("button", { name: /Approve: / }));
    const said = await screen.findByText(/That plan was stopped, so nothing was run\./);
    expect(said.textContent).toMatch(/^Nothing to do\./);
    // In the decided row's own place, under what was asked.
    expect(said.closest("li")?.textContent).toMatch(/^Set 140 leads to contacted/);
    expect(screen.queryByText("Approved")).toBeNull();
    expect(screen.queryByText(/It is running now/)).toBeNull();
  });

  it("lists recent plans above the background tasks", async () => {
    const view = await renderClientPage(
      <WithSession>
        {(session) => <TasksList session={session} onOpenApprovals={() => undefined} />}
      </WithSession>,
      {
        ...workspaceRoutes(),
        "/v1/copilot/plans?limit=10": {
          plans: [planFixture({ status: "running", can_approve: false, done_count: 70 })],
        },
        [`/v1/copilot/plans/${PLAN_ID}`]: planFixture({
          status: "running",
          can_approve: false,
          done_count: 70,
        }),
      },
    );
    const plans = await screen.findByRole("region", { name: "Plans" });
    expect(await within(plans).findByText("70 of 140 done")).toBeTruthy();
    await expectNoA11yViolations(view.container, "tasks with a running plan");
  });
});

describe("the tasks tab while plans are still arriving (audit 8 Nov W4-09)", () => {
  it("shows it is loading rather than a blank tab", async () => {
    await renderClientPage(
      <WithSession>
        {(session) => <TasksList session={session} onOpenApprovals={() => undefined} />}
      </WithSession>,
      {
        ...workspaceRoutes(),
        "/v1/copilot/jobs": { jobs: [] },
        "/v1/copilot/plans?limit=10": new NeverAnswers(),
      },
    );
    expect(await screen.findByText("Loading plans…")).toBeTruthy();
    expect(screen.queryByText("No tasks yet.")).toBeNull();
  });
});

describe("the tasks tab when one poll fails (audit 10 Nov Y2-05)", () => {
  it("keeps the running task on screen rather than replacing the whole tab with a failure", async () => {
    const routes: Record<string, unknown> = { ...workspaceRoutes() };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    await renderClientPage(
      <WithSession>
        {(session) => <TasksList session={session} onOpenApprovals={() => undefined} />}
      </WithSession>,
      routes as Parameters<typeof renderClientPage>[1],
      "acme",
      client,
    );
    expect(await screen.findByText(RUNNING_JOB.goal)).toBeTruthy();

    // The next poll of a running task meets a dropped connection.
    routes["/v1/copilot/jobs"] = new NoReply();
    await act(async () => {
      await client.refetchQueries({ queryKey: ["copilot-jobs"] });
    });
    expect(client.getQueryState(["copilot-jobs", "acme"])?.status).toBe("error");
    await act(async () => {
      await new Promise((settle) => setTimeout(settle, 100));
    });

    expect(screen.getByText(RUNNING_JOB.goal)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });
});

/** Render a workspace list, let it load, then fail its next poll with a dropped connection. */
async function failNextPoll(
  ui: React.ReactElement,
  extra: Record<string, unknown>,
  route: string,
  queryKey: readonly unknown[],
  loaded: string | RegExp,
) {
  const routes: Record<string, unknown> = { ...workspaceRoutes(), ...extra };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  await renderClientPage(ui, routes as Parameters<typeof renderClientPage>[1], "acme", client);
  expect((await screen.findAllByText(loaded)).length).toBeGreaterThan(0);
  routes[route] = new NoReply();
  await act(async () => {
    await client.refetchQueries({ queryKey });
  });
  expect(client.getQueryCache().findAll({ queryKey })[0]?.state.status).toBe("error");
  await act(async () => {
    await new Promise((settle) => setTimeout(settle, 100));
  });
}

describe("the other workspace lists when one poll fails (audit 10 Nov Y2-05)", () => {
  it("keeps a running plan on screen", async () => {
    const running = planFixture({ status: "running", can_approve: false, done_count: 70 });
    await failNextPoll(
      <WithSession>
        {(session) => <TasksList session={session} onOpenApprovals={() => undefined} />}
      </WithSession>,
      {
        "/v1/copilot/plans?limit=10": { plans: [running] },
        [`/v1/copilot/plans/${PLAN_ID}`]: running,
      },
      "/v1/copilot/plans?limit=10",
      ["copilot-plans"],
      "70 of 140 done",
    );
    expect(screen.getByRole("region", { name: "Plans" })).toBeTruthy();
  });

  it("keeps the approvals waiting on screen", async () => {
    await failNextPoll(
      <WithSession>{(session) => <ApprovalsInbox session={session} />}</WithSession>,
      {},
      "/v1/copilot/approvals",
      ["copilot-approvals"],
      /do-not-call list so no campaign/,
    );
    expect(screen.getByRole("button", { name: /do-not-call list so no campaign/ })).toBeTruthy();
  });

  it("keeps the activity log on screen", async () => {
    await failNextPoll(
      <WithSession>{(session) => <ActivityLog session={session} realm="client" />}</WithSession>,
      {},
      "/v1/copilot/actions?limit=30",
      ["copilot-actions"],
      DONE_ACTION.summary as string,
    );
    expect(screen.getByText(DONE_ACTION.summary as string)).toBeTruthy();
  });
});
