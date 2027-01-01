import type { AccountImprove, FixDetail, Need, NeedsYou, WeeklySummary } from "@/lib/api/accountImprove";
import type { TeachQuestion } from "@/lib/api/teachQuestions";

/** The account Improve read of a new account: no calls anywhere yet (`GET /v1/improve`). */
export const EMPTY_ACCOUNT_IMPROVE: AccountImprove = {
  window_days: 30,
  numbers: { numbers: [], min_recent_placed: 30, min_baseline_placed: 60 },
  compare: {
    holders: [],
    best_id: null,
    best_state: "too_few",
    differences: [],
    min_answered: 20,
    early_seconds: 20,
    total_spend_inr: "0.00",
    total_goals: 0,
    total_cost_per_goal_inr: null,
  },
  mistakes: { checked: false, items: [] },
  contacts: { on_lists: 0, on_dnc: 0, unreachable: 0, called_too_often: 0, too_often_days: 7 },
  fixes: [],
  changes: [],
};

const weeks = (answered: number[]) =>
  answered.map((n, i) => ({ week_start: `2026-10-${String(5 + i * 7).padStart(2, "0")}`, placed: 100, answered: n }));

/** Every section with data: a number that dropped, a best campaign, mistakes, spend, fixes. */
export const FULL_ACCOUNT_IMPROVE: AccountImprove = {
  window_days: 30,
  numbers: {
    numbers: [
      {
        e164: "+918000000001",
        weeks: weeks([50, 52, 48, 10]),
        recent_placed: 100,
        recent_answered: 10,
        baseline_placed: 300,
        baseline_answered: 150,
        judged: true,
        dropped: true,
      },
      {
        e164: "+918000000002",
        weeks: weeks([40, 41]),
        recent_placed: 12,
        recent_answered: 5,
        baseline_placed: 40,
        baseline_answered: 16,
        judged: false,
        dropped: false,
      },
    ],
    min_recent_placed: 30,
    min_baseline_placed: 60,
  },
  compare: {
    holders: [
      {
        kind: "campaign",
        id: "camp-best",
        name: "January health camp",
        placed: 80,
        picked_up: 40,
        answered: 40,
        goals: 20,
        hung_up_early: 4,
        judged: 40,
        stopped_early: 12,
        measured: true,
        spend_inr: "200.00",
        cost_per_goal_inr: "10.00",
      },
      {
        kind: "campaign",
        id: "camp-other",
        name: "Renewals",
        placed: 90,
        picked_up: 30,
        answered: 30,
        goals: 3,
        hung_up_early: 12,
        judged: 30,
        stopped_early: 18,
        measured: true,
        spend_inr: "150.00",
        cost_per_goal_inr: "50.00",
      },
      {
        kind: "inbound_line",
        id: "line-1",
        name: "Front desk",
        placed: 25,
        picked_up: 25,
        answered: 25,
        goals: 0,
        hung_up_early: 0,
        judged: 0,
        stopped_early: 0,
        measured: true,
        spend_inr: "40.00",
        cost_per_goal_inr: null,
      },
    ],
    best_id: "camp-best",
    best_state: "named",
    differences: [
      {
        kind: "opening_length",
        best: "8 words",
        others: "30 words",
        instruction:
          "Make the opening line shorter, about 8 words, as on “January health camp”, which reaches its goal most often. Keep the AI and recording notices it says. Keep the steps as they are.",
      },
      { kind: "calling_hours", best: "10:00-13:00", others: "all day", instruction: null },
    ],
    min_answered: 20,
    early_seconds: 20,
    total_spend_inr: "390.00",
    total_goals: 23,
    total_cost_per_goal_inr: "16.96",
  },
  mistakes: {
    checked: true,
    items: [
      {
        kind: "said_again",
        label: "Said the same line again",
        calls: 7,
        holders: 3,
        agents: [{ id: "agent-1", name: "Asha" }],
        turn: "pip",
      },
    ],
  },
  contacts: { on_lists: 120, on_dnc: 3, unreachable: 5, called_too_often: 2, too_often_days: 7 },
  fixes: [
    {
      kind: "moved_on_unconfirmed",
      title: "Moved on too fast",
      label: "Moved on before the step was done",
      state: "fixed",
      before: { shown: 12, of: 30 },
      since: { shown: 0, of: 18 },
      at: "2026-11-22T05:00:00Z",
      turn: null,
    },
    {
      kind: "formal_words",
      title: "Used hard words",
      label: "Used textbook words",
      state: "back",
      before: { shown: 9, of: 30 },
      since: { shown: 1, of: 18 },
      at: "2026-11-21T05:00:00Z",
      turn: "pip",
    },
    {
      kind: "said_again",
      title: "Repeated a line",
      label: "Said the same line again",
      state: "waiting",
      before: { shown: 3, of: 30 },
      since: { shown: 0, of: 0 },
      at: "2026-11-20T05:00:00Z",
      turn: null,
    },
  ],
  changes: [
    {
      kind: "best_hours",
      holder_kind: "campaign",
      holder_id: "camp-best",
      holder_name: "January health camp",
      at: "2026-11-21T05:00:00Z",
      detail: "10:00-13:00",
    },
    {
      kind: "pip_notices",
      holder_kind: "inbound_line",
      holder_id: "line-1",
      holder_name: "Front desk",
      at: "2026-11-20T05:00:00Z",
      detail: null,
    },
  ],
};

