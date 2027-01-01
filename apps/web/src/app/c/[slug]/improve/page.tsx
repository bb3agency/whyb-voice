"use client";

import { use } from "react";

import { ImproveMock } from "@/components/improve/account/ImproveMock";
import { CompareCard } from "@/components/improve/account/CompareCard";
import { ContactHealthCard } from "@/components/improve/account/ContactHealthCard";
import { CostPerResultCard } from "@/components/improve/account/CostPerResultCard";
import { FollowUpsCard } from "@/components/improve/account/FollowUpsCard";
import { KnowledgeGapsCard } from "@/components/improve/account/KnowledgeGapsCard";
import { MistakePatternsCard } from "@/components/improve/account/MistakePatternsCard";
import { NumberHealthCard } from "@/components/improve/account/NumberHealthCard";
import { PipFixesCard } from "@/components/improve/account/PipFixesCard";
import { WeeklySummaryCard } from "@/components/improve/account/WeeklySummaryCard";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote } from "@/components/ui";
import { useAccountImprove } from "@/lib/api/accountImprove";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";

import { HOME } from "../_ui/copy";
import { EVEN_ROWS } from "@/components/console/rowValue";
import { FoldGroup } from "../campaigns/FoldSection";

/**
 * `/c/{slug}/improve` (founder, 24 Nov 2026): what would make results better across every
 * campaign and line, or belongs to the account. Needs attention is the other half: what is
 * broken or blocked. Each row says its answer, shows the pattern once opened and links down to the
 * campaign or line whose own Improve holds the control; nothing here copies one.
 *
 * The people waiting on the owner and the week lead. Then what to fix comes before what is only worth
 * knowing: a number fewer people answer, questions to teach, mistakes many scripts share.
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
  if (process.env.NODE_ENV === "development") return <ImproveMock />;
  return <ImproveCards slug={slug} />;
}

function ImproveCards({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const figures = useAccountImprove(session);
  // Seven of the parts draw one read, so when it fails it is said once, in their place.
  const shared = figures.data !== undefined || figures.isLoading;
  return (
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
      {/* What waits on the owner stays in sight, beside the week it is about. */}
      {shared ? (
        <PageColumns side={<FollowUpsCard slug={slug} />} sideFirst>
          <WeeklySummaryCard />
        </PageColumns>
      ) : (
        <WeeklySummaryCard />
      )}
      <div className="sm:pt-1">
        {/* The line Open all stands on. */}
        <p className="mb-3 px-0.5 text-body font-semibold text-ink-muted sm:flex sm:h-9 sm:items-center touch:sm:h-12">What to fix, and what works</p>
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          {shared ? <NumberHealthCard slug={slug} /> : null}
          <KnowledgeGapsCard slug={slug} />
          {shared ? (
            <>
              <MistakePatternsCard slug={slug} />
              <CompareCard slug={slug} />
              <CostPerResultCard />
              <ContactHealthCard slug={slug} />
              <PipFixesCard slug={slug} />
            </>
          ) : null}
        </FoldGroup>
      </div>
    </PageStack>
  );
}
