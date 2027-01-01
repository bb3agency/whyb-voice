import type {
  FollowUpNow,
  FollowUpPeople,
  FollowUpPerson,
  FollowUpPlan,
  FollowUpTry,
  OfferedMessage,
  Situation,
  SituationKey,
  SituationStep,
  Situations,
} from "@/lib/api/followUpPeople";
import type { FollowUpOut } from "@/lib/api/followUps";

/** Everything here stands on the suite's own day: Thursday 31 December 2026, noon in India. */
export const at = (day: string, time: string): string => new Date(`${day}T${time}:00+05:30`).toISOString();
export const TODAY = "2026-12-31";
export const TOMORROW = "2027-01-01";

type Next = NonNullable<FollowUpPerson["next"]>;

export function next(over: Partial<Next> = {}): Next {
  return {
    source: "call_back",
    by: "call",
    purpose: "asked",
    at: at(TODAY, "16:15"),
    moved: null,
    agent_name: "Asha",
    message: null,
    follow_up: null,
    situation: "asked",
    appointment_id: null,
    can: { time: true, call_instead: false },
    token: "token-1",
    ...over,
  };
}

let count = 0;
export function person(over: Partial<FollowUpPerson> = {}): FollowUpPerson {
  count += 1;
  return {
    lead_id: `lead-${count}`,
    name: `Person ${count}`,
    phone_e164: `+9198000${String(10000 + count)}`,
    view: "next",
    next: next({ token: `token-of-${count}` }),
    needs: null,
    waits: null,
    ended: null,
    words: null,
    talked_at: null,
    booking_at: null,
    first_call_from: null,
    ...over,
  };
}

export const RAVI = person({ lead_id: "lead-ravi", name: "Ravi Teja", phone_e164: "+919800000201", words: "Free after 4, wants a call then" });
export const LATHA = person({
  lead_id: "lead-latha",
  name: "Latha Menon",
  phone_e164: "+919800000202",
  booking_at: at("2027-01-02", "11:00"),
  next: next({
    source: "booking",
    by: "whatsapp",
    purpose: "reminder",
    at: at(TOMORROW, "18:00"),
    agent_name: null,
    situation: "booked",
    appointment_id: "ap-1",
    can: { time: false, call_instead: false },
    token: "token-latha",
  }),
});
export const JOSEPH = person({
  lead_id: "lead-joseph",
  name: "Joseph Mathew",
  phone_e164: "+919800000203",
  talked_at: at("2026-12-29", "10:00"),
  next: next({
    source: "follow_up",
    by: "whatsapp",
    purpose: "step",
    at: at("2027-01-05", "10:00"),
    agent_name: null,
    message: "new_floor_plan",
    follow_up: { id: "fu-deciding", name: "Still deciding" },
    situation: "deciding",
    can: { time: true, call_instead: true },
    token: "token-joseph",
  }),
});
export const NEEDS = person({
  lead_id: "lead-needs",
  name: "Farida Begum",
  phone_e164: "+919800000204",
  view: "needs_you",
  next: null,
  needs: { kind: "call", at: at(TODAY, "10:00"), words: "Wants to ask about a loan", call_id: "call-7", appointment_id: null },
});

export const NO_COUNTS: FollowUpPeople["counts"] = {
  needs_you: 0,
  today: 0,
  today_calls: 0,
  today_messages: 0,
  later: 0,
  waiting: 0,
  finished: 0,
  finished_booked: 0,
};

/** One page of people. The firsts are read out of `items`, as the server's are out of its list. */
export function peoplePage(items: FollowUpPerson[], over: Partial<FollowUpPeople> = {}): FollowUpPeople {
  return { counts: NO_COUNTS, first_today: null, first_later: null, total: items.length, items, next_cursor: null, ...over };
}

export const COUNTS: FollowUpPeople["counts"] = {
  needs_you: 1,
  today: 1,
  today_calls: 1,
  today_messages: 0,
  later: 2,
  waiting: 3,
  finished: 4,
  finished_booked: 2,
};

export const NEXT_PAGE = peoplePage([RAVI, LATHA, JOSEPH], {
  counts: COUNTS,
  first_today: { at: RAVI.next!.at, by: "call", name: RAVI.name },
  first_later: { at: LATHA.next!.at, by: "whatsapp", name: LATHA.name },
});
export const NEEDS_PAGE = peoplePage([NEEDS], { counts: COUNTS });

export const step = (over: Partial<SituationStep>): SituationStep => ({
  when: "after",
  by: "call",
  minutes: null,
  days: null,
  if_no_answer: false,
  template_id: null,
  message: null,
  address: false,
  ...over,
});

