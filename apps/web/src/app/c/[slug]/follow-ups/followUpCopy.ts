/**
 * The words a client reads for a Follow-up's wire values, and the step tree the detail
 * screen draws. React-free so a test can drive it without a render.
 */

import type { NoticeTone } from "@/components/ui";
import type {
  FollowUpStarterNeed,
  FollowUpStatus,
  FollowUpStep,
} from "@/lib/api/followUps";
import { WHATSAPP_ANCHOR } from "@/lib/api/whatsapp";
import { stageLabel } from "@/lib/goalStage";
import { lookup } from "@/lib/lookup";
import type { OwnWords } from "@/lib/ownWords";
import { plainWords, wordsFor } from "@/lib/plainWords";

export const STATUS_WORDS: Record<FollowUpStatus, string> = {
  draft: "Not published",
  live: "On",
  paused: "Paused",
  off: "Off",
};

export const STATUS_TONES: Record<FollowUpStatus, NoticeTone> = {
  draft: "neutral",
  live: "ok",
  paused: "warn",
  off: "neutral",
};

const EXIT_WORDS: Record<string, string> = {
  answered: "Answered",
  not_reached: "Not reached",
  sent: "Sent",
  not_sent: "Not sent",
  done: "Done",
  failed: "Did not work",
  other: "Anything else",
  next: "Next",
};

/** An exit key or a business outcome key, as a label. Outcomes are the agent's own keys. */
export function exitWords(key: string): string {
  return wordsFor(EXIT_WORDS, key);
}

/** What started a run (the start event's result: the trigger, without its id). One that a date
 *  started carries the key of the business's own field instead. */
const START_WORDS: Record<string, string> = {
  delivery: "Started: somebody new",
  form_back: "Started: back from a campaign",
  manual: "Started by hand",
  call: "Started after a call",
};

const RESULT_WORDS: Record<string, string> = {
  ...START_WORDS,
  answered: "Answered",
  no_answer: "No answer",
  busy: "Line busy",
  our_fault: "Cut off by a fault on our side",
  contacting: "Sending the message",
  sent: "Message sent",
  done: "Done",
  failed: "Did not work",
  booked: "Call booked",
  rebooked: "Call booked again",
  held_for_release: "Waiting for you to release it",
  not_placed: "Call not placed",
  waiting: "Waiting",
  waited: "Waited",
  started: "Started",
  assigned: "Given to a colleague",
  unchanged: "No change needed",
  end: "Finished",
  finished: "Went to its end",
  goal: "Reached the goal",
  // Why a step waits before it is taken again (`standing.HoldReason`).
  their_time: "Waiting for the time they named",
  quiet: "Waiting a while: they just heard from you",
  permission_over: "The days you may call are over",
  handled: "You dealt with it",
  by_hand: "You chose another time",
  // Why a run stopped (`follow_up_runs.end_reason`, also the stop event's result).
  do_not_call: "On do-not-call",
  called_off_by_caller: "They said not to call back",
  replied: "They replied on WhatsApp",
  lead_won: "Marked won",
  lead_lost: "Marked lost",
  max_days: "Ran out of days",
  stopped_by_client: "Stopped by you",
  follow_up_off: "Follow-up switched off",
  lead_erased: "Their details were erased",
  step_failed: "A step kept failing",
  step_missing: "Its next step is gone",
  // The codes of the one WhatsApp send (`crm/swipe.send_whatsapp_follow_up`).
  "not_sent:whatsapp_recipient_not_opted_in": "Not sent: they have not agreed to WhatsApp",
  "not_sent:whatsapp_consent_reask_locked": "Not sent: they said no to WhatsApp",
  "not_sent:whatsapp_blocked_dnc": "Not sent: on do-not-call",
  "not_sent:whatsapp_not_connected": "Not sent: WhatsApp not connected",
  "not_sent:whatsapp_reconnect_needed": "Not sent: connect WhatsApp again",
  "not_sent:whatsapp_template_not_approved": "Not sent: message not approved",
  "not_sent:whatsapp_values_mismatch": "Not sent: a detail in it was missing",
  "not_sent:whatsapp_unanswered": "WhatsApp did not answer: check the chat",
  "not_sent:idempotent_request_in_doubt": "It may have been sent: check the chat",
  "not_sent:idempotent_request_in_flight": "It may have been sent: check the chat",
  "not_sent:already_had": "Not sent: they had this one before",
  "not_sent:called_instead": "Not sent: a call was set up instead",
  "not_sent:whatsapp_not_delivered": "WhatsApp could not deliver it",
  "not_sent:feature_switched_off": "Not sent: switched off for now",
  "not_sent:no_call": "Not sent: no call yet",
  "not_sent:no_address": "Not sent: nobody to tell",
  "not_sent:no_lead": "Not sent: nobody saved yet",
  "skipped:no_lead": "Skipped: nobody saved yet",
  already_told: "Team already told",
  date_passed: "That date has passed",
  booking_reminds: "Their booking has its own reminder",
  no_date: "No date on file",
  "failed:action_off": "The action is switched off",
  // An outside action that may have run before a restart is never repeated.
  "failed:unconfirmed": "Not repeated: it may already be done",
};

