"use client";

import { useState } from "react";

import { ConfirmDialog } from "@/components/confirmDialog";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { usePromptVersionBody } from "@/lib/api/prompts";

/**
 * The words of one saved version, opened under its row, and the way to begin the next one from
 * them. Beginning from a version changes nothing by itself: it fills the box above, unsaved.
 */
export function VersionWords({
  tenantId,
  agentId,
  version,
  typed,
  canUse,
  onUse,
}: {
  tenantId: string;
  agentId: string;
  version: number;
  /** What the box above holds, which beginning from this would replace. */
  typed: string;
  canUse: boolean;
  onUse: (body: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const words = usePromptVersionBody(tenantId, agentId, open ? version : null);
  const body = words.data?.body;
  return (
    <>
      <button
        type="button"
        className={TEXT_ACTION}
        aria-expanded={open}
        aria-label={open ? `Hide the words of v${version}` : `Read v${version}`}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? "Hide" : "Read"}
      </button>
      {open ? (
        <div className="basis-full space-y-3 pt-1">
          {body !== undefined ? (
            <>
              <div
                role="region"
                aria-label={`The words of v${version}`}
                // A box that scrolls has to be reachable without a mouse.
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-md bg-surface-muted px-3 py-2.5 font-mono text-meta leading-relaxed text-ink [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {body}
              </div>
              {canUse ? (
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  onClick={() => (typed.trim() && typed !== body ? setAsking(true) : onUse(body))}
                >
                  Start a new version from this
                </button>
              ) : null}
            </>
          ) : words.error ? (
            <ProblemNotice
              what="The words of this version did not load."
              error={words.error}
              onRetry={() => void words.refetch()}
            />
          ) : (
            <Skeleton rows={4} label={`Loading v${version}`} />
          )}
        </div>
      ) : null}
      {asking && body !== undefined ? (
        <ConfirmDialog
          title="Replace what you typed?"
          confirmLabel="Replace it"
          pendingLabel="Replacing…"
          error={null}
          tone="primary"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            onUse(body);
          }}
        >
          <p>The box above will hold the words of v{version} instead. Nothing is saved yet.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
