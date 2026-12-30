import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FirstAgentPage from "@/app/c/[slug]/agents/first/page";
import type { FirstRun, FirstRunQuestion } from "@/lib/api/firstRun";
import { holdCardPick, readCardPick, resumeStage } from "@/lib/firstAgent";

import { businessProfileFixture } from "./businessProfileFixture";
import { agentRow, OWNER_ME } from "./fixtures/sharedReads";
import { problem, renderClientPage, type Routes } from "./harness";

vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/agents/first",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => sessionStorage.clear());

const question = (id: string, prompt: string): FirstRunQuestion => ({
  id,
  prompt,
  hint: "",
  kind: "text",
  options: [],
  maps_to: null,
});

function run(over: Partial<FirstRun> = {}): FirstRun {
  return {
    due: true,
    jobs: ["answer_calls"],
    language_primary: null,
    languages_extra: [],
    brief: "We bake cakes.",
    documents: [],
    documents_left: 3,
    agent_id: null,
    questions: { status: "idle", items: [], answers: [], disclosure: null },
    build: { status: "idle", steps: [], disclosure: null, builds_left: 3 },
    recordings_left: 3,
    finished_at: null,
    dismissed_at: null,
    line_id: null,
    campaign_id: null,
    default_agent: { name: "Anjali", voice_id: null, gender: "female" },
    understood: null,
    websites: [],
    ...over,
  };
}

function open(over: Routes) {
  return renderClientPage(<FirstAgentPage params={Promise.resolve({ slug: "acme" })} />, {
    "/v1/me": OWNER_ME,
    "/v1/agents": [],
    "/v1/business-profile": businessProfileFixture(),
    "/v1/copilot/consent": { status: "accepted", can_accept: true, can_withdraw: true, text: "", text_sha256: "a", version: 1, accepted_at: null, withdrawn_at: null },
    "/v1/agents/engine-catalogue": { available: true, voices: [], models: [] },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    ...over,
  });
}

describe("questions that change while the step is open", () => {
  it("shows an answer only under the question it was given to", async () => {
    // What an older answer looked like while the new questions were being written.
    const writing = run({
      questions: { status: "writing", items: [], answers: [{ id: "q1", words: "Kukatpally", earlier: false }], disclosure: null },
    });
    const ready = run({
      questions: {
        status: "ready",
        items: [question("q1", "What does a cake cost?"), question("value", "What is one thing to know?")],
        answers: [{ id: "value", words: "Open since 1998", earlier: true }],
        disclosure: null,
      },
    });
    let saved = false;
    const { calls } = await open({
      "/v1/first-run": () => (saved ? ready : run({ brief: null })),
      "PUT /v1/first-run/brief": () => {
        saved = true;
        return writing;
      },
      "POST /v1/first-run/answers": ready,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "What does a cake cost?" }, { timeout: 4000 });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Skip this question" }));
    await screen.findByRole("heading", { name: "What is one thing to know?" });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Open since 1998");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/first-run/answers")).toBe(true));
    const sent = calls.find((call) => call.path === "/v1/first-run/answers");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({
      answers: [{ id: "value", prompt: "What is one thing to know?", text: "Open since 1998" }],
      taken_back: [],
    });
  });

  it("resumes on new questions that nobody has answered", () => {
    const asked = (earlier: boolean) =>
      run({
        questions: {
          status: "ready",
          items: [question("value", "What is one thing to know?")],
          answers: [{ id: "value", words: "Open since 1998", earlier }],
          disclosure: null,
        },
      });
    expect(resumeStage({ run: asked(true), agent: null, calls: undefined })).toBe("questions");
    expect(resumeStage({ run: asked(false), agent: null, calls: undefined })).toBe("agent");
  });
});

describe("an answer taken back", () => {
  const answered = run({
    questions: {
      status: "ready",
      items: [question("q1", "Do you deliver?"), question("q2", "Which days are you closed?")],
      answers: [
        { id: "q1", words: "Free in the city", earlier: true },
        { id: "q2", words: "Sundays", earlier: true },
      ],
      disclosure: null,
    },
  });
  const sentBy = async (press: () => Promise<void>) => {
    const { calls } = await open({ "/v1/first-run": answered, "POST /v1/first-run/answers": answered });
    await screen.findByRole("heading", { name: "Do you deliver?" });
    await press();
    await waitFor(() => expect(calls.some((call) => call.path === "/v1/first-run/answers")).toBe(true));
    return JSON.parse(calls.find((call) => call.path === "/v1/first-run/answers")?.body ?? "{}");
  };

  it("is named when its question is skipped, so the agent stops saying it", async () => {
    const sent = await sentBy(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Skip this question" }));
      await screen.findByRole("heading", { name: "Which days are you closed?" });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    });
    expect(sent.taken_back).toEqual(["q1"]);
    expect(sent.answers.map((one: { id: string }) => one.id)).toEqual(["q2"]);
  });

  it("is named when its box is emptied, and one nobody touched stays", async () => {
    const sent = await sentBy(async () => {
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Skip the rest" }));
    });
    expect(sent.taken_back).toEqual(["q1"]);
    expect(sent.answers.map((one: { id: string }) => one.id)).toEqual(["q2"]);
  });
});

describe("going back to the first card", () => {
  it("keeps a note whose saving failed after Continue left the card", async () => {
    let refuse = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      refuse = resolve;
    });
    const asking = run({
      brief: "",
      questions: { status: "ready", items: [question("q1", "What does a cake cost?")], answers: [], disclosure: null },
    });
    await open({
      "/v1/first-run": run({ brief: null }),
      "PUT /v1/first-run/brief": asking,
      "POST /v1/kb/facts": async () => {
        await held;
        return problem(500, { detail: "Something went wrong." });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Type it" }));
    fireEvent.change(screen.getByLabelText("Your note"), { target: { value: "Parking is free." } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "What does a cake cost?" });
    refuse();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Your note")).value).toBe("Parking is free.");
  });

  it("gives the agent the language changed there after it was made", async () => {
    const agent = agentRow({ id: "a1", name: "Anjali", status: "draft", language_primary: "te-IN", reply_languages: ["te-IN", "hi-IN"] });
    holdCardPick("acme", { language: "hi-IN" });
    const first = run({ agent_id: "a1", language_primary: "te-IN", languages_extra: ["hi-IN"] });
    const { calls } = await open({
      "/v1/first-run": first,
      "/v1/agents": [agent],
      "/v1/calls?agent_id=a1&limit=1": [],
      "/v1/agents/a1": agent,
      "/v1/agents/engine-catalogue?agent_id=a1": { available: true, voices: [], models: [] },
      "PUT /v1/first-run/agent": first,
      "POST /v1/first-run/work": first,
    });
    const speaks = await screen.findByLabelText<HTMLSelectElement>("Speaks first in");
    expect(speaks.value).toBe("hi-IN");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.path === "/v1/first-run/agent")).toBeTruthy());
    const sent = calls.find((call) => call.path === "/v1/first-run/agent");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ name: "Anjali", language_primary: "hi-IN", languages_extra: [] });
    await waitFor(() => expect(readCardPick("acme").language).toBeNull());
  });
});
