"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FIELD_INLINE, NoticeBox, ProblemNotice, formatCount } from "@/components/ui";
import {
  useAddLeadsToCampaign,
  useCampaigns,
  type AddLeadsResult,
  type CampaignSummary,
} from "@/lib/api/campaigns";
import type { Session } from "@/lib/api/client";
import type { LeadLens } from "@/lib/api/leads";
import { say, sayCount, sayWith } from "@/lib/words/say";

import type { BulkSelection } from "./BulkActionBar";
import { useBulkConfirm } from "./useBulkConfirm";

/** Only a campaign that has not started calling takes new people. */
const OPEN_STATUSES = new Set(["draft", "scheduled"]);

/** What an add came to, kept by the screen until dismissed. */
export type AddedToCampaign = { campaign: CampaignSummary; added: AddLeadsResult };

/**
 * "Add to a campaign" in the bulk bar, for the people the table has selected (D-893 lane L3,
 * item 12): the one bulk way to call picked people. It has its own confirmation and its own
 * answer, because the bar's other acts change a field on each person and report
 * changed/unchanged, while this one puts them on a call list and reports added/left out.
 *
 * The scope is the bulk bar's own (`BulkSelection`): the ticked rows, or every person the
 * filters match. In the second case the TABLE'S LENS is sent with the count the person
 * confirmed, and the server refuses a set that moved; a set larger than one request adds
 * comes back as a plan, shown with its own card (`AddedNotice`).
 *
 * Mounted only while its act is chosen, so the Leads page reads no campaigns until then.
 */
export function AddToCampaign({
  session,
  slug,
  href,
  selection,
  lens,
  filteredTotal,
  canAdd,
  addReason,
  onAdded,
  onAsking,
}: {
  session: Session;
  slug: string;
  href: (path: string) => string;
  selection: BulkSelection;
  lens: LeadLens;
  /** The server's total for the lens; `undefined` while unknown. */
  filteredTotal: number | undefined;
  /** `leads:dispatch`, the campaign buttons' permission. */
  canAdd: boolean;
  addReason: string | null;
  onAdded: (added: AddedToCampaign) => void;
  /** Its confirmation is open (`useBulkConfirm`). */
  onAsking?: (asking: boolean) => void;
}) {
  const campaigns = useCampaigns(session);
  const add = useAddLeadsToCampaign(session);
  const feedback = useActionFeedback(add, { errorDisplay: "inline" });
  const [campaignId, setCampaignId] = useState("");
  const { count, confirming, ask, close, armed, gate } = useBulkConfirm(selection, filteredTotal, onAsking);

  const open = campaigns.data ? campaigns.data.filter((c) => OPEN_STATUSES.has(c.status)) : [];
  const chosen = open.find((c) => c.id === campaignId) ?? open[0];
  const noun = sayCount(count ?? 0, "person", "people");

  const run = () => {
    if (!chosen || count === undefined) return;
    add.mutate(
      selection.wholeQuery
        ? { campaignId: chosen.id, lens, expectedCount: count }
        : { campaignId: chosen.id, leadIds: selection.ids },
      {
        onSuccess: (added) => {
          close();
          onAdded({ campaign: chosen, added });
        },
      },
    );
  };

  return (
    <>
      {campaigns.isLoading ? (
        <select disabled aria-label={say("Campaign")} className={FIELD_INLINE}>
          <option>{say("Loading your campaigns…")}</option>
        </select>
      ) : campaigns.error || !campaigns.data ? (
        <ProblemNotice what={say("Your campaigns did not load.")} error={campaigns.error} onRetry={() => campaigns.refetch()} />
      ) : open.length === 0 ? (
        <p className="text-meta text-ink-muted">
          {sayWith("No campaign waiting to start. {link}", { link: <Link href={href(`/c/${slug}/campaigns/new`)} className={TEXT_ACTION}>
            {say("New campaign")}
          </Link> })}
        </p>
      ) : (
        <>
          <select
            aria-label={say("Campaign")}
            value={chosen?.id ?? ""}
            onChange={(e) => setCampaignId(e.target.value)}
            // A row to itself on a phone: beside the button its name was cut to two words.
            className={`${FIELD_INLINE} max-sm:min-w-full! sm:max-w-56`}
          >
            {open.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.status === "scheduled" ? ` (${say("scheduled")})` : ""}
              </option>
            ))}
          </select>
          <ActionButton
            variant="primary"
            disabled={!canAdd || !count || !chosen}
            title={addReason ?? undefined}
            onClick={ask}
          >
            {count === undefined ? say("Add these people") : say("Add {count} {noun}", { count: formatCount(count), noun })}
          </ActionButton>
        </>
      )}

      {confirming && chosen && count !== undefined ? (
        <ConfirmDialog
          title={say("Add {count} {noun} to “{name}”?", { count: formatCount(count), noun, name: chosen.name })}
          confirmLabel={say("Add {count}", { count: formatCount(count) })}
          tone="primary"
          pendingLabel={say("Adding…")}
          status={feedback.status}
          confirmDisabled={!armed}
          error={add.error}
          onCancel={close}
          onConfirm={run}
        >
          <p className="font-emphasis text-ink">
            {selection.wholeQuery ? say("Everyone matching, not just this page.") : say("The people you ticked.")}
          </p>
          <p>{say("Nobody is called now. Calls start with the campaign.")}</p>
          <p>{say("Skips repeats, do-not-call and non-India numbers.")}</p>
          {gate}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** What an add did: how many joined, how many were skipped, and the way to the campaign. */
export function AddedNotice({
  campaign,
  added,
  slug,
  href,
  onDismiss,
  renderPlan,
}: AddedToCampaign & {
  slug: string;
  href: (path: string) => string;
  onDismiss: () => void;
  renderPlan: (planId: string, onDismiss: () => void) => ReactNode;
}) {
  if (added.plan_id) return <div>{renderPlan(added.plan_id, onDismiss)}</div>;
  const left = [
    added.duplicate > 0 ? say("{n} already in it", { n: formatCount(added.duplicate) }) : null,
    added.malformed > 0 ? say("{n} with a bad number", { n: formatCount(added.malformed) }) : null,
    (added.foreign ?? 0) > 0 ? say("{n} with a number outside India", { n: formatCount(added.foreign) }) : null,
  ].filter(Boolean);
  return (
    <NoticeBox
      tone={added.added > 0 ? "ok" : "warn"}
      role="status"
      action={
        <span className="flex flex-wrap gap-x-3">
          <Link href={href(`/c/${slug}/campaigns/${campaign.id}`)} className={TEXT_ACTION}>
            {say("Open the campaign")}
          </Link>
          <button type="button" onClick={onDismiss} className={`${TEXT_ACTION} touch:min-h-11`}>
            {say("Dismiss")}
          </button>
        </span>
      }
    >
      {left.length > 0
        ? say("Added {n} to “{campaign}”. Skipped: {left}.", { n: formatCount(added.added), campaign: campaign.name, left: left.join(", ") })
        : say("Added {n} to “{campaign}”", { n: formatCount(added.added), campaign: campaign.name })}
    </NoticeBox>
  );
}
