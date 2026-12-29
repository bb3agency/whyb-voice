"use client";

/**
 * Mistakes on real calls (D-949, `apps/api/agents/call_mistake_routes.py`): what an agent
 * got wrong on live calls — a line said again, a question re-asked, the wrong language.
 * The state of each comes from the calls after it, never from somebody saying it is fixed.
 *
 *   GET  /v1/agents/{agent_id}/call-mistakes              one agent's, last `window_days` (client)
 *   POST /v1/agents/{agent_id}/call-mistakes/{kind}/undo  put back the script from before our fix (D-985)
 *   GET  /v1/ops/call-mistakes                            the fleet's, by kind (admin)
 *   POST /v1/ops/call-mistakes/{kind}/fixed               a note of what was changed; moves no state (admin)
 *   GET  /v1/ops/call-mistakes/fixes                      every agent's script fixes (admin, D-985)
 *   GET  /v1/ops/call-mistakes/speech-heals               every rule tried against a mistake (admin, D-1156)
 *   GET  /v1/ops/call-mistakes/waiting                    what the healer could not settle, for the bell (admin, D-1224)
 *   GET  /v1/ops/call-mistakes/repairs                    the healer's results and what a person decides (admin)
 *   POST /v1/ops/call-mistakes/{kind}/repair/accept       put the proposed rule in (admin, step-up)
 *   POST /v1/ops/call-mistakes/{kind}/repair/dismiss      leave it until callers hear it again (admin)
 *   POST /v1/ops/call-mistakes/{kind}/repair/take-back    take a rule every agent carries out again (admin, step-up)
 *   POST /v1/ops/call-mistakes/speech-heals/{id}/take-back  take one rule out of one agent (admin, step-up)
 *
 * The state, whether Undo is offered and the order come from the server; this module only
 * words them.
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { formatCount } from "@/components/ui";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { lookup } from "@/lib/lookup";

import { adminSession, confirmedAdminRequest } from "./operatorSession";
import { apiRequest, type Session } from "./client";
import { invalidateScript } from "./script";
import type { components } from "./schema";
import { say } from "@/lib/words/say";

type Schemas = components["schemas"];

export type AgentMistake = Schemas["AgentMistakeOut"];
export type AgentMistakes = Schemas["AgentMistakesOut"];
export type CallMistake = Schemas["CallMistakeOut"];
export type PlatformMistake = Schemas["PlatformMistakeOut"];
export type PlatformMistakes = Schemas["PlatformMistakesOut"];
export type MistakeFix = Schemas["MistakeFixOut"];
export type MistakeUndo = Schemas["MistakeUndoOut"];
export type FleetFix = Schemas["FleetFixOut"];
export type FleetFixes = Schemas["FleetFixesOut"];
export type FleetSpeechHeal = Schemas["FleetSpeechHealOut"];
export type FleetSpeechHeals = Schemas["FleetSpeechHealsOut"];
export type MistakeState = AgentMistake["state"];
export type Repairs = Schemas["RepairsOut"];
export type RepairAsk = Schemas["RepairAskOut"];
export type SharedRule = Schemas["SharedRuleOut"];
export type RepairTry = Schemas["RepairTryOut"];
export type RepairDecision = Schemas["RepairDecisionOut"];
export type PlatformMistakeState = PlatformMistake["state"];

export const PLATFORM_MISTAKES_PATH = "/v1/ops/call-mistakes";
export const FLEET_FIXES_PATH = "/v1/ops/call-mistakes/fixes";
export const FLEET_SPEECH_HEALS_PATH = "/v1/ops/call-mistakes/speech-heals";
export const REPAIRS_PATH = "/v1/ops/call-mistakes/repairs";

export function repairDecisionPath(kind: string, decision: "accept" | "dismiss" | "take-back"): string {
  return `${PLATFORM_MISTAKES_PATH}/${encodeURIComponent(kind)}/repair/${decision}`;
}

/** The confirmation the server asks for before a rule goes into agents (`repair_confirmation`). */
export function repairConfirmation(kind: string): string {
  return `accept_mistake_repair:${kind}`;
}

