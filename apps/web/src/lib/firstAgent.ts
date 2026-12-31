/**
 * "MEET YOUR AGENT" (D-855), PIECE BY PIECE — what the first-run screen counts and where an
 * owner resumes.
 *
 * Every piece is RECOMPUTED from rows the server already holds: the first run (brief, its
 * first work), the agent itself, the line or campaign it was given and its calls (Phase 3b:
 * the agent is staff, the work holds the script). There is no stored game state, so an owner who
 * leaves half way, changes a piece on the agent's own page, or comes back next week lands
 * on a card that says where they really are.
 *
 * "Account created" is always done: the meter starts above zero on purpose (endowed
 * progress, Nunes & Drèze 2006), because the account is real work the owner has finished.
 */

import { Megaphone, PhoneIncoming, Zap, type LucideIcon } from "lucide-react";

import { formatCallCap } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import type { CallSummary } from "@/lib/api/client";
import type { FirstRun, FirstRunDocument, FirstRunJob } from "@/lib/api/firstRun";
import type { SiteOut } from "@/lib/api/knowledgeReading";
import { endonym, languageLabel } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";
import { say } from "@/lib/words/say";

export type PieceId = "account" | "about" | "name" | "voice" | "work" | "script" | "call";

export interface Piece {
  id: PieceId;
  label: string;
  done: boolean;
}

/**
 * The first work "What first?" drafted (Phase 3b): an inbound line or a campaign, and whether
 * Pip has written its script yet. Read from the line or the campaign itself.
 */
export interface FirstWork {
  kind: "line" | "campaign";
  id: string;
  /** Its script is saved, so a test call has something to say. */
  ready: boolean;
  /** Pip is writing it now. */
  writing: boolean;
  /** Pip's last try did not finish: it is asked again, or the owner writes it on the work's page. */
  failed: boolean;
  /** Pip wrote it when asked again. That draft waits on the work's page until the owner uses it. */
  drafted: boolean;
  /** What it says first, from its script, or null before it has one. */
  opening: string | null;
}

export interface FirstAgentState {
  run: FirstRun | undefined;
  agent: Agent | null;
  /** This agent's calls, newest first, or undefined while unread. */
  calls: readonly CallSummary[] | undefined;
  /** The work it was given, or null before "What first?". */
  work?: FirstWork | null;
}

/**
 * The three steps on the rail, in order (redesign of 28 Nov 2026, PLAN §5). What the agent
 * does first is picked on the first card beside the brief, so "What first?" is no step of
 * its own; its screen (`work`) is shown only when the card's pick was lost, under Name and
 * voice.
 */
export const STEPS = [
  { id: "about", label: "Your business" },
  { id: "agent", label: "Name and voice" },
  { id: "hear", label: "Hear it" },
] as const;
export type StepId = (typeof STEPS)[number]["id"];

/** Where the owner is inside the steps. `team` is past the rail: going live. */
export type Stage = "brief" | "questions" | "agent" | "work" | "hear" | "result" | "team";

export const STEP_OF_STAGE: Readonly<Record<Exclude<Stage, "team">, StepId>> = {
  brief: "about",
  questions: "about",
  agent: "agent",
  work: "agent",
  hear: "hear",
  result: "hear",
};

/** The rail's index for a stage; going live is past every step, so all are ticked. */
export function stepIndexOf(stage: Stage): number {
  return stage === "team" ? STEPS.length : STEPS.findIndex((entry) => entry.id === STEP_OF_STAGE[stage]);
}

/** The two works the first card offers, as `POST /v1/first-run/work` names them. */
export const FIRST_WORKS = ["answer_calls", "call_leads"] as const;
export type FirstWorkJob = (typeof FIRST_WORKS)[number];

export function isFirstWorkJob(value: unknown): value is FirstWorkJob {
  return (FIRST_WORKS as readonly unknown[]).includes(value);
}

/**
 * What the owner picked on the first card. The job is saved with the brief, so the follow-up
 * questions fit it, and its work is posted
 * only after `PUT /v1/first-run/agent` (`post_work` writes the campaign's main task from the
 * brief AND the follow-up answers, and refuses `first_run_no_agent` before there is an
 * agent), and the language is the agent's, sent with its name. Until then both also live in this
 * tab's `sessionStorage` rather than in React state, so a reload on the questions or on Name
 * and voice keeps them. A browser that refuses storage reads as nothing held, and the
 * fallback "What first?" screen asks again.
 */
