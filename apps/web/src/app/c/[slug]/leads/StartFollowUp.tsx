"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { ConfirmDialog } from "@/components/confirmDialog";
import { TypedConfirmation } from "@/components/typedConfirmation";
import { FIELD_INLINE, NoticeBox, formatCount } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import {
  FOLLOW_UP_START_MAX,
  useStartFollowUp,
  type FollowUpListOut,
  type FollowUpStartOut,
  type FollowUpSummaryOut,
} from "@/lib/api/followUps";
import type { LeadLens } from "@/lib/api/leads";

import { TYPED_CONFIRMATION_FROM, type BulkSelection } from "./BulkActionBar";

/** The query parameter a Follow-up's "Start for leads" arrives with. */
export const START_FOLLOW_UP_PARAM = "follow_up";

/** The Follow-ups a person can start themselves: on, and started by hand. The others start alone. */
export function startableByHand(list: FollowUpListOut | undefined): FollowUpSummaryOut[] {
  return (list?.items ?? []).filter((item) => item.status === "live" && item.trigger.kind === "manual");
}

/** What a start came to, kept by the screen until dismissed. */
export type StartedFollowUp = { followUp: FollowUpSummaryOut; result: FollowUpStartOut };

/**
 * "Run a Follow-up" in the bulk bar, for the people the table has selected (D-940). It starts
 * something that runs on each person rather than changing a field, so it has its own
 * confirmation and answer, as `AddToCampaign` has.
 *
 * The scope is the bulk bar's: ticked rows go as `lead_ids`, everyone matching goes as
 * the table's lens with the count the person confirmed. More than one request takes comes
 * back as a plan, drawn with its own card.
 */
export function StartFollowUp({
  session,
  startable,
  selection,
  lens,
  filteredTotal,
  canStart,
  startReason,
  onStarted,
  preselected = null,
}: {
  session: Session;
  /** The Follow-ups on and started by hand (`startableByHand`), never empty. */
  startable: FollowUpSummaryOut[];
  selection: BulkSelection;
  lens: LeadLens;
  filteredTotal: number | undefined;
  /** `leads:dispatch`. */
  canStart: boolean;
  startReason: string | null;
  onStarted: (started: StartedFollowUp) => void;
  preselected?: string | null;
}) {
  const start = useStartFollowUp(session);
  const feedback = useActionFeedback(start, { errorDisplay: "inline" });
  const [chosenId, setChosenId] = useState(preselected ?? "");
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");

  const resetStart = start.reset;
  useEffect(() => {
    setConfirming(false);
    setTyped("");
    resetStart();
  }, [selection, resetStart]);

  const chosen = startable.find((item) => item.id === chosenId) ?? startable[0];
  const count = selection.wholeQuery ? filteredTotal : selection.ids.length;
  const needsTyping = count !== undefined && count >= TYPED_CONFIRMATION_FROM;
  const armed = count !== undefined && (!needsTyping || typed.trim() === String(count));
  const noun = count === 1 ? "person" : "people";

  // More than one request starts is not refused: the server approves a plan and a worker
  // starts them in batches, which the plan card below follows.
  const batched = count !== undefined && count > FOLLOW_UP_START_MAX;

  const run = () => {
    if (!chosen || count === undefined) return;
    start.mutate(
      selection.wholeQuery
        ? { followUpId: chosen.id, lens, expectedCount: count }
        : { followUpId: chosen.id, leadIds: selection.ids },
      {
        onSuccess: (result) => {
          setConfirming(false);
          onStarted({ followUp: chosen, result });
        },
      },
    );
  };

  return (
    <>
      <select
        aria-label="Follow-up"
        value={chosen?.id ?? ""}
        onChange={(event) => setChosenId(event.target.value)}
        // As the campaign picker: its name whole on a phone.
        className={`${FIELD_INLINE} max-sm:min-w-full! sm:max-w-56`}
      >
        {startable.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <ActionButton
        variant="primary"
        disabled={!canStart || count === undefined || !chosen}
        title={startReason ?? undefined}
        onClick={() => setConfirming(true)}
      >
        {count === undefined ? "Start for these people" : `Start for ${formatCount(count)} ${noun}`}
      </ActionButton>

      {confirming && chosen && count !== undefined ? (
        <ConfirmDialog
          title={`Start “${chosen.name}” for ${formatCount(count)} ${noun}?`}
          confirmLabel={`Start for ${formatCount(count)}`}
          tone="primary"
          pendingLabel="Starting…"
          status={feedback.status}
          confirmDisabled={!armed}
          error={start.error}
          onCancel={() => setConfirming(false)}
          onConfirm={run}
        >
          <p className="font-emphasis text-ink">
            {selection.wholeQuery ? "Everyone matching, not just this page." : "The people you ticked."}
          </p>
          <p>Calls keep to your calling hours.</p>
          <p>Anyone already in it is skipped.</p>
          {batched && <p>{`They start in batches of ${FOLLOW_UP_START_MAX}; you can follow them here.`}</p>}
          {needsTyping && (
            <TypedConfirmation phrase={String(count)} value={typed} onChange={setTyped} inputMode="numeric" />
          )}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export function StartedNotice({
  followUp,
  result,
  slug,
  href,
  renderPlan,
  onDismiss,
}: StartedFollowUp & {
  slug: string;
  href: (path: string) => string;
  renderPlan: (planId: string, onDismiss: () => void) => ReactNode;
  onDismiss: () => void;
}) {
  if (result.plan_id) return <div>{renderPlan(result.plan_id, onDismiss)}</div>;
  return (
    <NoticeBox
      tone={result.started > 0 ? "ok" : "warn"}
      role="status"
      action={
        <span className="flex flex-wrap gap-x-3">
          <Link href={href(`/c/${slug}/follow-ups/${followUp.id}`)} className={TEXT_ACTION}>
            Open it
          </Link>
          <button type="button" onClick={onDismiss} className={`${TEXT_ACTION} touch:min-h-11`}>
            Dismiss
          </button>
        </span>
      }
    >
      Started “{followUp.name}” for {formatCount(result.started)}
      {result.skipped > 0 ? ` · ${formatCount(result.skipped)} already in it or can’t start` : ""}
    </NoticeBox>
  );
}