/** Why a call may not be made: the rule after `blocked:` and `refused:`, as `crm/attention.BLOCK_REMEDIES`
 *  says at length. */
const CALL_REFUSED: Record<string, string> = {
  dnc: "On do-not-call",
  marked_do_not_call: "On do-not-call in your CRM",
  no_consent: "They have not agreed to calls",
  no_consent_record: "No permission to call on file",
  no_form_consent: "The form has no permission to call",
  no_consent_field_configured: "The form does not ask to call",
  consent_expired: "The days you may call are over",
  enquiry_window_closed: "They asked too long ago to call",
  form_too_late: "They asked too long ago to call",
  outside_transactional_window: "They asked too long ago to call",
  not_a_direct_enquiry: "They did not ask you themselves",
  destination_not_india: "Not an Indian number",
  destination_erased: "Their number was deleted",
  calling_hours: "Outside calling hours",
  // The account's calling hours have no opening to book the call into.
  closed: "No calling hours open",
  agent: "The agent is not on",
  agent_not_live: "The agent is not on",
  agent_not_published: "The agent is not on",
  agent_missing: "The agent is gone",
  agent_inbound_only: "The agent only answers calls",
  no_assignment_to_call_through: "The agent has no number to call from",
  client_number_unavailable: "No number to call from",
  a2p_declaration_missing: "Your calling number is not confirmed",
  a2p_number_undeclared: "Your calling number is not confirmed",
  regulated_number_required: "It needs a number starting 1600",
  disclosure_missing: "The agent has to be published again",
  disclosure_not_said: "The agent’s first words miss a notice",
  truthful_answer_drift: "The agent has to be published again",
  carrier_dial_precondition_failed: "The opening line could not be read",
  engine_rejected: "The phone system did not place it",
  no_credits: "Your credit ran out",
  spend_cap: "Your spending limit is reached",
  platform_fee_overdue: "The platform fee is unpaid",
  payment_dispute: "Calls are paused over a payment",
  kyc_missing: "Your business is not verified yet",
  kyc_not_verified: "Your business is not verified yet",
  kyc_digilocker_required: "Your business is not verified yet",
  outbound_pledge_missing: "The calling pledge is not accepted",
  outbound_pledge_outdated: "The calling pledge is not accepted",
  agreements_not_accepted: "The agreements are not accepted",
  trial_live_outbound_unavailable: "Not during your free trial",
  trial_ended: "Your free trial has ended",
  trial_minutes_used: "Your free trial has ended",
  trial_daily_cap: "No free trial calls left that day",
  account_suspended: "Your account is suspended",
  account_closed: "Your account is closed",
  big_red_switch: "Calls were paused for everyone",
};

/** Why a way through ended, where the same code means something else as the result of a step
 *  ("booked": a call put in the diary). */
const END_WORDS: Record<string, (own: OwnWords) => string> = {
  booked: (own) => `They booked ${own.aBooking}`,
  said_no: () => "They said no",
  asked_for_person: () => "They asked for a person",
  with_colleague: () => "A colleague has them",
  asked_for_call: () => "They tapped for a call",
  not_now: () => "They tapped not now",
};

export function endWords(code: string, own: OwnWords): string {
  return lookup(END_WORDS, code)?.(own) ?? resultWords(code);
}

/** One thing that happened in a run, as words. */
export function eventWords(event: { kind: string; result: string }): string {
  if (event.kind === "start") return lookup(START_WORDS, event.result) ?? "Started: a date of theirs came";
  return resultWords(event.result);
}

/** A run event's short result code, as words. `branch:interested` → "Went: Interested". */
export function resultWords(code: string | null): string {
  if (!code) return "Nothing yet";
  const known = lookup(RESULT_WORDS, code);
  if (known) return known;
  if (code.startsWith("branch:")) return `Went: ${exitWords(code.slice("branch:".length))}`;
  const rule = /^(?:blocked|refused):(.+)$/.exec(code)?.[1];
  if (rule) return lookup(CALL_REFUSED, rule) ?? "Call not allowed";
  if (code.startsWith("status:")) return `Moved to ${stageLabel(code.slice("status:".length))}`;
  // The rest of these carry our own codes or an HTTP status, which no owner can read.
  if (code.startsWith("not_sent:")) return "Not sent";
  if (code.startsWith("failed:")) return "Did not work";
  if (code.startsWith("skipped:")) return "Skipped";
  return plainWords(code.replace(":", ": "));
}

const RUN_STATUS_WORDS: Record<string, string> = {
  running: "Going",
  waiting: "Waiting",
  done: "Finished",
  stopped: "Stopped",
};

