import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AnswersBeforeStart } from "@/app/c/[slug]/campaigns/AnswersBeforeStart";
import { QuestionsToAnswer } from "@/components/improvement/QuestionsToAnswer";
import { SavedTests } from "@/components/improvement/SavedTests";
import type { Me } from "@/lib/api/client";
import type { TeachQuestion } from "@/lib/api/teachQuestions";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, stillLoading, type Routes } from "./harness";

/**
 * Questions to answer (D-893). Each test names the failure it guards against: a draft
 * offered without its source, an answer that is not saved through the questions route, a
 * dismissal that keeps the question, a link that lands on a blank page, a failure that
 * loses what was typed, and a person without `kb:write` offered the answer form.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "agents:write", "calls:read", "kb:write", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

function question(over: Partial<TeachQuestion> = {}): TeachQuestion {
  return {
    key: "delivery",
    question: "Do you deliver, and where?",
    topic: "Delivery",
    why: "callers",
    callers: 3,
    times: 4,
    agent_ids: ["agent-1"],
    latest_call_id: "call-9",
    latest_at: "2026-10-25T10:00:00Z",
    example: "Delivery Kukatpally ki undha?",
    draft: null,
    draft_source_kind: null,
    draft_source_label: null,
    drafting: false,
    question_kept: true,
    ...over,
  };
}

/** Six digits of a second: a `Date` would drop three, and the undo would find nothing. */
const DISMISSED_AT = "2026-12-23T05:41:07.123456Z";

/** A server that takes `delivery` off the list and puts it back, as `questions.py` does. */
function dismissable(items: TeachQuestion[], undo?: ReturnType<typeof problem>): Routes {
  let gone = false;
  const listed = () => items.filter((q) => !gone || q.key !== "delivery");
  return {
    "/v1/teach/questions": () => ({ items: listed(), open_count: listed().length }),
    "POST /v1/teach/questions/delivery/dismiss": () => {
      gone = true;
      return { key: "delivery", fact_id: null, gaps_closed: 1, dismissed_at: DISMISSED_AT };
    },
    "POST /v1/teach/questions/delivery/dismiss/undo": () => {
      if (undo) return undo;
      gone = false;
      return { key: "delivery", gaps_reopened: 1 };
    },
  };
}

