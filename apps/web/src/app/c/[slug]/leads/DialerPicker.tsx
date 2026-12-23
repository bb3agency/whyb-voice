"use client";

import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";

import { FIELD_INLINE } from "@/components/ui";

/**
 * WHICH AGENT RINGS A LEAD FROM THIS TABLE. The agent decides the script, the voice and
 * the disclosure line, so the choice is on screen whenever there is one. The checks
 * sentence stays visible beside it: it is what every call from this table is subject to.
 * When the reads behind it failed, the sentence that says so stands in its place.
 */
export function DialerPicker({
  unavailable,
  canCall,
  dialers,
  selectedAgentId,
  onSelect,
  beside,
  choosing = false,
}: {
  unavailable: string | null;
  canCall: boolean;
  dialers: { id: string; name: string }[] | undefined;
  selectedAgentId: string;
  onSelect: (agentId: string) => void;
  /** The phone list's own controls, on the line of the agent: a row of their own put the first person lower. */
  beside?: ReactNode;
  /** People are being ticked, not rung, so the line belongs to `beside`. */
  choosing?: boolean;
}) {
  if (unavailable !== null || !canCall) {
    if (!beside) return unavailable === null ? null : <p className="text-meta text-ink-muted">{unavailable}</p>;
    return (
      <div className="flex flex-wrap items-center justify-end gap-x-4 text-meta text-ink-muted">
        {unavailable === null ? null : <p className="min-w-0 flex-1 basis-40">{unavailable}</p>}
        {beside}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
      {choosing ? null : <span>Calls go from</span>}
      {choosing ? null : dialers !== undefined && dialers.length > 1 ? (
        <select
          value={selectedAgentId}
          onChange={(e) => onSelect(e.target.value)}
          aria-label="Agent that places calls from this table"
          className={FIELD_INLINE}
        >
          {dialers.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      ) : (
        <span className="font-semibold text-ink">{dialers?.[0]?.name}</span>
      )}
      {beside ? <span className="ml-auto flex items-center gap-4">{beside}</span> : null}
      {/* What every call from here is subject to: a compliance qualifier, never folded. */}
      <span className={`inline-flex items-center gap-1 ${beside ? "basis-full" : ""}`}>
        <ShieldCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-strong" />
        Checked first: do-not-call, hours, consent.
      </span>
    </div>
  );
}
