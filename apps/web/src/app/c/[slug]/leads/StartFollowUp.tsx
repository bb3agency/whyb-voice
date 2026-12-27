"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { ConfirmDialog } from "@/components/confirmDialog";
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
import { say, sayCount } from "@/lib/words/say";

import type { BulkSelection } from "./BulkActionBar";
import { useBulkConfirm } from "./useBulkConfirm";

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
  onAsking,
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
  /** Its confirmation is open (`useBulkConfirm`). */
  onAsking?: (asking: boolean) => void;
  preselected?: string | null;
}) {
  const start = useStartFollowUp(session);
  const feedback = useActionFeedback(start, { errorDisplay: "inline" });
  const [chosenId, setChosenId] = useState(preselected ?? "");
  const { count, confirming, ask, close, armed, gate } = useBulkConfirm(selection, filteredTotal, onAsking);

  const resetStart = start.reset;
  useEffect(() => resetStart(), [selection, resetStart]);

  const chosen = startable.find((item) => item.id === chosenId) ?? startable[0];
  const noun = sayCount(count ?? 0, "person", "people");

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
          close();
          onStarted({ followUp: chosen, result });
        },
      },
    );
  };

  return (
    <>
      <select
        aria-label={say("Follow-up")}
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
        disabled={!canStart || !count || !chosen}
        title={startReason ?? undefined}
        onClick={ask}
      >
        {count === undefined ? say("Start for these people") : say("Start for {count} {noun}", { count: formatCount(count), noun })}
      </ActionButton>

      {confirming && chosen && count !== undefined ? (
        <ConfirmDialog
          title={say("Start “{name}” for {count} {noun}?", { name: chosen.name, count: formatCount(count), noun })}
          confirmLabel={say("Start for {count}", { count: formatCount(count) })}
          tone="primary"
          pendingLabel={say("Starting…")}
          status={feedback.status}
          confirmDisabled={!armed}
          error={start.error}
          onCancel={close}
          onConfirm={run}
        >
          <p className="font-emphasis text-ink">
            {selection.wholeQuery ? say("Everyone matching, not just this page.") : say("The people you ticked.")}
          </p>
          <p>{say("Calls keep to your calling hours.")}</p>
          <p>{say("Anyone already in it is skipped.")}</p>
          {batched && <p>{say("They start in batches of {followUpStartMax}; you can follow them here.", { followUpStartMax: FOLLOW_UP_START_MAX })}</p>}
          {gate}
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
            {say("Open it")}
          </Link>
          <button type="button" onClick={onDismiss} className={`${TEXT_ACTION} touch:min-h-11`}>
            {say("Dismiss")}
          </button>
        </span>
      }
    >
      {say("Started “{followUp}” for {n}", { followUp: followUp.name, n: formatCount(result.started) })}
      {result.skipped > 0 ? ` · ${say("{skipped} already in it or cannot start", { skipped: formatCount(result.skipped) })}` : ""}
    </NoticeBox>
  );
}