/** The owner's Undo of our fix of one mistake in their agent's script (D-985). */
export function mistakeUndoPath(agentId: string, kind: string): string {
  return `${agentMistakesPath(agentId)}/${encodeURIComponent(kind)}/undo`;
}

/** The server's limit on a fix note (`MistakeFixIn.note`). */
export const FIX_NOTE_MAX = 300;

export function agentMistakesPath(agentId: string): string {
  return `/v1/agents/${encodeURIComponent(agentId)}/call-mistakes`;
}

export function mistakeFixedPath(kind: string): string {
  return `${PLATFORM_MISTAKES_PATH}/${encodeURIComponent(kind)}/fixed`;
}

export function agentMistakesKey(slug: string, agentId: string) {
  return ["call-mistakes", slug, agentId] as const;
}

/** Not org-scoped: the board counts every client's calls. */
export const platformMistakesKey = ["admin", "ops", "call-mistakes"] as const;

/** No poll: the counts move when a call is checked after it ends, which the live stream announces. */
export function useAgentMistakes(session: Session, agentId: string): UseQueryResult<AgentMistakes> {
  return useQuery({
    queryKey: agentMistakesKey(session.orgSlug, agentId),
    queryFn: () => apiRequest<AgentMistakes>(session, agentMistakesPath(agentId)),
  });
}

export function usePlatformMistakes(enabled = true): UseQueryResult<PlatformMistakes> {
  return useQuery({
    queryKey: platformMistakesKey,
    queryFn: () => apiRequest<PlatformMistakes>(adminSession(), PLATFORM_MISTAKES_PATH),
    enabled,
  });
}

export function useNoteMistakeChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, note }: { kind: string; note: string }) =>
      apiRequest<MistakeFix>(adminSession(), mistakeFixedPath(kind), {
        method: "POST",
        body: { note },
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: platformMistakesKey }),
  });
}

export const repairsKey = ["admin", "ops", "call-mistakes", "repairs"] as const;

export function useRepairs(enabled = true): UseQueryResult<Repairs> {
  return useQuery({
    queryKey: repairsKey,
    queryFn: () => apiRequest<Repairs>(adminSession(), REPAIRS_PATH),
    enabled,
  });
}

export type WaitingMistake = Schemas["WaitingMistakeOut"];
export const waitingMistakesKey = ["admin", "ops", "call-mistakes", "waiting"] as const;

/** What the healer could not settle (D-1224): the bell's own small read, made on every admin page. */
export function useWaitingMistakes(enabled = true): UseQueryResult<WaitingMistake[]> {
  return useQuery({
    queryKey: waitingMistakesKey,
    queryFn: () => apiRequest<WaitingMistake[]>(adminSession(), `${PLATFORM_MISTAKES_PATH}/waiting`),
    enabled,
  });
}

/** Where a waiting mistake is decided. */
export function waitingMistakePath(mistake: WaitingMistake): string {
  return mistake.where === "decide" ? `/admin/ops/call-mistakes#${mistake.kind}` : "/admin/ops/healer";
}

/** Takes a rule every client's agents carry out again; they are all published again. */
export function useTakeBackRepair() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (kind: string) =>
      confirmedAdminRequest<RepairDecision>(
        repairDecisionPath(kind, "take-back"),
        { method: "POST", confirmAction: `take_back_mistake_repair:${kind}` },
        "Taking this rule out of every client's agents.",
      ),
    onSettled: () => client.invalidateQueries({ queryKey: platformMistakesKey }),
  });
}

/** Takes one rule out of one agent, which is published again without it. */
export function useTakeBackAgentRule() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (healId: string) =>
      confirmedAdminRequest<RepairDecision>(
        `${FLEET_SPEECH_HEALS_PATH}/${encodeURIComponent(healId)}/take-back`,
        { method: "POST", confirmAction: `take_back_agent_rule:${healId}` },
        "Taking this rule out of the agent.",
      ),
    onSettled: () => client.invalidateQueries({ queryKey: platformMistakesKey }),
  });
}