const NOTHING_ELSE: Omit<Need, "kind" | "people" | "now"> = {
  names: [],
  stage: null,
  next_at: null,
  question: null,
  mistake: null,
  mistakes: 0,
  holder: null,
  number: null,
};

/** One card of every kind, in the order the server ranks them (`GET /v1/improve/needs-you`). */
export const NEEDS_YOU: NeedsYou = {
  shown: 3,
  cards: [
    { ...NOTHING_ELSE, kind: "ready", people: 3, now: true, names: ["Ramesh", "Lakshmi", "Kiran"] },
    { ...NOTHING_ELSE, kind: "question", people: 6, now: false, question: { key: "delivery", question: "Do you deliver to Guntur?" } },
    { ...NOTHING_ELSE, kind: "callbacks", people: 2, now: false, next_at: "2026-11-23T11:30:00Z" },
    { ...NOTHING_ELSE, kind: "draft", people: 2, now: false, mistake: "Used textbook words", holder: { kind: "campaign", id: "camp-other", name: "Renewals" } },
    { ...NOTHING_ELSE, kind: "pip_off", people: 1, now: false, mistake: "Said the same line again", mistakes: 2 },
    {
      ...NOTHING_ELSE,
      kind: "number",
      people: 90,
      now: false,
      number: { e164: "+918000000001", recent_answered: 10, recent_placed: 100, baseline_answered: 150, baseline_placed: 300 },
    },
  ],
};

/** `GET /v1/improve/fixes/moved_on_unconfirmed`: one place, its line, and two calls to hear. */
export const FIX_DETAIL: FixDetail = {
  fix: FULL_ACCOUNT_IMPROVE.fixes[0]!,
  places: [
    {
      kind: "campaign",
      id: "camp-best",
      name: "January health camp",
      at: "2026-11-22T05:00:00Z",
      lines: [
        {
          where: "Step 2 · Sign in",
          op: "changed",
          before: "Great. Now open the app and sign in.",
          after: "Take your time. Tell me once the icon is on your screen.",
        },
      ],
      rule: null,
      put_back: { expects: "version-9", also: [] },
      may_put_back: true,
    },
  ],
  calls: [
    { id: "call-1", at: "2026-11-21T05:00:00Z", name: "Ramesh", since_fix: false },
    { id: "call-2", at: "2026-11-20T05:00:00Z", name: null, since_fix: false },
  ],
};

export const WEEKLY_SUMMARY: WeeklySummary = {
  id: "sum-1",
  week_start: "2026-11-16",
  paragraph: "Your agents answered half the people they called. Most stopped at the price step. January health camp did best.",
  figures: {
    calls: 120,
    answer_rate: 0.5,
    answer_rate_pct: 50,
    outgoing_placed: 80,
    goals: 23,
    fixes: 4,
    cut_short: 0,
    best_name: "January health camp",
  },
  created_at: "2026-11-23T02:20:00Z",
  last_week: true,
};

export const CALLER_QUESTION: TeachQuestion = {
  key: "delivery",
  question: "Do you deliver to Guntur?",
  topic: "Delivery",
  why: "callers",
  callers: 6,
  times: 8,
  agent_ids: ["agent-1", "agent-2"],
  latest_call_id: "call-1",
  latest_at: "2026-11-22T05:00:00Z",
  example: null,
  draft: null,
  draft_source_kind: null,
  draft_source_label: null,
  drafting: false,
  question_kept: true,
};
