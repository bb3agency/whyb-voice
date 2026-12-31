"use client";

import { useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/confirmDialog";
import { UnsavedRegistry, type UnsavedRegistryValue } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

/**
 * Asks before a part of the page that holds unsaved typing is taken away (a tab). Forms inside
 * `registry` report themselves through `useUnsavedGuard`; `hold(go)` runs `go` at once when none
 * of them is unsaved, and otherwise after the reader said so. Drafts are forwarded to an enclosing
 * registry too, so a page around this one still knows of them.
 */
export function useDraftHold(): {
  registry: UnsavedRegistryValue;
  hold: (go: () => void) => void;
  /** The question while it is open; draw it beside the part it is about. */
  question: ReactNode;
} {
  const parent = useContext(UnsavedRegistry);
  const drafts = useRef(new Set<string>());
  const registry = useMemo<UnsavedRegistryValue>(
    () => ({
      report: (id, dirty) => {
        if (dirty) drafts.current.add(id);
        else drafts.current.delete(id);
        parent?.report(id, dirty);
      },
    }),
    [parent],
  );
  const [waiting, setWaiting] = useState<{ go: () => void } | null>(null);
  const hold = useCallback((go: () => void) => {
    if (drafts.current.size === 0) go();
    else setWaiting({ go });
  }, []);
  return {
    registry,
    hold,
    question:
      waiting === null ? null : (
        <ConfirmDialog
          title={say("Leave without saving?")}
          confirmLabel={say("Discard changes")}
          pendingLabel="Discarding…"
          cancelLabel={say("Keep editing")}
          error={null}
          onCancel={() => setWaiting(null)}
          onConfirm={() => {
            setWaiting(null);
            waiting.go();
          }}
        >
          <p>{say("Your changes here have not been saved.")}</p>
        </ConfirmDialog>
      ),
  };
}
