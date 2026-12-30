"use client";

import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";

import { FIELD_INLINE } from "@/components/ui";
import { say } from "@/lib/words/say";

/** What every call from the list is subject to: a compliance qualifier, never folded. */
export function CheckedFirst() {
  return (
    <span className="inline-flex items-center gap-1 text-meta text-ink-muted">
      <ShieldCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-brand-strong" />
      {say("Checked first: do-not-call, hours, consent.")}
    </span>
  );
}

/**
 * WHICH AGENT RINGS A LEAD FROM THIS TABLE. The agent decides the script, the voice and
 * the disclosure line, so the choice is on screen whenever there is one. When the reads behind it
 * failed, the sentence that says so stands in its place.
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
  /** The list's own controls, on the line of the agent: a row of their own put the first person lower. */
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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted max-sm:w-full">
      {choosing ? null : <span>{say("Calls go from")}</span>}
      {choosing ? null : dialers !== undefined && dialers.length > 1 ? (
        <select
          value={selectedAgentId}
          onChange={(e) => onSelect(e.target.value)}
          aria-label={say("Agent that places calls from this table")}
          // Sized by the longest agent's name it ran off the screen's left edge, and from `xl`, where this
          // stands beside the tabs (`LeadsScreen`), over them.
          className={`${FIELD_INLINE} max-w-full sm:max-w-72 sm:truncate xl:max-w-52`}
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
      {beside ? <span className="flex items-center gap-4 max-sm:ml-auto sm:order-first sm:mr-3">{beside}</span> : null}
    </div>
  );
}
