/**
 * Query keys that another part of the console marks stale without reading them. In a file of their
 * own: a key imported from the module that reads it brought that whole module (call handling,
 * publishing, the business profile) into every page of the console.
 */

export const publishingKeys = {
  /** Static per deployment, but still org-keyed: one cache per session identity. */
  lanes: (org: string) => ["agent-lanes", org] as const,
  pending: (org: string, agentId: string) => ["agent-pending", org, agentId] as const,
  engineState: (org: string, agentId: string) =>
    ["agent-engine-state", org, agentId] as const,
};

export const callHandlingKeys = {
  organization: (org: string) => ["call-handling", org, "organization"] as const,
  agent: (org: string, agentId: string) => ["call-handling", org, "agent", agentId] as const,
  /** Every agent's read for one org: an account default moves the ones that inherit it. */
  agents: (org: string) => ["call-handling", org, "agent"] as const,
};

/**
 * Whether an agent's callers follow along on their phone (`lib/api/callerHelp.ts`). Spelled
 * apart from it so the two switches it suggests, `useSetCallerScreen` and `useApplyGiveCallersTime`,
 * can refresh it without importing the hooks that read it.
 */
export const callerHelpKeys = {
  agent: (org: string, agentId: string) => ["caller-help", org, agentId] as const,
};

export const businessProfileKeys = {
  mine: (org: string) => ["business-profile", org] as const,
  tenant: (tenantId: string) => ["admin", "business-profile", tenantId] as const,
};

export const knowsKey = (slug: string) => ["kb-knows", slug] as const;