async function removeFirst() {
  fireEvent.click((await screen.findAllByRole("button", { name: /^Answer: / }))[0]!);
  fireEvent.click(screen.getByRole("button", { name: "Not something we answer" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove from the list" }));
  return await screen.findByRole("button", { name: "Undo" });
}

async function renderList(items: TeachQuestion[], over: Routes = {}, focus: string | null = null) {
  return await renderClientPage(<QuestionsToAnswer focus={focus} />, {
    "/v1/me": OWNER,
    "/v1/teach/questions": { items, open_count: items.length },
    ...over,
  });
}

describe("the questions to answer", () => {
  it("asks for a whole answer where only a caller's words asked, for they are never kept", async () => {
    await renderList([question({ key: "q_lady", question: "Is there a lady doctor?", question_kept: false })]);
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    const box = screen.getByRole("textbox", { name: /Is there a lady doctor/ });
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toContain(
      "without the question, so write it whole",
    );
  });

  it("lists each question with who asked and a link to the latest call", async () => {
    await renderList([
      question(),
      question({ key: "timings", question: "When are you open?", why: "setup", callers: 0, latest_call_id: null }),
    ]);
    const list = await screen.findByRole("list", { name: "Questions to answer" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Asked on 3 calls");
    expect(within(rows[0]!).getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe(
      "/c/acme/calls/call-9",
    );
    expect(rows[1]!.textContent).toContain("Your setup leaves this open");
    expect(screen.getByRole("heading", { name: "2 questions to answer" })).toBeTruthy();
  });

  it("puts focus back on Answer when the answer is cancelled (audit W2)", async () => {
    await renderList([question()]);
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Answer: / })));
  });

  it("offers a draft with the source it came from, and keeps it in one press", async () => {
    const { calls } = await renderList(
      [
        question({
          draft: "We deliver across Hyderabad within two days.",
          draft_source_kind: "profile",
          draft_source_label: "Your business profile",
        }),
      ],
      { "POST /v1/teach/questions/delivery/answer": { key: "delivery", fact_id: "f1", gaps_closed: 1 } },
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Look at the draft: / }));
    const box = screen.getByLabelText("Your answer to: Do you deliver, and where?") as HTMLTextAreaElement;
    expect(box.value).toBe("We deliver across Hyderabad within two days.");
    expect(screen.getByText(/wrote it from Your business profile/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, use this" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/v1/teach/questions/delivery/answer")).toBe(true),
    );
    const sent = calls.find((c) => c.path === "/v1/teach/questions/delivery/answer");
    expect(JSON.parse(sent!.body!)).toEqual({ answer: "We deliver across Hyderabad within two days." });
  });

  it("says a draft is being written rather than offering an empty one", async () => {
    await renderList([question({ drafting: true })]);
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    expect(screen.getByText(/is drafting an answer/)).toBeTruthy();
    expect((screen.getByLabelText(/Your answer to/) as HTMLTextAreaElement).value).toBe("");
  });

  it("holds Save until there are words, and saves a typed one", async () => {
    const { calls } = await renderList([question()], {
      "POST /v1/teach/questions/delivery/answer": { key: "delivery", fact_id: "f1", gaps_closed: 1 },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    const saveAnswer = () => screen.getByRole("button", { name: "Save answer" }) as HTMLButtonElement;
    expect(saveAnswer().disabled || saveAnswer().getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.change(screen.getByLabelText(/Your answer to/), { target: { value: "Yes, all of Hyderabad." } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
  });

  it("keeps what was typed and says why when saving fails", async () => {
    await renderList([question()], {
      "POST /v1/teach/questions/delivery/answer": problem(409, {
        code: "question_not_open",
        title: "We could not complete that",
        detail: "This question was already answered or dismissed.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    fireEvent.change(screen.getByLabelText(/Your answer to/), { target: { value: "Yes." } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText(/already answered or dismissed/)).toBeTruthy();
  });

  it("dismisses a question as not something we answer, with an optional reason", async () => {
    const { calls } = await renderList([question()], {
      "POST /v1/teach/questions/delivery/dismiss": { key: "delivery", fact_id: null, gaps_closed: 1, dismissed_at: DISMISSED_AT },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    fireEvent.click(screen.getByRole("button", { name: "Not something we answer" }));
    fireEvent.change(screen.getByLabelText("Why not? You can leave this empty"), { target: { value: "No delivery." } });
    fireEvent.click(screen.getByRole("button", { name: "Remove from the list" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/v1/teach/questions/delivery/dismiss")).toBe(true),
    );
    const sent = calls.find((c) => c.path === "/v1/teach/questions/delivery/dismiss");
    expect(JSON.parse(sent!.body!)).toEqual({ reason: "No delivery." });
  });

  const timings = question({ key: "timings", question: "When are you open?", why: "setup", callers: 0, latest_call_id: null });
  const pricing = question({ key: "pricing", question: "What do your products or services cost?" });

  it("leaves a line with an Undo where the removed question stood, focused and read out", async () => {
    const { container } = await renderList([], dismissable([pricing, question(), timings]));
    fireEvent.click((await screen.findAllByRole("button", { name: /^Answer: / }))[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Not something we answer" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove from the list" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    const rows = within(screen.getByRole("list", { name: "Questions to answer" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[1]!.textContent).toContain("Removed from the list. Do you deliver, and where?");
    expect(document.activeElement).toBe(undo);
    const says = document.getElementById(undo.getAttribute("aria-describedby")!);
    expect(says?.textContent).toBe("Removed from the list. Do you deliver, and where?");
    // Still counted as the server counts it.
    expect(screen.getByRole("heading", { name: "2 questions to answer" })).toBeTruthy();
    await expectNoA11yViolations(container, "A removed question");
  });

  it("puts the question back with its calls, sends the dismissal's own time, and gives the focus back", async () => {
    const { calls } = await renderList([], dismissable([question(), timings]));
    fireEvent.click(await removeFirst());
    expect(await screen.findByText("Asked on 3 calls")).toBeTruthy();
    expect(screen.queryByText(/Removed from the list/)).toBeNull();
    const sent = calls.find((c) => c.path.endsWith("/dismiss/undo"));
    expect(JSON.parse(sent!.body!)).toEqual({ dismissed_at: DISMISSED_AT });
    const row = within(screen.getByRole("list", { name: "Questions to answer" })).getAllByRole("listitem")[0]!;
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Answer: / })));
  });

  it("says why when the question can no longer be put back", async () => {
    await renderList(
      [],
      dismissable(
        [question()],
        problem(409, {
          code: "question_not_waiting",
          title: "That could not be undone",
          detail: "This question was answered or removed again since, so it was not put back.",
        }),
      ),
    );
    fireEvent.click(await removeFirst());
    expect(await screen.findByText(/answered or removed again since/)).toBeTruthy();
    expect(screen.getByText("Removed from the list.")).toBeTruthy();
    // With the last one removed the list is done, and the way back still stands.
    expect(screen.getByText("All answered.")).toBeTruthy();
  });

  it("opens on the question a link named, ready to answer", async () => {
    await renderList([question(), question({ key: "pricing", question: "What do your products or services cost?" })], {}, "pricing");
    expect(await screen.findByLabelText("Your answer to: What do your products or services cost?")).toBeTruthy();
    expect(screen.queryByLabelText("Your answer to: Do you deliver, and where?")).toBeNull();
  });

  it("says a linked question is already answered rather than showing nothing", async () => {
    await renderList([question()], {}, "pricing");
    expect(await screen.findByText("That question is already answered.")).toBeTruthy();
  });

  it("passes axe with an answer form and a dismissal open", async () => {
    const { container } = await renderList(
      [
        question({
          draft: "We deliver across Hyderabad.",
          draft_source_kind: "file",
          draft_source_label: "Delivery areas.docx",
        }),
        question({ key: "timings", question: "When are you open?", why: "setup", callers: 0, latest_call_id: null }),
      ],
      {},
      "delivery",
    );
    await screen.findByLabelText("Your answer to: Do you deliver, and where?");
    fireEvent.click(screen.getByRole("button", { name: "Not something we answer" }));
    await expectNoA11yViolations(container, "Questions to answer, open");
  });

  it("says all is answered when the list is empty", async () => {
    await renderList([]);
    expect(await screen.findByText("All answered.")).toBeTruthy();
  });

  it("does not offer the answer form without kb:write", async () => {
    await renderClientPage(<QuestionsToAnswer />, {
      "/v1/me": { ...OWNER, role: "staff", permissions: ["agents:read", "calls:read"] },
      "/v1/teach/questions": { items: [question()], open_count: 1 },
    });
    await screen.findByText("Do you deliver, and where?");
    expect(screen.queryByRole("button", { name: /^Answer: / })).toBeNull();
  });
});

describe("a test written by hand", () => {
  it("saves the caller's lines one per line and what the agent should do", async () => {
    const { calls } = await renderClientPage(<SavedTests agentId="agent-1" slug="acme" />, {
      "/v1/me": OWNER,
      "/v1/agents/agent-1/test-cases": {
        cases: [],
        available: true,
        unavailable_reason: null,
        live_version: 3,
        cost_note: "Each run uses the test chat.",
      },
      "POST /v1/agents/agent-1/test-cases": {
        id: "case-1",
        agent_id: "agent-1",
        source_call_id: null,
        title: "Do you open on Sunday?",
        short_title: "Do you open on Sunday?",
        caller_lines: ["Do you open on Sunday?", "What time?"],
        expected: "Says no, Monday to Saturday.",
        last_result: null,
        last_error: null,
        last_run_at: null,
        last_prompt_version: null,
        created_at: "2026-10-26T10:00:00Z",
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Write a test" }));
    fireEvent.change(screen.getByLabelText("What the caller says"), {
      target: { value: "Do you open on Sunday?\n\nWhat time?" },
    });
    fireEvent.change(screen.getByLabelText("What the agent should do"), {
      target: { value: "Says no, Monday to Saturday." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save test" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const sent = calls.find((c) => c.method === "POST");
    // No title: the server names it from the first line, in six words (D-917).
    expect(JSON.parse(sent!.body!)).toEqual({
      title: "",
      caller_lines: ["Do you open on Sunday?", "What time?"],
      expected: "Says no, Monday to Saturday.",
    });
  });
});

/**
 * The same questions beside Start and under a line's script (D-1154). Fails if: the few that
 * matter are not shown worst first with one button each, set-up's own questions crowd them, a
 * caller's words are missing, an answer that says nothing yet is lost or not explained, or an
 * empty card is shown.
 */
describe("what callers will ask, before a script is live", () => {
  const likely = question({
    key: "t_app_fee",
    question: "Does the app cost anything to use?",
    why: "likely",
    callers: 0,
    times: 0,
    latest_call_id: null,
    latest_at: null,
    example: null,
  });
  const setup = question({ key: "timings", question: "When are you open?", why: "setup", callers: 0, example: null });

  async function renderBefore(items: TeachQuestion[], over: Routes = {}) {
    return await renderClientPage(<AnswersBeforeStart slug="acme" />, {
      "/v1/me": OWNER,
      "/v1/teach/questions": { items, open_count: items.length },
      ...over,
    });
  }

  it("shows the worst three with an Answer each, and links to the rest", async () => {
    const more = ["a", "b", "c"].map((key) => ({ ...likely, key, question: `Question ${key}?` }));
    const { container } = await renderBefore([question(), likely, ...more, setup]);
    const list = await screen.findByRole("list", { name: "What callers will ask" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("Asked on 3 calls");
    // What the caller said is there once the question is opened, not on every closed row.
    expect(rows[0]?.textContent).not.toContain("Delivery Kukatpally ki undha?");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /^Answer: / }));
    expect(rows[0]?.textContent).toContain("The caller said: “Delivery Kukatpally ki undha?”");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Cancel" }));
    expect(rows[1]?.textContent).toContain("Does the app cost anything to use?");
    expect(rows[1]?.textContent).toContain("Callers are likely to ask this");
    expect(within(list).getAllByRole("button", { name: /^Answer: / })).toHaveLength(3);
    expect(screen.getByText(/You can start without them/)).toBeTruthy();
    const rest = screen.getByRole("link", { name: "See all 6 questions" });
    expect(rest.getAttribute("href")).toContain("tab=questions");
    await expectNoA11yViolations(container, "What callers will ask");
  });

  it("keeps the card and its Undo when the only question is removed", async () => {
    await renderBefore([], dismissable([question()]));
    fireEvent.click(await removeFirst());
    expect(await screen.findByText("Asked on 3 calls")).toBeTruthy();
    expect(screen.queryByText(/Removed from the list/)).toBeNull();
  });

  it("shows no card when only set-up is open", async () => {
    const { calls } = await renderBefore([setup]);
    await waitFor(() => expect(calls.some((c) => c.path.startsWith("/v1/teach/questions"))).toBe(true));
    expect(screen.queryByText("What callers will ask")).toBeNull();
  });

  it("keeps the row and what was typed until the answer is saved", async () => {
    await renderBefore([likely], { "POST /v1/teach/questions/t_app_fee/answer": stillLoading() });
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "It is free." } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    await waitFor(() => expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("It is free.");
  });

  it("says why an answer that only promises one is not kept, and keeps the words", async () => {
    await renderBefore([likely], {
      "POST /v1/teach/questions/t_app_fee/answer": problem(422, {
        code: "answer_says_nothing_yet",
        title: "We could not complete that",
        detail: "This only says your team will explain. Your agents already say that when they do not know.",
      }),
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Answer: / }));
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Our team will explain." } });
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText(/only says your team will explain/)).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Our team will explain.");
  });
});
