"use client";

import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { MonoValue } from "@/app/admin/ops/opsLanguage";
import { Disclosure, formatIST } from "@/components/ui";
import { liveApplyLine, usePlatformLiveApply, type LiveApplyRun } from "@/lib/api/opsLiveApply";

/**
 * Where the newest console change that live agents carry has got to (D-720), from the run the
 * server recorded when it was saved. One line; what changed, the agents it could not reach and
 * the version stand behind a tap. With no run, or a read that failed, only the version shows:
 * the settings below are unaffected.
 */
export function LiveApplyStatus({ version }: { version: ReactNode }) {
  const query = usePlatformLiveApply();
  const run = query.data?.runs[0];
  if (!run) return <p className="text-meta text-ink-muted">{version}</p>;
  return <LiveApplyLine run={run} version={version} />;
}

export function LiveApplyLine({ run, version }: { run: LiveApplyRun; version?: ReactNode }) {
  // A run the worker never picked up is not "moving": no spinner, and a warning instead.
  const stalled = run.not_started === true;
  const moving = !stalled && (run.status === "pending" || run.status === "running");
  const bad = stalled || run.failed > 0;
  const Icon = moving ? Loader2 : bad ? TriangleAlert : CheckCircle2;
  const changed = (run.reason_labels ?? run.reasons).join(", ");
  return (
    <div className="space-y-1 text-meta">
      <p role="status" className={`flex items-start gap-1.5 ${stalled ? "text-warn" : "text-ink"}`}>
        <Icon
          aria-hidden
          className={`mt-0.5 size-3.5 shrink-0 ${moving ? "animate-spin text-ink-muted" : bad ? "text-warn" : "text-brand"}`}
        />
        <span className="min-w-0">
          {liveApplyLine(run)}
          {stalled ? " Check the background worker." : ""}
        </span>
      </p>
      <Disclosure variant="inline" headingLevel={3} title="What changed" className="-mb-2 open:mb-0 [&>div]:pb-0!">
        <div className="max-w-prose space-y-1.5 break-words text-ink-muted">
          <p>
            {changed}, {formatIST(run.created_at)}. A call in progress finishes first.
          </p>
          {run.failures.length > 0 && (
            <ul className="ml-4 list-disc space-y-1">
              {run.failures.map((failure) => (
                <li key={failure.agent_id}>
                  {failure.agent_name ?? <MonoValue>{failure.agent_id}</MonoValue>} kept its previous
                  settings: {failure.message} (<MonoValue>{failure.code}</MonoValue>)
                </li>
              ))}
            </ul>
          )}
          {version && <p>{version}.</p>}
        </div>
      </Disclosure>
    </div>
  );
}
