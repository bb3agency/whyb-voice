"use client";

import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";

import { ConfirmDialog } from "@/components/confirmDialog";
import type { BusinessCapabilities } from "@/lib/businessCapabilities";
import { nextSteps, type NextStep } from "@/lib/copilot/nextSteps";
import type { CopilotSurface } from "@/lib/copilot/types";
import { unsavedWork } from "@/lib/copilot/unsaved";
import type { CopilotConversation } from "@/lib/copilot/useCopilotConversation";

type Destination = { route: string; screen: string; where: string };

/**
 * The questions and the screen offered under an answer that is in. Tapping a question asks it, in
 * the person's own name; tapping the screen opens it, after the same question the panel asks when
 * leaving would lose what was typed.
 *
 * Shown for the answer this device has just been given, and only once nothing is left to decide:
 * not while Pip is working, a change waits for Confirm, a script waits for Keep, or the answer
 * failed. The panel's transcript follows its own end, so on a phone the row sits under the
 * answer's last line, and shows two, not three: a third would push the answer up out of view.
 */
export function NextSteps({
  conversation,
  surface,
  business,
  waiting,
  disabled,
  onAsk,
  onNavigate,
}: {
  conversation: CopilotConversation;
  surface: CopilotSurface;
  business?: BusinessCapabilities;
  /** A suggestion or a script waits for the person. */
  waiting: boolean;
  disabled: boolean;
  onAsk: (question: string) => void;
  onNavigate?: (destination: Destination) => void;
}) {
  const [leaving, setLeaving] = useState<{ to: Destination; reason: string } | null>(null);
  const { turns, steps, proposal, asking } = conversation;
  // A change that was put away never happened, so nothing is offered that follows from it.
  const [suggested, setSuggested] = useState<string | null>(null);
  useEffect(() => {
    if (proposal !== null) setSuggested(proposal.tool);
    else if (asking) setSuggested(null);
  }, [proposal, asking]);
  const putAway = proposal === null ? suggested : null;
  const last = turns[turns.length - 1];
  const settled =
    last?.role === "assistant" &&
    last.fresh === "here" &&
    last.content.trim() !== "" &&
    !asking &&
    !conversation.answeringElsewhere &&
    conversation.error == null &&
    conversation.navigation === null &&
    !waiting;
  if (!settled) return null;

  const offered = nextSteps({
    steps: steps.filter((step) => step.tool !== putAway),
    asked: turns.filter((turn) => turn.role === "user").map((turn) => turn.content),
    route: surface.route,
    business,
  }).filter((step) => step.kind === "ask" || onNavigate !== undefined);
  if (offered.length === 0) return null;

  const press = (step: NextStep) => {
    if (step.kind === "ask") {
      onAsk(step.label);
      return;
    }
    const verdict = unsavedWork(surface, conversation.batch?.ids.length ?? 0);
    if (verdict.ask) setLeaving({ to: step, reason: verdict.reason });
    else onNavigate?.(step);
  };

  return (
    <>
      <ul aria-label="What to ask next" data-pip="next" className="live-enter flex flex-wrap gap-2 pl-7">
        {offered.map((step, at) => (
          <li key={step.label} className={offered.length > 2 && at === 1 ? "max-sm:hidden" : undefined}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => press(step)}
              className="press inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-left text-meta text-ink select-none hover:bg-ink/[0.04] disabled:cursor-not-allowed disabled:text-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
            >
              {step.label}
              {step.kind === "open" ? <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" /> : null}
            </button>
          </li>
        ))}
      </ul>
      {leaving !== null && (
        <ConfirmDialog
          title={`Open ${leaving.to.screen}?`}
          confirmLabel={`Open ${leaving.to.screen}`}
          pendingLabel={`Opening ${leaving.to.screen}…`}
          cancelLabel="Stay here"
          pending={false}
          error={null}
          onCancel={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null);
            onNavigate?.(leaving.to);
          }}
        >
          {leaving.reason}
        </ConfirmDialog>
      )}
    </>
  );
}