export function runStatusWords(status: string): string {
  return wordsFor(RUN_STATUS_WORDS, status);
}


/** One line of the step tree: a step (or a pointer back to one already shown) at a depth. */
export type StepLine =
  | { type: "step"; step: FollowUpStep; depth: number; branch: string | null }
  | { type: "goto"; step: FollowUpStep; depth: number; branch: string | null }
  | { type: "end"; depth: number; branch: string };

/** The named exits of each kind that has them, in the order the screen draws them. */
const CALL_EXITS = ["answered", "not_reached"] as const;
const SEND_EXITS = ["sent", "not_sent"] as const;
const ACTION_EXITS = ["done", "failed"] as const;

/**
 * Where a step can go next, as labelled exits. A single `next` is unlabelled. An exit the
 * server left out is null: the lead stops there.
 */
function exitsOf(step: FollowUpStep): [string, string | null][] {
  switch (step.kind) {
    case "end":
      return [];
    case "decide":
      return [...Object.entries(step.on ?? {}), ["other", step.other ?? null]];
    case "call":
      return CALL_EXITS.map((key) => [key, step.next?.[key] ?? null]);
    case "whatsapp":
      return SEND_EXITS.map((key) => [key, step.next?.[key] ?? null]);
    case "action":
      return ACTION_EXITS.map((key) => [key, step.next?.[key] ?? null]);
    default:
      return [["next", step.next ?? null]];
  }
}

/**
 * The steps as the screen draws them: from the first step, a single next continues at
 * the same depth; a `decide` (or exits that part ways) indents each branch under its
 * label. A step reached twice is drawn once and pointed to after that. Steps nothing
 * reaches are appended at the top level, so the screen never hides one.
 */
export function stepLines(steps: FollowUpStep[]): StepLine[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const seen = new Set<string>();
  const lines: StepLine[] = [];

  const walk = (id: string | null, depth: number, branch: string | null) => {
    let current: string | null = id;
    let label = branch;
    while (current) {
      const step = byId.get(current);
      if (!step) return;
      if (seen.has(step.id)) {
        lines.push({ type: "goto", step, depth, branch: label });
        return;
      }
      seen.add(step.id);
      lines.push({ type: "step", step, depth, branch: label });
      label = null;
      const exits = exitsOf(step);
      const targets = new Set(exits.map(([, target]) => target));
      if (exits.length === 0) return;
      if (targets.size === 1 && step.kind !== "decide") {
        current = exits[0][1];
        continue;
      }
      for (const [key, target] of exits) {
        if (target === null) lines.push({ type: "end", depth: depth + 1, branch: exitWords(key) });
        else walk(target, depth + 1, exitWords(key));
      }
      return;
    }
  };

  if (steps.length > 0) walk(steps[0].id, 0, null);
  for (const step of steps) if (!seen.has(step.id)) walk(step.id, 0, null);
  return lines;
}

/**
 * The small edits a step offers, by kind (founder decision 4). A wait until a date on the
 * lead has no length to change, and the server refuses one (`follow_up_edit_invalid`).
 */
export function editsFor(step: FollowUpStep): { wait: boolean; template: boolean; agent: boolean } {
  const plainWait =
    step.kind === "wait" &&
    step.until_field == null &&
    (step.minutes != null || step.hours != null || step.days != null);
  return {
    wait: step.kind === "call" || plainWait,
    template: step.kind === "whatsapp",
    agent: step.kind === "call",
  };
}

export type WaitUnit = "minutes" | "hours" | "days";

/** A step's current wait as one number and unit, for the dialog's starting value. */
export function currentWait(step: FollowUpStep): { amount: number; unit: WaitUnit } {
  if (step.kind === "call") {
    // An exact wait carried over from the old plan wins over `wait_minutes`. The dialog
    // offers whole minutes, and saving any wait clears the seconds on the server.
    const minutes =
      step.wait_seconds != null ? Math.round(step.wait_seconds / 60) : step.wait_minutes;
    if (minutes > 0 && minutes % 60 === 0) return { amount: minutes / 60, unit: "hours" };
    return { amount: minutes, unit: "minutes" };
  }
  if (step.kind === "wait") {
    if (step.days != null) return { amount: step.days, unit: "days" };
    if (step.hours != null) return { amount: step.hours, unit: "hours" };
    return { amount: step.minutes ?? 0, unit: "minutes" };
  }
  return { amount: 0, unit: "minutes" };
}

/**
 * What a ready-made Follow-up needs that the account lacks (`needs`), as the button that
 * goes and fixes it.
 */
export const NEED_FIXES: Record<FollowUpStarterNeed, { label: string; path: string }> = {
  outbound_agent: { label: "Set up an agent that calls", path: "agents/new" },
  whatsapp_template: { label: "Connect WhatsApp", path: `integrations#${WHATSAPP_ANCHOR}` },
};
