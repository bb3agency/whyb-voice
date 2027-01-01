"use client";

import { use } from "react";

import { Checked } from "@/components/improve/account/Checked";
import { NeedsYou } from "@/components/improve/account/NeedsYou";
import { PipFixed } from "@/components/improve/account/PipFixed";
import { Quiet } from "@/components/improve/account/shared";
import { WorksBest } from "@/components/improve/account/WorksBest";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useAccountImprove, type AccountImprove } from "@/lib/api/accountImprove";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { HOME } from "../_ui/copy";

/**
 * `/c/{slug}/improve` (D-1417): what needs the owner first, then what Pip fixed for them, what works
 * best when the calls say so, and small chips for what was checked. Needs attention is the other
 * half: what is broken or blocked.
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
  return <Improve slug={slug} />;
}

function Improve({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const page = useAccountImprove(session);
  return (
    <div className="space-y-7">
      <NeedsYou slug={slug} />
      {page.isLoading ? (
        <Skeleton rows={4} label="Reading what was fixed and what works" />
      ) : !page.data ? (
        <ProblemNotice what="Your fixes and figures did not load." error={page.error ?? new Error(HOME.offline)} onRetry={() => void page.refetch()} />
      ) : nothingYet(page.data) ? (
        <Quiet>What {ASSISTANT_NAME} fixes and what works best show here after your first calls.</Quiet>
      ) : (
        <>
          <PipFixed slug={slug} fixes={page.data.fixes} changes={page.data.changes} />
          <WorksBest slug={slug} compare={page.data.compare} />
          <Checked slug={slug} data={page.data} />
        </>
      )}
    </div>
  );
}

/** A new account: no call placed or taken, nothing changed and nobody on a list. */
function nothingYet({ compare, numbers, fixes, changes, mistakes, contacts }: AccountImprove): boolean {
  return (
    compare.holders.length === 0 &&
    numbers.numbers.length === 0 &&
    fixes.length === 0 &&
    changes.length === 0 &&
    !mistakes.checked &&
    contacts.on_lists === 0
  );
}
