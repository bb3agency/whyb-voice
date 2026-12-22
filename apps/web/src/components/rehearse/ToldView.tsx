"use client";

import { ProblemNotice, Skeleton } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useTold } from "@/lib/api/rehearse";
import type { ScriptHolder } from "@/lib/api/scriptChecks";

/**
 * WHAT IT IS TOLD (W3.15): the owner's part of the agent's instructions, exactly as the saved
 * script becomes them, read-only. The platform's own rules (the truthful answers, keeping its
 * instructions private, the notices) are never shown here and cannot be changed by a script.
 */
export function ToldView({ session, holder, script }: { session: Session; holder: ScriptHolder; script: unknown }) {
  const told = useTold(session, holder, script, true);
  if (told.isPending) return <Skeleton rows={6} label="Reading what the agent is told" />;
  if (told.isError) return <ProblemNotice what="What it is told did not load." error={told.error} onRetry={() => void told.refetch()} />;
  return (
    <div className="space-y-3">
      <p className="text-meta text-ink-muted">
        Your script as the agent reads it. Our safety lines are added but not shown.
      </p>
      {told.data.told ? (
        <pre
          aria-label="What the agent is told"
          className="whitespace-pre-wrap border-t border-line pt-3 font-sans text-body text-ink [overflow-wrap:anywhere]"
        >
          {told.data.told}
        </pre>
      ) : (
        <p className="text-body text-ink-muted">There is no saved script yet.</p>
      )}
    </div>
  );
}
