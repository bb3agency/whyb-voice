import { LEGAL_READY, agentJobs, agentReadiness, prepaidWallet } from "./sharedReads";

/**
 * What the agent page reads before any of its rows is opened: its jobs, what each shut row says it
 * holds, and the two panels beside them. For a test about one row, which asks nothing of these.
 */
export function agentPageReads(agentId = "agent-1") {
  return {
    [`/v1/agents/${agentId}/jobs`]: agentJobs(agentId),
    [`/v1/agents/${agentId}/readiness`]: agentReadiness(agentId),
    [`/v1/calls?agent_id=${agentId}&limit=5`]: [],
    [`/v1/agents/${agentId}/script/tests`]: {
      available: true,
      unavailable_reason: null,
      cost_note: null,
      latest: null,
      history: [],
    },
    "/v1/kb/knows": { facts: [], facts_state: "live", items: [], pinned_not_yet_on: [] },
    "/v1/kb/uploads": [],
    "/v1/kb/notes": { notes: [] },
    "/v1/legal/readiness": LEGAL_READY,
    "/v1/billing/wallet": prepaidWallet(),
  };
}
