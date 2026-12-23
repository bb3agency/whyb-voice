"use client";

/**
 * One press that asks Pip for a draft of the script with a fix named (founder, 24 Nov 2026:
 * what Pip can derive is one press, not a report). The draft waits on the script for the
 * owner to keep or discard; nothing reaches a call before that.
 */

import Link from "next/link";

import { ActionButton, problemToast, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { holderVersionsHref } from "@/lib/api/accountImprove";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import type { Session } from "@/lib/api/client";
import { useAskPipToRewrite, type Holder } from "@/lib/api/improve";
import { useInboundLine } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";

/** The Script section of the line's own page, where its draft is reviewed. */
const LINE_SCRIPT_ANCHOR = "#line-script";

/**
 * Where the draft just asked for is, read from the script it waits on. While it is being written a
 * second press would ask for the same draft twice. "unknown" when the script cannot be read or holds
 * no draft (kept or discarded elsewhere), so the button never rests for good and nothing is claimed.
 */
type DraftState = "writing" | "ready" | "failed" | "unknown";

function useDraftState(session: Session, holder: Holder, askedAt: number | null): DraftState {
  const asked = askedAt !== null;
  const campaign = useCampaignWorkspace(session, holder.id, asked && holder.kind === "campaign");
  const line = useInboundLine(session, holder.id, asked && holder.kind === "inbound_line");
  const read = holder.kind === "campaign" ? campaign : line;
  if (!asked || (read.isError && (read.data === undefined || read.dataUpdatedAt < askedAt))) return "unknown";
  // A copy read before the press knows nothing of this draft.
  if (read.data === undefined || read.dataUpdatedAt < askedAt) return "writing";
  const status = read.data.proposal?.status;
  return status === "drafting" ? "writing" : status === "failed" || status === "ready" ? status : "unknown";
}

const DRAFT_WORDS: Record<DraftState, string> = {
  writing: "Pip is writing it.",
  ready: "Pip is done.",
  failed: "Pip could not write it. Try again.",
  unknown: "",
};

export function AskPipFix({
  holder,
  instruction,
  label,
  canWrite,
  refusal,
  reviewHref,
  variant = "primary-sm",
}: {
  holder: Holder;
  instruction: string;
  label: string;
  canWrite: boolean;
  refusal?: string;
  /** The script's page, from a page that is not the holder's own (the account's Improve). */
  reviewHref?: string;
  /** Bordered where several stand on one page. */
  variant?: "primary-sm" | "secondary-sm";
}) {
  const { session, href } = useClientRealm();
  const ask = useAskPipToRewrite(session, holder);
  const feedback = useActionFeedback(ask, { errorDisplay: "inline" });
  const draft = useDraftState(session, holder, ask.isSuccess ? ask.submittedAt : null);
  return (
    <div>
      <ActionButton
        variant={variant}
        status={feedback.status}
        pendingLabel="Asking Pip…"
        successLabel="Asked"
        disabled={!canWrite || draft === "writing"}
        title={refusal}
        onClick={() => feedback.run({ instruction })}
      >
        {label}
      </ActionButton>
      {ask.isSuccess && (
        <p role="status" className="mt-2 text-meta text-ink">
          {DRAFT_WORDS[draft]}{" "}
          {draft === "failed" ? null : reviewHref ? (
            <Link href={reviewHref} className={TEXT_ACTION_SM}>
              Review it in Script
            </Link>
          ) : holder.kind === "inbound_line" ? (
            <a href={LINE_SCRIPT_ANCHOR} className={TEXT_ACTION_SM}>
              Review it in Script
            </a>
          ) : (
            // A page load rather than `Link`: this is already the campaign's page, whose open tab
            // is kept over a changed `?tab=`.
            <a href={href(holderVersionsHref(session.orgSlug, holder))} className={TEXT_ACTION_SM}>
              Review it in Script
            </a>
          )}
        </p>
      )}
      {ask.error != null && (
        <p role="alert" className="mt-2 text-meta text-danger">
          {problemToast(ask.error, "Pip could not start").description}
        </p>
      )}
    </div>
  );
}
