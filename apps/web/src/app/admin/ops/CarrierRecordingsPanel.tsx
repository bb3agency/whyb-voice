"use client";

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { StatusPill } from "@/components/console/statusPill";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCallCap, formatIST } from "@/components/ui";
import {
  useCarrierRecording,
  useCarrierRecordings,
  useDeleteCarrierRecording,
  type CarrierRecording,
} from "@/lib/api/carrierRecordings";
import { useArrivalFocus } from "@/lib/useArrivalFocus";

import { CopyId } from "./CopyId";
import type { OpsAccess } from "./opsAccess";
import { ToolFold } from "./ToolFold";

/**
 * RECORDINGS AT THE PHONE COMPANY. Primary job: *look at one, then delete it.*
 *
 * Our loop records into our own store and never asks Plivo to, so anything listed here is a
 * stray, behind a link that is public unless HTTP Auth on recordings is on. Deleting is permanent,
 * so the recording is read again and shown before the delete button appears.
 */
export function CarrierRecordingsPanel({ access }: { access: OpsAccess }) {
  const list = useCarrierRecordings(access.allowed);
  const [openId, setOpenId] = useState<string | null>(null);
  // After a delete the reader goes on from the next recording, or from the empty list.
  const [nextId, setNextId] = useState<string | null>(null);
  const next = useArrivalFocus<HTMLElement>();
  if (!access.allowed) return null;
  const rows = list.data?.recordings ?? [];
  return (
    <ToolFold
      id="carrier-recordings"
      title="Carrier recordings"
      description="Recordings Plivo holds from the last 29 days. We never ask it to record."
      read={list.error ? "failed" : list.data ? "read" : "reading"}
      owed={rows.length > 0}
      state={
        !list.data ? null : !list.data.connected ? (
          "Not connected"
        ) : (
          <StatusPill tone={list.data.total > 0 ? "warn" : "ok"}>{list.data.total} held</StatusPill>
        )
      }
    >
      {list.error ? (
        <ProblemNotice error={list.error} what="We could not load the carrier's recordings" onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton rows={2} />
      ) : !list.data.connected ? (
        <p className="text-body text-ink-muted">Plivo&apos;s account keys are not saved.</p>
      ) : rows.length === 0 ? (
        <p ref={(at) => void (next.ref.current = at)} tabIndex={-1} className="text-body text-ink-muted outline-none">
          None.
        </p>
      ) : (
        <div className="space-y-3">
          {list.data.total > rows.length && (
            <p className="text-meta text-ink-muted">
              Showing {rows.length} of {list.data.total}.
            </p>
          )}
          <ul className="divide-y divide-line" aria-label="Carrier recordings">
            {rows.map((row, index) => (
              <li key={row.recording_id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="min-w-0 flex-1 text-body text-ink [overflow-wrap:anywhere]">
                    {describe(row)}
                  </p>
                  <button
                    type="button"
                    ref={row.recording_id === nextId ? (at) => void (next.ref.current = at) : undefined}
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`${openId === row.recording_id ? "Close" : "Look at"} the recording of ${describe(row)}`}
                    aria-expanded={openId === row.recording_id}
                    onClick={() => setOpenId(openId === row.recording_id ? null : row.recording_id)}
                  >
                    {openId === row.recording_id ? "Close" : "Look at it"}
                  </button>
                </div>
                {openId === row.recording_id && (
                  <Recording
                    recordingId={row.recording_id}
                    onDeleted={() => {
                      setNextId((rows[index + 1] ?? rows[index - 1])?.recording_id ?? null);
                      setOpenId(null);
                      next.arrive();
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </ToolFold>
  );
}

function describe(row: CarrierRecording): string {
  const when = row.added_at ? formatIST(row.added_at) : "a time not known";
  return row.duration_s === null ? when : `${when}, ${formatCallCap(row.duration_s)}`;
}

/** Read again before the delete is offered; the list drops it once it is gone. */
function Recording({ recordingId, onDeleted }: { recordingId: string; onDeleted: () => void }) {
  const seen = useCarrierRecording(recordingId);
  const remove = useDeleteCarrierRecording();
  const [asking, setAsking] = useState(false);
  const feedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: "Recording deleted",
  });
  if (seen.error)
    return (
      <ProblemNotice
        error={seen.error}
        what="We could not read this recording"
        onRetry={() => void seen.refetch()}
      />
    );
  if (!seen.data) return <Skeleton rows={1} />;
  const row = seen.data;
  return (
    <div className="mt-3 space-y-3 border-l-2 border-line pl-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 text-meta">
        <dt className="text-ink-muted">Kind</dt>
        <dd>{[row.kind, row.file_format].filter(Boolean).join(", ") || "Not known"}</dd>
        <dt className="text-ink-muted">Recording</dt>
        <dd>
          <CopyId id={row.recording_id} label="Copy the recording id" />
        </dd>
        <dt className="text-ink-muted">Plivo call</dt>
        <dd>{row.call_id ? <CopyId id={row.call_id} label="Copy the call id" /> : "Not known"}</dd>
      </dl>
      <ActionButton variant="secondary-sm" onClick={() => setAsking(true)}>
        Delete this recording
      </ActionButton>
      {asking && (
        <ConfirmDialog
          title="Delete this recording at Plivo?"
          confirmLabel="Delete it"
          pendingLabel="Deleting…"
          successLabel="Deleted"
          status={feedback.status}
          error={remove.error}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            remove.mutate(row.recording_id, {
              onSuccess: () => {
                setAsking(false);
                onDeleted();
              },
            })
          }
        >
          The one from {describe(row)}. It cannot be brought back.
        </ConfirmDialog>
      )}
    </div>
  );
}
