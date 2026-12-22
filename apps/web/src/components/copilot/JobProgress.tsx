"use client";

import { TaskSteps, type TaskStep } from "@/components/interior/task-steps";
import type { CopilotJobOut } from "@/lib/api/copilot";

/** How many of a task's latest steps are listed. The rest stay in the activity log. */
const SHOWN = 5;

/**
 * WHAT A BACKGROUND TASK HAS DONE SO FAR, AND WHETHER IT IS STILL GOING — shared by the
 * panel's job card and the workspace's task list so the two cannot tell different stories.
 *
 * A task has no percentage: it is a conversation with tools, and nobody knows its length in
 * advance. So there is no bar: the steps are what it has done, newest last, with "Working on
 * it" as the step in progress, or the step that waits for the person marked as held.
 */
export function JobProgress({ job }: { job: CopilotJobOut }) {
  const running = job.status === "queued" || job.status === "running";
  const done: TaskStep[] = job.progress.slice(-SHOWN).map((entry, index) => ({
    id: `${entry.at}-${index}`,
    label: entry.text,
  }));
  const waiting = waitsOnPerson(job);
  const steps: TaskStep[] = running && !waiting
    ? [...done, { id: "now", label: job.status === "queued" ? "Starting" : "Working on it" }]
    : done;
  if (steps.length === 0) return null;
  return (
    <TaskSteps
      steps={steps}
      current={running || waiting ? steps.length - 1 : steps.length}
      failed={job.status === "failed"}
      hold={waiting ? "paused" : undefined}
      label="What this task has done"
    />
  );
}

/** Its latest step reached something only a person may allow, in Approvals. */
export function waitsOnPerson(job: CopilotJobOut): boolean {
  if (job.status === "failed" || job.status === "cancelled") return false;
  return job.progress[job.progress.length - 1]?.kind === "approval";
}
