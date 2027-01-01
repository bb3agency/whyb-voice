"use client";

import { useEffect, useState } from "react";
import { ArchiveRestore, Copy, Pencil, Square, TextCursorInput, Trash2 } from "lucide-react";

import { ButtonGroup, type GroupAction } from "@/components/arc/button-group";
import { useActionFeedback, useOnePress, type ActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import {
  useArchiveCampaign,
  useDeleteCampaign,
  useDuplicateCampaign,
  type CampaignProgress,
  type usePauseCampaign,
} from "@/lib/api/campaigns";
import { useLinkedForms } from "@/lib/api/linkedForms";
import { useClientRealm } from "@/lib/api/session";

type Confirming = "stop" | "delete" | null;

/**
 * The campaign's buttons, as one `ButtonGroup`: Stop while it calls (a pause, which Start undoes
 * any time; founder, 16 Nov 2026) and Restore on an archived one are in sight; Edit, Duplicate and
 * Delete, which restates what it does in a `ConfirmDialog` first, are in the menu beside them. Start
 * is its own button (`StartCampaign`), in Stop's place while it is not calling.
 */
export function CampaignHeaderActions({
  slug,
  campaignId,
  progress,
  setStatus,
  setStatusFeedback,
  canWrite,
  refusal,
  onGone,
  onCopied,
  fromList = "",
  onRename,
}: {
  slug: string;
  campaignId: string;
  progress: CampaignProgress;
  setStatus: ReturnType<typeof usePauseCampaign>;
  setStatusFeedback: ActionFeedback<"pause" | "resume">;
  canWrite: boolean;
  refusal: string | undefined;
  onGone: () => void;
  onCopied: (id: string) => void;
  /** The page's own `?from=list`, so Edit comes back to a page that still leads to the list. */
  fromList?: string;
  /** Opens the name in the page's top for typing. */
  onRename: () => void;
}) {
  const { session, href } = useClientRealm();
  const remove = useDeleteCampaign(session, campaignId);
  const duplicate = useDuplicateCampaign(session, campaignId);
  const shelve = useArchiveCampaign(session, campaignId);
  // Only Restore runs this here. It sits in the action group, which has no room for a notice,
  // so its refusal is toasted, as Duplicate's is.
  const shelveFeedback = useActionFeedback(shelve, {
    errorTitle: "Could not restore this campaign",
    successToast: "Campaign restored",
  });
  const archived = progress.archived_at != null;
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: "Draft deleted",
  });
  const duplicateFeedback = useActionFeedback(duplicate, {
    errorTitle: "Could not copy this campaign",
    successToast: (_copy, vars) =>
      vars.with_unreached ? "New draft made with the people not reached" : "Copy made as a new draft",
  });
  const [confirming, setConfirming] = useState<Confirming>(null);
  const status = progress.status;
  const ownerOnly = canWrite ? undefined : (refusal ?? "Only an account owner can do this.");

  const duplicateStatus = (withUnreached: boolean) =>
    Boolean(duplicate.variables?.with_unreached) === withUnreached ? duplicateFeedback.status : "idle";
  // Either copy in flight holds the other (two presses would make two drafts), and a made
  // copy holds both while the page moves to it (not once this screen shows the copy itself).
  // The pressed one keeps its own busy face.
  const copyHeld = (withUnreached: boolean) =>
    (duplicate.isSuccess && duplicate.data.id !== campaignId) ||
    (duplicate.isPending && duplicateStatus(withUnreached) !== "pending");
  // Two presses before the button shows it is working would make two drafts.
  const onePress = useOnePress();
  const copy = (withUnreached: boolean) =>
    onePress((release) =>
      duplicate.mutate(
        { with_unreached: withUnreached },
        { onSuccess: (made) => onCopied(made.id), onSettled: release },
      ),
    );

  // Stopped from another tab, or by a press whose answer was lost: nothing is left to confirm.
  const running = !archived && status === "running";
  useEffect(() => {
    if (!running && !setStatus.isPending) setConfirming((open) => (open === "stop" ? null : open));
  }, [running, setStatus.isPending]);

  const actions: GroupAction[] = [];
  if (archived) {
    // F-10: an archived campaign offers only Restore (it comes back paused or as a draft,
    // never running) and a copy.
    actions.push({
      id: "restore",
      label: "Restore",
      icon: <ArchiveRestore className="h-3.5 w-3.5" />,
      status: shelve.variables === "restore" ? shelveFeedback.status : "idle",
      successLabel: "Restored",
      disabled: !canWrite,
      hint: ownerOnly,
      onSelect: () => shelveFeedback.run("restore"),
    });
  }
  if (status === "draft" && !archived) {
    actions.push({
      id: "edit",
      label: "Edit",
      icon: <Pencil className="h-3.5 w-3.5" />,
      href: href(`/c/${slug}/campaigns/${campaignId}/edit${fromList}`),
    });
  }
  // Stop pauses: it can always be started again, and picks up where it stopped (founder,
  // 16 Nov 2026: "the campaign can be stopped and started anytime").
  if (running) {
    actions.unshift({
      id: "stop",
      label: "Stop",
      icon: <Square className="h-3.5 w-3.5" />,
      // Its dialog shows it working and the toast says it stopped.
      disabled: !canWrite,
      hint: ownerOnly,
      onSelect: () => {
        setStatusFeedback.reset();
        setConfirming("stop");
      },
    });
  }
  if (!archived) {
    actions.push({
      id: "rename",
      label: "Rename",
      icon: <TextCursorInput className="h-3.5 w-3.5" />,
      disabled: !canWrite,
      hint: ownerOnly,
      onSelect: onRename,
    });
  }
  actions.push({
    id: "duplicate",
    label: "Duplicate",
    icon: <Copy className="h-3.5 w-3.5" />,
    status: duplicateStatus(false),
    successLabel: "Copied",
    disabled: !canWrite || copyHeld(false),
    hint: ownerOnly,
    onSelect: () => copy(false),
  });
  // Delete only a draft that never started: one that ran has calls and charges to keep, so
  // it is archived instead (the server refuses with `campaign_has_history` either way).
  if (status === "draft" && !archived && progress.launched_at == null) {
    actions.push({
      id: "delete",
      label: "Delete draft…",
      icon: <Trash2 className="h-3.5 w-3.5" />,
      tone: "danger",
      separated: true,
      disabled: !canWrite,
      hint: ownerOnly,
      onSelect: () => setConfirming("delete"),
    });
  }

  const inSight = running || archived ? 1 : 0;

  return (
    <>
      <ButtonGroup
        label="Campaign actions"
        moreLabel={`More actions for ${progress.name}`}
        actions={actions}
        primaryFirst={archived}
        phoneVisible={inSight}
        desktopVisible={inSight}
        // More stands level with the buttons beside it (34px here; a thumb's 44 on touch).
        className="flex-wrap sm:justify-end [&_[aria-haspopup=menu]]:size-8.5 touch:[&_[aria-haspopup=menu]]:size-11"
      />
      {confirming === "stop" && (
        <ConfirmDialog
          title="Stop this campaign?"
          confirmLabel="Stop campaign"
          pendingLabel="Stopping"
          cancelLabel="Keep calling"
          status={setStatus.variables === "pause" ? setStatusFeedback.status : "idle"}
          error={setStatusFeedback.error ?? null}
          onCancel={() => {
            setStatusFeedback.reset();
            setConfirming(null);
          }}
          onConfirm={() => setStatus.mutate("pause", { onSuccess: () => setConfirming(null) })}
        >
          <span className="block">Nobody new is called. Calls ringing now finish.</span>
          <span className="block">Start it again any time; it carries on from where it stopped.</span>
          <FormsWait campaignId={campaignId} />
        </ConfirmDialog>
      )}
      {confirming === "delete" && (
        <ConfirmDialog
          title="Delete this draft?"
          confirmLabel="Delete draft"
          pendingLabel="Deleting"
          cancelLabel="Keep it"
          status={removeFeedback.status}
          error={removeFeedback.error ?? null}
          onCancel={() => {
            removeFeedback.reset();
            setConfirming(null);
          }}
          onConfirm={() => remove.mutate(undefined, { onSuccess: onGone })}
        >
          <span className="block">The draft and its list are removed.</span>
          <span className="block">A campaign that already called anyone is archived instead.</span>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Read only as the campaign is being stopped, and said only of one that has a form (D-1416). */
function FormsWait({ campaignId }: { campaignId: string }) {
  const { session } = useClientRealm();
  const held = useLinkedForms(session, campaignId).data?.forms.length ?? 0;
  if (held === 0) return null;
  return <span className="block">Whoever fills in its {held === 1 ? "form waits" : "forms waits"} until then.</span>;
}
