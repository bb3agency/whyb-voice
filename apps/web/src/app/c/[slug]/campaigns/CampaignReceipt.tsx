"use client";

import { ChevronDown, Lock } from "lucide-react";
import { useId, useState } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { useCostEstimate, type CampaignProgress } from "@/lib/api/campaigns";
import { useClientRealm } from "@/lib/api/session";

import { CALL_SETTINGS_SECTION, agentSectionId, peopleSectionId, useOpenCampaignSection } from "./campaignSections";
import { estimateWords, receiptLines, type ReceiptTarget } from "./campaignSummary";

/**
 * "BEFORE IT DIALS" (W6.1, W9.4): on a draft or scheduled campaign, what Start will do, one
 * line per fact, each opening the tab that changes it. A side rail beside the tabs on a wide
 * screen; a fold above them on a phone, closed until opened. Read from the campaign's own
 * progress and the server's estimate; nothing here is worked out from a guess.
 */
export function CampaignReceipt({
  campaignId,
  progress,
  startRefused,
}: {
  campaignId: string;
  progress: CampaignProgress;
  /** The launch check refuses Start, so a line that is the reason is drawn red. */
  startRefused: boolean;
}) {
  const { session } = useClientRealm();
  const open = useOpenCampaignSection();
  const [shown, setShown] = useState(false);
  const bodyId = useId();
  const estimate = useCostEstimate(session, campaignId);
  const cost = estimateWords(estimate.data);
  const sections: Record<ReceiptTarget, string> = {
    agent: agentSectionId(campaignId),
    people: peopleSectionId(campaignId),
    settings: CALL_SETTINGS_SECTION,
  };
  return (
    // Headed like the sections beside it, in the campaigns' own colour.
    <aside aria-labelledby={`${bodyId}-title`} className="rounded-card border border-line bg-surface">
      <div
        data-place="rose"
        className={`flex items-start justify-between gap-2 bg-(--place-tint) px-4 py-3 ${shown ? "rounded-t-[11px]" : "rounded-[11px] xl:rounded-b-none"}`}
      >
        <div>
          <h2 id={`${bodyId}-title`} className="text-heading text-ink">
            Before it dials
          </h2>
          <p className="text-meta text-ink-muted">Nothing is dialled until you start.</p>
        </div>
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={bodyId}
          onClick={() => setShown(!shown)}
          className={`${TEXT_ACTION} inline-flex shrink-0 items-center gap-1 touch:min-h-11 xl:hidden`}
        >
          {shown ? "Hide" : "Show"}
          <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${shown ? "rotate-180" : ""}`} />
        </button>
      </div>
      <div id={bodyId} className={`${shown ? "block" : "hidden"} px-4 py-3.5 xl:block`}>
        <dl className="space-y-2.5">
          {receiptLines(progress, startRefused).map((line) => (
            <div key={line.key}>
              <dt className="text-meta text-ink-muted">{line.label}</dt>
              <dd className="flex items-baseline justify-between gap-2">
                <span className={`min-w-0 break-words text-body ${line.problem ? "text-danger" : "text-ink"}`}>{line.value}</span>
                <button
                  type="button"
                  // Its press area does not make a one-line row taller than the gap between rows allows.
                  className={`${TEXT_ACTION} -my-1 shrink-0 touch:-my-2.5 touch:min-h-11`}
                  aria-label={`Change ${line.label.toLowerCase()}`}
                  onClick={() => open(sections[line.target])}
                >
                  Change
                </button>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-meta text-ink">
          <Lock aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <span>
            Never calls anyone on your <span className="whitespace-nowrap">Do-not-call</span> list.
          </span>
        </p>
        {estimate.isError ? (
          <p className="mt-2 text-meta text-ink-muted">Cost: could not be worked out just now.</p>
        ) : estimate.isPending ? (
          <p className="mt-2 text-meta text-ink-faint">Working out the cost…</p>
        ) : cost ? (
          <p className="mt-2 text-body text-ink">{cost}</p>
        ) : null}
        {estimate.data?.low_inr && (
          <p className="text-meta text-ink-muted">From your last {estimate.data.lookback_days} days of calls.</p>
        )}
      </div>
    </aside>
  );
}
