
import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { EMPTY_SCRIPT } from "@/lib/api/script";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { BRIEF_TITLE } from "@/app/c/[slug]/agents/first/BriefStep";
import FirstAgentPage from "@/app/c/[slug]/agents/first/page";
import { callPhaseOf, isLimitRule } from "@/app/c/[slug]/agents/first/HearItStep";
import { hoursSummary, openBlocks } from "@/app/c/[slug]/agents/first/HoursWeek";
import { goLiveSteps } from "@/app/c/[slug]/agents/first/ResultStep";
import { recordingMimeType } from "@/components/useMicrophone";
import type { Agent } from "@/lib/api/agents";
import type { FirstRun, FirstRunQuestion } from "@/lib/api/firstRun";
import {
  NOT_FEMALE_LINE,
  briefWaitingFor,
  callsLeft,
  firstAgentOf,
  forgetCardPick,
  holdCardPick,
  jobToPost,
  readCardPick,
  firstWorkOf,
  jobFromBrief,
  jobsTitle,
  languageGlyph,
  piecesOf,
  resumeStage,
  stepIndexOf,
  studioFallbackLine,
  trialMinutesLine,
  voicePickNote,
  workHref,
  type FirstWork,
} from "@/lib/firstAgent";
import { answerProblem, answersBody, emptyAnswer } from "@/lib/firstRunQuestions";

import { businessProfileFixture } from "./businessProfileFixture";
import { OWNER_ME, agentRow } from "./fixtures/sharedReads";
import type { CallSummary } from "@/lib/api/client";

import { DEFAULT_AGENT_LANGUAGES, NO_BUSINESS_COPY, problem, renderClientPage, type Routes } from "./harness";

/** The brief typed in the 28 Nov trial run (docs/evidence/outpero-vs-calevate-2026-11-28). */
const BRIEF_TEXT =
  "We are Rytu Khata, an app that helps farmers keep their farm expenses, crop sales and profit on their phone. " +
  "Call farmers who registered on our website rytukhata.com but have not started using the app. Help them install " +
  "it on their phone's home screen from rytukhata.com (Android: Chrome, iPhone: Safari, Add to Home Screen), log in " +
  "with their mobile number, set the app language to Telugu, add their farm in My Farms, then enter their first " +
  "expense and their first sale. Go one step at a time and wait for them. If they are busy, ask when to call back. " +
  "If they don't remember registering, explain what Rytu Khata is and offer to help.";

/** The placeholders every generated copy carries; a test sets the one it is about. */
const PLACEHOLDERS_FOR_BRIEF = {
  end_call_rules: "Always offer a call back.",
  extraction_label: "What they need",
  extraction_options: "New, Returning",
  extraction_reason: "so we can help them first",
  knowledge_answer: "We help you set up the app.",
  knowledge_title: "Getting started",
  lead_search: "help with setup",
  script_brief: "",
};

/**
 * "MEET YOUR AGENT" (D-855, Phase 3b): about the business, the questions, the agent's name
 * and voice, what it does first (a draft line or campaign Pip writes), one honest screen
 * before the call, the call, and what it caught.
 */

const nav = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/agents/first",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: (path: string) => nav.pushed.push(path),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

beforeEach(() => {
  nav.pushed = [];
  // The first card's pick is held in sessionStorage, which outlives a test.
  sessionStorage.clear();
});

/** A window wide enough for the light to stand beside the step. */
function beside() {
  const real = window.matchMedia;
  window.matchMedia = ((query: string) => ({ ...real(query), matches: query.includes("min-width: 64rem") })) as typeof window.matchMedia;
  onTestFinished(() => {
    window.matchMedia = real;
  });
}

const page = <FirstAgentPage params={Promise.resolve({ slug: "acme" })} />;
const AGENT_ID = "0192f3a4-0000-7000-8000-00000000a001";
const LINE_ID = "0192f3a4-0000-7000-8000-00000000b001";
const OPENING = "Namaskaram, Madhav Homes. Meeku ela help cheyagalanu?";

/** The draft line "Answer my calls" made, as `GET /v1/inbound-lines/{id}` answers. */
function lineRow(over: Record<string, unknown> = {}) {
  return {
    id: LINE_ID,
    name: "Calls to your number",
    agent_id: AGENT_ID,
    agent_name: "Anjali",
    main_task: "We sell flats in Kondapur.",
    script: { ...EMPTY_SCRIPT, opening_line: OPENING, goal: "They have a day to visit." },
    proposal: null,
    version: 1,
    published_at: null,
    live: false,
    source_ids: [],
    numbers: [],
    created_at: "2026-11-16T00:00:00Z",
    ...over,
  };
}

const STEPS = ["voice", "script", "greeting", "notice"] as const;

function run(over: Partial<FirstRun> = {}): FirstRun {
  return {
    due: true,
    jobs: [],
    language_primary: null,
    languages_extra: [],
    brief: null,
    documents: [],
    documents_left: 3,
    agent_id: null,
    questions: { status: "idle", items: [], disclosure: null },
    build: {
      status: "idle",
      steps: STEPS.map((step) => ({ step, state: "waiting", label: null, not_female: false, documents_used: 0 })),
      disclosure: null,
      builds_left: 3,
    },
    recordings_left: 3,
    finished_at: null,
    dismissed_at: null,
    line_id: null,
    campaign_id: null,
    default_agent: { name: "Anjali", voice_id: null, gender: "female" },
    ...over,
  };
}

/** The agent made on "Name and voice", with a draft line from "What first?". */
function built(over: Partial<FirstRun> = {}): FirstRun {
  return run({
    jobs: ["answer_calls"],
    language_primary: "te-IN",
    languages_extra: ["en-IN"],
    brief: "We sell flats in Kondapur.",
    agent_id: AGENT_ID,
    line_id: LINE_ID,
    questions: { status: "ready", items: [], disclosure: null },
    ...over,
  });
}

/** What a drafted line looks like to the screen, once its script is written. */
const WORK: FirstWork = { kind: "line", id: LINE_ID, ready: true, writing: false, failed: false, drafted: false, opening: OPENING };

function agent(over: Partial<Agent> = {}): Agent {
  return agentRow({
    id: AGENT_ID,
    name: "Anjali",
    status: "draft",
    published: false,
    direction: "inbound",
    engine_voice_id: "engine:v1",
    script_opening_line: "Namaskaram, Madhav Homes. Meeku ela help cheyagalanu?",
    ...over,
  });
}

const TRIAL = {
  on_trial: true,
  status: "active",
  days_remaining: 7,
  ends_at: "2026-10-29T00:00:00Z",
  free_minutes: 15,
  minutes_used: 0,
  minutes_left: 15,
  calls_today: 1,
  daily_cap: 10,
  can_call: true,
  blocked_reason: null,
  max_call_seconds: 180,
  pledge_accepted: false,
};

const READINESS = {
  acceptance_statement: "By ticking, you accept on behalf of the business.",
  acceptance_statement_version: "s1",
  blockers: [],
  can_accept: true,
  can_accept_reason: null,
  documents: [
    {
      slug: "terms",
      title: "Terms of Service",
      version: "2026-10-01",
      state: "never_accepted",
      headline: "Not accepted yet",
      href: "/legal/terms",
      blocking: true,
      accepted_at: null,
      accepted_by_name: null,
      accept_by: null,
      accepted_version: null,
      effective_date: "2026-10-01",
      provisional: false,
    },
  ],
  may_operate: false,
  outstanding_documents: 1,
  pending_legal_review: false,
  provisional_notice: null,
  verdict: "blocked",
};

const PLEDGE = {
  accepted_at: null,
  accepted_version: null,
  is_current: false,
  pledge_text: "We only call people who asked us to.",
  text_sha256: "b".repeat(64),
  version: "1",
};

