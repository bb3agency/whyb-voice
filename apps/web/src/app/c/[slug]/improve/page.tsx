"use client";

import { use } from "react";

import { CompareCard } from "@/components/improve/account/CompareCard";
import { ContactHealthCard } from "@/components/improve/account/ContactHealthCard";
import { CostPerResultCard } from "@/components/improve/account/CostPerResultCard";
import { FollowUpsCard } from "@/components/improve/account/FollowUpsCard";
import { KnowledgeGapsCard } from "@/components/improve/account/KnowledgeGapsCard";
import { MistakePatternsCard } from "@/components/improve/account/MistakePatternsCard";
import { NumberHealthCard } from "@/components/improve/account/NumberHealthCard";
import { PipFixesCard } from "@/components/improve/account/PipFixesCard";
import { WeeklySummaryCard } from "@/components/improve/account/WeeklySummaryCard";
import { percent } from "@/components/improve/ImproveCard";
import { PageTop } from "@/components/console/pageTop";
import { InOrder, PageColumns, PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote, formatINR } from "@/components/ui";
import { useAccountImprove } from "@/lib/api/accountImprove";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { HOME } from "../_ui/copy";

/**
 * `/c/{slug}/improve` (founder, 24 Nov 2026): what would make results better across every
 * campaign and line, or belongs to the account. Needs attention is the other half: what is
 * broken or blocked. Each card shows a pattern and links down to the campaign or line whose
 * own Improve holds the control; nothing here copies one.
 *
 * The week and the comparison that names what works lead; beside them what is waiting on the
 * owner: people to ring back, a number fewer people answer, questions to teach. The patterns, the
 * cost and the feed of changes follow. On a phone the people waiting come straight after the week.
 */
export default function ImprovePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { session } = useClientRealm();
  const me = useMe(session);
  const refused = me.data !== undefined && !me.data.permissions.includes("leads:read");
  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason="Your role cannot see how your campaigns are doing." />
      </Panel>
    );
  }
  return <ImproveCards slug={slug} />;
}

function ImproveCards({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const figures = useAccountImprove(session);
  // Seven of the cards draw one read, so when it fails it is said once, in their place.
  const shared = figures.data !== undefined || figures.isLoading;
  return (
    <>
      <ImproveTop />
      <PageStack>
        {shared ? null : (
          <Panel>
            <ProblemNotice
              what="Your campaign figures did not load."
              error={figures.error ?? new Error(HOME.offline)}
              onRetry={() => void figures.refetch()}
            />
          </Panel>
        )}
        <PageColumns
          mixed
          side={
            <>
              {shared && (
                <InOrder place={2}>
                  <FollowUpsCard slug={slug} />
                </InOrder>
              )}
              {shared && (
                <InOrder place={4}>
                  <NumberHealthCard slug={slug} />
                </InOrder>
              )}
              <InOrder place={5}>
                <KnowledgeGapsCard slug={slug} />
              </InOrder>
              {shared && (
                <InOrder place={8}>
                  <ContactHealthCard slug={slug} />
                </InOrder>
              )}
            </>
          }
        >
          <InOrder place={1}>
            <WeeklySummaryCard />
          </InOrder>
          {shared && (
            <InOrder place={3}>
              <CompareCard slug={slug} />
            </InOrder>
          )}
          {shared && (
            <InOrder place={6}>
              <MistakePatternsCard slug={slug} />
            </InOrder>
          )}
          {shared && (
            <InOrder place={7}>
              <CostPerResultCard />
            </InOrder>
          )}
          {shared && (
            <InOrder place={9}>
              <PipFixesCard slug={slug} />
            </InOrder>
          )}
        </PageColumns>
      </PageStack>
    </>
  );
}

/** What a result costs and which campaign does best, from the read the cards share. */
function ImproveTop() {
  const { session } = useClientRealm();
  const read = useAccountImprove(session);
  const compare = read.data?.compare;
  const best = compare?.holders.find((holder) => holder.id === compare.best_id);
  const perGoal = compare?.total_cost_per_goal_inr ?? null;
  return (
    <PageTop
      summaryPending={read.isLoading && "₹120 per goal in the last 30 days. Best: one of your campaigns, 50% reach the goal. Ideas to get better results."}
      summary={
        read.isLoading ? undefined : (
          <>
            {perGoal !== null ? (
              <>
                <b>{formatINR(perGoal)} per goal</b> in the last {read.data?.window_days} days.{" "}
              </>
            ) : null}
            {best && best.goal_rate !== null ? (
              <>
                Best: {best.name}, <b>{percent(best.goal_rate)}</b> reach the goal.{" "}
              </>
            ) : null}
            Ideas to get better results.
          </>
        )
      }
    />
  );
}
