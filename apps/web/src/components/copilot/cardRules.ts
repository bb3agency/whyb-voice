import { ApiProblem, TransportProblem } from "@/lib/api/client";

/**
 * Which tools stop something happening in the real world, keyed by the wire's own name.
 *
 * UX-DOCTRINE §4: destructive and consequential actions take `DANGER_BUTTON`, never the
 * brand green — "an operator's eye should refuse to find it there". Adding a number to the
 * do-not-call list pulls back dials the vendor is already holding (D-428(b)) and pausing a
 * campaign stops live dialling; neither of those recalls can be un-made by removing the
 * row afterwards. Making every proposal rose would spend the signal on the ones that do not
 * need it.
 *
 * Read through `lookup` because the key is a wire string (UX-DOCTRINE §10). A tool this
 * console has not learned about falls back to the ORDINARY styling rather than the alarming
 * one: the alternative is a screen that cries wolf on every future read-shaped tool, and
 * the destructive ones are the ones we know by name.
 */
export const CONSEQUENTIAL: Record<string, boolean> = {
  dnc_add: true,
  campaign_pause: true,
  campaign_stop: true,
  campaign_delete: true,
  agent_deactivate: true,
  agent_delete: true,
  number_release: true,
  team_member_remove: true,
  connection_disconnect: true,
  platform_halt_outbound: true,
  admin_number_release: true,
  // D-940: these start or stop calls and messages to leads.
  follow_up_publish: true,
  follow_up_resume: true,
  follow_up_turn_off: true,
  follow_up_stop_person: true,
};

/**
 * Whether this failure left the proposal still spendable — see the header's rule.
 *
 * Exported for the test that pins the rule, because getting it wrong is invisible on
 * screen: too generous and a person retries into "already confirmed" after a change that
 * really happened; too strict and a Redis blip becomes a dead card.
 */
export function canRetry(error: unknown): boolean {
  if (!(error instanceof ApiProblem)) return true;
  // A `fetch` THAT REJECTED LEAVES THE TOKEN SPENDABLE, and this arm is what keeps that
  // true now that such a failure wears the API's error shape. It used to fall out of the
  // line above — a bare `TypeError` is not an `ApiProblem` — and `TransportProblem`
  // silently took the card's "Try again" away with it when it started dressing them.
  //
  // The rule the header states is "did this failure leave the proposal spendable", and a
  // rejected `fetch` is the strongest case there is for yes: no reply was handed over, so
  // the request may never have reached the server at all. It is NOT the same as
  // `TimeoutProblem`, which is also `status: 0` and is deliberately left out — a request
  // that ran for seventy seconds reached us, and offering it again invites a retry into
  // "already confirmed".
  if (error instanceof TransportProblem) return true;
  return error.code === "copilot_confirm_unavailable";
}