export const offered = (id: string, name: string, over: Partial<OfferedMessage> = {}): OfferedMessage => ({
  template_id: id,
  name,
  language: "en",
  body: `Words of ${name}`,
  replies: [],
  fills_itself: true,
  ...over,
});

export const OFFERED = [
  offered("t1", "new_floor_plan"),
  offered("t2", "still_interested", { replies: ["Call me", "Not now"] }),
  offered("t3", "new_price"),
  offered("t4", "festival_offer"),
  offered("t5", "needs_a_word", { fills_itself: false }),
];

const LINES: Record<SituationKey, Partial<Situation>> = {
  new: {
    steps: [step({ when: "now", minutes: 0 }), step({ minutes: 60, if_no_answer: true }), step({ minutes: 120, if_no_answer: true })],
    follow_up: { id: "fu-new", name: "Call new leads" },
    choices: { tries: 2, retry_minutes: 60, wait_minutes: null, messages: [], offered: [] },
    people: 3,
  },
  asked: {
    steps: [step({ when: "their_time" }), step({ when: "their_time", minutes: 120, if_no_answer: true }), step({ when: "their_time", minutes: 240, if_no_answer: true })],
    can_switch: false,
    managed_in: "calls",
    people: 6,
  },
  missed: {
    steps: [step({ minutes: 5 })],
    follow_up: { id: "fu-missed", name: "Call back missed calls" },
    choices: { tries: 0, retry_minutes: 60, wait_minutes: 5, messages: [], offered: [] },
  },
  booked: {
    steps: [step({ when: "now", by: "whatsapp", address: true }), step({ when: "before_visit", minutes: 120 })],
    managed_in: "appointments",
    people: 4,
  },
  after: {
    steps: [step({ when: "after_visit", minutes: 10, if_no_answer: true }), step({ when: "after_visit", by: "whatsapp", days: 1 })],
    managed_in: "appointments",
  },
  deciding: {
    steps: [
      step({ by: "whatsapp", days: 3, minutes: 4320, template_id: "t1", message: "new_floor_plan" }),
      step({ by: "whatsapp", days: 7, minutes: 10080, template_id: "t2", message: "still_interested" }),
      step({ by: "whatsapp", days: 14, minutes: 20160, template_id: "t3", message: "new_price" }),
      step({ when: "told", by: null }),
    ],
    follow_up: { id: "fu-deciding", name: "Still deciding" },
    choices: {
      tries: null,
      retry_minutes: null,
      wait_minutes: null,
      messages: [
        { after_days: 3, template_id: "t1" },
        { after_days: 7, template_id: "t2" },
        { after_days: 14, template_id: "t3" },
      ],
      offered: OFFERED,
    },
    people: 34,
  },
};

/** A card that is on and can run, with the steps the ready-made one has. */
export function situation(key: SituationKey, over: Partial<Situation> = {}): Situation {
  return {
    key,
    state: "on",
    on: true,
    can_switch: true,
    managed_in: "follow_ups",
    steps: [],
    needs: [],
    problems: [],
    follow_up: null,
    updated_at: "2026-12-30T05:00:00Z",
    choices: { tries: null, retry_minutes: null, wait_minutes: null, messages: [], offered: [] },
    people: 0,
    ...LINES[key],
    ...over,
  };
}
export const OFF = { state: "off", on: false, people: 0 } as const;

export const situations = (over: Partial<Record<SituationKey, Partial<Situation>>> = {}, others: Situations["others"] = []): Situations => ({
  items: (["new", "asked", "missed", "booked", "after", "deciding"] as const).map((key) => situation(key, over[key])),
  others,
  enquiry_call_days: 7,
});

export const NOW_COUNTS: FollowUpNow = {
  in_it: 35,
  here: [
    { step_id: "w1", people: 11 },
    { step_id: "m1", people: 1 },
    { step_id: "w2", people: 15 },
    { step_id: "w3", people: 7 },
    { step_id: "gone", people: 1 },
  ],
  ended: { booked: 9, said_no: 6, asked_for_person: 2, goal: 0, no_answer: 5, stopped: 1, with_colleague: 0, other: 0 },
  days: 30,
};