/** Sends the proposal as it was read, so nobody accepts one that changed under them. */
export function useDecideRepair() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ask, decision }: { ask: RepairAsk; decision: "accept" | "dismiss" }) =>
      decision === "accept"
        ? confirmedAdminRequest<RepairDecision>(
            repairDecisionPath(ask.kind, decision),
            {
              method: "POST",
              body: { scope: ask.proposal?.scope, rule_key: ask.proposal?.rule_key },
              confirmAction: repairConfirmation(ask.kind),
            },
            "Putting this rule into agents.",
          )
        : apiRequest<RepairDecision>(adminSession(), repairDecisionPath(ask.kind, decision), {
            method: "POST",
          }),
    // Every list of the page reads the same tries.
    onSettled: () => client.invalidateQueries({ queryKey: platformMistakesKey }),
  });
}

export const fleetFixesKey = ["admin", "ops", "call-mistakes", "fixes"] as const;

/** How many script fixes the fleet list shows (the server's default page). */
export const FLEET_FIXES_LIMIT = 100;

/** One more than is shown is asked for, so a full list says whether it is the whole. */
export function useFleetFixes(enabled = true): UseQueryResult<FleetFixes & { more: boolean }> {
  return useQuery({
    queryKey: fleetFixesKey,
    queryFn: async () => {
      const page = await apiRequest<FleetFixes>(
        adminSession(),
        `${FLEET_FIXES_PATH}?limit=${FLEET_FIXES_LIMIT + 1}`,
      );
      return {
        ...page,
        items: page.items.slice(0, FLEET_FIXES_LIMIT),
        more: page.items.length > FLEET_FIXES_LIMIT,
      };
    },
    enabled,
  });
}

export const fleetSpeechHealsKey = ["admin", "ops", "call-mistakes", "speech-heals"] as const;

/** One more than is shown is asked for, as for the script fixes. */
export function useFleetSpeechHeals(
  enabled = true,
): UseQueryResult<FleetSpeechHeals & { more: boolean }> {
  return useQuery({
    queryKey: fleetSpeechHealsKey,
    queryFn: async () => {
      const page = await apiRequest<FleetSpeechHeals>(
        adminSession(),
        `${FLEET_SPEECH_HEALS_PATH}?limit=${FLEET_FIXES_LIMIT + 1}`,
      );
      return {
        ...page,
        items: page.items.slice(0, FLEET_FIXES_LIMIT),
        more: page.items.length > FLEET_FIXES_LIMIT,
      };
    },
    enabled,
  });
}

/**
 * Undo puts the script from before our fix back live as a new version, so the list and every
 * read of the script (the header's main task and Put it live, the Script tab) are read again.
 */
export function useUndoMistakeFix(session: Session, agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (kind: string) =>
      apiRequest<MistakeUndo>(session, mistakeUndoPath(agentId, kind), { method: "POST" }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: agentMistakesKey(session.orgSlug, agentId) }),
        invalidateScript(client, session, agentId),
      ]),
  });
}

/**
 * The client's words for each state: who has the mistake now, in a few words. Every row says one,
 * and none says nobody. The `script_*` ones are Pip's repair of the script line that causes it
 * (D-1038, D-985), the `agent_*` ones a rule in the agent's own call rules, proved on a replay of
 * the call before it goes in (D-1156). `waiting` is whether a draft is still there to review.
 */
export function clientStateLine(
  state: MistakeState,
  fixedOn: string | null,
  cleanCalls = 0,
  waiting = true,
): string {
  switch (state) {
    case "fixed":
      return `Gone · not seen in the last ${callsWord(cleanCalls)}`;
    case "earlier":
      return "Not seen since we changed how calls run";
    case "script_fixing":
      return "Fixing it in your script";
    case "script_proposed":
      return waiting ? "A fix is ready for you to review" : "You looked at our fix";
    case "script_live":
      return fixedOn ? `Fixed in your script on ${fixedOn} · watching calls` : "Fixed in your script · watching calls";
    case "script_fixed":
      return cleanCalls === 0 ? "Fixed in your script" : `Fixed in your script · not seen in ${callsWord(cleanCalls)}`;
    case "script_rolled_back":
      return "Came back · we put your script back";
    case "script_undone":
      return "You put your old script back";
    case "agent_testing":
      return "Testing a fix";
    case "agent_unseen":
      return "Not seen when retested · watching calls";
    case "agent_waiting":
      return "That campaign or line has ended · watching new calls";
    case "agent_watching":
      return fixedOn ? `Fix put in on ${fixedOn} · watching calls` : "Fix put in · watching calls";
    case "agent_fixed":
      return cleanCalls === 0 ? "Fixed itself" : `Fixed itself · not seen in ${callsWord(cleanCalls)}`;
    case "owner_question":
      return "Needs an answer from you";
    case "needs_pip":
      return `Needs ${ASSISTANT_NAME} turned on to test a fix`;
    case "with_team":
      return "Our team is looking at it";
  }
}

