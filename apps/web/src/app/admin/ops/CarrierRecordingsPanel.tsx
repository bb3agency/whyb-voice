"use client";

import Link from "next/link";
import { useState } from "react";
import { Disc } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCallCap, formatCount, formatIST } from "@/components/ui";
import {
  useCarrierRecording,
  useCarrierRecordings,
  useDeleteCarrierRecording,
  type CarrierRecording,
} from "@/lib/api/carrierRecordings";

import { configHref } from "./config/configSections";
import { CopyId } from "./CopyId";
import type { OpsAccess } from "./opsAccess";
import { ToolFold } from "./ToolFold";
import { useNextRow } from "./useNextRow";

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
  const rows = list.data?.recordings ?? [];
  const next = useNextRow(
    rows.map((row) => row.recording_id),
    openId,
    () => setOpenId(null),
  );
  if (!access.allowed) return null;
  return (
    <ToolFold
      id="carrier-recordings"
      title="Carrier recordings"
      description="Recordings Plivo holds from the last 29 days. We never ask it to record."
      read={list.error ? "failed" : list.data ? "read" : "reading"}
      tone="materials"
      icon={Disc}
      value={!list.data?.connected ? "Not connected" : list.data.total > 0 ? `${formatCount(list.data.total)} held` : "None held"}
      chip={list.data?.connected && list.data.total > 0 ? "Look" : null}
      done={list.data?.connected === true && list.data.total === 0}
    >
      {list.error ? (
        <ProblemNotice error={list.error} what="The carrier's recordings did not load." onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton rows={2} />
      ) : !list.data.connected ? (
        <p className="text-body text-ink-muted">
          Plivo&apos;s account keys are not saved.{" "}
          <Link
            href={configHref("credentials", { credential: "plivo_auth_token" })}
            className="font-emphasis text-ink underline underline-offset-4"
          >
            Save them
          </Link>
        </p>
      ) : rows.length === 0 ? (
        <p ref={next.empty} tabIndex={-1} className="text-body text-ink-muted outline-none">
          Plivo holds no recording.
        </p>
      ) : (
        <div className="space-y-3">
          {list.data.total > rows.length && (
            <p className="text-meta text-ink-muted">
              Showing {rows.length} of {formatCount(list.data.total)}.
            </p>
          )}
          <ul className="divide-y divide-line" aria-label="Carrier recordings">
            {rows.map((row) => (
              <li key={row.recording_id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="min-w-0 flex-1 text-body text-ink [overflow-wrap:anywhere] 2xl:max-w-fit">
                    {describe(row)}
                  </p>
                  <button
                    type="button"
                    ref={next.control(row.recording_id)}
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`${openId === row.recording_id ? "Close" : "Open"} the recording of ${describe(row)}`}
                    aria-expanded={openId === row.recording_id}
                    onClick={() => setOpenId(openId === row.recording_id ? null : row.recording_id)}
                  >
                    {openId === row.recording_id ? "Close" : "Open"}
                  </button>
                </div>
                {openId === row.recording_id && (
                  <Recording recordingId={row.recording_id} />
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
function Recording({ recordingId }: { recordingId: string }) {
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
        what="This recording did not load."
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
            remove.mutate(row.recording_id, { onSuccess: () => setAsking(false) })
          }
        >
          The one from {describe(row)}. It cannot be brought back.
        </ConfirmDialog>
      )}
    </div>
  );
}