/** "Still deciding" as its card makes it. */
export function decidingFollowUp(over: Partial<FollowUpOut> = {}): FollowUpOut {
  const message = (n: number, template_id: string, summary: string, following: string): FollowUpOut["steps"] => [
    { id: `w${n}`, kind: "wait", summary: "Wait", days: [0, 3, 4, 7][n]!, hours: null, minutes: null, until_field: null, at: null, offset_days: 0, next: `m${n}` },
    { id: `m${n}`, kind: "whatsapp", summary, template_id, values: [{ source: "lead_name" }], next: { sent: following, not_sent: following } },
  ];
  return {
    id: "fu-deciding",
    name: "Still deciding",
    status: "live",
    starter: "still_deciding",
    trigger: { kind: "call_ended", answers: ["undecided"], agent_ids: null, calls: "both", outcomes: null },
    starts_when: "A call leaves them undecided",
    settings: { again: "never", goal: null, max_days: 21, starts_per_hour: null, stop_on_reply: true, stop_on_won_lost: true },
    rules: [],
    steps: [
      ...message(1, "t1", "Send “new floor plan”", "w2"),
      ...message(2, "t2", "Send “still interested”", "w3"),
      ...message(3, "t3", "Send “new price”", "told"),
      { id: "told", kind: "tell_team", summary: "Tell the team", why: "Still deciding", next: null },
    ],
    has_unpublished_changes: false,
    live_version: { number: 1, published_at: "2026-12-20T05:00:00Z" },
    counts: { running: 1, waiting: 34, done_30d: 23, goal_30d: 0 },
    problems: [],
    updated_at: "2026-12-30T05:00:00Z",
    day_limit: 60,
    ...over,
  };
}

/** Ravi's plan: he asked for a call, and what follows it is known. */
export function plan(over: Partial<FollowUpPlan> = {}): FollowUpPlan {
  return {
    person: RAVI,
    lead_id: "lead-ravi",
    name: RAVI.name,
    phone_e164: RAVI.phone_e164,
    next: next({ at: at(TOMORROW, "17:00"), token: "token-ravi" }),
    held: [],
    first_call_from: null,
    said: { words: "Call me tomorrow at five, I will be home.", call_id: "call-1", at_ms: 4000 },
    happened: [
      { kind: "arrived", at: at("2026-12-28", "11:02"), call_id: null, by_name: null, reached: null, seconds: null, words: "99acres", message: null, for_at: null, what: null, follow_up: null },
      { kind: "called", at: at("2026-12-28", "11:02"), call_id: "call-1", by_name: "Asha", reached: true, seconds: 124, words: "Wants the price list first", message: null, for_at: null, what: null, follow_up: null },
      { kind: "message", at: at("2026-12-28", "11:05"), call_id: null, by_name: null, reached: true, seconds: null, words: null, message: "price_list", for_at: null, what: null, follow_up: null },
      { kind: "asked", at: at("2026-12-28", "11:05"), call_id: "call-1", by_name: null, reached: null, seconds: null, words: null, message: null, for_at: at(TOMORROW, "17:00"), what: null, follow_up: null },
    ],
    after: [
      { when: "books", does: [line({ does: "message", by: "whatsapp", address: true }), line({ does: "remind", by: "call", minutes: 120 }), line({ does: "stop" })] },
      { when: "undecided", does: [3, 7, 14].map((days) => line({ does: "message", by: "whatsapp", days })).concat(line({ does: "tell_you" })) },
      { when: "no_answer", does: [line({ does: "try_again", by: "call", at: at(TOMORROW, "19:00") }), line({ does: "try_again", by: "call", at: at("2027-01-02", "11:00") })] },
      { when: "wants_person", does: [line({ does: "tell_you" }), line({ does: "stop" })] },
      { when: "says_no", does: [line({ does: "stop" })] },
    ],
    ...over,
  };
}

type Line = FollowUpPlan["after"][number]["does"][number];
export const line = (over: Partial<Line> & Pick<Line, "does">): Line => ({ by: null, at: null, minutes: null, days: null, message: null, address: false, ...over });

export const TRIED: FollowUpTry = {
  lead_id: "lead-ravi",
  name: "Ravi Teja",
  starts_not: null,
  steps: [
    { step_id: "m1", kind: "whatsapp", at: at("2027-01-03", "12:00"), by: "whatsapp", why_not: null, moved: null, tries: [], after_step: null, after_exit: null, message: "new_floor_plan", words: "Hello Ravi Teja, here is the new floor plan.", line: "Send “new floor plan”" },
    { step_id: "m2", kind: "whatsapp", at: at("2027-01-07", "12:00"), by: "whatsapp", why_not: "already_had", moved: null, tries: [], after_step: null, after_exit: null, message: "still_interested", words: "Still interested?", line: "Send “still interested”" },
    { step_id: "told", kind: "tell_team", at: at("2027-01-07", "12:00"), by: null, why_not: null, moved: null, tries: [], after_step: null, after_exit: null, message: null, words: null, line: "Tell the team" },
  ],
};
