"use client";

import { ChevronDown, ChevronRight, Clock, Hourglass, IndianRupee, PhoneCall, Play, Repeat, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { useCostEstimate, usePlannedFinish, type CampaignProgress } from "@/lib/api/campaigns";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { serverNow } from "@/lib/serverClock";

import { CALL_SETTINGS_SECTION, agentSectionId, peopleSectionId, useOpenCampaignSection } from "./campaignSections";
import { BASED_ON, fastest, plannedFinish } from "./finishTime";
import { estimateAmount, estimateWords, receiptLines, type ReceiptLine, type ReceiptTarget } from "./campaignSummary";

/** Who calls is not here: the page's own top names the agent and its number, over every tab. */
const ICON: Partial<Record<ReceiptLine["key"], LucideIcon>> = {
  people: Users,
  when: Clock,
  at_once: PhoneCall,
  tries: Repeat,
  starts: Play,
};

/**
 * "BEFORE IT DIALS" (W6.1, W9.4): on a draft or scheduled campaign, what Start will do, one
 * line per fact, each opening the section that changes it. A side rail beside the tabs on a wide
 * screen; a fold above them on a phone, closed until opened. Read from the campaign's own
 * progress and the server's estimate; nothing here is worked out from a guess.
 */
export function CampaignReceipt({
  campaignId,
  progress,
  startRefused,
  plays = false,
}: {
  campaignId: string;
  progress: CampaignProgress;
  /** The launch check refuses Start, so a line that is the reason is drawn red. */
  startRefused: boolean;
  /** It plays a message (D-1335), whose cost is known and not estimated. */
  plays?: boolean;
}) {
  const { session } = useClientRealm();
  const open = useOpenCampaignSection();
  const [shown, setShown] = useState(false);
  const bodyId = useId();
  const estimate = useCostEstimate(session, campaignId);
  const write = useWriteAccess(session, "leads:dispatch", "see when it would finish");
  const people = progress.to_call ?? 0;
  usePlannedFinish(
    session,
    campaignId,
    JSON.stringify([
      people, progress.concurrency, progress.retry_policy, progress.calling_hours, progress.calling_days,
      progress.business_hours, progress.scheduled_start_at,
    ]),
    write.allowed && people > 0,
  );
  const finish = people > 0 ? plannedFinish(progress.finish, progress.status, new Date(serverNow())) : null;
  const most = fastest(progress);
  const amount = estimateAmount(estimate.data, plays);
  const cost = estimate.isError
    ? "Cost: could not be worked out just now."
    : estimate.isPending
      ? "Working out the cost…"
      : (amount ?? estimateWords(estimate.data, plays));
  const sections: Record<ReceiptTarget, string> = {
    agent: agentSectionId(campaignId),
    people: peopleSectionId(campaignId),
    settings: CALL_SETTINGS_SECTION,
  };
  const lines = [
    ...receiptLines(progress, startRefused).flatMap((line) => {
      const Icon = ICON[line.key];
      const row = Icon ? [{ ...line, Icon, strong: false }] : [];
      // When it ends follows from how many it calls at once, so it stands under that.
      return line.key === "at_once" && finish
        ? [
            ...row,
            {
              key: "finish",
              label: "Finishes",
              short: finish,
              target: "settings" as const,
              problem: false,
              Icon: Hourglass,
              strong: progress.finish.state === "ready",
            },
          ]
        : row;
    }),
    // What it costs follows the people on the list, so that is what it opens.
    ...(cost ? [{ key: "cost", label: plays ? "Cost" : "Cost, about", short: cost, target: "people" as const, problem: false, Icon: IndianRupee, strong: false }] : []),
  ];
  return (
    // Headed like an open section beside it, in the campaigns' own colour.
    <aside aria-labelledby={`${bodyId}-title`} className="rounded-card border border-line bg-surface">
      <div
        data-place="rose"
        className={`relative flex items-center justify-between gap-2 bg-(--place-tint) py-2.5 pr-3 pl-4 ${shown ? "rounded-t-[11px]" : "rounded-[11px] xl:rounded-b-none"}`}
      >
        <h2 id={`${bodyId}-title`} className="text-body font-semibold text-ink">
          Before it dials
        </h2>
        <span className="flex items-center gap-1">
          <span className={`relative z-raised ${shown ? "flex" : "hidden xl:flex"}`}>
            <InfoTip label="before it dials" align="end">
              <p>Nothing is dialled until you start. Times are India time.</p>
              <p>It never calls anyone on your Do-not-call list.</p>
              {progress.finish.state === "ready" && progress.finish.based_on ? (
                <p>The finish time updates by itself. It is worked out from {lookup(BASED_ON, progress.finish.based_on) ?? "past calls"}.</p>
              ) : null}
              {plays ? (
                amount ? <p>The cost is the most it can come to.</p> : null
              ) : estimate.data?.low_inr ? <p>The cost is worked out from your last {estimate.data.lookback_days} days of calls.</p> : null}
            </InfoTip>
          </span>
          <button
            type="button"
            aria-expanded={shown}
            aria-controls={bodyId}
            aria-label={shown ? "Hide what it will do" : "Show what it will do"}
            onClick={() => setShown(!shown)}
            className="inline-flex size-6 items-center justify-center after:absolute after:inset-0 after:rounded-[11px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand xl:hidden"
          >
            <ChevronDown aria-hidden className={`h-4 w-4 text-ink-muted transition-transform ${shown ? "rotate-180" : ""}`} />
          </button>
        </span>
      </div>
      <div id={bodyId} className={`${shown ? "block" : "hidden"} py-1.5 xl:block`}>
        <ul aria-label="What it will do">
          {lines.map((line) => (
            <li key={line.key}>
              <button
                type="button"
                aria-label={`${line.label}: ${line.short}. Change`}
                title={line.label}
                onClick={() => open(sections[line.target])}
                className="flex w-full items-start gap-3 px-4 py-1.75 text-left text-body hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:min-h-11 touch:items-center"
              >
                <line.Icon aria-hidden className="mt-0.75 h-4 w-4 shrink-0 text-ink-muted touch:mt-0" />
                <span className={`min-w-0 flex-1 break-words ${line.problem ? "text-danger" : "text-ink"} ${line.strong ? "font-semibold" : ""}`}>{line.short}</span>
                <ChevronRight aria-hidden className="mt-0.75 h-4 w-4 shrink-0 text-ink-faint touch:mt-0" />
              </button>
            </li>
          ))}
        </ul>
        {most > progress.speed.floor && progress.speed.floor > 0 ? (
          <p className="mt-1.5 border-t border-line px-4 pt-3 text-meta text-ink-muted">
            {`${progress.speed.floor} to ${most} calls at once, as lines free up.`}
          </p>
        ) : null}
        <p className="mt-1.5 flex items-center gap-3 border-t border-line px-4 pt-3 pb-1.5 text-meta text-ink-muted">
          <ShieldCheck aria-hidden className="h-4 w-4 shrink-0 text-brand" />
          Do-not-call skipped
        </p>
      </div>
    </aside>
  );
}
