"use client";

/**
 * A client's campaigns, and the three things an operator may do to one (F-10): archive it
 * with a reason, restore it, or delete a draft that never dialled. The rules are the
 * service's (`apps/api/campaigns/archive.py`), the same as the client's own buttons and Pip;
 * this screen adds the reason the client reads and says whether the client was told.
 */

import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
import { HAIRLINE_LIST } from "@/components/admin/kit";
import { CampaignStatusPill, campaignStatusWord } from "@/app/c/[slug]/campaigns/campaignStatus";
import { useAdminAccess } from "@/app/admin/access";
import {
  type AdminCampaignAct,
  useAdminArchiveCampaign,
  useAdminDeleteCampaign,
  useAdminRestoreCampaign,
  useTenant,
  useTenantCampaignPage,
} from "@/lib/api/admin";
import { useLanded } from "@/app/admin/useLanded";
import type { CampaignSummary } from "@/lib/api/campaigns";

/** `archive.MIN_REASON_CHARS` / `MAX_REASON_CHARS`; the server refuses outside them. */
export const MIN_REASON = 3;
export const MAX_REASON = 280;

type Act = "archive" | "delete";

/** Name, then state and date, then buttons: fixed tracks, so every row starts them at the same x. */
const ROW =
  "grid gap-x-6 gap-y-2 py-3 text-body md:grid-cols-[minmax(0,1fr)_13rem_10.5rem] md:items-center";

/** What happened, in one line, including whether the client was told. */
export function actOutcome(act: "archive" | "restore" | "delete", result: AdminCampaignAct): string {
  if (!result.changed) {
    return act === "restore" ? "It was not archived. Nothing changed." : "Already archived. Nothing changed.";
  }
  const told = result.client_notified ? " The client was told." : " The client was not sent a notice.";
  if (act === "delete") return `Deleted.${told}`;
  if (act === "restore") return `Restored as ${campaignStatusWord(result.status).toLowerCase()}.${told}`;
  return `Archived.${told}`;
}