export interface CardPick {
  job: FirstWorkJob | null;
  /** Set only when the owner changed the language on the card; otherwise the agent's
   *  step starts from the business profile, which may land after the card. */
  language: string | null;
}

const NOTHING_HELD: CardPick = { job: null, language: null };

function pickKey(slug: string): string {
  return `whyb:first-run-card:${slug}`;
}

export function readCardPick(slug: string): CardPick {
  try {
    const raw = window.sessionStorage.getItem(pickKey(slug));
    if (!raw) return NOTHING_HELD;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return NOTHING_HELD;
    const { job, language } = parsed as Record<string, unknown>;
    return {
      job: isFirstWorkJob(job) ? job : null,
      language: typeof language === "string" && language !== "" ? language : null,
    };
  } catch {
    return NOTHING_HELD;
  }
}

export function holdCardPick(slug: string, pick: Partial<CardPick>): CardPick {
  const next = { ...readCardPick(slug), ...pick };
  try {
    window.sessionStorage.setItem(pickKey(slug), JSON.stringify(next));
  } catch {
    // Storage refused (private mode, quota): the pick lives for this render only.
  }
  return next;
}

export function forgetCardPick(slug: string): void {
  try {
    window.sessionStorage.removeItem(pickKey(slug));
  } catch {
    // Nothing to forget where nothing could be kept.
  }
}

/** The job still to be posted: the one held here, else the one saved with the brief, unless its
 *  work is drafted (posting the other drafts that work too, so a script already written is kept). */
export function jobToPost(held: FirstWorkJob | null, run: FirstRun, work: FirstWork | null): FirstWorkJob | null {
  // Another device, or cleared storage: the server kept the job with the brief.
  const kept = isFirstWorkJob(run.jobs[0]) ? run.jobs[0] : null;
  const job = held ?? kept;
  return job === null || (work !== null && kept === job) ? null : job;
}

/** What each job does, in the owner's words. */
export interface JobCard {
  job: FirstRunJob;
  title: string;
  line: string;
  icon: LucideIcon;
  /** How the test call is introduced, with the business's name. */
  callIntro: (business: string) => string;
}

export const JOBS: readonly JobCard[] = [
  {
    job: "answer_calls",
    get title() { return say("Answer my calls"); },
    line: "Picks up when people ring your number, day or night.",
    icon: PhoneIncoming,
    callIntro: (business) => `It rings you and answers as if you had called ${business}.`,
  },
  {
    job: "call_new_leads",
    get title() { return say("Call new enquiries at once"); },
    line: "Rings each new enquiry within minutes, while they are still interested.",
    icon: Zap,
    callIntro: () => "It rings you as if you had just sent an enquiry.",
  },
  {
    // `call_leads` is bulk calling: the agent works through a whole list as a campaign.
    job: "call_leads",
    get title() { return say("Call people"); },
    line: "Calls the people who asked to hear from you, one after another.",
    icon: Megaphone,
    callIntro: () => "It rings you as if you were the first person on your list.",
  },
];

/*
 * Whether the owner's own words already say which work comes first, read from the brief on
 * the screen rather than asked of a model: the step is one tap either way, so a word match
 * that is right when the brief is plain ("Call farmers who registered…") and silent when it is
 * not is enough, and costs the owner no wait. Written in English; a brief in another language
 * simply suggests nothing.
 */
const CALL_PEOPLE =
  /\b(?:call|calls|calling|ring|phone|dial)\s+(?:up\s+)?(?:(?:our|my|the|all|each|every|new|registered|existing|past|old|interested|those|these)\s+){0,3}(?:customers?|clients?|leads?|farmers?|users?|people|students?|parents?|patients?|members?|subscribers?|buyers?|contacts?|enquir(?:y|ies)|prospects?|owners?|shops?|dealers?)\b|\b(?:outbound|cold calls?|calling list|call list)\b/i;
