/** Naming the agents that use a shared set-up (D-1155), in one short phrase. */

import type { AgentRef, SetupSaved } from "@/lib/api/actions";

/** "Varsha", "Varsha and Kiran", "Varsha, Kiran and 3 more". */
export function namesOf(agents: readonly (Pick<AgentRef, "name"> | string)[]): string {
  const names = agents.map((a) => (typeof a === "string" ? a : a.name));
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** What a save told us about the agents that use it, or null when there is nothing to say. */
export function savedNote(saved: readonly (Partial<Pick<SetupSaved, "kept" | "switched_off">> & { id: string })[]): string | null {
  const kept = [...new Set(saved.flatMap((s) => s.kept ?? []))];
  const off = [...new Set(saved.flatMap((s) => s.switched_off ?? []))];
  const parts = [
    kept.length ? `${namesOf(kept)} kept the old settings, because the new ones would not work there.` : null,
    off.length ? `It is now off for ${namesOf(off)}. Switch it on from each agent's own page.` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}