export type MistakeBucket = "you" | "fixing" | "fixed";

/**
 * Whose turn it is: the owner's, ours, or nobody's any more. A draft the owner has already looked at
 * asks nothing more of them.
 */
export function mistakeBucket(mistake: Pick<AgentMistake, "state" | "fix_waiting">): MistakeBucket {
  switch (mistake.state) {
    case "owner_question":
    case "needs_pip":
      return "you";
    case "script_proposed":
      return mistake.fix_waiting ? "you" : "fixing";
    case "fixed":
    case "earlier":
    case "script_live":
    case "script_fixed":
    case "agent_watching":
    case "agent_fixed":
      return "fixed";
    default:
      return "fixing";
  }
}

/** The same states in two or three words, for the few rows on the agent's page; the list says the rest. */
export function shortStateLine(mistake: Pick<AgentMistake, "state" | "fix_waiting">, fixedOn: string | null): string {
  switch (mistake.state) {
    case "owner_question":
      return "Needs your answer";
    case "needs_pip":
      return `Needs ${ASSISTANT_NAME} on`;
    case "script_proposed":
      return mistake.fix_waiting ? "Check our fix" : "You looked at our fix";
    case "script_fixing":
      return "Fixing it";
    case "agent_testing":
      return "Testing a fix";
    case "agent_unseen":
    case "agent_waiting":
      return "Watching calls";
    case "script_live":
    case "agent_watching":
      return fixedOn ? `Fixed ${fixedOn}` : "Fixed";
    case "script_fixed":
    case "agent_fixed":
    case "fixed":
      return "Fixed";
    case "earlier":
      return "Not seen since";
    case "script_rolled_back":
      return "Came back";
    case "script_undone":
      return "Your old script is back";
    case "with_team":
      return "Our team is looking";
  }
}

export function callsWord(calls: number): string {
  return `${formatCount(calls)} ${calls === 1 ? "call" : "calls"}`;
}

/** The operator's words for a script fix's state and why it stopped (`FleetFixOut`). */
export const FIX_STATE_WORDS: Record<FleetFix["state"], string> = {
  fixing: "Being fixed",
  live: "Live, watching calls",
  fixed: "Fixed in the script",
  rolled_back: "Put back",
  needs_person: "With our team",
  proposed: "Draft for the owner",
};

export const FIX_ENDED_WORDS: Record<string, string> = {
  came_back: "the mistake came back",
  worse: "other mistakes rose",
  owner: "the owner pressed Undo",
  no_script_cause: "no line of the script causes it, so the agent's own rules are tried",
  waited_too_long: "waited too long for a chance",
  attempts_spent: "the rewrites did not clear it, so the agent's own rules are tried",
  script_changed: "the script changed after the fix",
  agent_gone: "the agent is gone",
  no_job: "the call was on no line or campaign, so the agent's own rules are tried",
};

/** The operator's words for where one try at a mistake stands (`FleetSpeechHealOut`). */
export function speechHealState(heal: FleetSpeechHeal): string {
  if (heal.state === "fixed") return "Held";
  if (heal.state === "rolled_back") return "Taken out";
  if (heal.state === "unproven") return "Not used";
  if (heal.state === "retired") return "Retired";
  return heal.calls_watched === 0 ? "Waiting for calls" : "Watching calls";
}

/** Why a try is not in force, in one sentence (`SpeechHealEnding`). */
export const TRY_ENDED_WORDS: Record<NonNullable<RepairTry["ended_because"]>, string> = {
  came_back: "Calls showed the mistake again, so it was taken out.",
  worse: "Other mistakes rose with it.",
  no_win: "The replay was not clearly better with it.",
  not_reproduced: "Replayed as it happened, the agent did not make the mistake often enough to prove a fix.",
  not_judged: "Nothing on the call could judge a replay.",
  no_wording: "No new rule could be written.",
  engine_changed: "It was judged on a voice engine no longer in use.",
  made_room: "It had held, and made room for a newer rule.",
  by_person: "A person decided.",
};