export function CampaignsScreen({ tenantId }: { tenantId: string }) {
  const tenant = useTenant(tenantId).data;
  const slug = tenant?.slug ?? "";
  const [archived, setArchived] = useState(false);
  const live = useTenantCampaignPage(slug, false);
  const page = useTenantCampaignPage(slug, archived);
  const write = useAdminAccess("admin:tenants", "archive or delete this client's campaigns");

  const archive = useAdminArchiveCampaign(tenantId);
  const remove = useAdminDeleteCampaign(tenantId);
  const restore = useAdminRestoreCampaign(tenantId);
  const archiveFeedback = useActionFeedback(archive, { errorDisplay: "inline" });
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline" });
  const restoreFeedback = useActionFeedback(restore, { errorTitle: "The campaign was not restored" });

  const [confirming, setConfirming] = useState<{ act: Act; campaign: CampaignSummary } | null>(null);
  const [reason, setReason] = useState("");
  const { toast } = useToast();

  // Off the list that is open now, so the one asked about was archived or deleted.
  const left = confirming !== null && page.data !== undefined && !page.data.items.some((row) => row.id === confirming.campaign.id);
  useLanded(confirming?.act === "delete" ? remove.error : archive.error, left, () => {
    if (!confirming) return;
    toast({ kind: "success", title: confirming.campaign.name, description: confirming.act === "delete" ? "Deleted." : "Archived." });
    setConfirming(null);
  });

  if (!tenant) return null;

  const reasonOk = reason.trim().length >= MIN_REASON && reason.trim().length <= MAX_REASON;
  // A toast, not a line on the page: the row leaves this list once the act lands, and a line above
  // the list would push every other row down.
  const report = (campaign: CampaignSummary, act: Act | "restore", result: AdminCampaignAct) =>
    toast({
      kind: result.changed ? "success" : "info",
      title: campaign.name,
      description: actOutcome(act, result),
    });
  const open = (act: Act, campaign: CampaignSummary) => {
    archive.reset();
    remove.reset();
    setReason("");
    setConfirming({ act, campaign });
  };
  const confirm = () => {
    if (!confirming) return;
    const { act, campaign } = confirming;
    const vars = { campaignId: campaign.id, reason: reason.trim() };
    const done = (result: AdminCampaignAct) => {
      report(campaign, act, result);
      setConfirming(null);
    };
    if (act === "archive") archive.mutate(vars, { onSuccess: done });
    else remove.mutate(vars, { onSuccess: done });
  };

  return (
    <PageStack>
      <PageTop summary="Archive a campaign, restore it, or delete a draft that never called. The client is told why." />
      <Panel className="space-y-4">
      <RestrictionNote reason={write.reason} />

      <SegmentedControl
        label="Which campaigns"
        value={archived ? "archived" : "live"}
        onValueChange={(next) => setArchived(next === "archived")}
        options={[
          { value: "live", label: "Live" },
          {
            value: "archived",
            label: "Archived",
            count: live.data ? formatCount(live.data.archived_total) : undefined,
          },
        ]}
      />

      {page.error ? (
        <ProblemNotice what="The campaigns did not load." error={page.error} onRetry={() => page.refetch()} />
      ) : page.isLoading || !page.data ? (
        <Skeleton rows={3} />
      ) : page.data.items.length === 0 ? (
        <EmptyState message={archived ? "No archived campaigns." : "No campaigns yet."} />
      ) : (
        <ul className={HAIRLINE_LIST}>
          {page.data.items.map((campaign) => (
            <li key={campaign.id} className={ROW}>
              <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{campaign.name}</span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-col md:items-start">
                <CampaignStatusPill status={campaign.status} pauseReason={campaign.pause_reason} />
                <span className="text-meta text-ink-muted">
                  {campaign.archived_at
                    ? `Archived ${formatIST(campaign.archived_at)}`
                    : `Created ${formatIST(campaign.created_at)}`}
                </span>
              </div>
              <div className="flex flex-wrap gap-2 md:justify-end">
                {campaign.status === "draft" && !campaign.launched_at && (
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`Delete ${campaign.name}`}
                    disabled={!write.allowed}
                    onClick={() => open("delete", campaign)}
                  >
                    Delete
                  </button>
                )}
                {archived ? (
                  <ActionButton
                    variant="secondary-sm"
                    status={restore.variables === campaign.id ? restoreFeedback.status : "idle"}
                    pendingLabel="Restoring…"
                    successLabel="Restored"
                    aria-label={`Restore ${campaign.name}`}
                    disabled={!write.allowed || restore.isPending}
                    onClick={() =>
                      restore.mutate(campaign.id, {
                        onSuccess: (result) => report(campaign, "restore", result),
                      })
                    }
                  >
                    Restore
                  </ActionButton>
                ) : (
                  <button
                    type="button"
                    className={SECONDARY_BUTTON_SM}
                    aria-label={`Archive ${campaign.name}`}
                    disabled={!write.allowed}
                    onClick={() => open("archive", campaign)}
                  >
                    Archive
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      </Panel>

      {confirming && (
        <ConfirmDialog
          title={
            confirming.act === "archive"
              ? `Archive ${confirming.campaign.name}`
              : `Delete ${confirming.campaign.name}`
          }
          confirmLabel={confirming.act === "archive" ? "Archive it" : "Delete it"}
          pendingLabel={confirming.act === "archive" ? "Archiving…" : "Deleting…"}
          status={confirming.act === "archive" ? archiveFeedback.status : removeFeedback.status}
          error={confirming.act === "archive" ? archive.error : remove.error}
          confirmDisabled={!reasonOk}
          onCancel={() => setConfirming(null)}
          onConfirm={confirm}
        >
          <p>
            {confirming.act === "archive"
              ? "A running campaign is paused first. The call-backs it promised are called off. Its calls, leads and charges are kept."
              : "This draft is removed for good. It never made a call."}
          </p>
          <label className="mt-3 block">
            <span className={FIELD_LABEL}>Reason the client will read</span>
            <textarea
              className={FIELD}
              rows={3}
              maxLength={MAX_REASON}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <span className={FIELD_HINT}>
              The client is told in the app and by email, with this reason.
            </span>
          </label>
        </ConfirmDialog>
      )}
    </PageStack>
  );
}
