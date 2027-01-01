"use client";

import { ConfirmDialog } from "@/components/confirmDialog";
import { type FeedbackStatus } from "@/components/arc/feedback";
import type { IngestActivity, LeadSource } from "@/lib/api/leadSources";
import { useOwnWords } from "@/lib/api/ownWords";

import { formName } from "../campaigns/formParts";
import { waitingToBeRead } from "./sourceArrivals";

/**
 * "Delete source" asked once more, because its address stops for good. Only what is true of this
 * source is said: the campaign or Follow-ups it feeds, and entries of Meta nobody has read yet,
 * which are the one thing that goes with it.
 */
export function DeleteSource({
  source,
  activity,
  status,
  error,
  onCancel,
  onConfirm,
}: {
  source: LeadSource;
  activity: IngestActivity | undefined;
  status: FeedbackStatus;
  error: unknown;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const own = useOwnWords();
  const unread = waitingToBeRead(activity, source.id);
  const chosen = source.chosen_by_follow_ups ?? [];
  return (
    <ConfirmDialog
      title={`Delete ${formName(source)}?`}
      confirmLabel="Delete source"
      pendingLabel="Deleting"
      successLabel="Deleted"
      pending={status === "pending"}
      status={status}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p>
        {`Everyone it brought stays in ${own.People}.`} {`New ${own.people} from it are no longer saved or called.`}{" "}
        This cannot be undone.
      </p>
      {source.campaign_name ? <p>{`${source.campaign_name} gets nobody new from it.`}</p> : null}
      {chosen.length > 0 ? <p>{`It no longer starts ${chosen.join(", ")}.`}</p> : null}
      {unread > 0 ? (
        <p className="font-semibold text-warn">
          {unread === 1 ? "1 entry waiting to be read is lost with it." : `${unread} entries waiting to be read are lost with it.`}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}
