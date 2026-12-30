"use client";

import { FolderInput, Trash2, UserCheck, UserMinus } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FIELD, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import { useCampaigns, type ContactResult } from "@/lib/api/campaigns";
import { everybodyShown, useIncludePeople, useMovePeople, useRemovePeople, type PeopleShown } from "@/lib/api/contactLists";
import { useClientRealm } from "@/lib/api/session";

const some = (count: number) => (count === 1 ? "1 person" : `${formatCount(count)} people`);
/** Where people may still be added: a campaign that has ended or been put away is not offered. */
const OPEN = new Set(["draft", "scheduled", "running", "paused"]);

/**
 * WHAT IS DONE WITH THE PEOPLE PICKED: left out of the calls or called again, moved to another
 * campaign, or removed. Anybody already called stays on this campaign, whose record the call is, and
 * the answer says how many did.
 */
export function ChosenPeople({
  campaignId,
  people,
  shown,
  total,
  canWrite,
  refusal,
  onPick,
  onDone,
}: {
  campaignId: string;
  people: ContactResult[];
  /** The filters over the list, and how many people they leave on every page together. */
  shown: PeopleShown;
  total: number;
  onPick: (people: ContactResult[]) => void;
  canWrite: boolean;
  refusal: string | undefined;
  onDone: () => void;
}) {
  const { session } = useClientRealm();
  const ids = people.map((person) => person.id);
  const out = people.filter((person) => person.included === false).length;
  const include = useIncludePeople(session, campaignId);
  const including = useActionFeedback(include, {
    errorTitle: "Could not change who is called",
    // Somebody left out by number is put back only where their number was given.
    successToast: ({ changed }, asked) => {
      if (!asked.included) return `${some(changed)} left out`;
      const kept = out - changed;
      return kept > 0 ? `${some(changed)} put back. ${formatCount(kept)} left out by number, under Leave out` : `${some(changed)} put back`;
    },
  });
  const remove = useRemovePeople(session, campaignId);
  const removing = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: (out) => (out.stayed ? `${some(out.removed)} removed. ${formatCount(out.stayed)} already called, so they stay` : `${some(out.removed)} removed`),
  });
  const move = useMovePeople(session, campaignId);
  const moving = useActionFeedback(move, {
    errorDisplay: "inline",
    successToast: (out) => (out.stayed ? `${some(out.moved)} moved. ${formatCount(out.stayed)} already called, so they stay` : `${some(out.moved)} moved`),
  });
  const everybody = useMutation({
    mutationFn: () => everybodyShown(session, campaignId, shown),
    onSuccess: onPick,
  });
  const reading = useActionFeedback(everybody, { errorTitle: "Everybody could not be picked" });
  const [asking, setAsking] = useState<"move" | "remove" | null>(null);
  const [to, setTo] = useState("");
  const done = [including.status, removing.status, moving.status].includes("success");
  useEffect(() => {
    if (done) onDone();
    // `onDone` is the caller's, made again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  const campaigns = useCampaigns(session, asking === "move");
  const others = campaigns.data?.filter((campaign) => campaign.id !== campaignId && OPEN.has(campaign.status));
  return (
    <div role="group" aria-label="The people you picked" className="flex flex-wrap items-center gap-2 rounded-card bg-brand-soft px-4 py-2.5">
      <p aria-live="polite" className="mr-auto text-body font-emphasis text-ink">
        {formatCount(ids.length)} picked
      </p>
      {ids.length < total && (
        <ActionButton variant="secondary-sm" status={reading.status === "success" ? "idle" : reading.status} pendingLabel="Picking" onClick={() => everybody.mutate()}>
          {`Pick all ${formatCount(total)}`}
        </ActionButton>
      )}
      {out < ids.length && (
        <ActionButton
          variant="secondary-sm"
          disabled={!canWrite || (include.isPending && include.variables?.included === true)}
          title={refusal}
          status={include.variables?.included === false ? including.status : "idle"}
          pendingLabel="Leaving out"
          onClick={() => include.mutate({ contactIds: ids, included: false })}
        >
          <UserMinus aria-hidden className="h-3.5 w-3.5" />
          Leave out
        </ActionButton>
      )}
      {out > 0 && (
        <ActionButton
          variant="secondary-sm"
          disabled={!canWrite || (include.isPending && include.variables?.included === false)}
          title={refusal}
          status={include.variables?.included ? including.status : "idle"}
          pendingLabel="Putting back"
          onClick={() => include.mutate({ contactIds: ids, included: true })}
        >
          <UserCheck aria-hidden className="h-3.5 w-3.5" />
          Put back
        </ActionButton>
      )}
      <button type="button" className={SECONDARY_BUTTON_SM} disabled={!canWrite} title={refusal} onClick={() => setAsking("move")}>
        <FolderInput aria-hidden className="h-3.5 w-3.5" />
        Other campaign
      </button>
      <button type="button" className={SECONDARY_BUTTON_SM} disabled={!canWrite} title={refusal} onClick={() => setAsking("remove")}>
        <Trash2 aria-hidden className="h-3.5 w-3.5" />
        Remove
      </button>
      {asking === "remove" && (
        <ConfirmDialog
          title={`Remove ${some(ids.length)}?`}
          confirmLabel="Remove"
          pendingLabel="Removing"
          status={removing.status}
          error={remove.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => remove.mutate(ids)}
        >
          They come off this campaign and are not called. Anybody already called stays.
        </ConfirmDialog>
      )}
      {asking === "move" && (
        <ConfirmDialog
          title={`Move ${some(ids.length)}`}
          confirmLabel="Move"
          pendingLabel="Moving"
          tone="primary"
          status={moving.status}
          confirmDisabled={to === ""}
          error={move.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => move.mutate({ contactIds: ids, to })}
        >
          {!others ? (
            campaigns.error ? (
              <ProblemNotice what="Your campaigns did not load." error={campaigns.error} onRetry={() => void campaigns.refetch()} />
            ) : (
              <Skeleton rows={1} label="Loading your campaigns" />
            )
          ) : others.length === 0 ? (
            <p>You have no other open campaign to move them to.</p>
          ) : (
            <>
              <label className="block text-left">
                <span className={FIELD_LABEL}>To campaign</span>
                <select className={FIELD} value={to} onChange={(event) => setTo(event.target.value)}>
                  <option value="">Choose one</option>
                  {others.map((campaign) => (
                    <option key={campaign.id} value={campaign.id}>
                      {campaign.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="mt-3 text-meta text-ink-muted">Anybody already called stays here.</p>
            </>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
