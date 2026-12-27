"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";

import { Checklist, type ChecklistItem } from "@/components/console/checklist";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { useAgents } from "@/lib/api/agents";
import { STEPS, stepStates, type BusinessProfile, type StepId } from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";

import { SETUP } from "../../_ui/copy";

/**
 * The last screen of the wizard: what is answered, what was skipped, and whether anything
 * still stops an agent going live — each with a way straight back to its step.
 */
export function SetupDone({
  profile,
  href,
  heading,
  onOpen,
}: {
  profile: BusinessProfile;
  href: (path: string) => string;
  /** Draws the page's heading, which takes focus when the last step gives way to it. */
  heading: (words: string) => ReactNode;
  onOpen: (step: StepId) => void;
}) {
  const states = stepStates(profile);
  const agents = useAgents(useClientSession());
  const opens = (id: StepId) => (states[id] === "skipped" ? "Answer now" : "Open");
  const items: ChecklistItem[] = STEPS.map((step) => ({
    id: step.id,
    label: step.short,
    // A skipped step is not a finished one: it keeps the empty mark.
    state: states[step.id] === "done" ? "done" : "todo",
    detail: states[step.id] === "skipped" ? "Skipped" : undefined,
    action:
      states[step.id] === "done" ? undefined : (
        <button
          type="button"
          // Every row's button says the same word, so its name says which row it opens.
          aria-label={`${opens(step.id)}: ${step.short}`}
          onClick={() => onOpen(step.id)}
          className={`${TEXT_ACTION_SM} -mr-2`}
        >
          {opens(step.id)}
          <ArrowRight aria-hidden className="h-3.5 w-3.5" />
        </button>
      ),
  }));
  const missing = profile.blockers[0]?.step;
  const ready = missing === undefined;
  const first = agents.data?.length === 0;
  return (
    <div className="space-y-5">
      <div>
        {heading(ready ? SETUP.readyTitle : SETUP.almostTitle)}
        {ready ? (
          <p className="mt-1 text-body text-ink-muted">{SETUP.readyHint}</p>
        ) : (
          // One line per thing still missing, in the server's words, rather than one sentence.
          <div className="mt-1">
            <p className="text-meta font-semibold text-ink">{SETUP.stillNeeded}</p>
            <ul className="mt-1 space-y-0.5 text-body text-ink-muted">
              {profile.blockers.map((blocker) => (
                <li key={`${blocker.step}:${blocker.message}`}>{blocker.message}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <Checklist label="Your answers" items={items} />
      <div className="flex flex-wrap gap-2">
        {/* What stops calls comes before leaving. */}
        {ready ? null : (
          <button type="button" className={PRIMARY_BUTTON} onClick={() => onOpen(missing)}>
            {SETUP.answerNeeded}
          </button>
        )}
        {/* An account with no agent yet goes on to build its first (D-854): the facts just
            answered are what its ready-made script is written from. */}
        {first ? (
          <Link href={href("/agents/first")} className={ready ? PRIMARY_BUTTON : SECONDARY_BUTTON}>
            Meet your agent
          </Link>
        ) : null}
        <Link href={href("")} className={ready && !first ? PRIMARY_BUTTON : SECONDARY_BUTTON}>
          Go to Dashboard
        </Link>
        <Link href={href("/settings/business")} className={SECONDARY_BUTTON}>
          See all answers
        </Link>
      </div>
    </div>
  );
}