/** "4 of 5 replies before, 0 of 5 with it", or null where no replay was made. */
export function replayLine(tried: Pick<RepairTry, "replay_before" | "replay_after">): string | null {
  const { replay_before: before, replay_after: after } = tried;
  if (!before) return null;
  const was = `Mistake in ${formatCount(before.made)} of ${formatCount(before.replies)} replays before`;
  return after ? `${was}, ${formatCount(after.made)} of ${formatCount(after.replies)} with the rule` : was;
}

/** What happened after it was tried, in one sentence. */
export function speechHealStory(heal: FleetSpeechHeal): string {
  if (heal.state === "watching") {
    return heal.calls_watched === 0
      ? "No calls since it went in, so there is nothing to judge yet."
      : `${formatCount(heal.calls_watched)} of the ${callsWord(heal.calls_needed)} that decide it.`;
  }
  if (heal.state === "fixed") return `The mistake stopped. Judged on ${callsWord(heal.calls_watched)}.`;
  return heal.ended_because ? TRY_ENDED_WORDS[heal.ended_because] : "";
}

/** Where a mistake no call showed came from: the check of the live script (D-989). */
export const FOUND_IN_SCRIPT = "Found in your script before any call";

/** How the operator's board says what opened a script fix (`FleetFixOut.found_by`). */
export const FIX_FOUND_BY_WORDS: Record<FleetFix["found_by"], string> = {
  call: "Seen on a call",
  script_check: "Found in the script before any call",
};

type CallMistakeFix = CallMistake["fix"];

const CALL_MISTAKE_FIX_WORDS: Record<CallMistakeFix, { words: string; tone: "ok" | "neutral" | "warn" }> = {
  repaired: { get words() { return say("Fixed in your script"); }, tone: "ok" },
  repairing: { get words() { return say("Fixing it in your script"); }, tone: "neutral" },
  in_script: { get words() { return say("In your script"); }, tone: "warn" },
  agent_repaired: { get words() { return say("Fixed in your agent"); }, tone: "ok" },
  watching: { get words() { return say("Fix put in, watching calls"); }, tone: "neutral" },
  testing: { get words() { return say("Testing a fix"); }, tone: "neutral" },
  unseen: { get words() { return say("Watching calls"); }, tone: "neutral" },
  gone: { get words() { return say("Not seen since"); }, tone: "ok" },
  earlier: { get words() { return say("An older call"); }, tone: "neutral" },
  owner_question: { get words() { return say("Needs an answer from you"); }, tone: "warn" },
  needs_pip: { get words() { return say("Needs {pip} turned on", { pip: ASSISTANT_NAME }); }, tone: "warn" },
  with_team: { get words() { return say("Our team is looking at it"); }, tone: "neutral" },
};

/** What a list says beside a mistake on a call (`CallMistakeOut.fix`): who has it now. */
export function callMistakeFix(fix: CallMistakeFix) {
  // An API from before this screen sends `told` for a mistake the healer had.
  return lookup(CALL_MISTAKE_FIX_WORDS, fix) ?? CALL_MISTAKE_FIX_WORDS.testing;
}

/**
 * What "Fix in script" writes in Pip's ask box for a mistake a line of the call's script still
 * causes. Names the line or campaign and the mistake, never the caller.
 */
export function fixInScriptPrompt(
  script: { kind: "campaign" | "inbound_line"; name: string },
  label: string,
): string {
  const where = script.kind === "campaign" ? "campaign" : "inbound line";
  const what = label.charAt(0).toLowerCase() + label.slice(1);
  return (
    `Fix the script of my ${where} "${script.name}": on a call the agent ${what}. ` +
    "Change the line that causes it."
  );
}

export function callsLine(calls: number, windowDays: number): string {
  return `${callsWord(calls)} in ${windowDays} ${windowDays === 1 ? "day" : "days"}`;
}
