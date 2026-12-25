/**
 * Why no caller hears a saved change yet, from the server's `engine_synced: false`. It has two
 * causes: the agent takes no calls, or it does and one of its lines or campaigns refused the
 * change, which the server is trying again (`live_apply.retry_refused_holders`).
 */
export function notHeardYet(agentTakesCalls: boolean): string {
  return agentTakesCalls
    ? "A line or campaign has not taken it yet. We are trying it again."
    : "The agent is off, so no caller hears it yet.";
}
