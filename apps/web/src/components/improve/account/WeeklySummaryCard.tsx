"use client";

/**
 * THIS WEEK, IN A PARAGRAPH: the summary Pip writes each Monday about the week that closed,
 * from counts only (`workers/weekly_summary`), with the figures it was written from. Past
 * weeks open on request.
 */

import { useState, type ReactNode } from "react";

import { InfoTip } from "@/components/console/infoTip";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatISTDate } from "@/components/ui";
import { PAST_WEEKS, useWeeklySummaries, type WeeklySummary } from "@/lib/api/accountImprove";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { ImproveCard, percent } from "../ImproveCard";
import { Quiet } from "./shared";

export const WEEKLY_SUMMARY_TITLE = "Your week";

export function WeeklySummaryCard() {
  const { session } = useClientRealm();
  // Two, so "Past weeks" is offered only once there is one.
  const latest = useWeeklySummaries(session, 2);
  const [pastOpen, setPastOpen] = useState(false);
  const past = useWeeklySummaries(session, PAST_WEEKS, pastOpen);
  return (
    <ImproveCard
      headingLevel={2}
      title={WEEKLY_SUMMARY_TITLE}
      hint={`${ASSISTANT_NAME} writes it every Monday about the week before.`}
      info="Written from your call counts only, never from what anyone said on a call."
    >
      {latest.isLoading ? (
        // About as tall as a summary, so the cards under it stay where they are.
        <div className="min-h-32 max-sm:min-h-52">
          <Skeleton rows={3} label="Reading your weekly summary" />
        </div>
      ) : !latest.data ? (
        <ProblemNotice what="Your weekly summary did not load." error={latest.error} onRetry={() => void latest.refetch()} />
      ) : latest.data.length === 0 ? (
        <Quiet>The first one comes the Monday after a week with calls.</Quiet>
      ) : (
        <>
          <Summary summary={latest.data[0]!} />
          {latest.data.length > 1 ? (
            <button
              type="button"
              className={`${SECONDARY_BUTTON_SM} mt-3`}
              aria-expanded={pastOpen}
              onClick={() => setPastOpen(!pastOpen)}
            >
              {pastOpen ? "Hide past weeks" : "Past weeks"}
            </button>
          ) : null}
          {pastOpen ? (
            <div className="mt-3">
              {past.isLoading ? (
                <Skeleton rows={2} label="Reading past weeks" />
              ) : !past.data ? (
                <ProblemNotice what="Your past weeks did not load." error={past.error} onRetry={() => void past.refetch()} />
              ) : (
                <ul className="divide-y divide-line border-t border-line" aria-label="Past weeks">
                  {past.data.slice(1).map((s) => (
                    <li key={s.id} className="py-3 last:pb-0">
                      <Summary summary={s} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </>
      )}
    </ImproveCard>
  );
}

function Summary({ summary }: { summary: WeeklySummary }) {
  const {
    calls = null,
    answer_rate: rate = null,
    answer_rate_pct: ratePct = null,
    outgoing_placed: placed = null,
    goals = null,
    fixes = null,
  } = summary.figures;
  // The paragraph quotes `answer_rate_pct`, rounded from the counts; a week stored before it
  // existed has only the rate. The two ends are said from the rate, which knows some from none.
  const answered = ratePct !== null && ratePct > 0 && ratePct < 100 ? `${ratePct}%` : rate !== null ? percent(rate) : null;
  return (
    <div>
      <p className="text-meta text-ink-muted">
        Week of {formatISTDate(`${summary.week_start}T00:00:00+05:30`)}
      </p>
      <p className="mt-1 max-w-prose text-body text-ink">{summary.paragraph}</p>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3 tabular-nums">
        {calls !== null && <Fig term="Calls" value={formatCount(calls)} />}
        {/* Of outgoing calls placed only, while Calls counts incoming too (`week_figures`). */}
        {answered !== null && (
          <Fig
            term="Outgoing answered"
            value={placed !== null ? `${answered} of ${formatCount(placed)}` : answered}
          />
        )}
        {goals !== null && <Fig term="Goals reached" value={formatCount(goals)} />}
        {fixes !== null && (
          <Fig
            term="Fixes"
            value={formatCount(fixes)}
            info={
              <InfoTip label="fixes" align="start">
                Script repairs, step outcomes and opening notices {ASSISTANT_NAME} wrote, and calling
                hours and opening tests it applied.
              </InfoTip>
            }
          />
        )}
      </dl>
    </div>
  );
}

function Fig({ term, value, info }: { term: string; value: string; info?: ReactNode }) {
  return (
    <div>
      <dt className="flex h-6 items-center gap-1 text-meta text-ink-muted">
        {term}
        {info}
      </dt>
      <dd className="text-heading text-ink">{value}</dd>
    </div>
  );
}
