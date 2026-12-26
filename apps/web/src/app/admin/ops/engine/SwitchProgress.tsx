"use client";

import Link from "next/link";
import type { RefObject } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { ProgressBar } from "@/components/interior/progress-bar";
import { ProblemNotice, formatCountOf, formatCount, formatIST } from "@/components/ui";
import {
  usePauseSwitch,
  useRetrySwitch,
  type SwitchEngine,
  type SwitchRun,
} from "@/lib/api/engineSwitch";
import { engineInSentence } from "@/lib/engineLabel";
import { lookup } from "@/lib/lookup";
import { plainWords } from "@/lib/plainWords";

const STATE: Record<SwitchRun["status"], { label: string; tone: "neutral" | "info" | "warn" | "ok" }> = {
  running: { label: "Moving agents", tone: "info" },
  paused: { label: "Paused", tone: "warn" },
  done: { label: "Finished", tone: "ok" },
  cancelled: { label: "Called off", tone: "neutral" },
};

/** The API is released apart from this page, so a status may be newer than the table above. */
const stateOf = (status: string) => lookup(STATE, status) ?? { label: plainWords(status), tone: "neutral" as const };

/**
 * The switch under way or the last one: how many agents have moved, the ones that could not,
 * and the two things a person can do about the whole of it, pause and go back.
 */
export function SwitchProgress({
  run,
  heading,
  goBack,
  onGoBack,
  headingLevel = 2,
}: {
  run: SwitchRun;
  /** Takes focus when a switch has just been started. */
  heading?: RefObject<HTMLHeadingElement | null>;
  /** The engine this switch left, when it is still there to go back to. */
  goBack: SwitchEngine | null;
  onGoBack: (engine: SwitchEngine) => void;
  /** 3 inside a row that has a name of its own. */
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const pause = usePauseSwitch();
  // No toast and no "Done": the mark beside the title and the button itself both turn over.
  const pauseFeedback = useActionFeedback(pause, { errorDisplay: "inline" });
  const paused = run.status === "paused";
  // An answer that was lost: the run read again since says it did pause or resume. The button has
  // turned over by then, so "Try again" on it would undo what was asked for.
  const asked = pause.variables;
  const answered = pause.error !== null && asked !== undefined && asked === paused;
  const open = run.status === "running" || run.status === "paused";
  // One called off tries nobody again: the switch that replaced it moves every agent.
  const failures = run.status === "cancelled" ? [] : run.failures;
  return (
    <section aria-labelledby="engine-switch-run" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Heading
          id="engine-switch-run"
          ref={heading}
          tabIndex={-1}
          className="scroll-mt-20 rounded-sm text-heading text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4"
        >
          {run.from_label} to {engineInSentence(run.to_label)}
        </Heading>
        {run.status === "done" && failures.length > 0 ? (
          <StatusPill tone="warn">{`${formatCount(failures.length)} not moved`}</StatusPill>
        ) : (
          <StatusPill tone={stateOf(run.status).tone}>{stateOf(run.status).label}</StatusPill>
        )}
      </div>

      <div className="space-y-2">
        {run.total > 0 ? (
          <ProgressBar
            value={run.moved}
            max={run.total}
            label={`${formatCount(run.moved)} of ${formatCountOf(run.total, "agent")} moved`}
          />
        ) : (
          <p className="text-body text-ink">No agents to move.</p>
        )}
        <p className="text-meta text-ink-muted">
          {run.finished_at
            ? `Ended ${formatIST(run.finished_at)}.`
            : "Each agent keeps working on its old engine until it is moved."}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {open && (
          <ActionButton
            variant={paused ? "primary" : "secondary"}
            status={pauseFeedback.status === "success" || answered ? "idle" : pauseFeedback.status}
            pendingLabel={paused ? "Resuming…" : "Pausing…"}
            onClick={() => pauseFeedback.run(run.status === "running")}
          >
            {paused ? "Resume" : "Pause"}
          </ActionButton>
        )}
        {goBack && run.status !== "cancelled" && (
          <ActionButton
            variant="secondary"
            waitingFor={
              goBack.ready
                ? null
                : `${goBack.label} is not ready. What it needs is on its own row below.`
            }
            onClick={() => onGoBack(goBack)}
          >
            Go back to {engineInSentence(goBack.label)}
          </ActionButton>
        )}
      </div>
      {pause.error !== null && !answered && (
        <ProblemNotice error={pause.error} what={asked ? "The switch was not paused" : "The switch was not resumed"} />
      )}

      {failures.length > 0 && <NotMoved failures={failures} />}
    </section>
  );
}

function NotMoved({ failures }: { failures: SwitchRun["failures"] }) {
  const retry = useRetrySwitch();
  // Asked for is not done: an accepted press only starts the try, and each row says so itself.
  const feedback = useActionFeedback(retry, { errorDisplay: "inline" });
  const status = feedback.status === "success" ? "idle" : feedback.status;
  const allTrying = failures.every((failure) => failure.trying);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-body font-semibold text-ink">
          {formatCountOf(failures.length, "agent")} not moved, still working on the old engine
        </h3>
        {failures.length > 1 && (
          <ActionButton
            variant="secondary"
            status={allTrying ? "pending" : retry.variables === null ? status : "idle"}
            pendingLabel="Trying all…"
            disabled={retry.isPending}
            onClick={() => feedback.run(null)}
          >
            Try all again
          </ActionButton>
        )}
      </div>
      {retry.error !== null && <ProblemNotice error={retry.error} what="It was not tried again" />}
      <ul className="divide-y divide-line">
        {failures.map((failure) => (
          <li
            key={failure.agent_id}
            className="flex flex-col gap-2 py-3 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
          >
            <div className="min-w-0 space-y-1">
              <p className="text-body text-ink-muted [overflow-wrap:anywhere]">
                <Link
                  href={`/admin/tenants/${failure.tenant_id}/agents/${failure.agent_id}/prompt`}
                  className="font-emphasis text-brand-strong underline-offset-4 hover:underline"
                >
                  {failure.agent ?? "An agent"}
                </Link>
                {failure.client ? `, ${failure.client}` : ""}
              </p>
              <p role="status" className="max-w-prose text-meta text-ink-muted [overflow-wrap:anywhere]">
                {failure.trying
                  ? "Trying again now. It leaves this list once it has moved."
                  : (failure.detail ?? "It could not be made there. Try again.")}
              </p>
            </div>
            <div className="flex shrink-0 items-center justify-between gap-4">
              <span className="text-meta tabular-nums text-ink-muted">{formatIST(failure.at)}</span>
              <ActionButton
                variant="secondary"
                status={
                  failure.trying ? "pending" : retry.variables === failure.agent_id ? status : "idle"
                }
                pendingLabel="Trying…"
                disabled={retry.isPending || failure.trying}
                aria-label={`Try again: ${failure.agent ?? "this agent"}`}
                onClick={() => feedback.run(failure.agent_id)}
              >
                Try again
              </ActionButton>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
