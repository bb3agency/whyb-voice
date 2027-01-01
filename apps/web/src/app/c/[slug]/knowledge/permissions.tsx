"use client";

import { UserPlus } from "lucide-react";
import { useId } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { PressPill } from "@/components/console/pressPill";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useMe, type WriteAccess } from "@/lib/api/hooks";
import { useSetStaffCuration, useStaffCuration } from "@/lib/api/kb";
import { useClientSession } from "@/lib/api/session";

import { ANCHORS } from "./tally";

/**
 * WHO ON THIS TEAM MAY ADD KNOWLEDGE, the owner's answer, where the capability it governs lives rather
 * than in account settings. Shown to everyone (`org:read`) and changed only by an owner (`org:manage`),
 * so a view-as operator reads it. Neither answer stands chosen while it is being read or after the read
 * failed: that would be a claim about this account's permissions nobody has checked.
 */
export function WhoCanAdd({ write }: { write: WriteAccess }) {
  const session = useClientSession();
  const curation = useStaffCuration(session);
  const save = useSetStaffCuration(session);
  useActionFeedback(save, { errorTitle: "Could not change who may add here", successToast: (_out, staff) => (staff ? "Staff can add here too" : "Only owners can add here") });
  const name = useId();
  const staff = save.isPending ? save.variables : curation.data?.staff_may_curate_knowledge;
  const choice = (on: boolean, words: string) => (
    <PressPill type="radio" name={name} pressed={staff === on} disabled={!write.allowed || save.isPending} onPress={() => save.mutate(on)}>
      {words}
    </PressPill>
  );
  return (
    <div id={ANCHORS.staff} className="grid min-w-0 scroll-mt-24">
      <TintCard icon={UserPlus} place="evening" title="Who can add here">
        <div className="mt-3">
          {curation.isPending ? (
            <Skeleton rows={1} label="Checking who may add things here…" />
          ) : curation.data === undefined ? (
            <ProblemNotice what="We could not check who may add here." error={curation.error} onRetry={() => curation.refetch()} />
          ) : (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">Who can add here</legend>
              {choice(true, "Owners and staff")}
              {choice(false, "Owners only")}
            </fieldset>
          )}
        </div>
        <div className="mt-auto pt-3">
          {write.reason ? <RestrictionNote reason={write.reason} /> : <p className="text-body text-ink-muted">No approval needed.</p>}
        </div>
      </TintCard>
    </div>
  );
}

/**
 * WHAT HAPPENS TO WHAT *YOU* ADD — the difference between an owner and a colleague, said
 * before they spend twenty minutes writing something.
 *
 * The rule is the founder's (D-658, `kb/curation.goes_live_without_review`): whatever the
 * account's own people add — owner, or staff the owner let in — goes to the agent once it
 * has been read, with nobody approving it, photographs included. Said before somebody
 * spends twenty minutes writing, so nobody waits for a review that will never happen.
 *
 * A SENTENCE AND NEVER A CONTROL, so an unanswered `/v1/me` renders nothing at all rather
 * than a claim about this account's permissions.
 */
export function SubmissionConsequence() {
  const session = useClientSession();
  const me = useMe(session);
  if (!me.data?.role) return null;
  return (
    <p className="text-meta text-ink-muted">
      <span>No approval needed. You never wait for us.</span>
    </p>
  );
}
