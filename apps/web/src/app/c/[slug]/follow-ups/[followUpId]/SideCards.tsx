"use client";

import { Check, Hand, ShieldCheck } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { PressPill } from "@/components/console/pressPill";
import { formatCountOf } from "@/components/ui";
import { useSituations, useStopOnReply } from "@/lib/api/followUpPeople";
import type { FollowUpOut } from "@/lib/api/followUps";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";

import { isFollowUpConflict, useConflictToast } from "./conflict";

/** What ends it for a person. Three are so for every Follow-up; a reply is the owner's choice. */
export function StopsWhen({ followUp, canEdit }: { followUp: FollowUpOut; canEdit: boolean }) {
  const own = useOwnWords();
  const change = useStopOnReply(useClientSession(), followUp);
  const conflict = useConflictToast();
  const feedback = useActionFeedback(change, {
    errorDisplay: (error) => (isFollowUpConflict(error) ? "inline" : "toast"),
    errorTitle: "Nothing was changed",
    successToast: (saved) => (saved.has_unpublished_changes ? "Saved to the draft" : "Saved"),
    successDescription: (saved) => (saved.has_unpublished_changes ? (saved.status === "off" ? "It is used once this is on." : "Publish to use it.") : undefined),
  });
  const pending = feedback.status === "pending";
  const on = pending && change.variables !== undefined ? change.variables : followUp.settings.stop_on_reply;
  // A business that takes no bookings is not told of one.
  const facts = [...(own.takesBookings ? [`Book ${own.aBooking}`] : []), "Say no", "Ask for you"];
  return (
    <TintCard icon={Hand} place="evening" title="It stops when they">
      <ul className="mt-3.5 flex flex-wrap gap-2">
        {facts.map((fact) => (
          <li key={fact} className="inline-flex min-h-9 items-center gap-1.5 rounded-[1.125rem] bg-surface/60 px-3.5 py-1.5 text-body text-ink">
            <Check aria-hidden className="size-4 shrink-0 text-(--place)" />
            {fact}
          </li>
        ))}
        <li>
          <PressPill pressed={on ?? true} disabled={!canEdit || pending} onPress={(next) => change.mutate(next, { onError: (error) => conflict(error) })}>
            Reply on WhatsApp
          </PressPill>
        </li>
      </ul>
      <p role="status" className="mt-3 text-meta text-ink-muted">
        {pending ? "Saving…" : canEdit ? "The reply is yours to choose. The others are always so." : "The others are always so."}
      </p>
    </TintCard>
  );
}

/** How long an enquiry lets a business call, said as what it means for the steps on this page. The
 *  days are the server's, so nothing is said until it has answered. */
export function EnquiryDays({ calls }: { calls: boolean }) {
  const limit = useSituations(useClientSession()).data?.enquiry_call_days;
  if (limit === undefined) return null;
  const days = formatCountOf(limit, "day");
  return (
    <TintCard icon={ShieldCheck} place="festival" title={calls ? `Calls for ${days}` : "Messages, not calls"}>
      <p className="mt-2.5 text-body text-ink">
        {calls
          ? `An enquiry lets you call for ${days}. After that a call goes only to people who agreed or asked for it.`
          : `An enquiry lets you call for ${days}. After that we write, and call only people who agreed or asked for it.`}
      </p>
    </TintCard>
  );
}
