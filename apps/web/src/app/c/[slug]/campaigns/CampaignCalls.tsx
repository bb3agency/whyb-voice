"use client";

/**
 * A campaign's calls, newest first. Listen opens the call's own screen just under its row
 * (founder, 30 Nov 2026), where the recording plays and the transcript reads; Fold closes it
 * and the list is back as it was. One call is open at a time. The screen is the call page's
 * own (`CallDetailScreen`, embedded), so the recording's access and audit rules are the
 * same ones. Filtered on every keystroke across the person, the headline, the outcome and
 * the agent (global rule 9).
 */

import { ChevronUp, ExternalLink, Play } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { SearchField } from "@/components/arc/search-field";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatDuration, formatIST } from "@/components/ui";
import { useCallsLog } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere } from "@/lib/useWayBack";

import { CallDetailScreen } from "../calls/[callId]/CallDetailScreen";
import { CallResult } from "../calls/callColumns";

import { matchesWords } from "./matchWords";
import type { CallSummary } from "@/lib/api/client";
import { endingLabel, outcomeWords } from "@/lib/callReview";

/** What the call came to, in the business's own outcome where it has one (D-836). */
function ending(
  call: Pick<CallSummary, "played" | "outcome_tag"> & { business_outcome_label?: string | null; status: string },
): string {
  return outcomeWords({ played: call.played, outcome_tag: call.outcome_tag ?? null, business_outcome_label: call.business_outcome_label ?? null }) ?? endingLabel(call.status);
}

export function CampaignCalls({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const log = useCallsLog(session, { campaignId, pageSize: 25 });
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => {
    if (!log.data) return null;
    const seen = new Set<string>();
    return log.data.pages.flat().filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  }, [log.data]);

  if (log.isLoading) return <Skeleton rows={4} label="Loading this campaign's calls" />;
  if (!rows) {
    return (
      <ProblemNotice
        what="This campaign's calls did not load."
        error={log.error ?? new Error("This campaign's calls did not load.")}
        onRetry={() => log.refetch()}
      />
    );
  }
  if (rows.length === 0) {
    return <p className="text-body text-ink-muted">No calls yet. They show here once it calls.</p>;
  }
  const shown = rows.filter((c) =>
    matchesWords(query, [c.lead_name, c.headline, c.summary, c.agent_name, ending(c)]),
  );
  return (
    <div className="space-y-4">
      <SearchField
        label="Search calls"
        hideLabel
        value={query}
        onValueChange={setQuery}
        placeholder="Person, words or outcome"
      />
      <ul className="divide-y divide-line border-y border-line">
        {shown.map((call) => (
          <li key={call.id}>
            {/* On a narrow page the words take the whole width and the facts stand under them. Beside
                them they have fixed widths, so every row's facts line up. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5 page-lg:flex-nowrap">
              <div className="min-w-0 basis-full page-lg:flex-1 page-lg:basis-0">
                <p className="text-body font-emphasis text-ink">{call.lead_name || "Unknown caller"}</p>
                {call.played ? null : (
                  <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                    {call.headline || call.summary || "No summary yet"}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-meta tabular-nums text-ink-muted page-lg:flex-none page-lg:flex-nowrap">
                <span className="page-lg:w-40">
                  <CallResult call={call} />
                </span>
                <span className="page-lg:w-12 page-lg:text-right">{formatDuration(call.duration_s || null)}</span>
                <span className="whitespace-nowrap text-ink-faint page-lg:w-30">{formatIST(call.started_at ?? call.created_at)}</span>
              </div>
              <button
                type="button"
                aria-expanded={openId === call.id}
                aria-controls={`campaign-call-${call.id}`}
                aria-label={`${openId === call.id ? "Fold" : call.duration_s ? "Listen to" : "Open"} the call with ${call.lead_name || "an unknown caller"}`}
                className={`${SECONDARY_BUTTON_SM} min-w-22 shrink-0 justify-center`}
                onClick={() => setOpenId((id) => (id === call.id ? null : call.id))}
              >
                {openId === call.id ? (
                  <>
                    <ChevronUp aria-hidden className="h-3.5 w-3.5" />
                    Fold
                  </>
                ) : call.duration_s ? (
                  <>
                    <Play aria-hidden className="h-3.5 w-3.5" />
                    Listen
                  </>
                ) : (
                  // Still ringing, or never answered: there is nothing to hear.
                  "Open"
                )}
              </button>
            </div>
            {openId === call.id && (
              <div
                id={`campaign-call-${call.id}`}
                className="mb-4 rounded-lg bg-app p-4"
              >
                <CallDetailScreen slug={slug} callId={call.id} embedded />
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setOpenId(null)}>
                    <ChevronUp aria-hidden className="h-3.5 w-3.5" />
                    Fold this call
                  </button>
                  <Link href={from(href(`/c/${slug}/calls/${call.id}`))} className={SECONDARY_BUTTON_SM}>
                    <ExternalLink aria-hidden className="h-3.5 w-3.5" />
                    Open on its own page
                  </Link>
                </div>
              </div>
            )}
          </li>
        ))}
        {shown.length === 0 && <li className="py-3 text-meta text-ink-muted">No call matches “{query}”.</li>}
      </ul>
      {log.hasNextPage && (
        <button type="button" className={SECONDARY_BUTTON_SM} disabled={log.isFetchingNextPage} onClick={() => log.fetchNextPage()}>
          {log.isFetchingNextPage ? "Loading…" : "Show more calls"}
        </button>
      )}
    </div>
  );
}
