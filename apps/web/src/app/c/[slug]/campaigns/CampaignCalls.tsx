"use client";

/**
 * A campaign's calls, newest first. A press anywhere on a row opens the call's own page (founder,
 * 1 Jan 2027), whose back link returns to this tab. Filtered on every keystroke across the person, the headline, the outcome and
 * the agent (global rule 9).
 */

import { Play } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { SearchField } from "@/components/arc/search-field";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatDuration, formatIST } from "@/components/ui";
import { useCallsLog } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { withFrom } from "@/lib/useWayBack";

import { CallResult } from "../calls/callColumns";

import { matchesWords } from "./matchWords";
import type { CallSummary } from "@/lib/api/client";
import { callTitle, endingLabel, outcomeWords } from "@/lib/callReview";

/** What the call came to, in the business's own outcome where it has one (D-836). */
function ending(
  call: Pick<CallSummary, "played" | "outcome_tag"> & { business_outcome_label?: string | null; status: string },
): string {
  return outcomeWords({ played: call.played, outcome_tag: call.outcome_tag ?? null, business_outcome_label: call.business_outcome_label ?? null }) ?? endingLabel(call.status);
}

export function CampaignCalls({ slug, campaignId }: { slug: string; campaignId: string }) {
  const { session, href } = useClientRealm();
  const log = useCallsLog(session, { campaignId, pageSize: 25 });
  const [query, setQuery] = useState("");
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
    matchesWords(query, [callTitle(c), c.caller_e164, c.headline, c.summary, c.agent_name, ending(c)]),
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
      <ul className="divide-y divide-line border-y border-line page-lg:grid page-lg:grid-cols-[minmax(0,1fr)_fit-content(15rem)_auto_auto_auto] page-lg:gap-x-6">
        {shown.map((call) => (
          <li key={call.id} className="page-lg:col-span-full page-lg:grid page-lg:grid-cols-subgrid">
            {/* On a narrow page the words take the whole width and the facts stand under them. Beside
                them every row shares the list's own columns, each as wide as its longest entry: a date
                of last year says its year, and a width set for this year's ran it into the button. */}
            <div className="relative isolate flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5 before:pointer-events-none before:absolute before:-inset-x-3 before:inset-y-0 before:z-below before:rounded-md before:transition-colors before:duration-(--duration-fast) hover:before:bg-ink/[0.03] page-lg:col-span-full page-lg:grid page-lg:grid-cols-subgrid page-lg:gap-x-6">
              <div className="min-w-0 basis-full">
                <p>
                  <Link
                    href={withFrom(href(`/c/${slug}/calls/${call.id}`), `campaign-calls.${campaignId}`)}
                    aria-label={`${call.duration_s ? "Listen to" : "Open"} the call with ${callTitle(call)}`}
                    className="rounded-sm text-body font-emphasis text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand"
                  >
                    {callTitle(call)}
                  </Link>
                </p>
                {call.played ? null : (
                  <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                    {call.headline || call.summary || "No summary yet"}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-meta tabular-nums text-ink-muted page-lg:contents">
                <span className="min-w-0">
                  <CallResult call={call} />
                </span>
                <span className="page-lg:text-right">{formatDuration(call.duration_s || null)}</span>
                <span className="whitespace-nowrap text-ink-faint">{formatIST(call.started_at ?? call.created_at)}</span>
              </div>
              {/* The row is the link; this only shows that there is something to hear. */}
              <span aria-hidden className={`${SECONDARY_BUTTON_SM} pointer-events-none min-w-22 shrink-0 justify-center`}>
                {call.duration_s ? (
                  <>
                    <Play aria-hidden className="h-3.5 w-3.5" />
                    Listen
                  </>
                ) : (
                  // Still ringing, or never answered: there is nothing to hear.
                  "Open"
                )}
              </span>
            </div>
          </li>
        ))}
        {shown.length === 0 && <li className="py-3 text-meta text-ink-muted page-lg:col-span-full">No call matches “{query}”.</li>}
      </ul>
      {log.hasNextPage && (
        <button type="button" className={SECONDARY_BUTTON_SM} disabled={log.isFetchingNextPage} onClick={() => log.fetchNextPage()}>
          {log.isFetchingNextPage ? "Loading…" : "Show more calls"}
        </button>
      )}
    </div>
  );
}
