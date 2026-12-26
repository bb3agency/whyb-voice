"use client";

import { useEffect, useState, type ReactNode, type Ref } from "react";
import Link from "next/link";

import { useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { InfoTip } from "@/components/console/infoTip";
import { Metric } from "@/components/console/metric";
import { PageColumns, Panel } from "@/components/console/panel";
import {
  NoticeBox,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import {
  useCancelMaintenance,
  useEndMaintenance,
  type MaintenanceInFlight,
  type MaintenanceWindow,
} from "@/lib/api/maintenance";

import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { AmendWindowDrawer } from "./windowForms";
import { CurrentWindowHeading, StatePill, stateCopy } from "./windowState";

const ENDING_RESTORES =
  "Ending restores the portals first, then resumes every campaign this window paused and puts " +
  "every agent back to its own script, one at a time. If an agent does not go back, an alert says so.";

/**
 * The two counts the drain is waiting on, with how old they are. They lead the window
 * because an operator staring at a spinner with no numbers is the one who forces it and
 * breaks a live call.
 */
function InFlightPanel({
  inFlight,
  title,
  hint,
  info,
}: {
  inFlight: MaintenanceInFlight;
  title: string;
  hint: string;
  info?: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        {info && <InfoTip label={title}>{info}</InfoTip>}
      </div>
      <div className="grid max-w-md grid-cols-2 gap-4">
        <Metric
          label="Calls still running"
          value={formatCount(inFlight.calls)}
          flashValue={String(inFlight.calls)}
        />
        <Metric
          label="Jobs still queued"
          value={formatCount(inFlight.jobs)}
          flashValue={String(inFlight.jobs)}
        />
      </div>
      <p className="text-meta text-ink-muted">
        {hint} Measured {formatIST(inFlight.measured_at)}.
      </p>
      {/* A walk that ran out of time has not asked everybody, so zeros here are not a drain.
          The window will not activate on it, and neither should the operator. */}
      {!inFlight.complete && (
        <NoticeBox
          tone="warn"
          title="There may be more"
        >
          <p>
            {formatCountOf(inFlight.tenants_unreached, "client")} not checked in time, and may have
            more calls. The window waits for a complete check.
          </p>
        </NoticeBox>
      )}
    </div>
  );
}

function WhenFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="mt-1 text-body font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  );
}

/**
 * When clients are emailed about a planned window. The worker sends it once the lead begins, on a
 * tick of a few seconds, so an instant already past means it is on its way. The browser's clock
 * decides only that wording, never whether the email went: `announced` does.
 */
function emailWords(current: MaintenanceWindow, leadHours: number): string {
  if (current.announced) return "Sent";
  const due = Date.parse(current.starts_at) - leadHours * 3_600_000;
  return due <= Date.now() ? "Going out now" : `Goes ${formatIST(new Date(due).toISOString())}`;
}

/**
 * The open window. Its state never reads the browser's clock: `state` is the worker's word,
 * `measured_at` the server's instant and the deadline a column, so a laptop four minutes
 * fast cannot render "active" over a platform that is still draining.
 */
export function CurrentWindow({
  window: current,
  leadHours,
  mayAct,
  headingRef,
  onStopped,
}: {
  window: MaintenanceWindow;
  /** How long before the start clients are emailed, as the server is set. */
  leadHours: number;
  mayAct: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  /** The window was called off or ended: this card, with the pressed button, is about to go. */
  onStopped: () => void;
}) {
  const copy = stateCopy(current.state);
  const cancel = useCancelMaintenance();
  const end = useEndMaintenance();
  // The dialog shows a refusal itself; the success leaves the page (the window closes), so
  // it is said in a toast.
  const cancelFeedback = useActionFeedback(cancel, {
    errorDisplay: "inline",
    successToast: "Window called off",
  });
  const endFeedback = useActionFeedback(end, {
    errorDisplay: "inline",
    successToast: "Window ended",
    successDescription: "Portals, campaigns and agents are being put back.",
  });
  const [editing, setEditing] = useState(false);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (cancelFeedback.status !== "success" && endFeedback.status !== "success") return;
    setStopping(false);
    onStopped();
  }, [cancelFeedback.status, endFeedback.status, onStopped]);
  // Two verbs because the server treats them as two: a window that has not begun is
  // called off (nothing happened); one draining or active is ENDED, which is what puts the
  // campaigns and agents back. Each is offered only where the server accepts it.
  const scheduled = current.state === "scheduled";
  const stopLabel = scheduled
    ? "Call it off"
    : current.state === "active"
      ? "End now and reopen the portals"
      : "Stop now and put everything back";

  const facts = (
    <>
      <dl className={scheduled ? "flex flex-wrap gap-x-10 gap-y-4" : "grid grid-cols-2 gap-4"}>
        <WhenFact label="Opens" value={formatIST(current.starts_at, { year: true })} />
        <WhenFact label="Ends" value={formatIST(current.ends_at, { year: true })} />
        <WhenFact
          label="Longest wait"
          value={
            current.drain_deadline_at === null
              ? `${current.max_drain_minutes} minutes once it opens`
              : `Until ${formatIST(current.drain_deadline_at)}`
          }
        />
        {scheduled && <WhenFact label="Email to clients" value={emailWords(current, leadHours)} />}
      </dl>
      <div className="border-t border-line pt-4">
        <p className="text-meta text-ink-muted">What clients are being told</p>
        <p className="mt-1 max-w-prose text-body text-ink [overflow-wrap:anywhere]">{current.reason}</p>
      </div>
    </>
  );
  const panel = (
    <Panel as="section" className="space-y-5">
      <div className="space-y-1">
        <CurrentWindowHeading headingRef={headingRef}>
          <StatePill tone={copy.tone}>{copy.label}</StatePill>
          {current.forced && (
            <StatePill tone="stop">Closed at the deadline, with work still running</StatePill>
          )}
        </CurrentWindowHeading>
        <p className="max-w-prose text-body text-ink">{copy.what}</p>
      </div>

      {scheduled && facts}

      {current.state === "draining" && current.in_flight !== null && (
        <InFlightPanel
          inFlight={current.in_flight}
          title="What it is waiting for"
          hint="The portals close by themselves when both reach zero, or when the longest wait is over."
          info="Whichever comes first. Nothing is cancelled either way: a running call carries on and still gets its summary."
        />
      )}

      {current.stragglers !== null && (
        <InFlightPanel
          inFlight={current.stragglers}
          title="What was still running when it closed"
          hint="Counted at the moment the portals closed."
        />
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={!mayAct} onClick={() => setEditing(true)}>
            Change window
          </button>
          <button
            type="button"
            className={scheduled ? SECONDARY_BUTTON : PRIMARY_BUTTON}
            disabled={!mayAct}
            onClick={() => setStopping(true)}
          >
            {stopLabel}
          </button>
        </div>
        {!scheduled && (
          <p className="max-w-prose text-meta text-ink-muted">
            {ENDING_RESTORES}{" "}
            <Link href="/admin/ops/alerts" className="font-emphasis text-ink underline underline-offset-2">
              Open alerts
            </Link>
          </p>
        )}
      </div>

      {editing && <AmendWindowDrawer window={current} onClose={() => setEditing(false)} />}

      {stopping && scheduled && (
        <ConfirmDialog
          title="Call off this window?"
          tone="primary"
          confirmLabel="Call it off"
          cancelLabel="Keep the window"
          pendingLabel="Calling it off…"
          status={cancelFeedback.status}
          error={cancel.error}
          onCancel={() => {
            setStopping(false);
            resetIfSettled(cancel);
          }}
          onConfirm={() => cancelFeedback.run(current.id)}
        >
          <p>The window never opens, and clients stop seeing the maintenance banner.</p>
        </ConfirmDialog>
      )}
      {stopping && !scheduled && (
        <ConfirmDialog
          title={
            current.state === "active"
              ? "End the window and reopen the portals?"
              : "Stop waiting and put everything back?"
          }
          tone="primary"
          confirmLabel={stopLabel}
          cancelLabel={current.state === "active" ? "Leave it closed" : "Keep waiting"}
          pendingLabel="Ending…"
          status={endFeedback.status}
          error={end.error}
          onCancel={() => {
            setStopping(false);
            resetIfSettled(end);
          }}
          onConfirm={() => endFeedback.run(current.id)}
        >
          <p>{copy.what}</p>
          <p>{ENDING_RESTORES}</p>
        </ConfirmDialog>
      )}
    </Panel>
  );
  // Before it opens there is nothing to watch, so its facts stand in its own panel; once it is
  // running the counts lead and the facts stand beside them.
  return scheduled ? (
    panel
  ) : (
    <PageColumns
      side={
        <Panel as="section" className="space-y-5">
          <h2 className="text-heading text-ink">Times and notice</h2>
          {facts}
        </Panel>
      }
    >
      {panel}
    </PageColumns>
  );
}