function routes(over: Record<string, unknown> = {}) {
  return {
    // Trying a script by typing asks for the permission a test call does.
    "/v1/me": { ...OWNER_ME, permissions: [...OWNER_ME.permissions, "leads:dispatch", "calls:place"] },
    "/v1/first-run": run(),
    "/v1/agents": [],
    "/v1/business-profile": businessProfileFixture(),
    "/v1/business-copy": { placeholders: null, steps: [], caller_details: [], example_questions: [], language: null, generated_at: null, refresh: null },
    "/v1/copilot/consent": { status: "accepted", can_accept: true, can_withdraw: true, text: "", text_sha256: "a", version: 1, accepted_at: null, withdrawn_at: null },
    "/v1/agents/engine-catalogue": { available: true, voices: [], models: [] },
    [`/v1/agents/engine-catalogue?agent_id=${AGENT_ID}`]: { available: true, voices: [], models: [] },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    [`/v1/inbound-lines/${LINE_ID}`]: lineRow(),
    [`/v1/agents/${AGENT_ID}`]: agent(),
    [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
    "/v1/copilot/conversation?limit=50": { turns: [], has_more: false },
    ...over,
  };
}

describe("what the brief's Continue waits for", () => {
  const doc = (state: "reading" | "read" | "failed") =>
    ({ upload_id: state, name: `${state}.pdf`, source_kind: "pdf", state, detail: null, reaches_agents: true }) as const;

  it("waits for words being heard, a file being sent, then files being read; never for a failed or read one", () => {
    expect(briefWaitingFor({ documents: [], sending: false, hearing: true })).toBe("Waiting for your words to reach the box.");
    expect(briefWaitingFor({ documents: [], sending: true, hearing: false })).toBe("Waiting for your file to finish sending.");
    expect(briefWaitingFor({ documents: [doc("reading")], sending: false, hearing: false })).toBe(
      "Waiting for your file to be read. Or remove it.",
    );
    expect(briefWaitingFor({ documents: [doc("reading"), doc("reading")], sending: false, hearing: false })).toBe(
      "Waiting for your files to be read. Or remove them.",
    );
    expect(briefWaitingFor({ documents: [doc("failed"), doc("read")], sending: false, hearing: false })).toBeNull();
  });
});

/** The go-live guide of an account that has done none of it. */
const GO_LIVE_TODO = {
  due: false,
  owed_at: null,
  finished_at: null,
  dismissed_at: null,
  current: "verify",
  verify: "todo",
  number: "locked",
  numbers: 0,
  switch_on: "todo",
  live_agents: 0,
};

/** The first test call, as the calls list sends it. */
const TEST_CALL: CallSummary = {
  id: "0192f3a4-0000-7000-8000-00000000c001",
  agent_id: AGENT_ID,
  campaign: null,
  inbound_line: null,
  agent_name: "Anjali",
  direction: "outbound",
  status: "completed",
  caller_e164: null,
  started_at: "2026-10-23T05:00:00Z",
  created_at: "2026-10-23T05:00:00Z",
  duration_s: 72,
  outcome_tag: null,
  summary_state: "ready",
  test_call: true,
  cut_short: false,
  sentiment: null,
  summary: "Suresh wants a 3 BHK in Kondapur.",
  headline: null,
  lead_id: null,
  live_state: null,
};

describe("the pieces and where an owner resumes", () => {
  it("starts above zero, with only the account done", () => {
    const pieces = piecesOf({ run: run(), agent: null, calls: undefined });
    expect(pieces.filter((piece) => piece.done).map((piece) => piece.id)).toEqual(["account"]);
    expect(pieces).toHaveLength(7);
    const working = piecesOf({ run: built(), agent: agent(), calls: [], work: WORK });
    expect(working.filter((piece) => !piece.done).map((piece) => piece.id)).toEqual(["call"]);
    // Listed as soon as it is dialled; done only once it was talked through.
    const callDone = (status: CallSummary["status"]) =>
      piecesOf({ run: built(), agent: agent(), calls: [{ ...TEST_CALL, status }], work: WORK }).at(-1)?.done;
    expect(callDone("ringing")).toBe(false);
    expect(callDone("no_answer")).toBe(false);
    expect(callDone("completed")).toBe(true);
  });

  it("resumes on the step the server's rows say", () => {
    expect(resumeStage({ run: run(), agent: null, calls: undefined })).toBe("brief");
    expect(resumeStage({ run: run({ brief: "x" }), agent: null, calls: undefined })).toBe("questions");
    const named = run({ brief: "x", agent_id: AGENT_ID });
    expect(resumeStage({ run: named, agent: agent(), calls: undefined, work: null })).toBe("agent");
    const writing = { ...WORK, ready: false, writing: true, opening: null };
    // A script Pip is still writing waits on Hear it; "What first?" is never resumed on.
    expect(resumeStage({ run: built(), agent: agent(), calls: [], work: writing })).toBe("hear");
    expect(resumeStage({ run: built(), agent: agent(), calls: [], work: WORK })).toBe("hear");
    expect(resumeStage({ run: built({ finished_at: "2026-10-23T05:00:00Z" }), agent: agent(), calls: [] })).toBe("team");
    expect(stepIndexOf("team")).toBe(3);
    expect(stepIndexOf("questions")).toBe(0);
    // The fallback "What first?" sits under Name and voice on the rail of three.
    expect(stepIndexOf("work")).toBe(1);
  });

  it("holds the card's pick per account, survives bad storage, and posts only what is not drafted yet", () => {
    sessionStorage.clear();
    expect(readCardPick("acme")).toEqual({ job: null, language: null });
    holdCardPick("acme", { job: "call_leads" });
    holdCardPick("acme", { language: "hi-IN" });
    expect(readCardPick("acme")).toEqual({ job: "call_leads", language: "hi-IN" });
    expect(readCardPick("other")).toEqual({ job: null, language: null });
    sessionStorage.setItem("whyb:first-run-card:acme", '{"job":"sell_things","language":7}');
    expect(readCardPick("acme")).toEqual({ job: null, language: null });
    sessionStorage.setItem("whyb:first-run-card:acme", "not json");
    expect(readCardPick("acme")).toEqual({ job: null, language: null });
    forgetCardPick("acme");
    expect(sessionStorage.getItem("whyb:first-run-card:acme")).toBeNull();
    const broken = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(readCardPick("acme")).toEqual({ job: null, language: null });
    broken.mockRestore();

    expect(jobToPost(null, run(), null)).toBeNull();
    expect(jobToPost("answer_calls", run(), null)).toBe("answer_calls");
    expect(jobToPost("answer_calls", built(), WORK)).toBeNull();
    // The other job drafts that work too.
    expect(jobToPost("call_leads", built(), WORK)).toBe("call_leads");
  });

  it("reads the first work from the line or campaign it drafted, and links to its page", () => {
    expect(firstWorkOf(run(), {})).toBeNull();
    const drafting = { script: null, proposal: { status: "drafting" } };
    expect(firstWorkOf(built(), { line: drafting })).toMatchObject({ kind: "line", ready: false, writing: true });
    expect(firstWorkOf(built(), { line: lineRow() })).toEqual(WORK);
    const campaign = built({ jobs: ["call_leads"], campaign_id: "c1" });
    const failed = { script: null, proposal: { status: "failed" } };
    expect(firstWorkOf(campaign, { campaign: failed })).toMatchObject({ kind: "campaign", id: "c1", failed: true });
    expect(workHref("acme", WORK)).toBe(`/c/acme/inbound/${LINE_ID}`);
    expect(workHref("acme", { ...WORK, kind: "campaign", id: "c1" })).toBe("/c/acme/campaigns/c1?tab=script");
  });

  it("follows only the first run's own agent", () => {
    expect(firstAgentOf([agent()], built())?.id).toBe(AGENT_ID);
    expect(firstAgentOf([agent()], run())).toBeNull();
    expect(firstAgentOf([agent({ status: "archived" })], built())).toBeNull();
  });

  it("says what a test call costs from the server's figures, calls rounded down", () => {
    expect(callsLeft(15, 180)).toBe(5);
    expect(callsLeft(4, 180)).toBe(1);
    expect(callsLeft(null, 180)).toBeNull();
    expect(trialMinutesLine(TRIAL)).toBe(
      "Test calls use your 15 free trial minutes: 15 left, about 5 calls. Each call stops at 3 minutes. You can make 10 a day (1 today).",
    );
  });

  it("counts the last call, which runs on whatever is left", () => {
    expect(trialMinutesLine({ ...TRIAL, minutes_left: 2, max_call_seconds: 140 })).toContain(
      "2 left, about 1 call. Each call stops at 2 min 20 s.",
    );
    // Seconds are left: the server still places one, of a minute at most.
    expect(trialMinutesLine({ ...TRIAL, minutes_left: 0, max_call_seconds: 60 })).toContain(
      "under 1 left, about 1 call. Each call stops at 1 minute.",
    );
  });

  it("records in WebM where it can and MP4 on an older iPhone", () => {
    expect(recordingMimeType((type) => type.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(recordingMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(recordingMimeType(() => false)).toBe("");
  });

  it("sends only the questions answered, each with only its kind's field", () => {
    const ask = (id: string, kind: FirstRunQuestion["kind"], options: string[] = []): FirstRunQuestion => ({
      id,
      kind,
      prompt: id,
      hint: "",
      options,
      maps_to: null,
    });
    const questions = [
      ask("q1", "choices", ["Villas", "Plots"]),
      ask("q2", "address"),
      ask("q3", "services"),
      ask("q4", "text"),
      ask("q5", "single_choice", ["Yes", "No"]),
    ];
    const answers = {
      q1: { ...emptyAnswer("q1"), choices: ["Villas"], text: "left over" },
      q2: { ...emptyAnswer("q2"), text: " Kondapur " },
      q3: { ...emptyAnswer("q3"), services: [{ name: "Villa", price: "₹95,00,000" }, { name: "", price: "" }] },
      q4: emptyAnswer("q4"),
      q5: { ...emptyAnswer("q5"), choices: ["Yes"] },
    };
    expect(answersBody(questions, answers)).toEqual({
      answers: [
        { id: "q1", choices: ["Villas"] },
        { id: "q2", text: "Kondapur" },
        { id: "q3", services: [{ name: "Villa", price_inr: "9500000" }] },
        { id: "q5", choices: ["Yes"] },
      ],
    });
    expect(answersBody(questions, {})).toEqual({ answers: [] });
  });

  it("holds an answer that would be dropped or said wrong", () => {
    const of = (kind: FirstRunQuestion["kind"]): FirstRunQuestion =>
      ({ id: "q", kind, prompt: "q", hint: "", options: [], maps_to: null });
    const priced = (name: string, price: string) =>
      answerProblem(of("services"), { ...emptyAnswer("q"), services: [{ name, price }] });
    // "500-800" was sent as 500800, and the agent would have said that price.
    expect(priced("Consultation", "500-800")).toMatch(/one price as a number/);
    expect(priced("", "500")).toBe("Say what each price is for.");
    for (const price of ["", "500", "₹1,500", "1500/-", "౧౫౦౦"]) expect(priced("Consultation", price)).toBeNull();
    const hours = (over: object) =>
      answerProblem(of("hours"), { ...emptyAnswer("q"), hours: { ...emptyAnswer("q").hours, ...over } });
    expect(hours({})).toBeNull();
    expect(hours({ opens: "" })).toBe("Give both times.");
    expect(hours({ again: { opens: "", closes: "" } })).toMatch(/both times of the second opening/);
    expect(hours({ again: { opens: "17:00", closes: "21:00" } })).toMatch(/openings overlap/);
    expect(hours({ again: { opens: "19:00", closes: "21:00" } })).toBeNull();
    expect(hours({ closed: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] })).toMatch(/Pick a day/);
  });

  it("reads the open days and times back as one sentence", () => {
    expect(hoursSummary({ opens: "", closes: "18:00", closed: ["sun"], again: null })).toBe("Mon to Sat");
    expect(hoursSummary({ opens: "09:00", closes: "18:00", closed: ["sun"], again: null })).toBe("Mon to Sat, 9am to 6pm");
    expect(hoursSummary({ opens: "10:30", closes: "13:00", closed: ["tue", "thu", "sun"], again: null })).toBe(
      "Mon, Wed, Fri, Sat, 10:30am to 1pm",
    );
    expect(hoursSummary({ opens: "00:00", closes: "23:59", closed: [], again: null })).toBe("Every day, 24 hours");
    const twice = { opens: "10:00", closes: "13:00", again: { opens: "17:00", closes: "21:00" } };
    expect(hoursSummary({ ...twice, closed: ["sun"] })).toBe("Mon to Sat, 10am to 1pm and 5pm to 9pm");
    // Not said while its second time is still to be typed.
    expect(hoursSummary({ ...twice, again: { opens: "17:00", closes: "" }, closed: [] })).toBe("Every day, 10am to 1pm");
  });

  it("draws a day's open hours where they fall, a night past midnight in two pieces", () => {
    // The columns run from six in the morning to midnight: noon is a third of the way down.
    expect(openBlocks({ opens: "06:00", closes: "12:00", again: null })).toEqual([{ top: 0, height: (6 / 18) * 100 }]);
    // Open before six: the whole day is drawn, so nothing falls off the top.
    expect(openBlocks({ opens: "00:00", closes: "12:00", again: null })).toEqual([{ top: 0, height: 50 }]);
    expect(openBlocks({ opens: "18:00", closes: "03:00", again: null })).toEqual([
      { top: 0, height: 12.5 },
      { top: 75, height: 25 },
    ]);
    expect(openBlocks({ opens: "18:00", closes: "00:00", again: null })).toEqual([{ top: 75, height: 25 }]);
    expect(openBlocks({ opens: "", closes: "18:00", again: null })).toEqual([]);
    // Open twice: both stand on the one scale, the afternoon empty between them.
    expect(openBlocks({ opens: "06:00", closes: "12:00", again: { opens: "18:00", closes: "24:00" } })).toEqual([
      { top: 0, height: (6 / 18) * 100 },
      { top: (12 / 18) * 100, height: (6 / 18) * 100 },
    ]);
  });

  it("names its works by their cards and a language by its own script", () => {
    expect(jobsTitle(["call_leads", "answer_calls"])).toBe("Answer my calls + 1 more");
    expect(jobsTitle(["call_leads"])).toBe("Call people");
    expect(languageGlyph("te-IN")).toBe("తె");
  });

  it("shows the call as its row says, and a limit as a limit", () => {
    const base = { preparing: false, placing: false, placedStatus: "queued" as const, callStatus: null, refused: false, failed: false, limit: false };
    expect(callPhaseOf({ ...base, preparing: true, placedStatus: null })).toBe("preparing");
    expect(callPhaseOf({ ...base, placing: true, placedStatus: null })).toBe("dialling");
    expect(callPhaseOf(base)).toBe("dialling");
    expect(callPhaseOf({ ...base, callStatus: "ringing" })).toBe("ringing");
    expect(callPhaseOf({ ...base, callStatus: "in_progress" })).toBe("talking");
    expect(callPhaseOf({ ...base, callStatus: "completed" })).toBe("ended");
    expect(callPhaseOf({ ...base, callStatus: "no_answer" })).toBe("missed");
    expect(callPhaseOf({ ...base, placedStatus: "blocked", limit: true })).toBe("limit");
    expect(callPhaseOf({ ...base, failed: true })).toBe("error");
    expect(isLimitRule("trial_daily_cap")).toBe(true);
    expect(isLimitRule("trial_minutes_used")).toBe(true);
    expect(isLimitRule("trial_line_busy")).toBe(false);
  });

  it("reads the first work from a brief only when it plainly asks for one", () => {
    expect(jobFromBrief(BRIEF_TEXT)).toBe("call_leads");
    expect(jobFromBrief("We call our registered users to remind them of renewals.")).toBe("call_leads");
    expect(jobFromBrief("Answer our calls after hours and note what people need.")).toBe("answer_calls");
    expect(jobFromBrief("When customers call us, take their order.")).toBe("answer_calls");
    // A call back is not a list of people to call; neither, or both, suggests nothing.
    expect(jobFromBrief("We sell flats in Kondapur. If they are busy, call back later.")).toBeNull();
    expect(jobFromBrief("Answer incoming calls and call new leads every morning.")).toBeNull();
    expect(jobFromBrief(null)).toBeNull();
  });

  it("says why the default voice is not a woman's Studio voice, naming no provider", () => {
    expect(studioFallbackLine("studio_unavailable")).toBe("Studio voices aren't available right now, so it uses a Clear voice.");
    expect(studioFallbackLine(null)).toBeNull();
    expect(voicePickNote("studio_minutes_used", true)).toBe(
      `Your trial's Studio minutes are used, so it uses a Clear voice. ${NOT_FEMALE_LINE}`,
    );
    expect(voicePickNote(null, false)).toBeNull();
    expect(NOT_FEMALE_LINE).not.toMatch(/bolna|cartesia/i);
  });
});

describe("meet your agent", () => {
  it("starts in the server's language for a new agent even when it arrives after the first-run read", async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hindiFirst = { ...DEFAULT_AGENT_LANGUAGES, new_agent_language: "hi-IN" };
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": run({ brief: "We sell flats.", questions: { status: "ready", items: [], disclosure: null } }),
        "/v1/agents/languages": () =>
          new Response(
            new ReadableStream({
              async start(controller) {
                await gate;
                controller.enqueue(new TextEncoder().encode(JSON.stringify(hindiFirst)));
                controller.close();
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    release();
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Speaks first in" }) as HTMLSelectElement).value).toBe("hi-IN"),
    );
  });

  it("opens on Your business, with the rail as its one counter", async () => {
    await renderClientPage(page, routes());
    expect(await screen.findByRole("heading", { name: BRIEF_TITLE })).toBeTruthy();
    expect(screen.queryByText(/of 7 ready/)).toBeNull();
    // The first step: nothing to go back to.
    expect(screen.queryByRole("button", { name: /^Back$/ })).toBeNull();
    expect(screen.getByText("Step 1 of 3 ·", { exact: false })).toBeTruthy();
  });

  it("makes the agent from the default agent's name and the language picked, then offers its voice", async () => {
    const atName = run({ brief: "We sell flats.", questions: { status: "ready", items: [], disclosure: null } });
    const named = { ...atName, agent_id: AGENT_ID, language_primary: "te-IN", languages_extra: ["en-IN"] };
    const table = routes({ "/v1/first-run": atName, "PUT /v1/first-run/agent": named });
    const { calls } = await renderClientPage(page, table);
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("heading", { name: "Name your agent" })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Anjali");
    // Asked on the first card: here it is shown, to change, and not asked again.
    expect((screen.getByRole("combobox", { name: "Speaks first in" }) as HTMLSelectElement).value).toBe("te-IN");
    // The card beside it is about to be this agent, so it follows the name as it is typed: on it, on
    // its one line for a phone, and in what it says when asked who is speaking.
    const card = within(screen.getByRole("complementary", { name: "Your agent as it takes shape" }));
    expect(card.getAllByText("Anjali")).toHaveLength(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Swathi" } });
    expect(card.getAllByText("Swathi")).toHaveLength(2);
    expect(card.getByText(/^This is Swathi/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Anjali" } });
    // No script is written on this step: there is nothing to write.
    expect(screen.queryByText(/opening line/i)).toBeNull();
    (table as Record<string, unknown>)["/v1/agents"] = [agent()];
    fireEvent.click(screen.getByRole("button", { name: /Choose its voice/ }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.path === "/v1/first-run/agent")).toBe(true));
    const sent = calls.find((call) => call.path === "/v1/first-run/agent");
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({ name: "Anjali", language_primary: "te-IN" });
    expect(await screen.findByRole("heading", { name: "Its voice" })).toBeTruthy();
  });

  it("takes the job and language on the first card, then posts the job once the agent is made, with no What first? screen", async () => {
    const typed = "We sell flats in Kondapur.";
    const briefed = run({ brief: typed, questions: { status: "ready", items: [], disclosure: null } });
    const named = { ...briefed, agent_id: AGENT_ID, language_primary: "hi-IN", languages_extra: ["en-IN"] };
    const drafted = { ...named, jobs: ["answer_calls" as const], line_id: LINE_ID };
    const table: Record<string, unknown> = routes({
      "PUT /v1/first-run/brief": briefed,
      "PUT /v1/first-run/agent": named,
      "POST /v1/first-run/work": drafted,
      [`/v1/agents/engine-catalogue?agent_id=${AGENT_ID}`]: { available: true, voices: [], models: [] },
      "/v1/trial": TRIAL,
      "/v1/legal/readiness": READINESS,
      "/v1/compliance/outbound-pledge": PLEDGE,
    });
    const { calls } = await renderClientPage(page, table);
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: typed } });
    // The brief names no job, so Continue waits for one, saying so.
    const go = screen.getByRole("button", { name: /Continue/ });
    expect(go.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Pick what it does first.")).toBeTruthy();
    // No generated copy yet: no examples to tap in.
    expect(screen.queryByRole("button", { name: "Examples" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Answer my calls/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Speaks first in" }), { target: { value: "hi-IN" } });
    fireEvent.click(go);
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.path === "/v1/first-run/brief")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === "/v1/first-run/brief")?.body ?? "{}")).toEqual({
      brief: typed,
      job: "answer_calls",
    });
    // The job cannot go before there is an agent.
    expect(calls.some((call) => call.path === "/v1/first-run/work")).toBe(false);
    table["/v1/first-run"] = briefed;

    // The questions (none here), then Name and voice in the card's language.
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("heading", { name: "Name your agent" })).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Speaks first in" }) as HTMLSelectElement).value).toBe("hi-IN");
    expect(screen.getByText("Step 2 of 3 ·", { exact: false })).toBeTruthy();
    table["/v1/agents"] = [agent({ language_primary: "hi-IN", reply_languages: ["hi-IN", "en-IN"] })];
    table["/v1/first-run"] = named;
    fireEvent.click(screen.getByRole("button", { name: /Choose its voice/ }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.path === "/v1/first-run/work")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === "/v1/first-run/work")?.body ?? "{}")).toEqual({ job: "answer_calls" });
    expect(JSON.parse(calls.find((call) => call.path === "/v1/first-run/agent")?.body ?? "{}")).toMatchObject({
      language_primary: "hi-IN",
      languages_extra: ["en-IN"],
    });
    await waitFor(() => expect(readCardPick("acme").job).toBeNull());
    table["/v1/first-run"] = drafted;

    // Continue after the voice goes straight to Hear it.
    expect(await screen.findByRole("heading", { name: "Its voice" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("heading", { name: "Hear Anjali on your phone" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What should Anjali do first?" })).toBeNull();
    expect(calls.filter((call) => call.path === "/v1/first-run/work")).toHaveLength(1);
  });

  it("lets the voices be heard while the job is on its way, and Continue pressed early waits for it", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const atName = run({ brief: "We sell flats.", questions: { status: "ready", items: [], disclosure: null } });
    const named = { ...atName, agent_id: AGENT_ID, language_primary: "te-IN", languages_extra: ["en-IN"] };
    const table = routes({
      "/v1/first-run": atName,
      "PUT /v1/first-run/agent": named,
      "POST /v1/first-run/work": () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              await gate;
              const drafted = { ...named, jobs: ["answer_calls"], line_id: LINE_ID };
              controller.enqueue(new TextEncoder().encode(JSON.stringify(drafted)));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      "/v1/trial": TRIAL,
      "/v1/legal/readiness": READINESS,
      "/v1/compliance/outbound-pledge": PLEDGE,
    });
    holdCardPick("acme", { job: "answer_calls" });
    await renderClientPage(page, table);
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    await screen.findByRole("heading", { name: "Name your agent" });
    (table as Record<string, unknown>)["/v1/agents"] = [agent({ reply_languages: ["te-IN", "en-IN"] })];
    fireEvent.click(screen.getByRole("button", { name: /Choose its voice/ }));
    await screen.findByRole("heading", { name: "Its voice" });
    const go = await waitFor(() => {
      const button = screen.getByRole("button", { name: /Continue/ });
      expect(button.getAttribute("aria-busy")).toBeNull();
      return button;
    });
    // The same button was just pressed, and for a tenth of a second it takes no second press.
    await act(() => new Promise<void>((over) => setTimeout(over, 150)));
    fireEvent.click(go);
    await waitFor(() => expect(go.getAttribute("aria-busy")).toBe("true"));
    release();
    expect(await screen.findByRole("heading", { name: "Hear Anjali on your phone" })).toBeTruthy();
  });

  it("ticks the job the brief plainly asks for on the card, and the owner's tap wins", async () => {
    await renderClientPage(page, routes());
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: BRIEF_TEXT } });
    expect((screen.getByRole("radio", { name: /Call people/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Ticked from what you wrote. Change it if you like.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Answer my calls/ }));
    expect((screen.getByRole("radio", { name: /Answer my calls/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText("Ticked from what you wrote. Change it if you like.")).toBeNull();
    expect(readCardPick("acme").job).toBe("answer_calls");
    // The example drawn on each card is a picture: heard, a job is its name and its one line.
    const line = "Picks up when people ring your number, day or night.";
    expect(screen.getByRole("radio", { name: "Answer my calls", description: line })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Call people" })).toBeTruthy();
  });

  it("says a file over the card can be dropped, keeping the tools, and takes it back when it leaves", async () => {
    await renderClientPage(page, routes());
    const box = await screen.findByRole("textbox", { name: BRIEF_TITLE });
    const carried = { dataTransfer: { types: ["Files"], files: [] } };
    fireEvent.dragOver(box, carried);
    expect(screen.getByText("Drop your file here")).toBeTruthy();
    // A recording ends when its button is hidden, so the button stays.
    expect(screen.getByRole("button", { name: "Say it" })).toBeTruthy();
    fireEvent.dragLeave(box, { ...carried, relatedTarget: document.body });
    expect(screen.queryByText("Drop your file here")).toBeNull();
  });

  it("offers the account's own examples, never the neutral ones, and adds a tapped one to the box once", async () => {
    const goal = "Help them install the app and add their first expense.";
    await renderClientPage(
      page,
      routes({
        "/v1/business-copy": { ...NO_BUSINESS_COPY, placeholders: { ...PLACEHOLDERS_FOR_BRIEF, call_goal: goal } },
      }),
    );
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    fireEvent.click(await screen.findByRole("button", { name: "Examples" }));
    const list = screen.getByRole("list", { name: "Examples for your business" });
    // Only what the copy wrote: its empty brief and the neutral set are not offered.
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: /What a good call does/ }));
    expect(box.value).toBe(goal);
    expect((within(list).getByRole("button", { name: /What a good call does/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("waits on Hear it while Pip writes what the work says", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/inbound-lines/${LINE_ID}`]: lineRow({ script: null, proposal: { id: "p1", status: "drafting", requested_at: "2026-11-16T00:00:00Z", left_out: [] } }),
      }),
    );
    expect(await screen.findByRole("heading", { name: "Writing what Anjali says" })).toBeTruthy();
    expect(screen.getByText("Pip is writing what it says…").getAttribute("role")).toBe("status");
    // What is on hand is ticked; what is being written is not.
    const parts = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(parts).toContain("Its voice, ready");
    expect(parts).toContain("What it says first, being written");
    expect(screen.getByText("Step 3 of 3 ·", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Call me$/ })).toBeNull();
  });

  it("with the card's pick lost, shows What first? once, ticked from the brief, drafting only on Continue (C9)", async () => {
    const named = built({ line_id: null, jobs: [], brief: BRIEF_TEXT });
    const drafted = built({ line_id: null, campaign_id: LINE_ID, jobs: ["call_leads"], brief: BRIEF_TEXT });
    const table = routes({
      "/v1/first-run": named,
      "/v1/agents": [agent()],
      [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
      "POST /v1/first-run/work": drafted,
      [`/v1/campaigns/${LINE_ID}/workspace`]: { script: null, proposal: { id: "p1", status: "drafting" } },
    });
    const { calls } = await renderClientPage(page, table);
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("heading", { name: "What should Anjali do first?" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Call people/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: /Answer my calls/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Ticked from what you wrote. Change it if you like.")).toBeTruthy();
    // Ticked is not drafted: nothing is written until the owner presses.
    expect(calls.some((call) => call.path === "/v1/first-run/work")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.path === "/v1/first-run/work")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === "/v1/first-run/work")?.body ?? "{}")).toEqual({ job: "call_leads" });
  });

  it("drafts a line on Answer my calls, says Pip is writing it, and offers Hear it once written", async () => {
    const named = built({ line_id: null, jobs: [] });
    const drafted = built();
    const table = routes({
      "/v1/first-run": named,
      "/v1/agents": [agent()],
      [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
      "PUT /v1/first-run/agent": named,
      "POST /v1/first-run/work": drafted,
      [`/v1/inbound-lines/${LINE_ID}`]: lineRow({ script: null, proposal: { id: "p1", status: "drafting", requested_at: "2026-11-16T00:00:00Z", left_out: [] } }),
    });
    const { calls } = await renderClientPage(page, table);
    // An agent with no work yet resumes on its name and voice; Continue goes on.
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByRole("heading", { name: "What should Anjali do first?" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: /Answer my calls/ }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.path === "/v1/first-run/work")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.path === "/v1/first-run/work")?.body ?? "{}")).toEqual({ job: "answer_calls" });
    expect(await screen.findByText("Pip is writing what it says…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Hear it/ })).toBeNull();
  });

  it("shows the trade's example only as a placeholder, offers no other trade's, and says the audio is not kept", async () => {
    await renderClientPage(page, routes({ "/v1/first-run": run({ jobs: ["answer_calls"], language_primary: "te-IN" }) }));
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    // An example kept as the value would be saved on Continue as if the owner wrote it.
    expect(box.value).toBe("");
    expect(box.placeholder.length).toBeGreaterThan(20);
    expect(screen.queryByRole("heading", { name: "Start from another example" })).toBeNull();
    // Said once speaking is chosen, beside what it is about.
    expect(screen.queryByText(/Only the text is kept, not the audio./)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Say it" }));
    expect(screen.getByText(/Only the text is kept, not the audio./)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Talk it through with Pip/ })).toBeTruthy();
  });

  it("starts the brief from the account's own written brief once it has landed", async () => {
    const own = "We run an app that helps farmers keep their accounts. We call registered users to help them.";
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": run({ jobs: ["answer_calls"], language_primary: "te-IN" }),
        "/v1/business-copy": { ...NO_BUSINESS_COPY, placeholders: { ...PLACEHOLDERS_FOR_BRIEF, script_brief: own } },
      }),
    );
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe(own));
    expect(screen.getByText("Written from your business profile. Change anything.")).toBeTruthy();
  });

  it("keeps every key typed fast, and never puts the account's late brief into a box being typed in (C3-a)", async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const own = "Help farmers view their farm data";
    const { calls } = await renderClientPage(
      page,
      routes({
        // The account's own brief is written by a job after sign-up and lands mid-step.
        "/v1/business-copy": () =>
          new Response(
            new ReadableStream({
              async start(controller) {
                await gate;
                const body = { ...NO_BUSINESS_COPY, placeholders: { ...PLACEHOLDERS_FOR_BRIEF, script_brief: own } };
                controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
                controller.close();
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      }),
    );
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    expect(box.value).toBe("");
    // The owner puts the cursor in the empty box; the account's brief lands before the first key.
    act(() => box.focus());
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(calls.some((call) => call.path === "/v1/business-copy")).toBe(true);
    expect(box.value).toBe("");
    // 803 characters, one key at a time with no delay, each built on what the box holds then,
    // as a browser does.
    const typed = `${BRIEF_TEXT} Free for farmers. Hyderabad, Telangana. Call only between 9am and 6pm.`.padEnd(803, " ok").slice(0, 803);
    for (const key of Array.from(typed)) fireEvent.input(box, { target: { value: box.value + key } });
    expect(box.value).toBe(typed);
    expect(box.value.length).toBe(803);
    expect(screen.getByText(`803 of 4000`)).toBeTruthy();
    expect(screen.queryByText("Written from your business profile. Change anything.")).toBeNull();
  });

  it.each([
    ["Ravi", false],
    ["Akshita", true],
  ])("says the voice note only of the voice the build chose (%s), never of one picked since (C8-a)", async (built, said) => {
    const voice = (voice_id: string, label: string) => ({
      voice_id,
      label,
      rung: "studio",
      is_custom: false,
      language_note: "Speaks Telugu",
      languages: ["te-IN"],
      gender: null,
      tones: [],
      offerable: true,
      preview_available: false,
      reason: null,
      standing: "offered",
    });
    const atVoice = (label: string) =>
      run({
        brief: "We sell flats.",
        agent_id: AGENT_ID,
        language_primary: "te-IN",
        questions: { status: "ready", items: [], disclosure: null },
        build: {
          ...run().build,
          steps: STEPS.map((step) =>
            step === "voice"
              ? { step, state: "done", label, rung: "studio", not_female: true, documents_used: 0 }
              : { step, state: "waiting", label: null, not_female: false, documents_used: 0 },
          ),
        },
      });
    const catalogue = { available: true, studio_available: true, note: "", voices: [voice("engine:v1", "Akshita"), voice("engine:v2", "Ravi")], models: [] };
    await renderClientPage(
      page,
      routes({ "/v1/first-run": atVoice(built), "/v1/agents": [agent()], "/v1/agents/engine-catalogue": catalogue }),
    );
    const inUse = (await screen.findByRole("radio", { name: /Akshita/ })).closest("label")!;
    expect(within(inUse).queryByText(NOT_FEMALE_LINE) !== null).toBe(said);
    // Never beside a voice it is not about.
    expect(screen.queryAllByText(NOT_FEMALE_LINE)).toHaveLength(said ? 1 : 0);
  });

  it("keeps what was typed in the brief through Pip and back (journey audit E1)", async () => {
    await renderClientPage(page, routes());
    const typed = "We repair two-wheelers in Guntur and pick them up from home.";
    const box = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: /Talk it through with Pip/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    const again = (await screen.findByRole("textbox", { name: BRIEF_TITLE })) as HTMLTextAreaElement;
    expect(again.value).toBe(typed);
  });

  it("lists the brief's files by state: being read, read but not on calls, and unreadable with a way to try another", async () => {
    const reading = "0192f3a4-0000-7000-8000-00000000d001";
    const pdf = "0192f3a4-0000-7000-8000-00000000d002";
    const broken = "0192f3a4-0000-7000-8000-00000000d003";
    const withFiles = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      documents: [
        { upload_id: reading, name: "menu.jpg", source_kind: "image", state: "reading", detail: null, reaches_agents: true },
        { upload_id: pdf, name: "prices.pdf", source_kind: "pdf", state: "read", detail: null, reaches_agents: false },
        { upload_id: broken, name: "old.xlsx", source_kind: "xlsx", state: "failed", detail: "No words found.", reaches_agents: true },
      ],
      documents_left: 0,
    });
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": withFiles,
        [`DELETE /v1/first-run/documents/${broken}`]: { ...withFiles, documents: withFiles.documents.slice(0, 2), documents_left: 1 },
      }),
    );
    await screen.findByText("That's the most files for now. Add more under Knowledge.");
    const step = screen.getByRole("region", { name: "This step" });
    expect(within(step).getByText("menu.jpg")).toBeTruthy();
    expect(within(step).getByText("Reading it…")).toBeTruthy();
    expect(within(step).getByText("Read. Not used on calls yet.")).toBeTruthy();
    expect(within(step).getByText("Could not read this file.")).toBeTruthy();
    // At the bound, no picker: the line says where more go.
    expect(within(step).getByText("That's the most files for now. Add more under Knowledge.")).toBeTruthy();
    fireEvent.click(within(step).getByRole("button", { name: "Try another file" }));
    await waitFor(() =>
      expect(calls.some((call) => call.method === "DELETE" && call.path === `/v1/first-run/documents/${broken}`)).toBe(true),
    );
  });

  it("greys Continue with its reason while a file is read, and gives it back by itself when the read lands", async () => {
    const MENU = "0192f3a4-0000-7000-8000-00000000d020";
    const menu = { upload_id: MENU, name: "menu.jpg", source_kind: "image", state: "reading", detail: null, reaches_agents: true } as const;
    const reading = run({ jobs: ["answer_calls"], language_primary: "te-IN", documents: [menu], documents_left: 2 });
    const table = routes({ "/v1/first-run": reading, "PUT /v1/first-run/brief": reading });
    const { calls } = await renderClientPage(page, table);
    const go = (await screen.findByRole("button", { name: /Continue/ })) as HTMLButtonElement;
    expect(go.getAttribute("aria-disabled")).toBe("true");
    // Still in the tab order, so its reason can be heard where it is.
    expect(go.disabled).toBe(false);
    const reason = screen.getByText("Waiting for your file to be read. Or remove it.");
    expect(go.getAttribute("aria-describedby")).toContain(reason.id);
    fireEvent.click(go);
    fireEvent.submit(go.closest("form")!);
    expect(calls.some((call) => call.path === "/v1/first-run/brief")).toBe(false);
    // The run is polled while a file is reading; the read lands and Continue comes back.
    table["/v1/first-run"] = { ...reading, documents: [{ ...menu, state: "read" }] };
    await waitFor(() => expect(go.getAttribute("aria-disabled")).toBeNull(), { timeout: 4000 });
    expect(screen.queryByText(/Waiting for your file/)).toBeNull();
    fireEvent.click(go);
    await waitFor(() =>
      expect(calls.filter((call) => call.method === "PUT" && call.path === "/v1/first-run/brief")).toHaveLength(1),
    );
  });

  it("does not hold Continue for a file that could not be read: it shows failed with Remove", async () => {
    const OLD = "0192f3a4-0000-7000-8000-00000000d021";
    const failed = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      documents: [{ upload_id: OLD, name: "old.xlsx", source_kind: "xlsx", state: "failed", detail: null, reaches_agents: true }],
      documents_left: 2,
    });
    await renderClientPage(page, routes({ "/v1/first-run": failed }));
    const go = (await screen.findByRole("button", { name: /Continue/ })) as HTMLButtonElement;
    expect(go.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByText("Could not read this file.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove old.xlsx" })).toBeTruthy();
  });

  it("uploads a brief file through the knowledge upload, then records it on the first run", async () => {
    const UPLOAD = "0192f3a4-0000-7000-8000-00000000d010";
    // `apiUpload` is an XMLHttpRequest (upload progress); `knowledgeUploads.test.tsx` has the full stub.
    const sentUploads: string[] = [];
    class UploadXhr {
      status = 0;
      responseText = "";
      withCredentials = false;
      readonly upload = new EventTarget();
      private readonly events = new EventTarget();
      private url = "";
      open(_method: string, url: string) {
        this.url = url;
      }
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === "content-type" ? "application/json" : null;
      }
      addEventListener(type: string, listener: EventListener) {
        this.events.addEventListener(type, listener);
      }
      abort() {}
      send() {
        sentUploads.push(this.url);
        queueMicrotask(() => {
          this.status = 201;
          this.responseText = JSON.stringify({ id: UPLOAD, name: "menu.docx" });
          this.events.dispatchEvent(new Event("load"));
        });
      }
    }
    vi.stubGlobal("XMLHttpRequest", UploadXhr);
    const before = run({ jobs: ["answer_calls"], language_primary: "te-IN" });
    const { calls, container } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": before,
        "POST /v1/first-run/documents": {
          ...before,
          documents: [
            { upload_id: UPLOAD, name: "menu.docx", source_kind: "docx", state: "reading", detail: null, reaches_agents: true },
          ],
          documents_left: 2,
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add a file" }));
    const input = container.querySelector<HTMLInputElement>("input[type=file]");
    const file = new File(["Idli 40"], "menu.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    fireEvent.change(input!, { target: { files: [file] } });
    const step = screen.getByRole("region", { name: "This step" });
    expect(await within(step).findByText("Reading it…")).toBeTruthy();
    vi.unstubAllGlobals();
    expect(sentUploads).toHaveLength(1);
    expect(sentUploads[0].endsWith("/v1/kb/uploads")).toBe(true);
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual(["/v1/first-run/documents"]);
    const linked = calls.find((call) => call.path === "/v1/first-run/documents");
    expect(JSON.parse(linked?.body ?? "{}")).toEqual({ upload_id: UPLOAD });
  });

  it("on the team step, Go live is the next step with its current step's button, from the go-live guide", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built({ jobs: ["answer_calls", "call_new_leads"], finished_at: "2026-10-23T05:00:00Z" }),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/go-live": { due: false, owed_at: null, finished_at: null, dismissed_at: null, current: "move", move: { state: "done", total: 0, agents: [] }, verify: "todo", number: "locked", numbers: 0, switch_on: "todo", live_agents: 0 },
      }),
    );
    expect(await screen.findByRole("heading", { name: "Anjali is on your team" })).toBeTruthy();
    const card = await screen.findByRole("region", { name: "Go live" });
    // It opens the guide, which has the step's own button.
    expect(await screen.findByRole("button", { name: "See your steps" })).toBeTruthy();
    // The guide's own three steps, and what the second waits on.
    expect(within(card).getAllByRole("listitem").slice(0, 3).map((row) => row.textContent)).toEqual([
      expect.stringContaining("Verify your business"),
      expect.stringMatching(/Get your number.*Needs credit first/),
      expect.stringContaining("Put it live"),
    ]);
    expect(screen.getByText("Until you go live, it only makes test calls to you.")).toBeTruthy();
    const leads = screen.getByRole("region", { name: "Connect your website form or ads" });
    expect(within(leads).getByRole("link", { name: "Connect" }).getAttribute("href")).toBe("/c/acme/lead-sources");
    // What its work says first, read only: the words are changed on the work's own page.
    expect(within(screen.getByRole("complementary", { name: "Your agent" })).getByText(OPENING)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("says the agent is live once it takes calls, not that it is ready for tests", async () => {
    const { container } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built({ finished_at: "2026-10-23T05:00:00Z" }),
        "/v1/agents": [agent()],
        "/v1/trial": TRIAL,
        "/v1/go-live": { ...GO_LIVE_TODO, current: "done", verify: "done", agreements: "done", pledge: "done", number: "done", switch_on: "done" },
      }),
    );
    expect(await screen.findByRole("region", { name: "You're live" })).toBeTruthy();
    expect(container.textContent).toContain("Your agent is taking calls.");
    expect(container.textContent).not.toContain("Ready for test calls");
  });

  it("leaves a guide finished before without asking the server to finish it again", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built({ finished_at: "2026-10-23T05:00:00Z" }),
        "/v1/agents": [agent()],
        "/v1/trial": TRIAL,
        "/v1/go-live": GO_LIVE_TODO,
      }),
    );
    nav.pushed.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: /Go to Dashboard/ }));
    await waitFor(() => expect(nav.pushed).toEqual(["/c/acme"]));
    expect(calls.some((call) => call.path === "/v1/first-run/finish")).toBe(false);
  });

  it("a finished run whose agent was deleted offers a new agent or the way back, never a blank step", async () => {
    // The roster's empty state ("Meet your agent") links here, so an owner who deleted their
    // only agent arrives on the team step with no agent to show.
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built({ finished_at: "2026-10-23T05:00:00Z" }),
        "/v1/agents": [],
      }),
    );
    // The step's section is drawn again once the stage is known, so it is found after the text.
    await screen.findByText("Your first agent was deleted.");
    const step = screen.getByRole("region", { name: "This step" });
    expect(within(step).getByRole("link", { name: "New agent" }).getAttribute("href")).toBe("/c/acme/agents/new");
    expect(within(step).getByRole("link", { name: "Bring it back" }).getAttribute("href")).toBe(`/c/acme/agents/${AGENT_ID}`);
    // Nothing left to skip, and no steps to count.
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    expect(screen.queryByText(/Step 3 of 3/)).toBeNull();
  });

  it("puts the go-live steps in order, the first not done current, a review said as such", () => {
    expect(goLiveSteps(undefined).map((step) => step.state)).toEqual(["current", "waiting", "waiting"]);
    const sent = { verify: "in_review" as const, number: "locked" as const };
    expect(goLiveSteps(sent).map((step) => step.state)).toEqual(["in_review", "waiting", "waiting"]);
    const verified = { verify: "done" as const, agreements: "done" as const, number: "ask" as const };
    expect(goLiveSteps(verified).map((step) => step.state)).toEqual(["done", "current", "waiting"]);
    // The agreements close the first step together with the business check, as in the guide.
    expect(goLiveSteps({ ...verified, agreements: "todo" }).map((step) => step.state)).toEqual(["current", "waiting", "waiting"]);
    // A number bought: the draft line it went to answers nobody until it is put live.
    const numbered = { ...verified, number: "done" as const, switch_on: "todo" as const };
    expect(goLiveSteps(numbered).map((step) => [step.id, step.state])).toEqual([
      ["verify", "done"],
      ["number", "done"],
      ["switch_on", "current"],
    ]);
    expect(goLiveSteps({ ...numbered, switch_on: "done" }).every((step) => step.state === "done")).toBe(true);
  });

  it("resumes a drafted, written line on Hear it, showing what the line says first", async () => {
    beside();
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": READINESS,
        "/v1/compliance/outbound-pledge": PLEDGE,
      }),
    );
    // A written line with no call yet resumes on "Hear it".
    expect(await screen.findByRole("heading", { name: "Hear Anjali on your phone" })).toBeTruthy();
    expect(await screen.findByText("It rings you and answers as if you had called Sri Clinic.")).toBeTruthy();
    const card = screen.getByRole("complementary", { name: "Your agent" });
    expect(await within(card).findByText(OPENING)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("says plainly that a written script has no opening line, with the way to write one (C11-d)", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        [`/v1/inbound-lines/${LINE_ID}`]: lineRow({ script: { opening_line: "" } }),
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": READINESS,
        "/v1/compliance/outbound-pledge": PLEDGE,
      }),
    );
    expect(await screen.findByRole("heading", { name: "Hear Anjali on your phone" })).toBeTruthy();
    expect(screen.queryByText("Written when Pip writes its script.")).toBeNull();
    // On a phone too, where the card is one line while there are words to say.
    const card = screen.getByRole("complementary", { name: "Your agent" });
    expect(await within(card).findByText("No opening line yet.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Write one" }).getAttribute("href")).toContain(`/inbound/${LINE_ID}`);
  });

  it("waits for the phone's code, and not for a tick, once every box is ticked", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        "POST /v1/trial/own-number": { attested: false, needs_code: true },
      }),
    );
    fireEvent.change(await screen.findByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    expect(await screen.findByRole("button", { name: "Send the code" })).toBeTruthy();
    expect(screen.queryByText("Tick each box above.")).toBeNull();
    expect(screen.getByText("Enter the code from WhatsApp first.")).toBeTruthy();
  });

  it("holds the call until every outstanding tick is ticked, then accepts each and rings", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": READINESS,
        "/v1/compliance/outbound-pledge": PLEDGE,
        "POST /v1/legal/acceptances": { ...READINESS, documents: [], outstanding_documents: 0 },
        "POST /v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    expect(call.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Tick each box above.")).toBeTruthy();
    fireEvent.click(call);
    expect(calls.some((entry) => entry.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: /I accept the Terms of Service/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /no-cold-calls pledge/ }));
    expect(call.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    expect(call.getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByText("Tick each box above.")).toBeNull();
    fireEvent.click(call);
    expect(await screen.findByText("Dialling your phone")).toBeTruthy();
    const posts = calls.filter((entry) => entry.method === "POST").map((entry) => entry.path);
    // The draft line's own engine agent rings: the agent itself is never got ready here.
    expect(posts).toEqual([
      "/v1/legal/acceptances",
      "/v1/compliance/outbound-pledge",
      `/v1/inbound-lines/${LINE_ID}/test-call`,
    ]);
    const placed = calls.find((entry) => entry.path === `/v1/inbound-lines/${LINE_ID}/test-call`);
    expect(JSON.parse(placed?.body ?? "{}")).toEqual({ number: "98765 43210", number_is_mine: true });
  });

  it("asks an owner who signed up with both ticks only whether the number is theirs", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        // What a self-serve signup leaves: every agreement accepted, the pledge current.
        "/v1/legal/readiness": {
          ...READINESS,
          outstanding_documents: 0,
          documents: READINESS.documents.map((doc) => ({ ...doc, state: "accepted" as const })),
        },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true, accepted_version: PLEDGE.version },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    await screen.findByRole("checkbox", { name: /This number is my own/ });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByRole("checkbox", { name: /I accept/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /no-cold-calls pledge/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText("Dialling your phone")).toBeTruthy();
    const posts = calls.filter((entry) => entry.method === "POST").map((entry) => entry.path);
    expect(posts).toEqual([`/v1/inbound-lines/${LINE_ID}/test-call`]);
  });

  it("starts the own-number tick ticked for a number this account already said is its own", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": {
          ...READINESS,
          outstanding_documents: 0,
          documents: READINESS.documents.map((doc) => ({ ...doc, state: "accepted" as const })),
        },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true, accepted_version: PLEDGE.version },
        "POST /v1/trial/own-number": { attested: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    const mine = (await screen.findByRole("checkbox", { name: /This number is my own/ })) as HTMLInputElement;
    expect(mine.checked).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    await waitFor(() => expect(mine.checked).toBe(true));
    // Asked by body, never in the address.
    const asked = calls.filter((entry) => entry.method === "POST" && entry.path === "/v1/trial/own-number");
    // A full number is a call about to be made: the call service is started once, not per keystroke.
    expect(calls.filter((entry) => entry.path === "/v1/trial/get-ready")).toHaveLength(asked.length);
    expect(asked.map((entry) => JSON.parse(entry.body ?? "{}"))).toEqual([{ number: "98765 43210" }]);
    // Another number is its own question: the tick drops until that one is answered.
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43211" } });
    expect(mine.checked).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    await waitFor(() => expect(mine.checked).toBe(true));
    fireEvent.click(call);
    expect(await screen.findByText("Dialling your phone")).toBeTruthy();
    const placed = calls.find((entry) => entry.path === `/v1/inbound-lines/${LINE_ID}/test-call`);
    expect(JSON.parse(placed?.body ?? "{}")).toEqual({ number: "98765 43210", number_is_mine: true });
  });

  it("follows the placed call by its id while it rings, before it has a start time", async () => {
    const CALL_ID = "0192f3a4-0000-7000-8000-00000000c009";
    let placedYet = false;
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: () =>
          placedYet
            ? [
                {
                  id: CALL_ID,
                  agent_id: AGENT_ID,
                  agent_name: "Anjali",
                  direction: "outbound",
                  status: "ringing",
                  caller_e164: null,
                  // Not connected yet, so the server has no start time for it.
                  started_at: null,
                  created_at: new Date().toISOString(),
                  duration_s: null,
                  outcome_tag: null,
                  summary_state: "none",
                  test_call: true,
                  sentiment: null,
                  summary: null,
                  lead_id: null,
                },
              ]
            : [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: () => {
          placedYet = true;
          return { status: "queued", call_handle: "h1", call_id: CALL_ID, blocked_reason: null, blocked_rule: null };
        },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText("Your phone is ringing", {}, { timeout: 8000 })).toBeTruthy();
  }, 15000);

  it("reads the agreements again when they changed while the page was open, and asks for the ticks again", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": READINESS,
        "/v1/compliance/outbound-pledge": PLEDGE,
        "POST /v1/legal/acceptances": problem(409, { type: "https://whybvoice.com/problems/legal_version_not_current", title: "This agreement has changed" }),
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /I accept the Terms of Service/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /no-cold-calls pledge/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText("Read it and tick again.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /I accept the Terms of Service/ }) as HTMLInputElement).checked).toBe(false);
    // The number typed is still there.
    expect((screen.getByRole("textbox", { name: "Your mobile number" }) as HTMLInputElement).value).toBe("98765 43210");
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("goes back to the number box from a call that is dialling", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    fireEvent.click(await screen.findByRole("button", { name: "Wrong number? Change it" }));
    expect((await screen.findByRole("textbox", { name: "Your mobile number" }) as HTMLInputElement).value).toBe("98765 43210");
  });

  it("shows used-up trial Studio minutes as a limit with its way forward, not an error to try again (journey audit E1)", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: problem(422, {
          type: "https://whybvoice.com/problems/trial_studio_minutes_used",
          code: "trial_studio_minutes_used",
          kind: "business_rule",
          title: "Your Studio minutes for the trial are used up",
          detail: "This free trial includes 15 minutes of test calls on Studio voices.",
          remediation: "Switch this agent to a Clear voice, or add credit to keep using Studio.",
        }),
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText(/Switch this agent to a Clear voice/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose a Clear voice" }).getAttribute("href")).toContain("section=voice");
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toContain("tab=credits");
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("says the trial line's refusal in the server's words", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": { ...TRIAL, can_call: false, blocked_reason: "You have used today's test calls." },
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
      }),
    );
    expect(await screen.findByText("You have used today's test calls.")).toBeTruthy();
    // Nothing is asked for a call that cannot be made.
    expect(screen.queryByRole("textbox", { name: "Your mobile number" })).toBeNull();
    expect(screen.queryByText("Before it rings")).toBeNull();
  });

  const NO_LINE =
    "Phone test calls are not switched on yet: the line they ring from is not set up on our side. Until it is, type to your agent on its Training tab to try it.";

  it("without a test line shows what it says and answers typing there, with no retry", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": { ...TRIAL, can_call: false, blocked_reason: NO_LINE, blocked_rule: "trial_calling_not_ready" },
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/rehearse`]: {
          session: "s1",
          reply: "Yes, in Kondapur.",
          cut_short: false,
          stayed_quiet: false,
          actions: [],
          flags: [],
          cost_note: null,
          runs: "saved",
        },
      }),
    );
    // What it says, in full, and the agent answering on this very step (24 Dec 2026).
    expect(await screen.findByRole("heading", { name: "Meet Anjali" })).toBeTruthy();
    expect(screen.getByText("They have a day to visit.")).toBeTruthy();
    expect(screen.getByText(OPENING)).toBeTruthy();
    // What the script does not have is left out, never counted as none.
    expect(screen.queryByText(/^0 /)).toBeNull();
    expect(screen.queryByText("What it can answer")).toBeNull();
    expect(screen.queryByText("If they say no or not now")).toBeNull();
    fireEvent.change(screen.getByLabelText("What the caller says"), { target: { value: "Do you have flats?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Yes, in Kondapur.")).toBeTruthy();
    expect(calls.some((call) => call.path === `/v1/inbound-lines/${LINE_ID}/rehearse`)).toBe(true);
    expect(screen.getByText(NO_LINE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Call me$/ })).toBeNull();
    expect(screen.queryByText(/try again later/i)).toBeNull();
  });

  it("offers what callers ask as lines to send, and keeps what a reply did, its checks and Start again", async () => {
    const reply = {
      session: "s1",
      reply: "I will note Sunday",
      cut_short: true,
      stayed_quiet: false,
      actions: [{ said: "Booked a visit", ran: false }],
      flags: [{ kind: "too_long", reason: "This reply is long for a phone call.", in_script: true }],
      cost_note: "This used your AI allowance.",
      runs: "saved",
    };
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        "/v1/trial": { ...TRIAL, can_call: false, blocked_reason: NO_LINE, blocked_rule: "trial_calling_not_ready" },
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        "/v1/business-copy": { ...NO_BUSINESS_COPY, example_questions: ["Can I see it on Sunday?", "What is the price?"] },
        [`POST /v1/inbound-lines/${LINE_ID}/rehearse`]: reply,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Can I see it on Sunday?" }));
    expect(await screen.findByText("I will note Sunday …")).toBeTruthy();
    const sent = calls.find((call) => call.path === `/v1/inbound-lines/${LINE_ID}/rehearse`);
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ message: "Can I see it on Sunday?", session: null });
    expect(screen.getByText("Only shown, not done")).toBeTruthy();
    expect(screen.getByText("This reply is long for a phone call.")).toBeTruthy();
    expect(screen.getByText("This used your AI allowance.")).toBeTruthy();
    // Asked once: it is a line in the conversation now, and the other is still offered.
    expect(screen.queryByRole("button", { name: "Can I see it on Sunday?" })).toBeNull();
    expect(screen.getByRole("button", { name: "What is the price?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(screen.queryByText("I will note Sunday …")).toBeNull();
    expect(screen.getByRole("button", { name: "Can I see it on Sunday?" })).toBeTruthy();
  });

  it("gives a line the agent never got back to the box, with the refusal", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        "/v1/trial": { ...TRIAL, can_call: false, blocked_reason: NO_LINE, blocked_rule: "trial_calling_not_ready" },
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/rehearse`]: problem(429, { title: "That is enough for today" }),
      }),
    );
    const box = (await screen.findByLabelText("What the caller says")) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "Do you have flats?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("That is enough for today")).toBeTruthy();
    expect(box.value).toBe("Do you have flats?");
  });

  it("types to the agent before the call on a phone, and Enter there never rings", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/rehearse`]: {
          session: "s1", reply: "Yes, in Kondapur.", cut_short: false, stayed_quiet: false, actions: [], flags: [], cost_note: null, runs: "saved",
        },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    fireEvent.change(await screen.findByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(screen.getByRole("button", { name: "Type to it instead" }));
    const box = screen.getByLabelText("What the caller says");
    fireEvent.change(box, { target: { value: "Do you have flats?" } });
    // The browser presses a form's button on Enter unless the key is taken.
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(await screen.findByText("Yes, in Kondapur.")).toBeTruthy();
    expect(calls.some((call) => call.path === `/v1/inbound-lines/${LINE_ID}/test-call`)).toBe(false);
  });

  it("gives a refusal at the press for a missing test line the same way on, never Try again", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
        "/v1/trial": TRIAL,
        "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
        "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: {
          status: "blocked",
          blocked_reason: NO_LINE,
          blocked_rule: "trial_calling_not_ready",
          call_id: null,
        },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText(NO_LINE)).toBeTruthy();
    expect(screen.getByLabelText("What the caller says")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Try again|Call me again/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Continue/ })).toBeTruthy();
  });

  it("reads the brief on the stage while the questions are written, with a way to go on at once", async () => {
    const reading = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: { status: "writing", items: [], disclosure: null },
    });
    await renderClientPage(page, routes({ "/v1/first-run": reading }));
    expect(await screen.findByRole("region", { name: "Reading what you wrote" })).toBeTruthy();
    const stage = screen.getByRole("region", { name: "Reading what you wrote" });
    expect(within(stage).getByText("We sell flats in Kondapur.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Skip the questions/ })).toBeTruthy();
  });

  it("says the questions could not be written, with a retry and a way on", async () => {
    const failed = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: { status: "failed", items: [], disclosure: null },
    });
    const { calls } = await renderClientPage(
      page,
      routes({ "/v1/first-run": failed, "/v1/first-run/brief": failed }),
    );
    expect(await screen.findByRole("heading", { name: "We could not write your questions" })).toBeTruthy();
    expect(screen.queryByText("Your description covers it")).toBeNull();
    expect(screen.getByRole("button", { name: /Continue/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() =>
      expect(calls.some((call) => call.method === "PUT" && call.path === "/v1/first-run/brief")).toBe(true),
    );
    const sent = calls.find((call) => call.method === "PUT" && call.path === "/v1/first-run/brief");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ brief: "We sell flats in Kondapur." });
  });

  it("asks before a reload drops a typed brief or answers not saved yet", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: {
        status: "ready",
        items: ["Do you deliver?", "Where are you?"].map((prompt, at) => ({
          id: `q${at}`,
          kind: "text" as const,
          prompt,
          hint: "",
          options: [],
          maps_to: "facts" as const,
        })),
        disclosure: null,
      },
    });
    const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await renderClientPage(page, routes({ "/v1/first-run": asked }));
    const box = await screen.findByRole("textbox", { name: "Do you deliver?" });
    expect(asks()).toBe(false);
    fireEvent.change(box, { target: { value: "Yes, within 10 km." } });
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    await screen.findByRole("textbox", { name: "Where are you?" });
    expect(asks()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    const brief = await screen.findByRole("textbox", { name: BRIEF_TITLE });
    expect(asks()).toBe(false);
    fireEvent.change(brief, { target: { value: "We sell flats and plots." } });
    expect(asks()).toBe(true);
  });

  it("asks for a price list as a list of services, each with a rupee price", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: {
        status: "ready",
        items: [
          {
            id: "q1",
            kind: "services",
            prompt: "What do you offer?",
            hint: "Quoted to callers.",
            options: [],
            maps_to: "offer",
          },
        ],
        disclosure: null,
      },
    });
    await renderClientPage(page, routes({ "/v1/first-run": asked }));
    expect(await screen.findByRole("heading", { name: "What do you offer?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add another/ }));
    expect(screen.getAllByRole("textbox", { name: /Price \d+, in rupees/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Skip this question/ })).toBeTruthy();
  });

  it("keeps a question answered as shown, the usual hours included, and sends it in its kind's field", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: {
        status: "ready",
        items: [{ id: "q1", kind: "hours", prompt: "When are you open?", hint: "", options: [], maps_to: "hours" }],
        disclosure: null,
      },
    });
    const { calls } = await renderClientPage(
      page,
      routes({ "/v1/first-run": asked, "POST /v1/first-run/answers": asked }),
    );
    expect(await screen.findByText("We are open Mon to Sat, 9am to 6pm.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    // The answers saved, the next step is the agent's name and voice.
    expect(await screen.findByRole("heading", { name: "Name your agent" })).toBeTruthy();
    const sent = calls.find((call) => call.path === "/v1/first-run/answers");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({
      answers: [{ id: "q1", hours: { opens: "09:00", closes: "18:00", closed: ["sun"] } }],
    });
  });

  it("shows the hours already given when the owner comes back, and never saves the usual ones over them", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: {
        status: "ready",
        items: [{ id: "q1", kind: "hours", prompt: "When are you open?", hint: "", options: [], maps_to: "hours" }],
        disclosure: null,
      },
    });
    const { calls } = await renderClientPage(
      page,
      routes({ "/v1/first-run": asked, "POST /v1/first-run/answers": asked }),
    );
    fireEvent.change(await screen.findByLabelText("Closes"), { target: { value: "21:00" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByRole("heading", { name: "Name your agent" });
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(await screen.findByText("We are open Mon to Sat, 9am to 9pm.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByRole("heading", { name: "Name your agent" });
    const sent = calls.filter((call) => call.path === "/v1/first-run/answers");
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[1]?.body ?? "{}").answers[0].hours.closes).toBe("21:00");
  });

  it("goes on after the questions when the owner opens it again, with every answer as it was given", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "Dental clinic in Labbipet.",
      questions: {
        status: "ready",
        items: [
          { id: "q1", kind: "text", prompt: "Which insurance do you accept?", hint: "", options: [], maps_to: null },
          { id: "q2", kind: "hours", prompt: "When are you open?", hint: "", options: [], maps_to: "hours" },
          { id: "q3", kind: "text", prompt: "Where do people park?", hint: "", options: [], maps_to: null },
        ],
        answers: [
          { id: "q1", choices: [], words: "Star Health only", services: [], hours: null },
          {
            id: "q2",
            choices: [],
            words: null,
            services: [],
            hours: { opens: "10:00", closes: "21:00", shut_from: "13:00", opens_again: "17:00", closed: ["sun"] },
          },
        ],
        disclosure: null,
      },
    });
    await renderClientPage(page, routes({ "/v1/first-run": asked }));
    expect(await screen.findByRole("heading", { name: "Name your agent" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(await screen.findByRole("heading", { name: "Which insurance do you accept?" })).toBeTruthy();
    expect(screen.getByDisplayValue("Star Health only")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect((await screen.findByText(/^We are open Mon to Sat/)).textContent).toContain("10am to 1pm and 5pm to 9pm");
  });

  it("reads the first call back as what it caught and what was said, with one next step", async () => {
    const CALL_ID = TEST_CALL.id;
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const summary: CallSummary = { ...TEST_CALL, started_at: startedAt, created_at: startedAt };
    const detail = {
      ...summary,
      caller_id_hidden: false,
      forwarding_test: false,
      forwarded_to_phone: false,
      not_placed_reason: null,
      translation_state: "not_needed",
      notes_language: "en-IN",
      language: "te-IN",
      extraction: {},
      captured: [
        { key: "bhk", label: "BHK", type: "text", core: false, current: true, source: "call", value: "3" },
        { key: "budget", label: "Budget (lakhs)", type: "number", core: false, current: true, source: "call", value: 120 },
      ],
      extraction_valid: true,
      unclear_fields: [],
      next_step_by: null,
      goal: null,
      extraction_needs_review: {},
      has_recording: false,
      disclosure_played: true,
      moments: [],
      mistakes: [],
      quality: null,
      signals: [],
      transcript: [
        { idx: 0, speaker: "agent", start_approximate: false, likely_cut_off: false, phone_company: false, text: "Namaskaram.", redacted: true },
      ],
    };
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [summary],
        [`/v1/calls/${CALL_ID}`]: detail,
        "/v1/trial": TRIAL,
        "/v1/go-live": GO_LIVE_TODO,
        "POST /v1/first-run/finish": problem(503, { title: "The guide could not be closed", detail: "Try again." }),
      }),
    );
    expect(await screen.findByRole("heading", { name: "That was Anjali's first call" })).toBeTruthy();
    expect(screen.getByText("1:12 call. Here is what it heard.")).toBeTruthy();
    expect(await screen.findByText("Suresh wants a 3 BHK in Kondapur.")).toBeTruthy();
    // The lead it left, under the business's own labels.
    const caught = screen.getByRole("region", { name: "What it caught" });
    expect(within(caught).getByText("Budget (lakhs)")).toBeTruthy();
    expect(within(caught).getByText("120")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "How it began" })).getByText("Namaskaram.")).toBeTruthy();
    // The card beside the steps and its counter restate steps 1 and 2; they are gone here.
    expect(screen.queryByRole("complementary", { name: "Your agent as it takes shape" })).toBeNull();
    expect(screen.queryByText(/of 7 ready/)).toBeNull();
    expect(screen.queryByText("Version one")).toBeNull();
    // One primary action; the rest are quiet links.
    expect(screen.getByRole("button", { name: /Next: go live/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Call me again/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Change what it says/ }).getAttribute("href")).toBe(`/c/acme/inbound/${LINE_ID}`);
    expect(screen.getByRole("link", { name: /Company training/ }).getAttribute("href")).toBe("/c/acme/knowledge?tab=training");
    // The conversation is there, folded.
    expect(screen.getByRole("heading", { name: "Read the whole conversation" })).toBeTruthy();
    expect(screen.getByText("Step 3 of 3 ·", { exact: false })).toBeTruthy();
    // On to the team, whose way out stays and says why when the guide could not be closed.
    fireEvent.click(screen.getByRole("button", { name: /Next: go live/ }));
    expect(await screen.findByRole("heading", { name: "Anjali is on your team" })).toBeTruthy();
    nav.pushed.length = 0;
    fireEvent.click(screen.getByRole("button", { name: /Go to Dashboard/ }));
    expect(await screen.findByText("The guide could not be closed")).toBeTruthy();
    expect(nav.pushed).toEqual([]);
  });

  it("refuses a member who may not build agents, in the console's own words", async () => {
    const { calls } = await renderClientPage(
      page,
      routes({
        "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["agents:read"] },
        // The real server refuses this read to a non-owner; it must not be what they see.
        "/v1/first-run": problem(403, { type: "https://whybvoice.com/problems/forbidden", detail: "Forbidden." }),
      }),
    );
    expect(await screen.findByText(/build an agent/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What should your agent do?" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    expect(calls.some((call) => call.path === "/v1/first-run")).toBe(false);
  });

  it("stays and says why when putting the first run aside is refused", async () => {
    await renderClientPage(
      page,
      routes({ "POST /v1/first-run/dismiss": problem(409, { title: "It could not be put aside", detail: "Try later." }) }),
    );
    nav.pushed.length = 0;
    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    expect(await screen.findByText("It could not be put aside")).toBeTruthy();
    expect(nav.pushed).toEqual([]);
    expect(screen.getByRole("heading", { name: BRIEF_TITLE })).toBeTruthy();
  });

  it("shows a failed first read alone, with no steps, card or Skip", async () => {
    await renderClientPage(page, routes({ "/v1/first-run": problem(403, { title: "Not yours to read" }) }));
    expect(await screen.findByText("Not yours to read", {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Your progress" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Your agent as it takes shape" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
  }, 15000);

  it("marks the name's own field when it is empty or refused, and leads to the voices once the agent is made", async () => {
    const atName = run({ brief: "We sell flats.", questions: { status: "ready", items: [], disclosure: null } });
    const table = routes({
      "/v1/first-run": atName,
      "PUT /v1/first-run/agent": problem(409, { type: "https://whybvoice.com/problems/agent_name_taken", detail: "You already have an agent called Anjali." }),
    });
    await renderClientPage(page, table);
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    const box = (await screen.findByRole("textbox", { name: "Name" })) as HTMLInputElement;
    const go = screen.getByRole("button", { name: /Choose its voice/ });
    fireEvent.change(box, { target: { value: " " } });
    fireEvent.click(go);
    expect(screen.getByText("Give it a name.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "Anjali" } });
    expect(box.getAttribute("aria-invalid")).toBeNull();
    // The button takes the next press once the one before it is over.
    await act(() => new Promise<void>((over) => setTimeout(over, 0)));
    fireEvent.click(go);
    expect(await screen.findByText("You already have an agent called Anjali.")).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    // Enter in the box is the step's button, as in a form.
    (table as Record<string, unknown>)["PUT /v1/first-run/agent"] = { ...atName, agent_id: AGENT_ID, language_primary: "te-IN" };
    (table as Record<string, unknown>)["/v1/agents"] = [agent({ name: "Asha", engine_voice_id: null })];
    fireEvent.change(box, { target: { value: "Asha" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const voices = await screen.findByRole("heading", { name: "Its voice" });
    await waitFor(() => expect(document.activeElement).toBe(voices));
    // The same box, not a step drawn again.
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(box);
  });

  it("offers the language's own voices to hear, and Continue waits for a voice that is picked and not used", async () => {
    const voice = (voice_id: string, label: string, over: Record<string, unknown> = {}) => ({
      voice_id,
      label,
      rung: "clear",
      gender: null,
      tones: [],
      languages: ["te-IN"],
      native_language: "te-IN",
      language_note: "Speaks Telugu.",
      is_custom: false,
      offerable: true,
      reason: null,
      standing: "offered",
      preview_available: true,
      band: null,
      ...over,
    });
    const catalogue = {
      available: true,
      note: "",
      studio_available: true,
      studio_note: null,
      models: [],
      voices: [
        voice("engine:v1", "Kavitha", { gender: "female" }),
        voice("engine:v2", "Arjun", { preview_available: false }),
        voice("engine:v3", "Clear 2", { rung: "studio" }),
        voice("engine:v4", "Ravi", { languages: ["hi-IN"], native_language: "hi-IN", language_note: "Speaks Hindi." }),
      ],
    };
    const atName = run({ brief: "We sell flats.", questions: { status: "ready", items: [], disclosure: null } });
    const table: Record<string, unknown> = routes({
      "/v1/first-run": atName,
      "PUT /v1/first-run/agent": { ...atName, agent_id: AGENT_ID, language_primary: "te-IN" },
      "/v1/agents/engine-catalogue": catalogue,
      [`PATCH /v1/agents/${AGENT_ID}`]: problem(409, { type: "https://whybvoice.com/problems/voice_not_offered", detail: "That voice has just been taken off the list." }),
    });
    const { calls } = await renderClientPage(page, table);
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    await screen.findByRole("heading", { name: "Name your agent" });
    table["/v1/agents"] = [agent()];
    fireEvent.click(screen.getByRole("button", { name: /Choose its voice/ }));

    const inUse = (await screen.findByRole("radio", { name: /Kavitha/ })) as HTMLInputElement;
    expect(inUse.checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Kavitha/ }).closest("label")?.textContent).toMatch(/In use.*Woman/);
    // A voice of another language stands on the voice page, one link away.
    expect(screen.queryByRole("radio", { name: /Ravi/ })).toBeNull();
    expect(screen.getByRole("link", { name: "See every voice" }).getAttribute("href")).toBe(`/c/acme/agents/${AGENT_ID}?section=voice`);
    expect(screen.getByRole("radio", { name: /Arjun/ }).closest("label")?.textContent).toMatch(/No sample to play yet\./);

    // Only the voice being heard moves its line.
    const row = inUse.closest("form")!.querySelector("audio")!;
    fireEvent.play(row);
    expect(document.querySelectorAll("[data-sounding]")).toHaveLength(1);
    fireEvent.pause(row);
    expect(document.querySelectorAll("[data-sounding]")).toHaveLength(0);

    fireEvent.click(screen.getByRole("radio", { name: /Clear 2/ }));
    const go = screen.getByRole("button", { name: /Continue/ });
    expect(go.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Use Clear 2, or cancel, first.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use this voice" }));
    expect(await screen.findByText("That voice has just been taken off the list.")).toBeTruthy();
    const sent = calls.find((call) => call.method === "PATCH" && call.path === `/v1/agents/${AGENT_ID}`);
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({ engine_voice_id: "engine:v3" });
    // Put back, the refusal goes with it and the step can go on.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("That voice has just been taken off the list.")).toBeNull();
    expect(inUse.checked).toBe(true);
    expect(go.getAttribute("aria-disabled")).toBeNull();

    // Used, it is the voice in use and the way on is open.
    const divya = agent({ engine_voice_id: "engine:v3" });
    table[`PATCH /v1/agents/${AGENT_ID}`] = divya;
    table[`/v1/agents/${AGENT_ID}`] = divya;
    table["/v1/agents"] = [divya];
    fireEvent.click(screen.getByRole("radio", { name: /Clear 2/ }));
    await act(() => new Promise<void>((over) => setTimeout(over, 0)));
    fireEvent.click(screen.getByRole("button", { name: "Use this voice" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Use this voice" })).toBeNull());
    expect((screen.getByRole("radio", { name: /Clear 2/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Clear 2/ }).closest("label")?.textContent).toMatch(/In use/);
    expect(go.getAttribute("aria-disabled")).toBeNull();
  });

  it("asks Pip again when it could not write the script, and leads to the draft it then writes", async () => {
    const proposal = { id: "p1", status: "failed", requested_at: "2026-11-16T00:00:00Z", left_out: [] };
    const failed = lineRow({ script: null, proposal });
    const table = routes({
      "/v1/first-run": built(),
      "/v1/agents": [agent()],
      [`/v1/inbound-lines/${LINE_ID}`]: failed,
      [`POST /v1/inbound-lines/${LINE_ID}/proposal`]: { id: "p2", status: "drafting" },
    });
    const { calls } = await renderClientPage(page, table);
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("link", { name: "Open it and write it" })).toBeTruthy();
    (table as Record<string, unknown>)[`/v1/inbound-lines/${LINE_ID}`] = {
      ...failed,
      proposal: { ...proposal, id: "p2", status: "ready" },
    };
    fireEvent.click(again);
    await waitFor(() =>
      expect(calls.some((call) => call.method === "POST" && call.path === `/v1/inbound-lines/${LINE_ID}/proposal`)).toBe(true),
    );
    expect(await screen.findByText("Written. Open it to use it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toBe(`/c/acme/inbound/${LINE_ID}`);
  });

  it("puts the first run aside and goes to the dashboard", async () => {
    const { calls } = await renderClientPage(page, routes({ "POST /v1/first-run/dismiss": run({ due: false }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    await waitFor(() => expect(nav.pushed).toEqual(["/c/acme"]));
    expect(calls.some((call) => call.method === "POST" && call.path === "/v1/first-run/dismiss")).toBe(true);
  });
});

describe("a later read that fails (audit 20 Dec 2026)", () => {
  it("keeps the number typed for the test call, and the call's own screen", async () => {
    const table: Record<string, unknown> = routes({
      "/v1/first-run": built(),
      "/v1/agents": [agent({ published: true })],
      [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
      "/v1/trial": TRIAL,
      "/v1/legal/readiness": { ...READINESS, documents: [], outstanding_documents: 0 },
      "/v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
      [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", call_handle: "h1", call_id: "c-1", blocked_reason: null, blocked_rule: null },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await renderClientPage(page, table as Routes, "acme", client);
    await screen.findByRole("button", { name: /^Call me$/ });
    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    const down = problem(503, { title: "Service unavailable" });
    const read = { trial: table["/v1/trial"], calls: table[`/v1/calls?agent_id=${AGENT_ID}&limit=1`] };
    table["/v1/trial"] = down;
    table[`/v1/calls?agent_id=${AGENT_ID}&limit=1`] = down;
    await act(async () => {
      await client.refetchQueries();
    });
    expect((screen.getByRole("textbox", { name: "Your mobile number" }) as HTMLInputElement).value).toBe("98765 43210");

    table["/v1/trial"] = read.trial;
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Call me$/ }));
    expect(await screen.findByText("Dialling your phone")).toBeTruthy();
    await act(async () => {
      await client.refetchQueries();
    });
    expect(screen.getByText("Dialling your phone")).toBeTruthy();
  });
});

describe("a failed read of the agent's last call (frontend audit 8 Nov 2026, W1)", () => {
  it("says so instead of holding the skeleton for good", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent({ published: true })],
        [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: problem(403, { title: "Calls are not yours to read" }),
      }),
    );
    expect(await screen.findByText("Calls are not yours to read", {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText("Getting your agent ready…")).toBeNull();
  }, 15000);

  it("says the first work's read failed instead of saying Pip is still writing it", async () => {
    await renderClientPage(
      page,
      routes({
        "/v1/first-run": built(),
        "/v1/agents": [agent()],
        [`/v1/inbound-lines/${LINE_ID}`]: problem(403, { title: "That line is not yours to read" }),
      }),
    );
    expect(await screen.findByText("That line is not yours to read", {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText("Pip is writing what it says…")).toBeNull();
  }, 15000);
});

describe("Wave A lane A3: hear it, one agreements tick, questions by tap", () => {
  const PRIVACY = {
    ...READINESS.documents[0],
    slug: "privacy",
    title: "Privacy Policy",
    version: "2026-10-02",
    headline: "What we keep about your callers, and for how long.",
    href: "/legal/privacy",
  };
  const TWO_DOCS = { ...READINESS, documents: [READINESS.documents[0], PRIVACY], outstanding_documents: 2 };
  const HEAR_PATH = `/v1/agents/${AGENT_ID}/first-words`;
  const WORDS =
    "Namaskaram, Madhav Homes. Nenu Anjali, AI assistant ni. Meeku ela help cheyagalanu? Ee call record avutundi.";
  const PARTS = [
    { text: "Namaskaram, Madhav Homes. Nenu Anjali, AI assistant ni.", content_type: "audio/mpeg", audio: btoa("a") },
    { text: "Meeku ela help cheyagalanu? Ee call record avutundi.", content_type: "audio/mpeg", audio: btoa("b") },
  ];
  const HEARD = {
    text: WORDS,
    language: "te-IN",
    playable: true,
    unavailable_rule: null,
    unavailable_reason: null,
    parts: [],
  };

  function hearRoutes(over: Record<string, unknown> = {}) {
    return routes({
      "/v1/first-run": built(),
      "/v1/agents": [agent()],
      [`/v1/calls?agent_id=${AGENT_ID}&limit=1`]: [],
      "/v1/trial": TRIAL,
      "/v1/legal/readiness": TWO_DOCS,
      "/v1/compliance/outbound-pledge": PLEDGE,
      ...over,
    });
  }

  it("asks for the agreements in one tick, each opening in place, and still records each one", async () => {
    const { calls } = await renderClientPage(
      page,
      hearRoutes({
        "POST /v1/legal/acceptances": { ...READINESS, documents: [], outstanding_documents: 0 },
        "POST /v1/compliance/outbound-pledge": { ...PLEDGE, is_current: true },
        [`POST /v1/inbound-lines/${LINE_ID}/test-call`]: { status: "queued", blocked_reason: null, blocked_rule: null, call_id: null },
      }),
    );
    const call = await screen.findByRole("button", { name: /^Call me$/ });
    const agree = await screen.findByRole("checkbox", { name: "I accept the Terms of Service and the Privacy Policy" });
    // One tick for both documents; the pledge and "this number is mine" keep their own.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    const privacy = screen.getByRole("button", { name: "Privacy Policy" });
    expect(privacy.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(privacy);
    expect(privacy.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(PRIVACY.headline)).toBeTruthy();
    const full = screen.getByRole("link", { name: /Read the Privacy Policy in full/ });
    expect(full.getAttribute("href")).toBe("/legal/privacy");
    // Opening a document is not ticking the box.
    expect((agree as HTMLInputElement).checked).toBe(false);

    fireEvent.change(screen.getByRole("textbox", { name: "Your mobile number" }), { target: { value: "98765 43210" } });
    fireEvent.click(agree);
    fireEvent.click(screen.getByRole("checkbox", { name: /no-cold-calls pledge/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /This number is my own/ }));
    fireEvent.click(call);
    expect(await screen.findByText("Dialling your phone")).toBeTruthy();
    const accepted = calls
      .filter((entry) => entry.method === "POST" && entry.path === "/v1/legal/acceptances")
      .map((entry) => JSON.parse(entry.body ?? "{}"));
    // One acceptance per document and version, against the statement the server sent.
    expect(accepted).toEqual([
      { slug: "terms", version: "2026-10-01", statement_version: "s1" },
      { slug: "privacy", version: "2026-10-02", statement_version: "s1" },
    ]);
  });

  it("plays its first words in the page, part after part, with the words it is saying", async () => {
    beside();
    const play = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: vi.fn() });
    let made = 0;
    Object.assign(URL, { createObjectURL: vi.fn(() => `blob:part-${made++}`), revokeObjectURL: vi.fn() });
    const { calls, container } = await renderClientPage(
      page,
      hearRoutes({
        [`${HEAR_PATH}?line_id=${LINE_ID}`]: HEARD,
        [`POST ${HEAR_PATH}`]: { ...HEARD, parts: PARTS },
      }),
    );
    const hear = await screen.findByRole("button", { name: "Hear its first words" });
    expect(screen.getByText("No call, no minutes.")).toBeTruthy();
    // What the call opens with, its AI notice too, not the saved opening alone.
    expect(screen.getByText(HEARD.text)).toBeTruthy();
    // Nothing is spoken until it is pressed.
    expect(calls.some((entry) => entry.method === "POST" && entry.path === HEAR_PATH)).toBe(false);
    fireEvent.click(hear);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const posted = calls.find((entry) => entry.method === "POST" && entry.path === HEAR_PATH);
    expect(JSON.parse(posted?.body ?? "{}")).toEqual({ line_id: LINE_ID });
    const audio = container.querySelector("audio") as HTMLAudioElement;
    expect(audio.src).toBe("blob:part-0");
    act(() => {
      fireEvent.play(audio);
    });
    // The words being spoken, whole: the transcript is the server's text.
    expect(screen.getByText(PARTS[0]!.text).className).toContain("text-ink");
    expect(screen.getByText(PARTS[1]!.text).className).toContain("text-ink-muted");
    act(() => {
      fireEvent.ended(audio);
    });
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(audio.src).toBe("blob:part-1");
    act(() => {
      fireEvent.pause(audio);
      fireEvent.ended(audio);
    });
    expect(await screen.findByRole("button", { name: "Hear its first words" })).toBeTruthy();
  });

  it("says why a Clear voice cannot be heard here, and offers no button that cannot play", async () => {
    beside();
    await renderClientPage(
      page,
      hearRoutes({
        [`${HEAR_PATH}?line_id=${LINE_ID}`]: {
          ...HEARD,
          playable: false,
          unavailable_rule: "first_words_needs_studio_voice",
          unavailable_reason: "Hearing it here works with Studio voices. With this voice, ring your phone or type to it.",
        },
      }),
    );
    expect(
      await screen.findByText("Hearing it here works with Studio voices. With this voice, ring your phone or type to it."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hear its first words" })).toBeNull();
  });

  it("moves on when a pick-one choice is tapped, and back finds the answer kept", async () => {
    const asked = run({
      jobs: ["answer_calls"],
      language_primary: "te-IN",
      brief: "We sell flats in Kondapur.",
      questions: {
        status: "ready",
        items: [
          { id: "q1", kind: "single_choice", prompt: "Do you sell or rent?", hint: "", options: ["Sell", "Rent"], maps_to: null },
          { id: "q2", kind: "text", prompt: "What should every caller know?", hint: "", options: [], maps_to: null },
        ],
        disclosure: null,
      },
    });
    await renderClientPage(page, routes({ "/v1/first-run": asked }));
    expect(await screen.findByRole("heading", { name: "Do you sell or rent?" })).toBeTruthy();
    const rent = screen.getByRole("radio", { name: "Rent" });
    // From the keyboard a choice is only chosen: arrow keys move through a radio group.
    fireEvent.click(rent);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.getByRole("heading", { name: "Do you sell or rent?" })).toBeTruthy();
    // A tap answers and moves on, focus on the new question.
    const sell = screen.getByRole("radio", { name: "Sell" });
    fireEvent.pointerDown(sell);
    fireEvent.click(sell);
    const next = await screen.findByRole("heading", { name: "What should every caller know?" });
    await waitFor(() => expect(document.activeElement).toBe(next));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Do you sell or rent?" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Sell" }) as HTMLInputElement).checked).toBe(true);
  });
});