const ANSWER_CALLS =
  /\b(?:answer|answers|answering|pick up|picks up|take|takes|handle|handles|attend)\s+(?:(?:our|my|the|all|incoming|customer|customers'|phone|inbound)\s+){0,3}calls\b|\b(?:when|if)\s+(?:people|customers|someone|anyone|patients|clients|callers)\s+(?:call|calls|ring|rings|phone|phones)\s+(?:us|in)\b|\b(?:receptionist|incoming calls|inbound)\b/i;

/** The first work the brief plainly asks for, or null when it names neither or both. */
export function jobFromBrief(brief: string | null | undefined): FirstWorkJob | null {
  const text = brief ?? "";
  const out = CALL_PEOPLE.test(text);
  const answer = ANSWER_CALLS.test(text);
  if (out === answer) return null;
  return out ? "call_leads" : "answer_calls";
}

export function jobCard(job: FirstRunJob | null | undefined): JobCard | null {
  return JOBS.find((card) => card.job === job) ?? null;
}

/** Jobs in the cards' order, so the first is the one the test call plays (answering first). */
export function sortJobs(jobs: readonly FirstRunJob[]): FirstRunJob[] {
  return JOBS.map((card) => card.job).filter((job) => jobs.includes(job));
}

/** The agent's jobs as one line for its card: "Answer my calls + 1 more". */
export function jobsTitle(jobs: readonly FirstRunJob[]): string | null {
  const ordered = sortJobs(jobs);
  const first = jobCard(ordered[0]);
  if (!first) return null;
  return ordered.length > 1 ? `${first.title} + ${ordered.length - 1} more` : first.title;
}

/** How the test call is introduced when the agent has several jobs: answering comes first,
 *  because the test call plays the part of a caller ringing in. */
export function callIntroFor(jobs: readonly FirstRunJob[], business: string): string {
  return jobCard(sortJobs(jobs)[0])?.callIntro(business) ?? "It rings you and talks to you as it would to a caller.";
}

/** Each language's mark: the first letter of its own name in its own script, so an owner
 *  finds theirs by sight. The names are the founder's data (`languageNames.endonym`);
 *  English, whose name is not in another script, reads "En". */
export function languageGlyph(tag: string): string {
  if (tag.startsWith("en")) return "En";
  const name = endonym(tag);
  if (!name) return tag.slice(0, 2);
  const first = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name)[Symbol.iterator]().next();
  return first.done ? tag.slice(0, 2) : first.value.segment;
}

/** The language's name without the region the picker does not need ("English (India)"). */
export function languageShortLabel(tag: string): string {
  return languageLabel(tag).replace(/\s*\(.*\)$/, "");
}

export { languageLabel };

/** The agent this screen is building: the first run's own, else none. */
export function firstAgentOf(agents: readonly Agent[] | undefined, run: FirstRun | undefined): Agent | null {
  const id = run?.agent_id ?? null;
  if (id === null) return null;
  return (agents ?? []).find((agent) => agent.id === id && agent.status !== "archived") ?? null;
}

export function piecesOf({ run, agent, calls, work = null }: FirstAgentState): Piece[] {
  const has = agent !== null;
  return [
    { id: "account", label: "Account created", done: true },
    {
      id: "about",
      label: "What it knows about you",
      // The questions belong to it: it is done once they are answered or passed, not at the
      // first sentence.
      done:
        has &&
        (Boolean(run?.brief?.trim()) ||
          (run?.documents ?? []).some((document) => document.state === "read") ||
          (run?.websites ?? []).some((site) => site.state === "ready" && site.pages_read > 0)),
    },
    { id: "name", label: "Its name", done: has && agent.name.trim() !== "" },
    { id: "voice", label: "Its voice", done: has && Boolean(agent.engine_voice_id) },
    { id: "work", label: "Its first work", done: work?.ready === true },
    { id: "script", label: "What it says", done: work?.ready === true },
    // Listed as soon as it is dialled, so only one that was talked through is done.
    { id: "call", label: "Its first call", done: has && (calls ?? []).some((call) => call.status === "completed") },
  ];
}

/** Where an owner resumes, from what the server holds. */
export function resumeStage({ run, agent, calls, work = null }: FirstAgentState): Stage {
  if (!run) return "brief";
  if (run.finished_at) return "team";
  // A saved brief, even an empty one, is the brief step done; files alone are not.
  if (agent === null) {
    if (run.brief === null) return "brief";
    // Answered already: asked again from the first one, they read as lost. An answer from before the
    // questions changed says nothing about the new ones.
    return (run.questions.answers ?? []).some((answer) => !answer.earlier) ? "agent" : "questions";
  }
  if (work === null) return "agent";
  // A work whose script Pip is still writing waits on Hear it, where it will be heard.
  if (!work.ready) return "hear";
  return (calls?.length ?? 0) > 0 ? "result" : "hear";
}

/** What the line or campaign read says about its script. */
type WorkRead = { script: { opening_line?: string | null } | null; proposal: { status: string } | null };

/** The first work the run drafted, from the line or campaign read; null before one exists. */
export function firstWorkOf(
  run: FirstRun | undefined,
  read: { line?: WorkRead | null; campaign?: WorkRead | null },
): FirstWork | null {
  const job = run?.jobs[0];
  const holder =
    job === "call_leads" && run?.campaign_id
      ? { kind: "campaign" as const, id: run.campaign_id, data: read.campaign }
      : run?.line_id
        ? { kind: "line" as const, id: run.line_id, data: read.line }
        : run?.campaign_id
          ? { kind: "campaign" as const, id: run.campaign_id, data: read.campaign }
          : null;
  if (holder === null) return null;
  const script = holder.data?.script ?? null;
  const status = holder.data?.proposal?.status ?? null;
  return {
    kind: holder.kind,
    id: holder.id,
    ready: script !== null,
    writing: status === "drafting",
    failed: script === null && status === "failed",
    drafted: script === null && status === "ready",
    opening: script?.opening_line?.trim() || null,
  };
}

/** The work's own page, where the owner changes what it says: a campaign opens on its
 *  Script tab, an inbound line's page is its script. */
export function workHref(slug: string, work: FirstWork): string {
  return work.kind === "line" ? `/c/${slug}/inbound/${work.id}` : `/c/${slug}/campaigns/${work.id}?tab=script`;
}

/** The job, in the owner's words, from the agent's direction (for an agent made elsewhere). */
export function jobOf(agent: Agent): string {
  if (agent.direction === "inbound") return "Answers your calls";
  if (agent.direction === "outbound") return "Calls your people";
  return "Answers your calls and calls your people";
}

/**
 * About how many more test calls the trial minutes allow, counting each call at its longest
 * (`max_call_seconds`), so the figure can only be an under-promise. Null when the trial has no
 * minutes cap or the longest call is unknown.
 */
export function callsLeft(
  minutesLeft: number | null | undefined,
  maxCallSeconds: number | null | undefined,
): number | null {
  if (minutesLeft === null || minutesLeft === undefined) return null;
  if (!maxCallSeconds || maxCallSeconds <= 0) return null;
  // Read only while a call can be made: the last one runs on whatever is left, a part of a minute
  // included, so there is always one.
  return Math.max(1, Math.floor((minutesLeft * 60) / maxCallSeconds));
}

/**
 * Why a Clear voice stands in for Studio, in one short line (D-855: Studio is picked first so a
 * new owner hears the best we have). No provider is named (D-679).
 */
const STUDIO_FALLBACK_WORDS: Readonly<Record<string, string>> = {
  studio_unavailable: "Studio voices aren't available right now, so it uses a Clear voice.",
  studio_minutes_used: "Your trial's Studio minutes are used, so it uses a Clear voice.",
  no_studio_voice: "No Studio voice speaks this language yet, so it uses a Clear voice.",
  no_female_studio_voice: "It starts with a Clear voice, to match its name. You can pick a Studio one.",
};

export function studioFallbackLine(fallback: string | null | undefined): string | null {
  return fallback ? (lookup(STUDIO_FALLBACK_WORDS, fallback) ?? null) : null;
}

/** Said when no woman's voice could be chosen for the new agent (founder, 23 Oct 2026: it is
 *  named Anjali, so its voice is a woman's whenever one speaks its language). */
export const NOT_FEMALE_LINE = "No woman's voice speaks this language yet, so it has the closest voice we have.";

/** The note under the chosen voice: why it is Clear, then why it is not a woman's. */
export function voicePickNote(
  fallback: string | null | undefined,
  notFemale: boolean | null | undefined,
): string | null {
  const lines = [studioFallbackLine(fallback), notFemale ? NOT_FEMALE_LINE : null].filter(Boolean);
  return lines.length ? lines.join(" ") : null;
}

/** What a test call costs the trial, in one sentence, from the server's own figures (never
 *  hardcoded: the trial's terms are an operator's console settings). */
export function trialMinutesLine(trial: {
  free_minutes?: number | null;
  minutes_left?: number | null;
  max_call_seconds: number;
  daily_cap: number;
  calls_today: number;
}): string {
  return trialMinutesParts(trial).join(" ");
}

/** "About 5 calls. Each stops at 3 minutes.", from the server's figures; null where they say nothing. */
export function trialCallsWords(trial: { minutes_left?: number | null; max_call_seconds: number }): string | null {
  const calls = callsLeft(trial.minutes_left, trial.max_call_seconds);
  return calls === null
    ? null
    : `About ${calls} ${calls === 1 ? "call" : "calls"}. Each stops at ${formatCallCap(trial.max_call_seconds)}.`;
}

/** The same, a sentence each, for a screen that says some of it elsewhere. The last is the day's. */
export function trialMinutesParts(trial: Parameters<typeof trialMinutesLine>[0]): string[] {
  const parts: string[] = [];
  if (trial.free_minutes !== null && trial.free_minutes !== undefined) {
    const left = trial.minutes_left ?? 0;
    const calls = callsLeft(left, trial.max_call_seconds);
    parts.push(
      `Test calls use your ${trial.free_minutes} free trial minutes: ${left > 0 ? left : "under 1"} left` +
        (calls !== null ? `, about ${calls} ${calls === 1 ? "call" : "calls"}.` : "."),
    );
  } else {
    parts.push("Test calls use your free trial.");
  }
  if (trial.max_call_seconds > 0) parts.push(`Each call stops at ${formatCallCap(trial.max_call_seconds)}.`);
  if (trial.daily_cap > 0) parts.push(`You can make ${trial.daily_cap} a day (${trial.calls_today} today).`);
  return parts;
}

/**
 * A brief-step file's state in a few words (D-918). Whether its words reach the agents on
 * calls is the server's answer per file (`reaches_agents`): a PDF's do not while its words
 * are kept for the script and for reading only.
 */
export function documentLine(document: FirstRunDocument): string {
  if (document.state === "reading") return "Reading it…";
  if (document.state === "failed") return "Could not read this file.";
  return document.reaches_agents ? "Read. Your agent uses it." : "Read. Not used on calls yet.";
}

/**
 * Why the brief's Continue must wait, or null when it need not. Tell it more about your business never holds it:
 * the questions and the script wait on the server for what is still being read (D-1351).
 */
export function briefWaitingFor({
  hearing,
  noJob = false,
}: {
  /** Spoken words are still being turned into text for the box. */
  hearing: boolean;
  /** Neither job is picked on the card. */
  noJob?: boolean;
}): string | null {
  if (hearing) return "Waiting for your words to reach the box.";
  if (noJob) return "Pick what it does first.";
  return null;
}

/** A website beside the brief, in one line. */
export function siteLine(site: SiteOut): string {
  const pages = `${site.pages_read} ${site.pages_read === 1 ? "page" : "pages"} read`;
  if (site.state === "failed") return "Could not read this website.";
  if (site.state === "ready") return pages;
  return site.pages_read > 0 ? `Reading it… ${pages}` : "Reading it…";
}

/** What is still being read, and that nobody need wait for it; null when nothing is. */
export function stillReadingLine({ websites, files }: { websites: number; files: number }): string | null {
  const what = [
    websites > 0 ? (websites === 1 ? "website" : "websites") : null,
    files > 0 ? (files === 1 ? "file" : "files") : null,
  ].filter((word) => word !== null);
  return what.length === 0 ? null : `Still reading your ${what.join(" and ")}. Used when ready.`;
}

/** Pip's first line in an empty chat on this screen. */
export function introFor(agentName: string | null): string {
  return agentName
    ? `Tell me what ${agentName} should do first, or ask me about its voice.`
    : "Tell me about your business in your own words. I'll set up your first agent with you.";
}

/** One-tap answers for Pip on this screen. They are the person's words, sent as their message. */
export function quickRepliesFor(hasAgent: boolean): readonly string[] {
  return hasAgent ? ["Offer me two voices", "What should it do first?"] : ["Here's what we do", "What do you need from me?"];
}
