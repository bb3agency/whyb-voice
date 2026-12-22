/**
 * What an agent is for (founder, 21 Nov 2026): selling, or helping customers. A helping agent
 * never marks a caller interested from how pleased they sounded; the outcomes the owner set
 * still move callers as set. The server picks the first value from what the business does.
 */

import type { Agent } from "@/lib/api/agents";

export type AgentPurpose = Agent["purpose"];

export const PURPOSES: { value: AgentPurpose; label: string; hint: string }[] = [
  {
    value: "sales",
    label: "Selling",
    hint: "A caller who sounds keen is marked interested.",
  },
  {
    value: "support",
    label: "Helping customers",
    hint: "A happy caller is not counted as a sale.",
  },
];
