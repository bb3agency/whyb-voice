"use client";

import { useState } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { ProblemNotice } from "@/components/ui";
import { ApiProblem } from "@/lib/api/client";

/** A save refused because somebody else changed the same thing since this screen read it. */
export function isChangedElsewhere(error: unknown): boolean {
  return error instanceof ApiProblem && error.code.endsWith("_changed_elsewhere");
}

/**
 * The way on from such a refusal, under the server's own sentence: read the latest and put what
 * was typed onto it. `onLoad` does both and rejects when the latest cannot be read, which is said
 * here with the button still there.
 */
export function LoadTheLatest({ onLoad }: { onLoad: () => Promise<void> }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      await onLoad();
    } catch (failed) {
      setError(failed);
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton
          variant="secondary"
          status={loading ? "pending" : "idle"}
          pendingLabel="Loading…"
          onClick={() => void load()}
        >
          Load the latest
        </ActionButton>
        <span className="text-meta text-ink-muted">What you typed is kept.</span>
      </div>
      {error != null && <ProblemNotice error={error} />}
    </>
  );
}
